/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Session } from "neo4j-driver";
import { encodeProps } from "./codec.js";
import {
  APP_CONTRIBUTION,
  CLINICAL_LABELS,
  EXTRACT_FORMAT,
  OMOP_LABELS,
  isAppContribution,
  nodeKey,
  primaryLabel,
  type Extract,
  type ExtractNode,
  type ExtractRel,
} from "./extract.js";
import {
  SPES,
  selectHalf,
  type SpeDefinition,
  type SpeNumber,
} from "./spes.js";

// ---------------------------------------------------------------------------
// export: the hub graph to one SPE's extract (read only)
// ---------------------------------------------------------------------------
//
// The permit chooses the patients (ADR-121). It is the HDABApproval whose
// approvalId is SPE_PERMIT_ID; the datasets it covers are the ones it
// GRANTS_ACCESS_TO, the relationship the access body's permit route writes
// and the transfer gate reads; a dataset's patients are the ones FROM_DATASET
// it. A dataset goes to the SPE whose holder holds it: publishes it
// (PUBLISHED_BY) or offers a data product it describes (OFFERS, DESCRIBED_BY).
// A dataset both holders hold is split as ADR-069 split the hub: its patients
// in the hub's order, the first half to SPE-1, the second to SPE-2. A patient
// lands in one workspace at most (assignPatients). A permit that is missing,
// not approved, revoked or expired, or that gives this SPE no patient, is
// refused: no extract is made, so no key goes to Trustee.
//
// For each patient the SPE receives it takes
//   - the Patient,
//   - its clinical records one hop away (CLINICAL_LABELS),
//   - its OMOPPerson (MAPPED_TO) and the OMOP records one hop from that,
//   - the terminology concepts those records are CODED_BY (shared reference
//     data, not anybody's record),
//   - every relationship between two exported nodes.
// Never exported: a patient the Klarbefund app or a PID created or connected
// to (`sandbox`, `appAccount`, HAS_APP_CONNECTION) and any node the app
// contributed. Those hold a real person's data, which belongs on the hub that
// person chose and nowhere else. Labels travel as they are, so an Art. 71
// opt-out (the `OptedOut` label, ADR-062) reaches the workspace with the
// extract. The logic is scripts/seed-spe2.py's, which this replaces.

const BATCH = 500;

const PERMIT_SCOPE = `
OPTIONAL MATCH (permit:HDABApproval {approvalId: $permitId})
OPTIONAL MATCH (permit)-[:GRANTS_ACCESS_TO]->(ds:HealthDataset)
OPTIONAL MATCH (ds)-[:PUBLISHED_BY]->(pub:Participant)
OPTIONAL MATCH (offerer:Participant)-[:OFFERS]->(:DataProduct)-[:DESCRIBED_BY]-(ds)
WITH permit, ds,
     collect(DISTINCT pub.participantId) + collect(DISTINCT offerer.participantId) AS holders
WITH permit,
     collect(CASE WHEN ds IS NULL THEN null
                  ELSE {datasetId: coalesce(ds.datasetId, ds.id), holders: holders} END) AS datasets
RETURN permit IS NOT NULL                                     AS found,
       toUpper(coalesce(permit.status, ''))                   AS status,
       toString(permit.revokedAt)                             AS revokedAt,
       toString(coalesce(permit.validUntil, permit.expiresOn)) AS validUntil,
       datasets`;

const SELECT_PATIENTS = `
UNWIND $datasets AS datasetId
MATCH (ds:HealthDataset) WHERE coalesce(ds.datasetId, ds.id) = datasetId
MATCH (p:Patient)-[:FROM_DATASET]->(ds)
WHERE coalesce(p.sandbox, false) = false
  AND p.appAccount IS NULL
  AND NOT (p)-[:HAS_APP_CONNECTION]->()
RETURN DISTINCT elementId(p) AS id,
       coalesce(p.resourceId, p.id, elementId(p)) AS sortKey,
       datasetId`;

const NEIGHBOURS = `
UNWIND $ids AS id
MATCH (p) WHERE elementId(p) = id
MATCH (p)--(n)
WHERE any(l IN labels(n) WHERE l IN $labels)
  AND coalesce(n.contributedBy, '') <> $app
RETURN DISTINCT elementId(n) AS id`;

