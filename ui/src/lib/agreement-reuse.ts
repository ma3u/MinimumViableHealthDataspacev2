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
 * Using a contract agreement again instead of negotiating anew (#1451).
 *
 * A DSP negotiation takes seconds on the hub, 6 to 14 s at the median on
 * Azure and more under load, and the control plane's CPU caps how many agree
 * per second (docs/developer/edc-1-0-under-load.md). A researcher who asks
 * again for an offer they already hold an agreement for can go straight to
 * the transfer. Never silently: the negotiate page offers "use the existing
 * agreement" next to "negotiate anew".
 *
 * An agreement is used again only when all of these hold:
 *
 * 1. It is the consumer context's own, for the same asset from the same
 *    provider, and its negotiation is FINALIZED (the route checks this).
 * 2. The provider has not retired it.
 * 3. Its own period has not ended: the standard policies (ADR-077) allow use
 *    until `contractAgreement+365d` (lib/agreement.ts reads it).
 * 4. Its terms are the terms the provider offers now. The page shows the
 *    current offer and asks the user to agree to it; an agreement under other
 *    terms would skip that.
 * 5. It belongs to the data permit that covers the request now (Regulation
 *    (EU) 2025/327, Art. 68). The agreement names no permit: the standard
 *    policies' `dataPermit` constraint is text (ADR-077). So "belongs" is read
 *    from the dates: the permit the gate chooses for this consumer and asset
 *    was issued before the agreement was signed. An agreement signed before
 *    the permit existed was made under an earlier permit, or under none, and
 *    is negotiated anew.
 * 6. Its purpose constraint admits the permit's purpose (Art. 53(1)).
 *
 * The permit gate still runs on the transfer itself (POST /api/transfers),
 * so using an agreement again never widens access: it only skips a
 * negotiation whose outcome the hub already holds.
 *
 * Pure and free of server imports: the negotiate page uses
 * `termsFingerprint()` on the offer it shows, the route the rest.
 */
import { agreementValidUntil, localName } from "@/lib/agreement";
import { PURPOSES, PURPOSE_LABELS, parseGraphTime } from "@/lib/permits";
import type { RowSource } from "@/lib/row-provenance";

type Json = Record<string, unknown>;

/** Why an agreement is not used again; the page words each one. */
export type ReuseRefusal =
  | "retired"
  | "not-finalized"
  | "expired"
  | "terms-changed"
  | "no-permit"
  | "permit-unknown"
  | "permit-newer"
  | "permit-undated"
  | "purpose-not-covered";

/** The data permit an agreement is used under, as the gate chose it. */
export interface ReusePermit {
  permitId: string;
  /** The permit's purpose, an Art. 53(1) code such as SCIENTIFIC_RESEARCH. */
  purpose: string | null;
  validUntil: string | null;
  /** When the access body issued it; what point 5 above compares. */
  issuedAt: string | null;
  datasetId: string | null;
  /** False when the asset is not mapped to the permit's dataset (permit-gate.ts). */
  datasetMatched: boolean;
}

/** An agreement the consumer may use instead of negotiating. */
export interface ReusableAgreement {
  agreementId: string;
  negotiationId: string;
  assetId: string;
  providerId: string;
  consumerId: string;
  /** The provider's DSP address, which the transfer is sent to. */
  counterPartyAddress: string;
  /** ISO time the connectors signed it. */
  signedAt: string;
  /** ISO time its period ends, "" when its terms set no end. */
  validUntil: string;
  policy: Json;
  permit: ReusePermit;
  /** "demo" for one this demonstrator recorded without a connector. */
  source: RowSource;
}

/** The newest agreement for the offer, when it may not be used again. */
export interface DeclinedAgreement {
  agreementId: string;
  signedAt: string;
  code: ReuseRefusal;
  /** For people reading the API; the page words the code itself. */
  reason: string;
  /** The permit the reason names, if any. */
  permitId?: string;
  /** The date the reason names (period end, permit issue), if any. */
  date?: string;
}

/** GET /api/agreements/reusable answers this. */
export interface ReuseAnswer {
  reusable: ReusableAgreement | null;
  declined: DeclinedAgreement | null;
  /** The connector's error when its agreements could not be read. */
  upstreamError?: string;
}

/** One agreement the route looks at, from the connector or a demo record. */
export interface ReuseCandidate {
  agreementId: string;
  /** "" until the route has looked the negotiation up. */
  negotiationId: string;
  assetId: string;
  providerId: string;
  consumerId: string;
  counterPartyAddress: string;
  /** Milliseconds since the epoch, 0 when unknown. */
  signedAtMs: number;
  /** The agreed policy; null for a demo record that kept none. */
  policy: Json | null;
  retired: boolean;
  source: RowSource;
}

/** The gate's answer for this consumer and asset (lib/permit-gate.ts). */
export type PermitAnswer =
  | { state: "allowed"; permit: ReusePermit }
  | { state: "refused"; reason: string }
  | { state: "unreachable"; reason: string };

export type Judgement =
  | { ok: true }
  | {
      ok: false;
      code: ReuseRefusal;
      reason: string;
      permitId?: string;
      date?: string;
    };

/* ── Terms ─────────────────────────────────────────────────────── */

function asList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  return v === undefined || v === null ? [] : [v];
}

