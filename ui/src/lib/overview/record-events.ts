/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The writes to and reads of one person's record on the hub's audit trail,
 * for the person to see (EHDS Art. 9, #1386 A5).
 *
 * The neo4j-proxy keeps them on the hash-chained "record" chain (ADR-045,
 * services/neo4j-proxy/src/record-audit.ts): a document imported into the
 * record, a write an openEHR system logged at the holder, and the hub's own
 * read there. The transfer log knows none of the three.
 */
export interface RecordEvent {
  event: "document-import" | "cdr-commit" | "cdr-read";
  /** When it happened: at the holder for a copied write, else when recorded */
  at: string;
  outcome: "success" | "refused" | "failure";
  /** FHIR AuditEvent.action: C, R, U, D or E */
  action: string;
  actorId: string;
  actorRole: string;
  /** The openEHR system, for the two events that come from one */
  system: string | null;
  /** The openEHR template, or the LOINC code of an imported document */
  documentType: string | null;
}

const EVENTS = ["document-import", "cdr-commit", "cdr-read"] as const;
const OUTCOME: Record<string, RecordEvent["outcome"]> = {
  "0": "success",
  "4": "refused",
};

/**
 * One person's events since a date. The chain keeps the person only inside
 * the FHIR resource, so the query looks for the person's identifier as the
 * canonical JSON writes it, closing quote included: `P1` never finds `P10`.
 * No upper bound here: a write is copied after it happened, so `at` decides.
 */
export const RECORD_EVENTS_CYPHER = `MATCH (p:Patient)
  WHERE coalesce(p.id, p.resourceId, elementId(p)) = $patientId
  WITH [id IN [p.id, p.resourceId] WHERE id IS NOT NULL |
        '"system":"https://ehds.mabu.red/fhir/sid/patient-record","value":"' + id + '"}'] AS marks
  MATCH (e:AuditEvent {chain: 'record'})
  WHERE e.recorded >= datetime($since)
    AND any(mark IN marks WHERE e.resource CONTAINS mark)
  RETURN e.resource AS resource
  ORDER BY e.seq DESC
  LIMIT 2000`;

interface AuditResource {
  subtype?: { code?: string }[];
  action?: string;
  recorded?: string;
  outcome?: string;
  period?: { start?: string };
  agent?: {
    who?: { identifier?: { value?: string }; display?: string };
    role?: { text?: string }[];
  }[];
  entity?: { detail?: { type?: string; valueString?: string }[] }[];
}

/** One stored AuditEvent as the overview needs it; null when it is not one. */
export function toRecordEvent(resource: string): RecordEvent | null {
  let r: AuditResource;
  try {
    r = JSON.parse(resource) as AuditResource;
  } catch {
    return null;
  }
  const event = EVENTS.find((e) => r.subtype?.some((s) => s.code === e));
  const happened = Date.parse(r.period?.start ?? r.recorded ?? "");
  if (!event || Number.isNaN(happened)) return null;
  const [actor, custodian] = r.agent ?? [];
  return {
    event,
    // The CDR writes its own zone; the months are counted in UTC.
    at: new Date(happened).toISOString(),
    outcome: OUTCOME[r.outcome ?? ""] ?? "failure",
    action: r.action ?? "E",
    actorId: actor?.who?.identifier?.value ?? "unknown",
    actorRole: actor?.role?.[0]?.text ?? "",
    system:
      event === "document-import" ? null : custodian?.who?.display ?? null,
    documentType:
      r.entity
        ?.flatMap((e) => e.detail ?? [])
        .find((d) => d.type === "documentType")?.valueString ?? null,
  };
}