const OMOP_PERSONS = `
UNWIND $ids AS id
MATCH (p) WHERE elementId(p) = id
MATCH (p)-[:MAPPED_TO]->(op:OMOPPerson)
RETURN DISTINCT elementId(op) AS id`;

const CODED_BY = `
UNWIND $ids AS id
MATCH (n) WHERE elementId(n) = id
MATCH (n)-[:CODED_BY]->(c)
RETURN DISTINCT elementId(c) AS id`;

const READ_NODES = `
UNWIND $ids AS id
MATCH (n) WHERE elementId(n) = id
RETURN id, labels(n) AS labels, properties(n) AS props`;

const READ_RELATIONSHIPS = `
UNWIND $ids AS id
MATCH (a) WHERE elementId(a) = id
MATCH (a)-[r]->(b)
RETURN id AS start, type(r) AS type, properties(r) AS props, elementId(b) AS end`;

function* chunks<T>(items: T[], size = BATCH): Generator<T[]> {
  for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size);
}

async function collectIds(
  session: Session,
  query: string,
  ids: string[],
  params: Record<string, unknown> = {},
): Promise<string[]> {
  const found: string[] = [];
  for (const chunk of chunks(ids)) {
    const res = await session.run(query, { ids: chunk, ...params });
    for (const r of res.records) found.push(String(r.get("id")));
  }
  return found;
}

const unique = (xs: string[]) => [...new Set(xs)];

export interface PermitScope {
  found: boolean;
  status: string;
  revokedAt: string | null;
  validUntil: string | null;
  datasets: { datasetId: string; holders: string[] }[];
}

/** Who holds a dataset among the two SPE holders. */
export type DatasetShare = SpeNumber | "both" | "neither";

/**
 * The datasets a permit covers, or why it covers none. A permit counts when
 * it is APPROVED, not revoked and not past its validUntil (or expiresOn).
 */
export function permitDatasets(
  permitId: string,
  scope: PermitScope,
  now: Date,
): { datasetId: string; share: DatasetShare }[] {
  const refuse = (why: string): never => {
    throw new Error(`permit ${permitId} ${why}; nothing is released`);
  };
  if (!scope.found) refuse("is not on the hub");
  if (scope.status !== "APPROVED")
    refuse(`is ${scope.status || "without a status"}, not APPROVED`);
  if (scope.revokedAt) refuse(`was revoked at ${scope.revokedAt}`);
  if (scope.validUntil) {
    // A date alone (expiresOn) holds to the end of that day.
    const end = /^\d{4}-\d{2}-\d{2}$/.test(scope.validUntil)
      ? `${scope.validUntil}T23:59:59.999Z`
      : scope.validUntil.replace(/\[.*\]$/, "");
    const until = Date.parse(end);
    if (Number.isNaN(until))
      refuse(`has a validity end the loader cannot read (${scope.validUntil})`);
    if (until < now.getTime()) refuse(`expired at ${scope.validUntil}`);
  }
  if (scope.datasets.length === 0)
    refuse("grants access to no dataset (GRANTS_ACCESS_TO)");
  return scope.datasets.map(({ datasetId, holders }) => {
    const held = ([1, 2] as const).filter((n) =>
      holders.includes(SPES[n].holderDid),
    );
    const share: DatasetShare =
      held.length === 2 ? "both" : held.length === 1 ? held[0] : "neither";
    return { datasetId, share };
  });
}

export interface PatientRow {
  id: string;
  sortKey: string;
  datasetId: string;
}

export interface Assignment {
  /** Each SPE's patients (element ids), in the hub's order. */
  spe: Record<SpeNumber, string[]>;
  /** Eligible patients of the permit's datasets. */
  eligible: number;
  /** Patients each holder holds alone in a dataset: released to neither. */
  withheld: number;
}

const byKey = (a: PatientRow, b: PatientRow) =>
  a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0;

