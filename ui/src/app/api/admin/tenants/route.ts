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
import { listContexts, listTenantViews } from "@/lib/edc/participants";
import { runQuery } from "@/lib/neo4j";
import { requireAuth, isAuthError } from "@/lib/auth-guard";

export const dynamic = "force-dynamic";

interface TenantRow {
  id: string;
  version: number;
  properties: Record<string, string>;
  participantProfiles?: unknown[];
}

interface ParticipantRow {
  "@id": string;
  identity: string;
  state: string;
}

interface Neo4jVpa {
  id: string | null;
  version: number | null;
  state: string | null;
  stateTimestamp: string | null;
  type: string | null;
  cellId: string | null;
}

interface Neo4jProfile {
  id: string | null;
  version: number | null;
  identifier: string | null;
  tenantId: string | null;
  role: string | null;
  displayName: string | null;
  vpas: Neo4jVpa[];
}

/**
 * Backfill tenants/participants from Neo4j when the EDC management API is
 * unreachable (Azure deployment, or any environment
 * where the JAD services aren't yet wired). Mirrors the fallback already used
 * by /api/admin/components so the operator dashboard never shows zero
 * participants while the seeded knowledge graph clearly has them.
 *
 * Returns the same shape as CFM's /v1alpha1/tenants + per-tenant
 * /participant-profiles endpoints, with :ParticipantProfile and :VPA nodes
 * seeded by neo4j/seed-tenant-profiles.cypher driving the
 * `participantProfiles[*].vpas[*]` arrays.
 */
async function loadFromNeo4j(): Promise<{
  tenants: TenantRow[];
  participants: ParticipantRow[];
}> {
  const rows = await runQuery<{
    id: string;
    name: string;
    type: string;
    legalName: string | null;
    jurisdiction: string | null;
    vcCount: number;
    profiles: Neo4jProfile[];
  }>(
    `MATCH (p:Participant)
     WHERE p.name IS NOT NULL AND p.name <> ''
     OPTIONAL MATCH (vc:VerifiableCredential)-[:ISSUED_TO]->(p)
     WITH p, count(vc) AS vcCount
     RETURN p.participantId                  AS id,
            p.name                           AS name,
            coalesce(p.participantType, '—') AS type,
            p.legalName                      AS legalName,
            p.jurisdiction                   AS jurisdiction,
            vcCount                          AS vcCount,
            [(pp:ParticipantProfile)-[:OF_TENANT]->(p) | {
              id: pp.profileId,
              version: coalesce(pp.version, 1),
              identifier: pp.identifier,
              tenantId: pp.tenantId,
              role: pp.role,
              displayName: pp.displayName,
              vpas: [(v:VPA)-[:OF_PROFILE]->(pp) | {
                id: v.vpaId,
                version: coalesce(v.version, 1),
                state: v.state,
                stateTimestamp: toString(v.stateTimestamp),
                type: v.vpaType,
                cellId: v.cellId
              }]
            }]                               AS profiles
     ORDER BY p.name`,
  );

  const tenants: TenantRow[] = rows.map((r) => {
    const profiles =
      Array.isArray(r.profiles) && r.profiles.length > 0
        ? r.profiles.map((pp) => ({
            id: pp.id ?? `${r.id}-profile`,
            version: pp.version ?? 1,
            identifier: pp.identifier ?? r.id,
            tenantId: pp.tenantId ?? r.id,
            // CFM's API key is an opaque dataspace-role UUID; for the Neo4j
            // fallback we synthesise a stable label so the UI's
            // Object.values(participantRoles).flat() still renders something.
            participantRoles: { "neo4j-fallback": [pp.role ?? "—"] },
            vpas: (pp.vpas ?? []).map((v) => ({
              id: v.id ?? "",
              version: v.version ?? 1,
              state: v.state ?? "unknown",
              stateTimestamp: v.stateTimestamp ?? "",
              type: v.type ?? "",
              cellId: v.cellId ?? "",
            })),
            properties: {},
          }))
        : // No :ParticipantProfile seeded yet — synthesise one minimal entry
          // so the operator UI still shows the tenant as having a presence
          // (mirrors the synthetic-profile fallback used on the CFM path).
          [
            {
              id: `${r.id}-synthetic`,
              version: 1,
              identifier: r.id,
              tenantId: r.id,
              participantRoles: { "neo4j-fallback": [r.type] },
              vpas: [],
              properties: { synthetic: true } as Record<string, unknown>,
            },
          ];

    return {
      id: r.id,
      version: 1,
      properties: {
        displayName: r.name,
        organization: r.legalName ?? r.name,
        ehdsParticipantType: r.type,
        role: r.type,
        did: r.id,
        jurisdiction: r.jurisdiction ?? "—",
      },
      participantProfiles: profiles,
    };
  });

  const participants: ParticipantRow[] = rows.map((r) => ({
    "@id": r.id,
    identity: r.id,
    // Marker so the UI can distinguish seeded fallback rows from live CFM rows.
    state: "SEEDED",
  }));

  return { tenants, participants };
}

/**
 * GET /api/admin/tenants — List all tenants with their participant profiles.
 * Admin-only endpoint used by the operator dashboard.
 */
export async function GET() {
  const auth = await requireAuth(["EDC_ADMIN"]);
  if (isAuthError(auth)) return auth;

  let tenants: TenantRow[] = [];
  let participants: ParticipantRow[] = [];
  let source: "controlplane" | "neo4j" = "controlplane";

  // A participant is its control plane context (ADR-078); CFM's tenants and
  // participant profiles are gone. One read gives both columns.
  try {
    const contexts = await listContexts();
    participants = contexts.map((c) => ({
      "@id": c["@id"],
      identity: c.identity ?? "",
      state: c.state ?? "",
    }));
    tenants = (await listTenantViews()) as TenantRow[];
  } catch (err) {
    console.warn("Control plane unreachable, falling back to Neo4j:", err);
    source = "neo4j";
  }

  // If the control plane returned nothing (it errored above, or nothing is
  // seeded yet), backfill from the seeded knowledge graph.
  if (tenants.length === 0) {
    try {
      const fallback = await loadFromNeo4j();
      tenants = fallback.tenants;
      if (participants.length === 0) participants = fallback.participants;
      source = "neo4j";
    } catch (neoErr) {
      console.error("Neo4j fallback also failed:", neoErr);
      return NextResponse.json(
        { error: "Failed to list tenants" },
        { status: 502 },
      );
    }
  }

  return NextResponse.json({
    source,
    tenants,
    participants,
    summary: {
      totalTenants: tenants.length,
      totalParticipants: participants.length,
      byRole: tenants.reduce(
        (acc, t) => {
          const role = t.properties?.role || "unknown";
          acc[role] = (acc[role] || 0) + 1;
          return acc;
        },
        {} as Record<string, number>,
      ),
    },
  });
}
