/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { randomUUID } from "node:crypto";
import { appendAuditEvent, type ChainedEvent } from "./audit-chain.js";

// ---------------------------------------------------------------------------
// Primary-use record audit (ADR-045 plane 2, #1173)
// ---------------------------------------------------------------------------
//
// Writes to a person's own record leave a FHIR R4 AuditEvent on their own
// hash chain, "record", next to "query", "dsp" and "spe". The first event is
// the import of a FHIR document into the record (EHDS Art. 15(4)): who
// imported it (the person, or the holder treating them), into which record,
// which document, and whether it was taken or refused.
//
// No health data and no name reaches the record: the patient is the hub's
// record id, the document its Bundle.identifier.
//
// Two more events come from an openEHR CDR (#1386 A5, Art. 9):
//   - cdr-commit: a write the CDR recorded in its own audit (the
//     AUDIT_DETAILS of a composition version: who committed, when, and
//     whether it created, changed or deleted it). The hub copies it, so the
//     person's chain shows who wrote to their record at the holder. Keyed on
//     the version uid, so copying again appends nothing.
//   - cdr-read: the hub's own read of a composition from the CDR (path 1).
//     The CDR records no reads (EHRbase 2.40.0), so the hub records its own.
// The document is the composition's version uid, its type the template id.

export const RECORD_CHAIN = "record";
const PROXY = "mvhd-neo4j-proxy";
const CODES = "https://ehds.mabu.red/fhir/CodeSystem/record-audit-event";
const PATIENT_RECORD_SYSTEM = "https://ehds.mabu.red/fhir/sid/patient-record";

export const RECORD_EVENTS = [
  "document-import",
  "cdr-commit",
  "cdr-read",
] as const;
export type RecordEvent = (typeof RECORD_EVENTS)[number];

export interface RecordAuditInput {
  event: RecordEvent;
  outcome: "success" | "failure" | "refused";
  /** The hub's record id, `P1` or `patient-2000`. */
  patientId: string;
  /** Who acted: a participant DID, or the patient's login. */
  actorId: string;
  /** PATIENT, DATA_HOLDER, EDC_ADMIN, or SYSTEM for a hub process */
  actorRole: string;
  /** Bundle.identifier as `system|value` */
  documentId?: string;
  /** LOINC code of the document type (Composition.type) */
  documentType?: string;
  reason?: string;
  /** cdr-commit, cdr-read: when it happened (AuditEvent.period) */
  occurred?: string;
  /** cdr-commit: the openEHR audit change type code, 249 creation */
  changeType?: string;
  /** cdr-commit, cdr-read: the CDR's system id */
  sourceSystem?: string;
}

/**
 * openEHR audit change types (openEHR terminology, group "audit change
 * type") as FHIR AuditEvent actions and RESTful interactions.
 */
const CHANGE: Record<string, { action: string; interaction?: string }> = {
  "249": { action: "C", interaction: "create" },
  "250": { action: "U", interaction: "update" },
  "251": { action: "U", interaction: "update" },
  "523": { action: "D", interaction: "delete" },
};

function actionOf(input: RecordAuditInput): {
  action: string;
  interaction?: string;
} {
  if (input.event === "cdr-read") return { action: "R", interaction: "read" };
  if (input.event === "cdr-commit")
    return CHANGE[input.changeType ?? ""] ?? { action: "E" };
  return { action: "C", interaction: "create" };
}

const OUTCOME = { success: "0", failure: "8", refused: "4" } as const;

