/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { type Response } from "express";
import { readSession } from "./db.js";
import { type DataspaceGrant } from "./dataspace-token.js";
import { publishedBy } from "./programme-answers.js";

// ---- The assets a holder registered on the hub (ADR-141) --------------------
// The hub offers such an asset once it is linked to a dataset its holder
// publishes (ADR-130): a Distribution that lists the asset id, names the holder
// that made the link (`linkedBy`) and the search of this proxy the asset is
// served from (`servedFrom`). The proxy never fetches the address the asset was
// registered with. It serves the asset from one of its own searches, for the
// holder that made the link only, limited to the patients of the linked
// dataset (routes/fhir.ts) and pseudonymised by the holder (ADR-128).

export interface SharedRoute {
  method: "GET";
  path: string;
  pseudonymise: true;
}

/**
 * The searches a holder may offer, by the path its link records. Both are read
 * with GET, as the hub's pull reads (ui/src/lib/transfer-data.ts). A Map, so a
 * path such as "constructor" finds nothing.
 */
export const SHARED_ROUTES: ReadonlyMap<string, SharedRoute> = new Map([
  [
    "/fhir/Patient",
    { method: "GET", path: "/fhir/Patient", pseudonymise: true } as const,
  ],
  [
    "/fhir/Observation",
    { method: "GET", path: "/fhir/Observation", pseudonymise: true } as const,
  ],
]);

/** The links holders made for an asset id; a seeded link names no holder. */
export const ASSET_LINKS_CYPHER = `MATCH (ds:HealthDataset)-[:HAS_DISTRIBUTION]->(x:Distribution)
WHERE $assetId IN x.assetIds AND x.linkedBy IS NOT NULL
RETURN ds.datasetId AS datasetId, x.linkedBy AS linkedBy, x.servedFrom AS servedFrom`;

export interface ProviderLink {
  /** The dataset the asset releases: its patients are what is served. */
  datasetId: string;
  /** The search the asset is served from; null when this proxy serves none. */
  route: SharedRoute | null;
}

/**
 * The link the grant's provider made for the grant's asset, or null when it
 * made none. The provider is the connector's DID and the link names the
 * organisation as the catalogue does, the two forms of one organisation that
 * publishedBy() matches. Throws when the graph cannot be read.
 */
export async function providerLink(
  grant: DataspaceGrant,
): Promise<ProviderLink | null> {
  const session = readSession();
  try {
    const result = await session.run(ASSET_LINKS_CYPHER, {
      assetId: grant.datasetId,
    });
    for (const record of result.records) {
      const linkedBy = record.get("linkedBy");
      if (
        typeof linkedBy !== "string" ||
        !publishedBy(grant.provider, grant.provider, linkedBy)
      ) {
        continue;
      }
      const datasetId = record.get("datasetId");
      const servedFrom = record.get("servedFrom");
      if (typeof datasetId !== "string") {
        return { datasetId: "", route: null };
      }
      return {
        datasetId,
        route:
          typeof servedFrom === "string"
            ? SHARED_ROUTES.get(servedFrom) ?? null
            : null,
      };
    }
    return null;
  } finally {
    await session.close();
  }
}

/**
 * The dataset a pull of a registered asset is limited to, or null for any
 * other request. Only the pull's authorisation sets it (routes/dataspace.ts):
 * res.locals is the server's own, no header a caller sends reaches it.
 */
export function datasetScope(res: Response): string | null {
  const scope = res.locals.datasetScope;
  return typeof scope === "string" ? scope : null;
}
