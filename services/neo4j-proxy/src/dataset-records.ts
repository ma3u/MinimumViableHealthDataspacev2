/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import type { DataspaceGrant } from "./dataspace-token.js";
import { publishedBy } from "./programme-answers.js";

// ---------------------------------------------------------------------------
// The openEHR records AlphaKlinik Berlin offers over DSP (#1386 A7, ADR-128)
// ---------------------------------------------------------------------------

/**
 * The asset has the id of the dataset it is, so the permit (which names the
 * dataset), the agreement and the token all name the same thing.
 */
export const OPENEHR_DATASET = "dataset:alphaklinik-openehr-cdr";

/** The permits in force that grant this dataset, with who holds each. */
export const PERMITS_CYPHER = `MATCH (consumer:Participant)-[:SUBMITTED]->(app:AccessApplication)<-[:APPROVES]-(permit:HDABApproval)-[:GRANTS_ACCESS_TO]->(ds:HealthDataset {datasetId: $datasetId})
   WHERE toUpper(coalesce(permit.status, '')) = 'APPROVED'
     AND (permit.validUntil IS NULL OR datetime(toString(permit.validUntil)) >= datetime())
   RETURN coalesce(consumer.participantId, consumer.id) AS consumerDid,
          permit.approvalId AS permitId,
          coalesce(permit.permittedPurpose, app.requestedPurpose) AS purpose
   ORDER BY permit.validUntil DESC`;

/**
 * The dataset's patients, each with the records an openEHR import wrote or
 * confirmed. A patient's records from elsewhere are not part of this dataset
 * and stay out (EHDS Art. 66(1), data minimisation).
 */
export const RECORDS_CYPHER = `MATCH (p:Patient)-[:FROM_DATASET]->(:HealthDataset {datasetId: $datasetId})
   WITH DISTINCT p
   OPTIONAL MATCH (:Provenance {activity: 'openehr-import'})-[:TARGET]->(n)
     WHERE (p)-[:HAS_CONDITION|HAS_OBSERVATION|HAS_PROCEDURE]->(n)
        OR (p)-[:HAS_ENCOUNTER]->(:Encounter)-[:HAS_CONDITION|HAS_OBSERVATION|HAS_PROCEDURE]->(n)
   RETURN p, collect(DISTINCT n) AS records
   ORDER BY coalesce(p.fhirId, p.id, p.resourceId)`;

/** What an openEHR import writes, by node label. */
export const RECORD_TYPES = ["Condition", "Observation", "Procedure"] as const;

export interface PermitInForce {
  permitId: string;
  purpose?: string;
}

/** The permit the token's consumer holds for the dataset, if any. */
export function permitFor(
  grant: DataspaceGrant,
  rows: ReadonlyArray<{ get: (key: string) => unknown }>,
): PermitInForce | undefined {
  const row = rows.find((r) =>
    publishedBy(
      grant.consumer,
      grant.provider,
      r.get("consumerDid") as string | null,
    ),
  );
  if (!row) return undefined;
  const purpose = row.get("purpose");
  return {
    permitId: String(row.get("permitId")),
    purpose: typeof purpose === "string" ? purpose : undefined,
  };
}