/** FHIR R4 AuditEvent for one write to a person's record. */
export function buildRecordAuditEvent(
  input: RecordAuditInput,
  meta: { id: string; recorded: string },
): Record<string, unknown> {
  const entities: Record<string, unknown>[] = [
    {
      what: {
        identifier: { system: PATIENT_RECORD_SYSTEM, value: input.patientId },
      },
      type: {
        system: "http://terminology.hl7.org/CodeSystem/audit-entity-type",
        code: "1",
        display: "Person",
      },
      role: {
        system: "http://terminology.hl7.org/CodeSystem/object-role",
        code: "1",
        display: "Patient",
      },
    },
  ];
  if (input.documentId) {
    const [system, ...rest] = input.documentId.split("|");
    entities.push({
      what: {
        identifier: rest.length
          ? { system, value: rest.join("|") }
          : { value: input.documentId },
      },
      type: {
        system: "http://terminology.hl7.org/CodeSystem/audit-entity-type",
        code: "2",
        display: "System Object",
      },
      role: {
        system: "http://terminology.hl7.org/CodeSystem/object-role",
        code: "3",
        display: "Report",
      },
      ...(input.documentType
        ? {
            detail: [{ type: "documentType", valueString: input.documentType }],
          }
        : {}),
    });
  }
  const { action, interaction } = actionOf(input);
  const fromCdr = input.event !== "document-import";
  const observer =
    input.event === "cdr-commit" && input.sourceSystem
      ? input.sourceSystem
      : PROXY;
  return {
    resourceType: "AuditEvent",
    id: meta.id,
    type: {
      system: "http://terminology.hl7.org/CodeSystem/audit-event-type",
      code: "rest",
      display: "RESTful Operation",
    },
    subtype: [
      ...(interaction
        ? [
            {
              system: "http://hl7.org/fhir/restful-interaction",
              code: interaction,
              display: interaction,
            },
          ]
        : []),
      { system: CODES, code: input.event, display: input.event },
    ],
    action,
    ...(input.occurred
      ? { period: { start: input.occurred, end: input.occurred } }
      : {}),
    recorded: meta.recorded,
    outcome: OUTCOME[input.outcome],
    ...(input.reason ? { outcomeDesc: input.reason.slice(0, 500) } : {}),
    agent: [
      {
        who: { identifier: { value: input.actorId } },
        requestor: true,
        role: [{ text: input.actorRole }],
      },
      {
        who: {
          display: fromCdr && input.sourceSystem ? input.sourceSystem : PROXY,
        },
        requestor: false,
      },
    ],
    source: {
      observer: { display: observer },
      type: [
        {
          system: "http://terminology.hl7.org/CodeSystem/security-source-type",
          code: "4",
          display: "Application Server",
        },
      ],
    },
    entity: entities,
  };
}

/** Appends one record write to the record chain; rejects if not committed. */
export async function appendRecordAudit(
  input: RecordAuditInput,
): Promise<ChainedEvent> {
  const resource = buildRecordAuditEvent(input, {
    id: randomUUID(),
    recorded: new Date().toISOString(),
  });
  return appendAuditEvent(RECORD_CHAIN, resource, {
    participantId: input.actorId,
    outcome: input.outcome,
    ...(dedupeKey(input) ? { dedupeKey: dedupeKey(input) } : {}),
  });
}

/**
 * A copied CDR commit is the same event however often it is copied: its
 * version uid. A read is the same event only at the same time.
 */
export function dedupeKey(input: RecordAuditInput): string | undefined {
  if (input.event === "cdr-commit" && input.documentId)
    return `cdr-commit:${input.documentId}`;
  if (input.event === "cdr-read" && input.documentId && input.occurred)
    return `cdr-read:${input.documentId}:${input.occurred}`;
  return undefined;
}

const OUTCOMES = new Set(["success", "failure", "refused"]);
const ROLES = new Set(["PATIENT", "DATA_HOLDER", "EDC_ADMIN", "SYSTEM"]);
const INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const text = (v: unknown, max: number) =>
  typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined;

/** A request body as an audit input, or null when it is not one. */
export function recordAuditInput(
  body: Record<string, unknown>,
): RecordAuditInput | null {
  const patientId = text(body.patientId, 200);
  const actorId = text(body.actorId, 300);
  if (
    !RECORD_EVENTS.includes(body.event as RecordEvent) ||
    !OUTCOMES.has(String(body.outcome)) ||
    !ROLES.has(String(body.actorRole)) ||
    !patientId ||
    !actorId
  ) {
    return null;
  }
  const documentId = text(body.documentId, 500);
  const documentType = text(body.documentType, 100);
  const reason = text(body.reason, 2000);
  const occurred = text(body.occurred, 40);
  const changeType = text(body.changeType, 4);
  const sourceSystem = text(body.sourceSystem, 200);
  const fromCdr = body.event === "cdr-commit" || body.event === "cdr-read";
  if (
    (occurred && !INSTANT.test(occurred)) ||
    (changeType && !/^\d+$/.test(changeType)) ||
    (fromCdr && (!documentId || !occurred)) ||
    (body.event === "cdr-commit" && !changeType)
  ) {
    return null;
  }
  return {
    event: body.event as RecordEvent,
    outcome: body.outcome as RecordAuditInput["outcome"],
    patientId,
    actorId,
    actorRole: String(body.actorRole),
    ...(documentId ? { documentId } : {}),
    ...(documentType ? { documentType } : {}),
    ...(reason ? { reason } : {}),
    ...(occurred ? { occurred } : {}),
    ...(changeType ? { changeType } : {}),
    ...(sourceSystem ? { sourceSystem } : {}),
  };
}