/** The value of the key whose local name is `name` ("odrl:permission" too). */
function field(obj: unknown, name: string): unknown {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return undefined;
  for (const [k, v] of Object.entries(obj as Json)) {
    if (localName(k) === name) return v;
  }
  return undefined;
}

/** A right operand as text: a literal as it is, an IRI by its local name. */
function operandText(v: unknown): string {
  if (Array.isArray(v)) return v.map(operandText).sort().join(" | ");
  if (v && typeof v === "object") {
    const o = v as Json;
    if ("@value" in o) return String(o["@value"]).trim();
    if ("@id" in o) return localName(o);
    if ("@list" in o) return operandText(o["@list"]);
    return JSON.stringify(o);
  }
  return v === undefined || v === null ? "" : String(v).trim();
}

const LOGICAL = ["and", "or", "xone", "andSequence"];

function constraintText(c: unknown): string {
  for (const op of LOGICAL) {
    const inner = field(c, op);
    if (inner !== undefined) {
      return `${op}(${asList(inner).map(constraintText).sort().join("; ")})`;
    }
  }
  return [
    localName(field(c, "leftOperand")),
    localName(field(c, "operator")),
    operandText(field(c, "rightOperand")),
  ].join(" ");
}

/** "use", { "@id": "odrl:use" }, or an action with a refinement. */
function actionText(rule: unknown): string {
  const a = asList(field(rule, "action"))[0];
  if (a && typeof a === "object" && !("@id" in (a as Json))) {
    const refined = asList(field(a, "refinement")).map(constraintText).sort();
    const name = localName(asList(field(a, "value"))[0]);
    return refined.length ? `${name} {${refined.join("; ")}}` : name;
  }
  return localName(a);
}

function ruleText(kind: string, rule: unknown): string {
  const constraints = asList(field(rule, "constraint"))
    .map(constraintText)
    .sort();
  const duties = asList(field(rule, "duty"))
    .map((d) => ruleText("duty", d))
    .sort();
  return (
    `${kind} ${actionText(rule)}` +
    (constraints.length ? ` {${constraints.join("; ")}}` : "") +
    (duties.length ? ` [${duties.join("; ")}]` : "")
  );
}

/**
 * A policy's terms as sorted lines, the same for the same terms however the
 * JSON-LD spells them: "odrl:permission" or "permission", an action as a
 * name, an IRI or { "@id" }, list operands in any order. Ids, the assigner,
 * the assignee and the target are not terms: a catalogue offer and the
 * agreement made from it differ in exactly those.
 */
export function policyTerms(policy: Json): string[] {
  const lines: string[] = [];
  for (const kind of ["permission", "prohibition", "obligation"]) {
    for (const rule of asList(field(policy, kind))) {
      lines.push(ruleText(kind, rule));
    }
  }
  return lines.sort();
}

