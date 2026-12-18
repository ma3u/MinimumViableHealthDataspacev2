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
import { runQuery } from "@/lib/neo4j";
import { edcClient } from "@/lib/edc";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { applicationClock, applicationCompleteness } from "@/lib/permits";
import { APPLICATION_FIELDS, type InboxRow } from "@/lib/applications";

export const dynamic = "force-dynamic";

/**
 * Approved fictional participants — DID slug → display info.
 * Used as fallback when no Participant nodes exist in Neo4j.
 */
const SLUG_DISPLAY: Record<string, { name: string; type: string }> = {
  "alpha-klinik": { name: "AlphaKlinik Berlin", type: "DATA_HOLDER" },
  pharmaco: { name: "PharmaCo Research AG", type: "DATA_USER" },
  medreg: { name: "MedReg DE", type: "HDAB" },
  lmc: { name: "Limburg Medical Centre", type: "DATA_HOLDER" },
  irs: { name: "Institut de Recherche Santé", type: "HDAB" },
};

function didSlug(did: string): string {
  return decodeURIComponent(did).split(":").pop()?.toLowerCase() ?? "";
}

export async function GET(req: Request) {
  const auth = await requireAuth();
  if (isAuthError(auth)) return auth;

  const { searchParams } = new URL(req.url);
  const consumerId = searchParams.get("consumerId");
  const datasetId = searchParams.get("datasetId");

  // List mode: return participants, datasets, and the full compliance matrix
  if (!consumerId || !datasetId) {
    const [consumers, datasets, matrixRows] = await Promise.all([
      // Show ALL participants (not just those with access applications)
      runQuery<{ id: string; name: string; type: string }>(
        `MATCH (p:Participant)
         WHERE p.name IS NOT NULL AND p.name <> ''
         RETURN DISTINCT
                coalesce(p.participantId, p.id) AS id,
                p.name                          AS name,
                p.participantType               AS type
         ORDER BY p.name`,
      ),
      // Show ALL datasets (not just those with HDAB approvals)
      runQuery<{ id: string; title: string }>(
        `MATCH (ds:HealthDataset)
         WHERE ds.title IS NOT NULL OR ds.name IS NOT NULL
         RETURN DISTINCT
                coalesce(ds.id, ds.datasetId)   AS id,
                coalesce(ds.title, ds.name)     AS title
         ORDER BY title`,
      ),
      // Compliance matrix: for every participant, check what chain elements exist
      runQuery<
        {
          consumerId: string;
          consumerName: string;
          consumerType: string;
          hasApplication: boolean;
          applicationStatus: string | null;
          hasApproval: boolean;
          approvalStatus: string | null;
          datasetId: string | null;
          datasetTitle: string | null;
          hasContract: boolean;
          ehdsArticle: string | null;
          applicationId: string | null;
          applicationName: string | null;
          submittedAt: string | null;
          requestedPurpose: string | null;
          requestedDatasetId: string | null;
          requestedDatasetTitle: string | null;
          justification: string | null;
          ethicsCommitteeRef: string | null;
          approvalId: string | null;
          decidedAt: string | null;
          validUntil: string | null;
          decisionJustification: string | null;
          revokedAt: string | null;
          revocationReason: string | null;
          statisticalAlternativeOffered: boolean | null;
        } & Partial<InboxRow>
      >(
        // One row per application, plus one for a participant without any, so
        // the access body's inbox shows every case it has to decide (Art. 57(1)(e)).
        `MATCH (p:Participant)
         WHERE p.name IS NOT NULL AND p.name <> ''
         WITH DISTINCT p
         OPTIONAL MATCH (p)-[:SUBMITTED]->(app:AccessApplication)
         OPTIONAL MATCH (approval:HDABApproval)-[:APPROVES]->(app)
         OPTIONAL MATCH (approval)-[:GRANTS_ACCESS_TO]->(ds:HealthDataset)
         OPTIONAL MATCH (requested:HealthDataset)
           WHERE coalesce(requested.datasetId, requested.id) = app.datasetId
         OPTIONAL MATCH (contract:Contract)-[:GOVERNS]->(dp:DataProduct)-[:DESCRIBED_BY]->(ds)
         RETURN coalesce(p.participantId, p.id) AS consumerId,
                p.name                          AS consumerName,
                p.participantType               AS consumerType,
                app IS NOT NULL                 AS hasApplication,
                app.status                      AS applicationStatus,
                approval IS NOT NULL            AS hasApproval,
                approval.status                 AS approvalStatus,
                coalesce(ds.id, ds.datasetId)   AS datasetId,
                coalesce(ds.title, ds.name)     AS datasetTitle,
                contract IS NOT NULL            AS hasContract,
                approval.ehdsArticle            AS ehdsArticle,
                app.applicationId               AS applicationId,
                app.name                        AS applicationName,
                toString(app.submittedAt)       AS submittedAt,
                app.requestedPurpose            AS requestedPurpose,
                app.datasetId                   AS requestedDatasetId,
                coalesce(requested.title, requested.name) AS requestedDatasetTitle,
                app.justification               AS justification,
                app.ethicsCommitteeRef          AS ethicsCommitteeRef,
                approval.approvalId             AS approvalId,
                toString(coalesce(approval.decidedAt, approval.approvedAt)) AS decidedAt,
                toString(approval.validUntil)   AS validUntil,
                approval.justification          AS decisionJustification,
                toString(approval.revokedAt)    AS revokedAt,
                approval.revocationReason       AS revocationReason,
                approval.statisticalAlternativeOffered AS statisticalAlternativeOffered,
                app.processingPeriodMonths      AS processingPeriodMonths,
                ${APPLICATION_FIELDS}
         ORDER BY p.name, app.submittedAt`,
      ),
    ]);

    // The Art. 68(4) clock: three months from a complete application to a
    // decision, stopped by an incompleteness notice, extended once at most;
    // and which of the eleven Art. 67(2) items the application carries.
    const now = Date.now();
    const matrix = (matrixRows ?? []).map((row) => {
      const undecided =
        row.hasApplication &&
        !row.hasApproval &&
        !["APPROVED", "REJECTED", "REVOKED"].includes(
          (row.applicationStatus ?? "").toUpperCase(),
        );
      return {
        ...row,
        ...applicationClock(row, undecided, now),
        completeness: row.hasApplication
          ? applicationCompleteness({
              ...row,
              requestedPurpose: row.requestedPurpose,
            })
          : null,
      };
    });

    // If Neo4j has no consumers, fall back to EDC-V activated participants
    let finalConsumers = consumers;
    if (consumers.length === 0) {
      try {
        const participants =
          await edcClient.management<
            { "@id": string; identity?: string; state?: string }[]
          >("/v5/participants");
        const active = (Array.isArray(participants) ? participants : []).filter(
          (p) => (p.state ?? "ACTIVATED") === "ACTIVATED",
        );
        finalConsumers = active.map((p) => {
          const did = p.identity ?? p["@id"];
          const slug = didSlug(did);
          const info = SLUG_DISPLAY[slug];
          return {
            id: p["@id"],
            name: info?.name ?? slug ?? p["@id"].slice(0, 12),
            type: info?.type ?? "PARTICIPANT",
          };
        });
      } catch {
        // EDC-V also unavailable — keep empty
      }
    }

    // If Neo4j has no datasets, provide discoverable HealthDatasets
    let finalDatasets = datasets;
    if (datasets.length === 0) {
      const graphDatasets = await runQuery<{ id: string; title: string }>(
        `MATCH (ds:HealthDataset)
         RETURN coalesce(ds.id, ds.datasetId) AS id,
                coalesce(ds.title, ds.name)   AS title
         ORDER BY ds.title`,
      );
      if (graphDatasets && graphDatasets.length > 0) {
        finalDatasets = graphDatasets;
      }
    }

    return NextResponse.json({
      consumers: finalConsumers,
      datasets: finalDatasets,
      matrix,
    });
  }

  // Check mode: walk the EHDS approval chain for the given consumer + dataset
  const rows = await runQuery<{
    consumer: string;
    applicationId: string;
    applicationStatus: string;
    approvalId: string;
    approvalStatus: string;
    ehdsArticle: string;
    dataset: string;
    contract: string;
  }>(
    `MATCH (consumer:Participant)
     WHERE coalesce(consumer.participantId, consumer.id) = $consumerId
     MATCH (consumer)-[:SUBMITTED]->(app:AccessApplication)
     MATCH (approval:HDABApproval)-[:APPROVES]->(app)
     MATCH (approval)-[:GRANTS_ACCESS_TO]->(dataset:HealthDataset)
     WHERE coalesce(dataset.id, dataset.datasetId) = $datasetId
     OPTIONAL MATCH (contract:Contract)-[:GOVERNS]->(dp:DataProduct)-[:DESCRIBED_BY]->(dataset)
     RETURN coalesce(consumer.participantId, consumer.id)  AS consumer,
            app.applicationId                              AS applicationId,
            app.status                                     AS applicationStatus,
            approval.approvalId                            AS approvalId,
            approval.status                                AS approvalStatus,
            approval.ehdsArticle                           AS ehdsArticle,
            coalesce(dataset.id, dataset.datasetId)        AS dataset,
            contract.contractId                            AS contract`,
    { consumerId, datasetId },
  );

  return NextResponse.json({ compliant: rows.length > 0, chain: rows });
}
