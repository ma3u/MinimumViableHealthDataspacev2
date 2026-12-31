/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { NextResponse } from "next/server";
import neo4j from "neo4j-driver";
import { runQuery } from "@/lib/neo4j";
import { hiddenMarkers } from "@/lib/opt-out";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import {
  LABEL_LAYER,
  LAYER_COLORS,
  NODE_ROLE_COLORS,
  LABEL_GROUP,
} from "@/lib/graph-constants";

export const dynamic = "force-dynamic";

// How many neighbours of one label to return per expand click and direction
const NEIGHBOUR_LIMIT = 50;

// Smarter neighbour limit per label type — avoid flooding the graph with
// 37k Observations when clicking a Patient
const LABEL_LIMIT: Record<string, number> = {
  Observation: 10,
  OMOPMeasurement: 10,
  OMOPProcedureOccurrence: 10,
  Procedure: 10,
  OMOPVisitOccurrence: 10,
  Encounter: 10,
  MedicationRequest: 15,
  OMOPDrugExposure: 15,
};

interface NeighbourRow {
  nId: string;
  nLabels: string[];
  /** The first of the node's labels the explorer knows: what the cap counts. */
  nLabel?: string;
  nName: string;
  relType: string;
}

/**
 * The neighbours of one node in one direction, at most `$caps[label]` (else
 * `$limit`) per label. The cap is taken per label inside the query: a single
 * LIMIT over all neighbours filled up with whichever label came first, so a
 * Synthea patient with more than 50 Encounters showed nothing else, and its
 * prescriptions, values and their prescribers, laboratories and devices
 * could not be reached by clicking. Only node references are collected; the
 * properties are read for the neighbours kept.
 */
function neighbourQuery(direction: "out" | "in"): string {
  const pattern = direction === "out" ? "(src)-[r]->(nbr)" : "(src)<-[r]-(nbr)";
  return `MATCH (src) WHERE elementId(src) = $nodeId
       MATCH ${pattern}
       WITH src, nbr, r, [l IN labels(nbr) WHERE l IN $knownLabels][0] AS lbl
       WHERE lbl IS NOT NULL
         AND none(l IN labels(src) + labels(nbr) WHERE l IN $hidden)
       WITH lbl, collect({nbr: nbr, rel: type(r)}) AS nbrs
       UNWIND nbrs[..coalesce($caps[lbl], $limit)] AS pick
       WITH lbl, pick.nbr AS nbr, pick.rel AS relType
       RETURN elementId(nbr) AS nId, labels(nbr) AS nLabels, lbl AS nLabel,
              coalesce(nbr.name, nbr.display, nbr.title, nbr.deviceName, nbr.iscoDisplay, nbr.roleDisplay,
                     nbr.targetDisplay, nbr.credentialType,
                     nbr.studyId, nbr.transferId,
                     nbr.endpoint + ' ' + nbr.method, nbr.endpoint,
                     nbr.approvalId, nbr.applicationId,
                     nbr.contractId, nbr.participantId, nbr.productId,
                     nbr.sessionId, nbr.consentId, nbr.rpsnId, nbr.eventId,
                     nbr.code, nbr.id, elementId(nbr)) AS nName,
              relType`;
}

function toExpandNode(r: { nId: string; nLabels: string[]; nName: string }) {
  const label = r.nLabels[0] ?? "Node";
  const layer = r.nLabels.map((l) => LABEL_LAYER[l]).find(Boolean) ?? 0;
  const color = NODE_ROLE_COLORS[label] ?? LAYER_COLORS[layer] ?? "#888";
  const group = LABEL_GROUP[label] ?? "other";
  return {
    id: r.nId,
    name: r.nName,
    label,
    layer,
    color,
    group,
    expandable: true,
  };
}

/**
 * GET /api/graph/expand?id=<elementId>
 *
 * Returns the immediate neighbours of a node plus the edges connecting them.
 * Nodes the client already has (existingIds) are included in the edge list
 * but not duplicated in the node list.
 *
 * Role-specific colors (Participant=amber, TrustCenter=violet, etc.) are
 * applied so expanded nodes match the main overview palette.
 */
export async function GET(req: Request) {
  const auth = await requireAuth();
  if (isAuthError(auth)) return auth;

  const { searchParams } = new URL(req.url);
  const nodeId = searchParams.get("id");
  if (!nodeId) {
    return NextResponse.json(
      { error: "Missing ?id= parameter" },
      { status: 400 },
    );
  }

  try {
    const params = {
      nodeId,
      knownLabels: Object.keys(LABEL_LAYER),
      caps: Object.fromEntries(
        Object.entries(LABEL_LIMIT).map(([k, v]) => [k, neo4j.int(v)]),
      ),
      limit: neo4j.int(NEIGHBOUR_LIMIT),
      // Research sees nobody who opted out; only the operator sees an app
      // account here (ADR-142).
      hidden: [...hiddenMarkers(auth.session.roles)],
    };
    const [outRows, inRows] = await Promise.all([
      runQuery<NeighbourRow>(neighbourQuery("out"), params),
      runQuery<NeighbourRow>(neighbourQuery("in"), params),
    ]);

    const rows = [
      ...outRows.map((r) => ({ ...r, direction: "out" as const })),
      ...inRows.map((r) => ({ ...r, direction: "in" as const })),
    ];

    // Apply per-label caps to avoid flooding the graph (e.g. 37k Observations)
    const labelCounts: Record<string, number> = {};
    const seen = new Set<string>();
    const filtered = rows.filter((r) => {
      if (seen.has(r.nId)) return false;
      seen.add(r.nId);
      const lbl = r.nLabel ?? r.nLabels[0] ?? "";
      const cap = LABEL_LIMIT[lbl] ?? NEIGHBOUR_LIMIT;
      labelCounts[lbl] = (labelCounts[lbl] ?? 0) + 1;
      return labelCounts[lbl] <= cap;
    });

    const nodes = filtered.map(toExpandNode);

    // Edges: from the source node to each new neighbour
    const links = filtered.map((r) => ({
      source: r.direction === "out" ? nodeId : r.nId,
      target: r.direction === "out" ? r.nId : nodeId,
      type: r.relType,
    }));

    return NextResponse.json({ nodes, links });
  } catch (err) {
    console.error("GET /api/graph/expand error:", err);
    return NextResponse.json({ error: "Neo4j unavailable" }, { status: 502 });
  }
}