/**
 * Shares the permit's patients out between the two SPEs, the same way in
 * both runs, so no patient lands in two workspaces. A patient that one
 * holder's own dataset reaches goes to that holder's SPE. A patient that only
 * datasets both holders hold reach is split: those patients in the hub's
 * order, the first half (floor) to SPE-1, the rest to SPE-2 (selectHalf). A
 * patient that each holder's own dataset reaches goes to neither, since the
 * extract takes a patient's whole record and would give one holder the
 * other's. A dataset neither SPE's holder holds releases nothing.
 */
export function assignPatients(
  rows: readonly PatientRow[],
  shares: readonly { datasetId: string; share: DatasetShare }[],
): Assignment {
  const shareOf = new Map(shares.map((d) => [d.datasetId, d.share]));
  const patients = new Map<
    string,
    { row: PatientRow; own: Set<SpeNumber>; shared: boolean }
  >();
  for (const row of rows) {
    const p = patients.get(row.id) ?? {
      row,
      own: new Set<SpeNumber>(),
      shared: false,
    };
    const share = shareOf.get(row.datasetId) ?? "neither";
    if (share === "both") p.shared = true;
    else if (share !== "neither") p.own.add(share);
    patients.set(row.id, p);
  }
  const spe: Record<SpeNumber, PatientRow[]> = { 1: [], 2: [] };
  const split: PatientRow[] = [];
  let withheld = 0;
  for (const p of patients.values()) {
    if (p.own.size === 2) withheld += 1;
    else if (p.own.size === 1) spe[[...p.own][0]].push(p.row);
    else if (p.shared) split.push(p.row);
  }
  split.sort(byKey);
  spe[1].push(...selectHalf(split, "first"));
  spe[2].push(...selectHalf(split, "second"));
  return {
    spe: {
      1: spe[1].sort(byKey).map((r) => r.id),
      2: spe[2].sort(byKey).map((r) => r.id),
    },
    eligible: patients.size,
    withheld,
  };
}

function scopeFrom(
  record: { get(key: string): unknown } | undefined,
): PermitScope {
  if (!record)
    return {
      found: false,
      status: "",
      revokedAt: null,
      validUntil: null,
      datasets: [],
    };
  const datasets = (
    (record.get("datasets") as
      | { datasetId: unknown; holders: unknown[] }[]
      | null) ?? []
  )
    .filter((d) => d && d.datasetId != null)
    .map((d) => ({
      datasetId: String(d.datasetId),
      holders: [...new Set((d.holders ?? []).map(String))],
    }));
  const text = (v: unknown) => (v == null ? null : String(v));
  return {
    found: record.get("found") === true,
    status: String(record.get("status") ?? ""),
    revokedAt: text(record.get("revokedAt")),
    validUntil: text(record.get("validUntil")),
    datasets,
  };
}

