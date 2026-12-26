/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHmac } from "node:crypto";

// ---------------------------------------------------------------------------
// FHIR data as secondary use sees it (#475, ADR-095)
// ---------------------------------------------------------------------------
//
// A pull is pseudonymised by the hub's UI before a data user sees it
// (ui/src/lib/transfer-data.ts, pseudonymiseFhir). A push does not pass
// through the UI: the provider's data plane reads /dataspace/push-source and
// delivers into an SPE, which is secondary use whoever the consumer is. So
// the holder's side, this proxy, pseudonymises what push-source answers.
// This is a port of the UI's functions, kept the same on purpose:
// patientPseudonym, recordPseudonym and birthYear from
// ui/src/lib/patient-identity.ts, pseudonymiseFhir from
// ui/src/lib/transfer-data.ts. __tests__/fixtures/pseudonym-vectors.json holds
// the two together: both suites run it.
//
// The key must equal the UI's (its PATIENT_PSEUDONYM_KEY, or the
// NEXTAUTH_SECRET it falls back to): the pseudonym is an HMAC of the record
// id, and only the same key gives the same record the same pseudonym on a
// pull through the UI and on a push, so a researcher can join the two.

/** The UI's own fallback outside production, so local pulls and pushes agree. */
const LOCAL_KEY = "local-development-only";

/**
 * The pseudonym key, or null when this proxy must not pseudonymise at all:
 * in production without PATIENT_PSEUDONYM_KEY the caller answers 503 rather
 * than serve identity or pseudonyms nobody else can reproduce. Read per call.
 */
export function pseudonymKey(): string | null {
  const key = process.env.PATIENT_PSEUDONYM_KEY;
  if (key) return key;
  return process.env.NODE_ENV === "production" ? null : LOCAL_KEY;
}

function requireKey(): string {
  const key = pseudonymKey();
  if (!key) throw new Error("no pseudonym key configured");
  return key;
}

/**
 * A stable label for one patient, the same every time for the same record,
 * and the same as the UI gives it.
 */
export function patientPseudonym(recordKey: string): string {
  const tag = createHmac("sha256", requireKey())
    .update(`patient-display:${recordKey}`)
    .digest("hex")
    .slice(0, 8);
  return `Patient ${tag}`;
}

const RECORD_TAG = /^r-[0-9a-f]{16}$/;

/**
 * A stable label for one record, and the same as the UI gives it. The hub's
 * seeds put the patient's id into the record's (cond-p1-38341003), so a record
 * id is as telling as the patient's.
 */
export function recordPseudonym(recordId: string): string {
  if (RECORD_TAG.test(recordId)) return recordId;
  const tag = createHmac("sha256", requireKey())
    .update(`record-id:${recordId}`)
    .digest("hex")
    .slice(0, 16);
  return `r-${tag}`;
}

/** `1965-04-12` to `1965`; anything else to null. */
export function birthYear(birthDate: unknown): string | null {
  const text =
    typeof birthDate === "string"
      ? birthDate
      : birthDate && typeof birthDate === "object" && "year" in birthDate
        ? String((birthDate as { year: unknown }).year)
        : "";
  const m = /^(\d{4})/.exec(text);
  return m ? m[1] : null;
}

/** True when any object in the data is a Patient resource. */
export function holdsPatient(data: unknown): boolean {
  if (Array.isArray(data)) return data.some(holdsPatient);
  if (!data || typeof data !== "object") return false;
  const r = data as Record<string, unknown>;
  return r.resourceType === "Patient" || Object.values(r).some(holdsPatient);
}