/** FNV-1a over UTF-16 code units, 32 bits. */
function fnv1a(text: string, basis: number): number {
  let h = basis;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * A short, stable key for a policy's terms, the same in the browser and on
 * the server: the page sends the offer's, the route compares the agreement's.
 * Two FNV-1a lanes, 64 bits. Not a security check: the transfer is gated by
 * the permit and by the connector, whatever this says.
 */
export function termsFingerprint(policy: Json): string {
  const text = policyTerms(policy).join("\n");
  return [fnv1a(text, 0x811c9dc5), fnv1a(text, 0x050c5d1f)]
    .map((h) => h.toString(16).padStart(8, "0"))
    .join("");
}

/* ── Purpose ───────────────────────────────────────────────────── */

/** SCIENTIFIC_RESEARCH is Art. 53(1)(e): the letter its label starts with. */
const POINT_OF: Record<string, string> = Object.fromEntries(
  PURPOSES.map((p) => [p, PURPOSE_LABELS[p].charAt(1)]),
);

/**
 * The Art. 53(1) point a purpose names: "e" for SCIENTIFIC_RESEARCH and for
 * "EHDS Art. 53(1)(e) - scientific research". Null when it names none.
 */
export function purposePoint(
  purpose: string | null | undefined,
): string | null {
  if (!purpose) return null;
  const code = POINT_OF[purpose.trim().toUpperCase()];
  if (code) return code;
  const m = /53\s*\(\s*1\s*\)\s*\(\s*([a-f])\s*\)/i.exec(purpose);
  return m ? m[1].toLowerCase() : null;
}

const ADMITTING = ["eq", "isAnyOf", "isA", "isPartOf", "isAllOf"];

/**
 * The Art. 53(1) points an agreement's purpose constraint admits, or null
 * when it has none: a bare `use` restricts no purpose. A purpose constraint
 * that excludes rather than admits (neq, isNoneOf) admits nothing here.
 */
export function admittedPurposePoints(policy: Json): string[] | null {
  let found = false;
  const points = new Set<string>();
  const visit = (c: unknown) => {
    for (const op of LOGICAL) {
      const inner = field(c, op);
      if (inner !== undefined) {
        asList(inner).forEach(visit);
        return;
      }
    }
    if (localName(field(c, "leftOperand")) !== "purpose") return;
    found = true;
    if (!ADMITTING.includes(localName(field(c, "operator")))) return;
    for (const v of asList(field(c, "rightOperand"))) {
      const point = purposePoint(operandText(v));
      if (point) points.add(point);
    }
  };
  for (const perm of asList(field(policy, "permission"))) {
    asList(field(perm, "constraint")).forEach(visit);
  }
  return found ? Array.from(points).sort() : null;
}

/* ── The decision ──────────────────────────────────────────────── */

function day(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** When the candidate's period ends, "" when its terms set no end. */
export function candidateValidUntil(c: ReuseCandidate): string {
  return c.policy ? agreementValidUntil(c.policy, c.signedAtMs) : "";
}

/**
 * Whether this agreement may be used again under the permit that covers the
 * request now: points 2 to 6 of the list at the top. Point 1 (same consumer,
 * asset and provider, FINALIZED) is the route's, which has the connector.
 */
export function judgeAgreement(
  c: ReuseCandidate,
  ctx: { now: number; offerTerms?: string | null; permit: PermitAnswer },
): Judgement {
  if (c.retired) {
    return {
      ok: false,
      code: "retired",
      reason: "The provider has retired this agreement.",
    };
  }
  const until = parseGraphTime(candidateValidUntil(c));
  if (until !== null && until <= ctx.now) {
    return {
      ok: false,
      code: "expired",
      reason: `The agreement's period ended on ${day(until)}.`,
      date: day(until),
    };
  }
  if (
    ctx.offerTerms &&
    c.policy &&
    termsFingerprint(c.policy) !== ctx.offerTerms
  ) {
    return {
      ok: false,
      code: "terms-changed",
      reason:
        "The provider offers other terms now than the ones this agreement was signed under.",
    };
  }
  if (ctx.permit.state === "unreachable") {
    return {
      ok: false,
      code: "permit-unknown",
      reason: `The data permit register did not answer, so it cannot be checked which permit this agreement belongs to: ${ctx.permit.reason}`,
    };
  }
  if (ctx.permit.state === "refused") {
    return {
      ok: false,
      code: "no-permit",
      reason: `No data permit covers this request: ${ctx.permit.reason}`,
    };
  }
  const permit = ctx.permit.permit;
  const issued = parseGraphTime(permit.issuedAt);
  if (issued === null || !c.signedAtMs) {
    return {
      ok: false,
      code: "permit-undated",
      reason:
        issued === null
          ? `Data permit ${permit.permitId} records no date of issue, so it cannot be shown that this agreement was made under it.`
          : `The agreement records no signing date, so it cannot be shown that it was made under data permit ${permit.permitId}.`,
      permitId: permit.permitId,
    };
  }
  if (issued > c.signedAtMs) {
    return {
      ok: false,
      code: "permit-newer",
      reason: `Data permit ${permit.permitId} was issued on ${day(
        issued,
      )}, after this agreement was signed on ${day(
        c.signedAtMs,
      )}: the agreement was made under an earlier permit or none.`,
      permitId: permit.permitId,
      date: day(issued),
    };
  }
  const admitted = c.policy ? admittedPurposePoints(c.policy) : null;
  if (admitted !== null) {
    const wanted = purposePoint(permit.purpose);
    if (!wanted || !admitted.includes(wanted)) {
      return {
        ok: false,
        code: "purpose-not-covered",
        reason: `The agreement's purpose does not cover the purpose of data permit ${
          permit.permitId
        } (${permit.purpose ?? "none recorded"}).`,
        permitId: permit.permitId,
      };
    }
  }
  return { ok: true };
}

/** The connector's agreement (Management API v5) as a candidate. */
export function candidateFromAgreement(raw: Json): ReuseCandidate {
  // EDC gives the signing time in seconds since the epoch.
  const signed = Number(raw.contractSigningDate ?? 0);
  const policy = raw.policy;
  return {
    agreementId: String(raw["@id"] ?? ""),
    negotiationId: "",
    assetId: String(raw.assetId ?? ""),
    providerId: String(raw.providerId ?? ""),
    consumerId: String(raw.consumerId ?? ""),
    counterPartyAddress: "",
    signedAtMs: signed > 0 && signed < 1e12 ? signed * 1000 : signed,
    policy:
      policy && typeof policy === "object" && !Array.isArray(policy)
        ? (policy as Json)
        : {},
    retired: raw.retired === true,
    source: "controlplane",
  };
}

/** The answer's agreement, once a candidate has passed. */
export function toReusable(
  c: ReuseCandidate,
  permit: ReusePermit,
): ReusableAgreement {
  return {
    agreementId: c.agreementId,
    negotiationId: c.negotiationId,
    assetId: c.assetId,
    providerId: c.providerId,
    consumerId: c.consumerId,
    counterPartyAddress: c.counterPartyAddress,
    signedAt: c.signedAtMs ? new Date(c.signedAtMs).toISOString() : "",
    validUntil: candidateValidUntil(c),
    policy: c.policy ?? {},
    permit,
    source: c.source,
  };
}

/** The declined part of the answer for a candidate and its judgement. */
export function toDeclined(
  c: ReuseCandidate,
  j: Extract<Judgement, { ok: false }>,
): DeclinedAgreement {
  return {
    agreementId: c.agreementId,
    signedAt: c.signedAtMs ? new Date(c.signedAtMs).toISOString() : "",
    code: j.code,
    reason: j.reason,
    ...(j.permitId ? { permitId: j.permitId } : {}),
    ...(j.date ? { date: j.date } : {}),
  };
}

/**
 * Whether the page may offer this answer's agreement for this offer: the
 * route's answer for the same asset from the same provider, its period not
 * over by the browser's clock, and its terms the offer's. The route checks
 * all of that too; this guards an answer that did not come from the route
 * (the GitHub Pages fixture) and one older than the offer on screen.
 */
export function offerable(
  answer: ReuseAnswer | null | undefined,
  offer: { assetId: string; providerDid?: string; policy?: Json },
  now: number,
): ReusableAgreement | null {
  const r = answer?.reusable;
  if (!r || r.assetId !== offer.assetId) return null;
  if (offer.providerDid && r.providerId && r.providerId !== offer.providerDid) {
    return null;
  }
  const until = parseGraphTime(r.validUntil);
  if (until !== null && until <= now) return null;
  if (
    offer.policy &&
    r.policy &&
    termsFingerprint(r.policy) !== termsFingerprint(offer.policy)
  ) {
    return null;
  }
  return r;
}