export async function exportExtract(
  session: Session,
  spe: SpeDefinition,
  meta: { permitId: string; policyHash: string | null; now?: Date },
): Promise<Extract> {
  const now = meta.now ?? new Date();
  const scope = scopeFrom(
    (await session.run(PERMIT_SCOPE, { permitId: meta.permitId })).records[0],
  );
  const shares = permitDatasets(meta.permitId, scope, now);
  const held = shares
    .filter((d) => d.share === spe.n || d.share === "both")
    .map((d) => d.datasetId)
    .sort();
  if (held.length === 0) {
    throw new Error(
      `permit ${meta.permitId} covers no dataset ${spe.holder} holds (${shares
        .map((d) => d.datasetId)
        .join(", ")}); nothing is released to ${spe.id}`,
    );
  }
  const rows = (
    await session.run(SELECT_PATIENTS, {
      datasets: shares.map((d) => d.datasetId),
    })
  ).records.map((r) => ({
    id: String(r.get("id")),
    sortKey: String(r.get("sortKey")),
    datasetId: String(r.get("datasetId")),
  }));
  const assignment = assignPatients(rows, shares);
  const patients = assignment.spe[spe.n];
  if (patients.length === 0) {
    throw new Error(
      `permit ${meta.permitId} gives ${spe.id} no patient: ${held.join(
        ", ",
      )} hold ${assignment.eligible} eligible patients, ${
        assignment.withheld
      } withheld; nothing is released`,
    );
  }
  const clinical = await collectIds(session, NEIGHBOURS, patients, {
    labels: [...CLINICAL_LABELS],
    app: APP_CONTRIBUTION,
  });
  const persons = await collectIds(session, OMOP_PERSONS, patients);
  const omop = await collectIds(session, NEIGHBOURS, persons, {
    labels: [...OMOP_LABELS],
    app: APP_CONTRIBUTION,
  });
  const records = unique([...clinical, ...omop]);
  const concepts = await collectIds(session, CODED_BY, records);
  const ids = unique([...patients, ...persons, ...records, ...concepts]);

  const byElement = new Map<string, ExtractNode>();
  for (const chunk of chunks(ids)) {
    const res = await session.run(READ_NODES, { ids: chunk });
    for (const r of res.records) {
      const props = r.get("props") as Record<string, unknown>;
      if (isAppContribution(props)) continue;
      const labels = r.get("labels") as string[];
      const id = String(r.get("id"));
      byElement.set(id, {
        k: "node",
        primary: primaryLabel(labels),
        key: nodeKey(id, props),
        labels: [...labels].sort(),
        props: encodeProps(props),
      });
    }
  }

  const rels: ExtractRel[] = [];
  for (const chunk of chunks([...byElement.keys()])) {
    const res = await session.run(READ_RELATIONSHIPS, { ids: chunk });
    for (const r of res.records) {
      const s = byElement.get(String(r.get("start")));
      const e = byElement.get(String(r.get("end")));
      if (!s || !e) continue;
      rels.push({
        k: "rel",
        type: String(r.get("type")),
        s: { primary: s.primary, key: s.key },
        e: { primary: e.primary, key: e.key },
        props: encodeProps(r.get("props") as Record<string, unknown>),
      });
    }
  }

  const nodes = [...byElement.values()];
  return {
    header: {
      k: "header",
      format: EXTRACT_FORMAT,
      speId: spe.id,
      holder: spe.holder,
      permitId: meta.permitId,
      policyHash: meta.policyHash,
      createdAt: now.toISOString(),
      eligible: assignment.eligible,
      datasets: held,
      withheld: assignment.withheld,
      patients: nodes.filter((n) => n.primary === "Patient").length,
      nodes: nodes.length,
      relationships: rels.length,
    },
    nodes,
    rels,
  };
}

/**
 * Records on the permit what the access body bound its key to: the policy
 * hash and the Trustee resource (ADR-068 decision 2). An existing permit
 * keeps every other field; a missing one is created as the demo's SPE permit.
 * One permit can cover both workspaces, each with its own hash (on ACI, each
 * group's ccePolicy): `policyHash` is the last one recorded,
 * `policyHashBySpe` keeps each as "SPE-<n>=sha256:..." (#833).
 */
export async function recordPermit(
  session: Session,
  p: {
    permitId: string;
    policyHash: string;
    speId: string;
    keyPath: string;
    holder: string;
  },
): Promise<void> {
  await session.run(
    `MERGE (a:HDABApproval {approvalId: $permitId})
       ON CREATE SET a.status = 'APPROVED',
                     a.name = 'Data permit for the SPE workspaces (PharmaCo Research AG)',
                     a.permittedPurpose = 'Scientific research (EHDS Art. 53(1)(e))',
                     a.ehdsArticle = 'Art. 68',
                     a.hdabOfficer = 'MedReg DE',
                     a.approvedAt = datetime(),
                     a.createdBy = 'spe-loader'
       ON MATCH SET a.policyHashRecordedBy = 'spe-loader'
     SET a.policyHash = $policyHash,
         a.policyHashRecordedAt = datetime(),
         a.policyCheckedByHardware = false,
         a.trusteeResources = [r IN coalesce(a.trusteeResources, []) WHERE r <> $keyPath] + $keyPath,
         a.speWorkspaces = [s IN coalesce(a.speWorkspaces, []) WHERE s <> $speId] + $speId,
         a.policyHashBySpe = [h IN coalesce(a.policyHashBySpe, []) WHERE NOT h STARTS WITH ($speId + '=')]
                             + ($speId + '=' + $policyHash)`,
    p,
  );
}