// Not in the UI's version, for a push (`everywhere`): a Patient's id leaves
// pseudonymised wherever it stands, not only in a reference to a Patient of
// the same answer. A window of a paged dataset refers to a Patient that came
// in an earlier window; the facade writes absolute fullUrls
// (http://host/fhir/Patient/<id>); a link or a message can carry
// Patient/<id> mid-string, or a patient search parameter.
// One pass, so an id is pseudonymised once: `Patient/<id>` anywhere in the
// text (also Patient%2F<id>), or the value of a patient or subject parameter.
const PATIENT_ID =
  /(\bPatient(?:\/|%2F))([^/?#&\s"'<>]+)|([?&](?:patient|subject)(?::[A-Za-z]+)?=)(?!Patient(?:\/|%2F))([^&#\s"'<>]+)/g;
const MENTIONS_PATIENT =
  /\bPatient(?:\/|%2F)|[?&](?:patient|subject)(?::[A-Za-z]+)?=/;

const decoded = (id: string) => {
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
};

function everywhere(text: string, pseudonymOf: (id: string) => string) {
  if (!MENTIONS_PATIENT.test(text)) return text;
  return text.replace(
    PATIENT_ID,
    (_m, path?: string, pathId?: string, param?: string, paramId?: string) =>
      path
        ? `${path}${pseudonymOf(decoded(pathId!))}`
        : `${param}${pseudonymOf(decoded(paramId!))}`,
  );
}

/**
 * True when the data holds a FHIR resource with an id or names a Patient
 * anywhere in a string: what push-source must pseudonymise. Anything else
 * leaves as the route made it.
 */
export function needsPseudonyms(data: unknown): boolean {
  if (typeof data === "string") return MENTIONS_PATIENT.test(data);
  if (Array.isArray(data)) return data.some(needsPseudonyms);
  if (!data || typeof data !== "object") return false;
  const r = data as Record<string, unknown>;
  if (typeof r.resourceType === "string" && ID_KEYS.some((k) => r[k])) {
    return true;
  }
  return r.resourceType === "Patient" || Object.values(r).some(needsPseudonyms);
}

// A holder that pseudonymised already (ADR-128) used the same key: its
// pseudonyms stay, or one person or record would have two.
const PATIENT_TAG = /^p-[0-9a-f]{8}$/;
const patientTag = (id: string) =>
  PATIENT_TAG.test(id) ? id : patientPseudonym(id).replace("Patient ", "p-");

/** Where a resource carries its id: FHIR's, a loaded node's, a seeded one's. */
const ID_KEYS = ["id", "fhirId", "resourceId"];
/** The elements that name a resource as `Type/<id>`; elsewhere that is a URL. */
const REFERENCE_KEYS = ["reference", "fullUrl"];
/** `Type/<id>`, relative or absolute, with or without a version after it. */
const REFERENCE =
  /^((?:.*\/)?([A-Z][A-Za-z]+)\/)([^/?#]+)(\/_history\/[^/?#]+)?$/;

function pseudonymiseReference(text: string): string {
  return text.replace(
    REFERENCE,
    (_m, path: string, type: string, id: string, version = "") =>
      `${path}${
        type === "Patient" ? patientTag(id) : recordPseudonym(id)
      }${version}`,
  );
}

/**
 * FHIR data as a role without identity may see it (#475): every Patient
 * resource keeps gender and birth year; name, contact details, address and
 * identifiers go, and its id becomes the hub's pseudonym, in the resource and
 * in every `Patient/<id>` reference that points at it. Every other resource
 * keeps its content under a pseudonymous id, in its `id`, in an `identifier`
 * that repeats it, and in every reference and fullUrl, so they still resolve.
 * A contained resource keeps its id, which means nothing outside its parent.
 */
export function pseudonymiseFhir(
  data: unknown,
  opts: { everywhere?: boolean } = {},
): unknown {
  const ids = new Map<string, string>();
  // The proxy answered graph properties before it gave FHIR ids
  // (fhir-resource.ts): a seeded patient is known by its resourceId, a
  // loaded one by its fhirId.
  const idOf = (r: Record<string, unknown>) => {
    const id = r.id ?? r.fhirId ?? r.resourceId;
    return typeof id === "string" ? id : undefined;
  };
  const collect = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(collect);
    if (!node || typeof node !== "object") return;
    const r = node as Record<string, unknown>;
    const own = idOf(r);
    if (r.resourceType === "Patient" && own) {
      ids.set(own, patientTag(own));
    }
    Object.values(r).forEach(collect);
  };
  collect(data);

  const rewrite = (node: unknown, key?: string): unknown => {
    if (typeof node === "string") {
      if (key && REFERENCE_KEYS.includes(key)) {
        const text = pseudonymiseReference(node);
        if (text !== node) return text;
      }
      if (opts.everywhere) return everywhere(node, patientTag);
      // A relative reference or a fullUrl ending in one.
      const m = /^(.*\bPatient\/)([^/?#]+)$/.exec(node);
      return m && ids.has(m[2]) ? `${m[1]}${ids.get(m[2])}` : node;
    }
    if (Array.isArray(node)) return node.map((v) => rewrite(v, key));
    if (!node || typeof node !== "object") return node;
    const r = node as Record<string, unknown>;
    if (r.resourceType === "Patient") {
      const out: Record<string, unknown> = { resourceType: "Patient" };
      const own = idOf(r);
      if (own) out.id = ids.get(own) ?? own;
      if (r.gender !== undefined) out.gender = r.gender;
      const year = birthYear(r.birthDate);
      if (year) out.birthDate = year;
      return out;
    }
    const ownIds =
      typeof r.resourceType === "string" && key !== "contained"
        ? ID_KEYS.map((k) => r[k]).filter((v) => typeof v === "string")
        : [];
    const own = (v: unknown): v is string => ownIds.includes(v as string);
    return Object.fromEntries(
      Object.entries(r).map(([k, v]) => {
        if (ID_KEYS.includes(k) && own(v)) return [k, recordPseudonym(v)];
        if (k === "identifier" && ownIds.length && Array.isArray(v)) {
          return [
            k,
            v.map((i) =>
              own(i?.value)
                ? { ...i, value: recordPseudonym(i.value) }
                : rewrite(i),
            ),
          ];
        }
        return [k, rewrite(v, k)];
      }),
    );
  };
  return rewrite(data);
}
