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
import neo4j, { type Driver } from "neo4j-driver";
import { appendAuditEventAlone, type ChainedEvent } from "./audit-chain.js";
import {
  NEO4J_SPE2_URI,
  SPE1_RUNS_ON,
  SPE2_RUNS_ON,
  SPE_AUDIT_SYNC_MS,
  SPE_ENVIRONMENT,
  SPE_READ_TIMEOUT_MS,
  TRUSTEE_OPERATOR,
  TRUSTEE_PROBE_URL,
  TRUSTEE_URL,
  TRUSTEE_VERIFIER,
} from "./config.js";
import {
  driver,
  spe1Driver,
  spe1IsWorkspace,
  spe2Driver,
  speNudge,
} from "./db.js";
import { logger } from "./logger.js";
import { OPTED_OUT_LABEL, PERSON_LABELS } from "./opt-out.js";
import { syncSpeChannels } from "./spe-channel.js";

// ---------------------------------------------------------------------------
// The SPEs' state for the administration, their events for the audit chain,
// and the hub's Art. 71 opt-outs for the workspaces (ADR-068, ADR-069, #774)
// ---------------------------------------------------------------------------
//
// The loader cannot reach the hub graph from an ACI workspace (ACA exposes
// the hub's Neo4j inside its environment only, by design). So it records what
// happened in the workspace itself: one (:SpeAttestation) per workspace and
// one (:SpeEvent) per attestation, key release, refusal and load.
//
// GET /spe/status only reads (speStatus). Every write is the sync's
// (runSpeSync), on a timer, one run at a time:
//   - each workspace event goes to the hub's audit chain `spe` once, the event
//     id as dedupe key, in a transaction of its own (ADR-045);
//   - spe.workspace_destroyed is the proxy's own observation: a workspace
//     that answers with a different load than the one the hub saw last was
//     destroyed and loaded afresh; the hub keeps the last load per SPE on a
//     (:SpeWorkspace {speId}) node;
//   - spe.unattested and spe.attested are too (spe-channel.ts, ADR-105): a
//     configured workspace that does not complete the TLS handshake pinned
//     to the SPE CA, and one that completes it again, once per change;
//   - the hub's Art. 71 opt-outs (the OptedOut label, ADR-062) are put on, and
//     taken off, the workspaces' copies of the same persons, so an opt-out
//     made after the extract was sealed reaches every SPE within one sync
//     interval; each change is recorded as spe.optout_synced, counts only.

export const SPE_CHAIN = "spe";
const PROXY = "mvhd-neo4j-proxy";
/** The code system of every event on the `spe` chain, the push events' too (spe-inbox.ts). */
export const SPE_EVENT_CODES =
  "https://ehds.mabu.red/fhir/CodeSystem/spe-audit-event";
const CODES = SPE_EVENT_CODES;

export type SpeEventType =
  | "spe.attestation"
  | "spe.key_release"
  | "spe.key_refused"
  | "spe.workspace_loaded"
  | "spe.workspace_destroyed"
  | "spe.optout_synced"
  // The proxy's own observation of the pinned TLS handshake (ADR-105,
  // spe-channel.ts): no attested certificate, and attested again.
  | "spe.unattested"
  | "spe.attested"
  // A federated query a workspace's gateway answered or refused to run,
  // recorded in the workspace under the query's federationQueryId
  // (ADR-100 decisions 2 and 4).
  | "spe.federated_query";

/** Events the proxy observes itself rather than reads from a workspace. */
const OBSERVED_BY_PROXY: ReadonlySet<SpeEventType> = new Set([
  "spe.unattested",
  "spe.attested",
]);

export interface SpeEvent {
  eventId: string;
  type: SpeEventType;
  at: string;
  outcome: "success" | "refused" | "failure";
  speId: string;
  permitId: string | null;
  policyHash: string | null;
  teeType: string;
  attestationScope: string;
  simulated: boolean;
  loadId: string | null;
  detail: Record<string, unknown>;
}

export interface SpeEntry {
  id: "SPE-1" | "SPE-2";
  holder: string;
  runsOn: string;
  teeType: string;
  attestationScope: string;
  simulated: boolean;
  label: string;
  attestedAt: string | null;
  keyReleasedAt: string | null;
  permitId: string | null;
  policyHash: string | null;
  policyCheckedByHardware: boolean;
  patients: number | null;
  status: "ready" | "loading" | "refused" | "unreachable";
  attestation: SpeAttestationDetail;
  /**
   * The last federated query that asked this workspace (ADR-072), from any
   * proxy replica as far as the sync has merged them; null when none since
   * the hub started keeping it. The idle stop reads it.
   */
  lastQueriedAt: string | null;
  /**
   * Imports waiting in this workspace's staging area for the access body
   * (#1236); null when the workspace did not answer. The idle stop keeps a
   * workspace holding any running: they live in its memory only.
   */
  stagedImports: number | null;
}

/**
 * The attestation itself, as the loader read it from Trustee's EAR token
 * (services/spe-loader/src/attestation.ts). Every field is present; null
 * where nothing is known, `result` included for an SPE never attested.
 */
export interface SpeAttestationDetail {
  verifier: string | null;
  result: "pass" | "fail" | null;
  evidenceDigest: string | null;
  tokenIssuedAt: string | null;
  tokenExpiresAt: string | null;
  policyId: string | null;
  claims: {
    tee: string | null;
    measurement: string | null;
    reportedTcb: string | null;
    hostData: string | null;
    reportData: string | null;
    pcrs: Record<string, string> | null;
    vmId: string | null;
  };
  refusalReason: string | null;
}

export interface SpeStatus {
  environment: "azure" | "local";
  /** null when this proxy has no Trustee configured (TRUSTEE_URL unset). */
  trustee: {
    url: string;
    operator: string;
    verifier: string;
    reachable: boolean;
  } | null;
  spes: SpeEntry[];
  residualTrust: string[];
}

const HOLDERS = {
  "SPE-1": "AlphaKlinik Berlin",
  "SPE-2": "Limburg Medical Centre",
} as const;

const RESIDUAL_TRUST = {
  // ACI confidential containers (ADR-069): AMD's chain signs the report;
  // Microsoft's utility VM image runs the containers, its launch measurement
  // endorsed by Microsoft's reference-info, not by anyone else.
  azure: [
    "AMD root of trust",
    "Microsoft utility VM image (measurement endorsed by Microsoft)",
  ],
  local: [
    "None proven: no TEE on this machine, the evidence comes from Trustee's sample attester",
  ],
};

/** What a workspace holds about itself, or null when it has no record. */
export interface WorkspaceRead {
  attestation: Record<string, unknown> | null;
  patients: number;
  events: SpeEvent[];
  /** Pending (:StagedImport) nodes; 0 for a workspace that never staged one. */
  stagedImports: number;
}

const str = (v: unknown): string | null =>
  v === null || v === undefined ? null : String(v);

/** What withTimeout() rejects with, so a caller can tell silence from a failure. */
export class NoAnswerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoAnswerError";
  }
}

/** Rejects when `p` takes longer than `ms`: a hung workspace must not hang a caller. */
export function withTimeout<T>(
  p: Promise<T>,
  ms: number,
  what: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new NoAnswerError(`${what}: no answer within ${ms} ms`)),
      ms,
    );
    timer.unref();
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/**
 * How long a gateway's query may stay "started" (recorded, not finished)
 * before the sync takes it as failed. Until then it is left for the next
 * sync, so the chain gets its outcome and not the state before it: an event
 * is copied once.
 */
export const FEDERATED_QUERY_UNFINISHED_MS = 10 * 60_000;

/**
 * The events the sync may copy now: a gateway's query only once it has an
 * outcome, or as failed once it has had none for too long (the gateway
 * answers only after the outcome is written, so nothing left the workspace).
 */
export function settledEvents(events: SpeEvent[], now: Date): SpeEvent[] {
  const out: SpeEvent[] = [];
  for (const e of events) {
    if (
      e.type !== "spe.federated_query" ||
      (e.outcome as string) !== "started"
    ) {
      out.push(e);
      continue;
    }
    const age = now.getTime() - Date.parse(e.at);
    if (!(age > FEDERATED_QUERY_UNFINISHED_MS)) continue;
    out.push({
      ...e,
      outcome: "failure",
      detail: {
        ...e.detail,
        unfinished: true,
        reason:
          "the gateway recorded the query but no outcome; no answer left the workspace",
      },
    });
  }
  return out;
}

/**
 * Which of a workspace's events a read returns. `false`: none (the status
 * page and the inbox need the attestation only). `{ since: null }`: all.
 * `{ since, loadId }`: those at or after `since`, while the workspace still
 * holds load `loadId`; a new load is a new store, so it is read whole.
 */
export type EventsWanted =
  | false
  | { since: string | null; loadId?: string | null };

export async function readWorkspace(
  d: Driver,
  wanted: EventsWanted = false,
): Promise<WorkspaceRead> {
  const session = d.session({
    database: "neo4j",
    defaultAccessMode: neo4j.session.READ,
  });
  try {
    const res = await withTimeout(
      session.run(
        wanted === false
          ? `OPTIONAL MATCH (s:SpeAttestation)
             WITH s ORDER BY s.updatedAt DESC LIMIT 1
             CALL { MATCH (p:Patient) RETURN count(p) AS patients }
             CALL { OPTIONAL MATCH (si:StagedImport {status: 'PENDING'})
                    RETURN count(si) AS staged }
             RETURN s {.*} AS attestation, patients, [] AS events, staged`
          : `OPTIONAL MATCH (s:SpeAttestation)
             WITH s ORDER BY s.updatedAt DESC LIMIT 1
             WITH s, CASE WHEN $since IS NOT NULL AND s.loadId = $loadId
                          THEN $since END AS since
             CALL { MATCH (p:Patient) RETURN count(p) AS patients }
             CALL { OPTIONAL MATCH (si:StagedImport {status: 'PENDING'})
                    RETURN count(si) AS staged }
             CALL { WITH since
                    OPTIONAL MATCH (e:SpeEvent)
                    WHERE since IS NULL OR e.at >= since
                    WITH e ORDER BY e.at
                    RETURN collect(e {.*}) AS events }
             RETURN s {.*} AS attestation, patients, events, staged`,
        wanted === false
          ? {}
          : { since: wanted.since, loadId: wanted.loadId ?? null },
        { timeout: SPE_READ_TIMEOUT_MS },
      ),
      SPE_READ_TIMEOUT_MS,
      "SPE workspace read",
    );
    const r = res.records[0];
    const events = ((r?.get("events") as Array<Record<string, unknown>>) ?? [])
      .filter((e) => e && e.eventId)
      .map(
        (e): SpeEvent => ({
          eventId: String(e.eventId),
          type: String(e.type) as SpeEventType,
          at: String(e.at),
          outcome: (String(e.outcome) as SpeEvent["outcome"]) ?? "success",
          speId: String(e.speId),
          permitId: str(e.permitId),
          policyHash: str(e.policyHash),
          teeType: String(e.teeType ?? "none"),
          attestationScope: String(e.attestationScope ?? "none"),
          simulated: e.simulated !== false,
          loadId: str(e.loadId),
          detail: parseDetail(e.detail),
        }),
      );
    return {
      attestation:
        (r?.get("attestation") as Record<string, unknown> | null) ?? null,
      patients: neo4j.integer.toNumber(r?.get("patients") ?? 0),
      events,
      stagedImports: neo4j.integer.toNumber(r?.get("staged") ?? 0),
    };
  } finally {
    // A session on a hung connection may not close either.
    await withTimeout(session.close(), 2000, "SPE session close").catch(
      () => undefined,
    );
  }
}

function parseDetail(v: unknown): Record<string, unknown> {
  if (typeof v !== "string") return {};
  try {
    const parsed = JSON.parse(v);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

const STATUSES = new Set(["ready", "loading", "refused"]);

const strOrNull = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;

/** The stored attestation object, every field present, null where unknown. */
export function attestationDetail(
  stored: unknown,
  fallbackReason: string | null,
): SpeAttestationDetail {
  let raw: Record<string, unknown> = {};
  if (typeof stored === "string") {
    try {
      const parsed = JSON.parse(stored);
      if (parsed && typeof parsed === "object") raw = parsed;
    } catch {
      raw = {};
    }
  }
  const c = (raw.claims ?? {}) as Record<string, unknown>;
  const pcrs =
    c.pcrs && typeof c.pcrs === "object"
      ? Object.fromEntries(
          Object.entries(c.pcrs as Record<string, unknown>).filter(
            ([, v]) => typeof v === "string",
          ) as Array<[string, string]>,
        )
      : null;
  return {
    verifier: strOrNull(raw.verifier),
    result: raw.result === "pass" || raw.result === "fail" ? raw.result : null,
    evidenceDigest: strOrNull(raw.evidenceDigest),
    tokenIssuedAt: strOrNull(raw.tokenIssuedAt),
    tokenExpiresAt: strOrNull(raw.tokenExpiresAt),
    policyId: strOrNull(raw.policyId),
    claims: {
      tee: strOrNull(c.tee),
      measurement: strOrNull(c.measurement),
      reportedTcb: strOrNull(c.reportedTcb),
      hostData: strOrNull(c.hostData),
      reportData: strOrNull(c.reportData),
      pcrs: pcrs && Object.keys(pcrs).length > 0 ? pcrs : null,
      vmId: strOrNull(c.vmId),
    },
    refusalReason: strOrNull(raw.refusalReason) ?? fallbackReason,
  };
}

/**
 * One SPE in the contract's shape, from what its workspace says.
 *
 * Where it runs: what the deployment configured on the proxy
 * (SPE1_RUNS_ON / SPE2_RUNS_ON, set by 21-aci-confidential-spe.sh
 * --wire-proxy) wins over what the workspace recorded, because a loader
 * without SPE_RUNS_ON recorded its local default, and the live
 * /admin/attestation said "Docker Compose (local)" for an ACI group
 * (2026-11-02). Unconfigured, the record wins, then the generic default.
 */
export function speEntry(
  id: "SPE-1" | "SPE-2",
  read: WorkspaceRead | null,
  runsOnDefault: string,
  runsOnConfigured?: string,
): SpeEntry {
  const a = read?.attestation ?? null;
  const status: SpeEntry["status"] = !read
    ? "unreachable"
    : a && STATUSES.has(String(a.status))
      ? (String(a.status) as SpeEntry["status"])
      : read.patients > 0
        ? "ready"
        : "loading";
  return {
    id,
    holder: str(a?.holder) ?? HOLDERS[id],
    runsOn: runsOnConfigured || (str(a?.runsOn) ?? runsOnDefault),
    teeType: str(a?.teeType) ?? "none",
    attestationScope: str(a?.attestationScope) ?? "none",
    simulated: a ? a.simulated !== false : true,
    label: str(a?.label) ?? "Simulated attestation",
    attestedAt: str(a?.attestedAt),
    keyReleasedAt: str(a?.keyReleasedAt),
    permitId: str(a?.permitId),
    policyHash: str(a?.policyHash),
    policyCheckedByHardware: a?.policyCheckedByHardware === true,
    patients: read ? read.patients : null,
    status,
    attestation: attestationDetail(
      a?.attestation,
      status === "refused" ? str(a?.reason) : null,
    ),
    lastQueriedAt: speLastQueriedAt(id),
    stagedImports: read ? read.stagedImports : null,
  };
}

/** Any HTTP answer means Trustee is up; KBS has no health endpoint. */
export async function probeTrustee(
  url: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 3000,
): Promise<boolean> {
  if (!url) return false;
  try {
    await fetchImpl(`${url.replace(/\/$/, "")}/kbs/v0/auth`, {
      method: "GET",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return true;
  } catch {
    return false;
  }
}

function runsOnDefault(id: "SPE-1" | "SPE-2"): string {
  if (id === "SPE-1") {
    return spe1IsWorkspace()
      ? "SPE-1 workspace"
      : "The hub graph (no workspace of its own)";
  }
  return "SPE-2 workspace";
}

/** Where the deployment says each SPE runs (the proxy's environment). */
function runsOnConfigured(id: "SPE-1" | "SPE-2"): string | undefined {
  return (id === "SPE-1" ? SPE1_RUNS_ON : SPE2_RUNS_ON) || undefined;
}

interface Target {
  id: "SPE-1" | "SPE-2";
  driver: Driver | null;
  /** Configured but not connected: unreachable rather than absent. */
  configured: boolean;
}

function targets(): Target[] {
  return [
    {
      id: "SPE-1",
      driver: spe1IsWorkspace() ? spe1Driver : driver,
      configured: true,
    },
    { id: "SPE-2", driver: spe2Driver, configured: Boolean(NEO4J_SPE2_URI) },
  ];
}

async function readAll(
  skip: ReadonlySet<string> = new Set(),
  wanted: (id: string) => EventsWanted = () => false,
): Promise<Array<{ target: Target; read: WorkspaceRead | null }>> {
  return Promise.all(
    targets()
      .filter((t) => t.configured)
      .map(async (target) => {
        // A workspace the caller knows is stopped (ARM, ADR-072) is not
        // waited for: it is reported unreachable at once.
        if (skip.has(target.id)) return { target, read: null };
        if (!target.driver) {
          // Someone asks for a workspace the proxy has not reached yet: the
          // connect loop tries now rather than at the end of its wait.
          speNudge(target.id).now();
          return { target, read: null };
        }
        try {
          return {
            target,
            read: await readWorkspace(target.driver, wanted(target.id)),
          };
        } catch (err) {
          logger.warn({ err, spe: target.id }, "SPE workspace did not answer");
          return { target, read: null };
        }
      }),
  );
}

export async function speStatus(
  fetchImpl: typeof fetch = fetch,
  skip: ReadonlySet<string> = new Set(),
): Promise<{
  status: SpeStatus;
  reads: Array<{ id: string; read: WorkspaceRead | null }>;
}> {
  const [reads, reachable] = await Promise.all([
    readAll(skip),
    probeTrustee(TRUSTEE_PROBE_URL, fetchImpl),
  ]);
  return {
    status: {
      environment: SPE_ENVIRONMENT,
      trustee: TRUSTEE_URL
        ? {
            url: TRUSTEE_URL,
            operator: TRUSTEE_OPERATOR,
            verifier: TRUSTEE_VERIFIER,
            reachable,
          }
        : null,
      spes: reads.map(({ target, read }) =>
        speEntry(
          target.id,
          read,
          runsOnDefault(target.id),
          runsOnConfigured(target.id),
        ),
      ),
      residualTrust: RESIDUAL_TRUST[SPE_ENVIRONMENT],
    },
    reads: reads.map(({ target, read }) => ({ id: target.id, read })),
  };
}

// ---- the audit chain -------------------------------------------------------

const OUTCOME = { success: "0", refused: "4", failure: "8" } as const;

/** FHIR R4 AuditEvent for one SPE event, in the dsp chain's shape. */
export function buildSpeAuditEvent(
  e: SpeEvent,
  meta: { recorded: string },
): Record<string, unknown> {
  const byProxy = OBSERVED_BY_PROXY.has(e.type);
  const federated = e.type === "spe.federated_query";
  const details: Array<[string, string]> = [
    [
      "source",
      byProxy ? "neo4j-proxy" : federated ? "spe-gateway" : "spe-loader",
    ],
    ...(federated && typeof e.detail.federationQueryId === "string"
      ? ([["federationQueryId", e.detail.federationQueryId]] as Array<
          [string, string]
        >)
      : []),
    ["speId", e.speId],
    ["permitId", e.permitId ?? ""],
    ["policyHash", e.policyHash ?? ""],
    ["teeType", e.teeType],
    ["attestationScope", e.attestationScope],
    ["simulated", String(e.simulated)],
    ["loadId", e.loadId ?? ""],
    ["occurredAt", e.at],
    ["evidence", JSON.stringify(e.detail)],
  ];
  const entity: Array<Record<string, unknown>> = [
    {
      what: { identifier: { system: "urn:ehds:spe", value: e.speId } },
      type: {
        system: "http://terminology.hl7.org/CodeSystem/audit-entity-type",
        code: "2",
        display: "System Object",
      },
    },
  ];
  if (e.permitId) {
    entity.push({
      what: {
        identifier: { system: "urn:ehds:data-permit", value: e.permitId },
      },
      type: {
        system: "http://terminology.hl7.org/CodeSystem/audit-entity-type",
        code: "2",
        display: "System Object",
      },
      role: {
        system: "http://terminology.hl7.org/CodeSystem/object-role",
        code: "13",
        display: "Security Resource",
      },
    });
  }
  entity.push({
    type: {
      system: "http://terminology.hl7.org/CodeSystem/audit-entity-type",
      code: "2",
      display: "System Object",
    },
    detail: details
      .filter(([, v]) => v !== "")
      .map(([type, valueString]) => ({ type, valueString })),
  });
  return {
    resourceType: "AuditEvent",
    id: e.eventId,
    type: {
      system: "http://dicom.nema.org/resources/ontology/DCM",
      code: "110113",
      display: "Security Alert",
    },
    subtype: [{ system: CODES, code: e.type, display: e.type }],
    action: "E",
    recorded: meta.recorded,
    outcome: OUTCOME[e.outcome] ?? "0",
    ...(e.outcome !== "success" && typeof e.detail.reason === "string"
      ? { outcomeDesc: e.detail.reason }
      : {}),
    agent: federated
      ? [
          // The coordinator asked; the workspace's gateway recorded it.
          { who: { display: PROXY }, requestor: true },
          {
            who: { display: `${e.speId} workspace (gateway)` },
            requestor: false,
          },
        ]
      : byProxy
        ? [
            { who: { display: PROXY }, requestor: true },
            { who: { display: `${e.speId} workspace` }, requestor: false },
          ]
        : [
            {
              who: { display: `${e.speId} workspace (spe-loader)` },
              requestor: true,
            },
            { who: { display: TRUSTEE_OPERATOR }, requestor: false },
          ],
    source: {
      observer: { display: PROXY },
      type: [
        {
          system: "http://terminology.hl7.org/CodeSystem/security-source-type",
          code: "4",
          display: "Application Server",
        },
      ],
    },
    entity,
  };
}

/** Event ids already on the chain, so a sync does not lock it for each again. */
const synced = new Set<string>();

/**
 * How far each workspace's events are on the chain: the load they belong to
 * and the `at` from which the next sync reads. Every federated query adds an
 * event, so reading them all each minute grew without end (#1236). Kept on
 * the hub's (:SpeWorkspace) too, so a restarted proxy does not read and
 * re-append every event either.
 */
interface Watermark {
  loadId: string | null;
  through: string | null;
}
const watermarks = new Map<string, Watermark>();
let watermarksLoaded = false;

/**
 * Read from this far before the watermark: two writers in a workspace (the
 * loader and the gateway) stamp `at` before they commit, so an event can
 * land a moment after a later one was read. The overlap costs nothing: an
 * event already copied is skipped by its id.
 */
export const SPE_EVENT_OVERLAP_MS = 5 * 60_000;

export function resetSpeAuditCache(): void {
  synced.clear();
  watermarks.clear();
  watermarksLoaded = false;
}

/** What the next sync asks a workspace for. */
export function eventsWanted(id: string): EventsWanted {
  const w = watermarks.get(id);
  if (!w || !w.through) return { since: null };
  const t = Date.parse(w.through);
  return {
    since: Number.isFinite(t)
      ? new Date(t - SPE_EVENT_OVERLAP_MS).toISOString()
      : null,
    loadId: w.loadId,
  };
}

/**
 * The next watermark after copying `events`: the oldest query still waiting
 * for its outcome (it must be read again), else the newest event copied, else
 * what it was. A new load starts from nothing.
 */
export function nextWatermark(
  previous: Watermark | undefined,
  loadId: string | null,
  events: SpeEvent[],
  now: Date,
): Watermark {
  const settled = new Set(settledEvents(events, now).map((e) => e.eventId));
  const waiting = events
    .filter((e) => !settled.has(e.eventId))
    .map((e) => e.at)
    .sort();
  if (waiting.length > 0) return { loadId, through: waiting[0] };
  const newest = events
    .map((e) => e.at)
    .sort()
    .at(-1);
  if (newest) return { loadId, through: newest };
  return previous && previous.loadId === loadId
    ? previous
    : { loadId, through: null };
}

async function loadWatermarks(): Promise<void> {
  if (watermarksLoaded) return;
  const session = driver.session({
    database: "neo4j",
    defaultAccessMode: neo4j.session.READ,
  });
  try {
    const res = await session.run(
      `MATCH (w:SpeWorkspace)
       WHERE w.eventsSyncedThrough IS NOT NULL
       RETURN w.speId AS id, w.eventsLoadId AS loadId,
              w.eventsSyncedThrough AS through`,
    );
    for (const r of res.records) {
      watermarks.set(String(r.get("id")), {
        loadId: str(r.get("loadId")),
        through: str(r.get("through")),
      });
    }
    watermarksLoaded = true;
  } finally {
    await session.close();
  }
}

async function saveWatermark(id: string, w: Watermark): Promise<void> {
  const before = watermarks.get(id);
  watermarks.set(id, w);
  const same = before
    ? before.loadId === w.loadId && before.through === w.through
    : w.through === null;
  if (same) return;
  const session = driver.session({ database: "neo4j" });
  try {
    await session.executeWrite((tx) =>
      tx.run(
        `MERGE (w:SpeWorkspace {speId: $id})
           ON CREATE SET w.createdAt = datetime()
         SET w.eventsLoadId = $loadId, w.eventsSyncedThrough = $through`,
        { id, loadId: w.loadId, through: w.through },
      ),
    );
  } finally {
    await session.close();
  }
}

/**
 * One SPE event on the chain `spe`, in a transaction of its own (never in a
 * batch with a query's record), with the auditor's fields as node properties.
 */
async function appendSpeEvent(
  e: SpeEvent,
  now: () => Date,
): Promise<ChainedEvent> {
  const key = `spe:${e.eventId}`;
  const ev = await appendAuditEventAlone(
    SPE_CHAIN,
    buildSpeAuditEvent(e, { recorded: now().toISOString() }),
    {
      participantId: e.speId,
      outcome: e.outcome,
      dedupeKey: key,
      // What the auditor filters on, as node properties (#774).
      properties: {
        speId: e.speId,
        permitId: e.permitId,
        policyHash: e.policyHash,
        teeType: e.teeType,
        attestationScope: e.attestationScope,
        simulated: e.simulated,
        // One query from the hub's entry to every workspace's (ADR-100
        // decision 4).
        ...(typeof e.detail.federationQueryId === "string"
          ? { federationQueryId: e.detail.federationQueryId }
          : {}),
      },
    },
  );
  synced.add(key);
  return ev;
}

/**
 * Appends every event a workspace recorded and the hub has not, and a
 * spe.workspace_destroyed for a load that has been replaced. Returns what it
 * appended. Never throws: the next run tries again.
 */
export async function syncSpeAudit(
  reads: Array<{ id: string; read: WorkspaceRead | null }>,
  now: () => Date = () => new Date(),
): Promise<ChainedEvent[]> {
  const appended: ChainedEvent[] = [];
  for (const { id, read } of reads) {
    if (!read) continue;
    try {
      const destroyed = await noteLoad(id, read, now);
      const at = now();
      for (const e of [...destroyed, ...settledEvents(read.events, at)]) {
        if (synced.has(`spe:${e.eventId}`)) continue;
        const ev = await appendSpeEvent(e, now);
        if (!ev.duplicate) appended.push(ev);
      }
      // Only once every event read is on the chain: a failed append leaves
      // the watermark where it was, so the next run reads that event again.
      await saveWatermark(
        id,
        nextWatermark(
          watermarks.get(id),
          str(read.attestation?.loadId),
          read.events,
          at,
        ),
      );
    } catch (err) {
      logger.warn({ err, spe: id }, "SPE events not yet on the audit chain");
    }
  }
  return appended;
}

/**
 * Compares the workspace's current load with the last one the hub saw, keeps
 * the new one, and returns the destroyed event for the old one when they
 * differ.
 */
async function noteLoad(
  id: string,
  read: WorkspaceRead,
  now: () => Date,
): Promise<SpeEvent[]> {
  const a = read.attestation;
  const loadId = str(a?.loadId);
  if (!a || !loadId || a.status === "loading") return [];
  const session = driver.session({ database: "neo4j" });
  try {
    const res = await session.executeWrite((tx) =>
      tx.run(
        `MERGE (w:SpeWorkspace {speId: $id})
           ON CREATE SET w.createdAt = datetime()
         WITH w, w {.*} AS before
         SET w.loadId = $loadId, w.permitId = $permitId,
             w.policyHash = $policyHash, w.teeType = $teeType,
             w.attestationScope = $attestationScope,
             w.simulated = $simulated, w.seenAt = $now
         RETURN before`,
        {
          id,
          loadId,
          permitId: str(a.permitId),
          policyHash: str(a.policyHash),
          teeType: str(a.teeType) ?? "none",
          attestationScope: str(a.attestationScope) ?? "none",
          simulated: a.simulated !== false,
          now: now().toISOString(),
        },
      ),
    );
    const before = res.records[0]?.get("before") as Record<
      string,
      unknown
    > | null;
    const previous = str(before?.loadId);
    if (!previous || previous === loadId) return [];
    return [
      {
        eventId: `destroyed-${previous}`,
        type: "spe.workspace_destroyed",
        at: str(before?.seenAt) ?? now().toISOString(),
        outcome: "success",
        speId: id,
        permitId: str(before?.permitId),
        policyHash: str(before?.policyHash),
        teeType: str(before?.teeType) ?? "none",
        attestationScope: str(before?.attestationScope) ?? "none",
        simulated: before?.simulated !== false,
        loadId: previous,
        detail: {
          replacedBy: loadId,
          note: "the workspace answered with a new load; its memory-backed store went with the old one",
        },
      },
    ];
  } finally {
    await session.close();
  }
}

// ---- Art. 71 opt-outs into the workspaces (ADR-062) -------------------------

/**
 * The key the extract gave each node (services/spe-loader, nodeKey()): its
 * `id`, `resourceId` or `code`, the elementId only when it has none. The
 * workspace's copy carries it as `_speKey`.
 */
const HUB_OPTED_OUT = `
MATCH (n:${OPTED_OUT_LABEL})
WHERE any(l IN labels(n) WHERE l IN $labels)
WITH n, head([l IN $labels WHERE l IN labels(n)]) AS label
RETURN label,
       CASE
         WHEN n.id IS NOT NULL AND toString(n.id) <> '' THEN toString(n.id)
         WHEN n.resourceId IS NOT NULL AND toString(n.resourceId) <> '' THEN toString(n.resourceId)
         WHEN n.code IS NOT NULL AND toString(n.code) <> '' THEN toString(n.code)
         ELSE elementId(n)
       END AS key`;

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The hub's opted-out persons, as {label: keys} for the person-level labels. */
export async function hubOptOuts(hub: Driver): Promise<Map<string, string[]>> {
  const session = hub.session({
    database: "neo4j",
    defaultAccessMode: neo4j.session.READ,
  });
  try {
    const res = await withTimeout(
      session.run(
        HUB_OPTED_OUT,
        { labels: [...PERSON_LABELS] },
        { timeout: SPE_READ_TIMEOUT_MS },
      ),
      SPE_READ_TIMEOUT_MS,
      "hub opt-out read",
    );
    const byLabel = new Map<string, string[]>();
    for (const r of res.records) {
      const label = String(r.get("label"));
      const list = byLabel.get(label) ?? [];
      list.push(String(r.get("key")));
      byLabel.set(label, list);
    }
    return byLabel;
  } finally {
    await withTimeout(session.close(), 2000, "hub session close").catch(
      () => undefined,
    );
  }
}

export interface OptOutChange {
  added: number;
  removed: number;
}

/**
 * Puts OptedOut on the workspace's copies of the hub's opted-out persons and
 * takes it off every copy the hub no longer marks. Only nodes the loader
 * wrote (`_speKey`) are touched; idempotent; one write transaction.
 */
export async function applyOptOuts(
  workspace: Driver,
  byLabel: Map<string, string[]>,
): Promise<OptOutChange> {
  const session = workspace.session({ database: "neo4j" });
  try {
    return await withTimeout(
      session.executeWrite(async (tx) => {
        let added = 0;
        let removed = 0;
        for (const label of PERSON_LABELS) {
          if (!IDENTIFIER.test(label)) continue;
          const keys = byLabel.get(label) ?? [];
          if (keys.length > 0) {
            const a = await tx.run(
              `UNWIND $keys AS k
               MATCH (n:\`${label}\` {_speKey: k})
               WHERE NOT n:${OPTED_OUT_LABEL}
               SET n:${OPTED_OUT_LABEL}
               RETURN count(n) AS c`,
              { keys },
            );
            added += neo4j.integer.toNumber(a.records[0]?.get("c") ?? 0);
          }
          const r = await tx.run(
            `MATCH (n:\`${label}\`:${OPTED_OUT_LABEL})
             WHERE n._speKey IS NOT NULL AND NOT n._speKey IN $keys
             REMOVE n:${OPTED_OUT_LABEL}
             RETURN count(n) AS c`,
            { keys },
          );
          removed += neo4j.integer.toNumber(r.records[0]?.get("c") ?? 0);
        }
        return { added, removed };
      }),
      SPE_READ_TIMEOUT_MS * 3,
      "SPE opt-out write",
    );
  } finally {
    await withTimeout(session.close(), 2000, "SPE session close").catch(
      () => undefined,
    );
  }
}

/** The audit record of an opt-out sync: counts only, never who. */
export function optOutEvent(
  id: string,
  read: WorkspaceRead | null,
  change: OptOutChange,
  optedOutInHub: number,
  now: () => Date,
): SpeEvent {
  const a = read?.attestation ?? null;
  return {
    eventId: randomUUID(),
    type: "spe.optout_synced",
    at: now().toISOString(),
    outcome: "success",
    speId: id,
    permitId: str(a?.permitId),
    policyHash: str(a?.policyHash),
    teeType: str(a?.teeType) ?? "none",
    attestationScope: str(a?.attestationScope) ?? "none",
    simulated: a ? a.simulated !== false : true,
    loadId: str(a?.loadId),
    detail: {
      optedOutAdded: change.added,
      optedOutRemoved: change.removed,
      optedOutInHub,
    },
  };
}

/**
 * Carries the hub's opt-outs into every connected workspace and records each
 * change. The hub graph itself, while it is SPE-1, needs nothing: it is where
 * the label is set.
 */
export async function syncOptOuts(
  hub: Driver,
  workspaces: Array<{ id: string; driver: Driver; read: WorkspaceRead | null }>,
  now: () => Date = () => new Date(),
): Promise<Array<{ id: string } & OptOutChange>> {
  if (workspaces.length === 0) return [];
  const byLabel = await hubOptOuts(hub);
  const optedOutInHub = [...byLabel.values()].reduce((n, k) => n + k.length, 0);
  const out: Array<{ id: string } & OptOutChange> = [];
  for (const w of workspaces) {
    try {
      const change = await applyOptOuts(w.driver, byLabel);
      out.push({ id: w.id, ...change });
      if (change.added + change.removed > 0) {
        logger.info(
          { spe: w.id, added: change.added, removed: change.removed },
          "Art. 71 opt-outs synced into the SPE workspace",
        );
        await appendSpeEvent(
          optOutEvent(w.id, w.read, change, optedOutInHub, now),
          now,
        );
      }
    } catch (err) {
      logger.warn(
        { err, spe: w.id },
        "Art. 71 opt-outs not yet synced into the SPE workspace",
      );
    }
  }
  return out;
}

// ---- when each workspace was last queried (ADR-072) -------------------------
//
// The workspaces start on demand and stop themselves when idle. The proxy is
// the one that queries them, so it keeps when it last did: in memory on the
// query path (no write there, so a query never waits on it), merged into the
// hub's (:SpeWorkspace {speId}).lastQueriedAt by the sync, and read back from
// there, so every replica reports the latest of all of them.

const lastQueried = new Map<string, string>();
const dirty = new Set<string>();

/** Called by the federated paths for every workspace they asked. */
export function noteSpeQueried(
  ids: readonly string[],
  now: Date = new Date(),
): void {
  const at = now.toISOString();
  for (const id of ids) {
    const prev = lastQueried.get(id);
    if (!prev || prev < at) {
      lastQueried.set(id, at);
      dirty.add(id);
    }
  }
}

export function speLastQueriedAt(id: string): string | null {
  return lastQueried.get(id) ?? null;
}

export function resetSpeActivity(): void {
  lastQueried.clear();
  dirty.clear();
}

/**
 * Writes this replica's newer query times to the hub and reads back every
 * replica's. ISO-8601 UTC strings compare in time order. Never throws.
 */
export async function syncSpeActivity(hub: Driver): Promise<void> {
  if (dirty.size > 0) {
    const rows = [...dirty].map((id) => ({ id, at: lastQueried.get(id) }));
    const session = hub.session({ database: "neo4j" });
    try {
      await withTimeout(
        session.executeWrite((tx) =>
          tx.run(
            `UNWIND $rows AS r
             MERGE (w:SpeWorkspace {speId: r.id})
               ON CREATE SET w.createdAt = datetime(), w.lastQueriedAt = r.at
               ON MATCH SET w.lastQueriedAt =
                 CASE WHEN w.lastQueriedAt IS NULL OR w.lastQueriedAt < r.at
                      THEN r.at ELSE w.lastQueriedAt END`,
            { rows },
          ),
        ),
        SPE_READ_TIMEOUT_MS,
        "SPE activity write",
      );
      for (const r of rows) dirty.delete(r.id);
    } catch (err) {
      logger.warn({ err }, "SPE query times not yet on the hub");
    } finally {
      await withTimeout(session.close(), 2000, "hub session close").catch(
        () => undefined,
      );
    }
  }
  const session = hub.session({
    database: "neo4j",
    defaultAccessMode: neo4j.session.READ,
  });
  try {
    const res = await withTimeout(
      session.run(
        `MATCH (w:SpeWorkspace) WHERE w.lastQueriedAt IS NOT NULL
         RETURN w.speId AS speId, w.lastQueriedAt AS at`,
        {},
        { timeout: SPE_READ_TIMEOUT_MS },
      ),
      SPE_READ_TIMEOUT_MS,
      "SPE activity read",
    );
    for (const r of res?.records ?? []) {
      const id = r.get("speId");
      const at = r.get("at");
      if (typeof id !== "string" || typeof at !== "string") continue;
      const prev = lastQueried.get(id);
      if (!prev || prev < at) lastQueried.set(id, at);
    }
  } catch (err) {
    logger.warn({ err }, "SPE query times not read from the hub");
  } finally {
    await withTimeout(session.close(), 2000, "hub session close").catch(
      () => undefined,
    );
  }
}

// ---- the sync ----------------------------------------------------------------

let running = false;
let timer: NodeJS.Timeout | null = null;
let first: NodeJS.Timeout | null = null;

/** The workspaces the proxy has a driver for (not the hub graph as SPE-1). */
function workspaceTargets(): Array<{ id: "SPE-1" | "SPE-2"; driver: Driver }> {
  const out: Array<{ id: "SPE-1" | "SPE-2"; driver: Driver }> = [];
  if (spe1IsWorkspace() && spe1Driver)
    out.push({ id: "SPE-1", driver: spe1Driver });
  if (spe2Driver) out.push({ id: "SPE-2", driver: spe2Driver });
  return out;
}

/**
 * One run of the sync: read every workspace, carry the opt-outs in, append
 * the events. A run that finds the previous one still going is skipped
 * (false), so a slow workspace cannot pile runs up. Never throws.
 */
export async function runSpeSync(
  now: () => Date = () => new Date(),
): Promise<boolean> {
  if (running) {
    logger.info("SPE sync still running; this tick is skipped");
    return false;
  }
  running = true;
  try {
    await loadWatermarks().catch((err) =>
      logger.warn(
        { err },
        "SPE event watermarks not read; reading every event",
      ),
    );
    const reads = await readAll(new Set(), eventsWanted);
    const readOf = new Map(reads.map(({ target, read }) => [target.id, read]));
    await syncOptOuts(
      driver,
      workspaceTargets().map((w) => ({ ...w, read: readOf.get(w.id) ?? null })),
      now,
    ).catch((err) => logger.warn({ err }, "SPE opt-out sync failed"));
    await syncSpeAudit(
      reads.map(({ target, read }) => ({ id: target.id, read })),
      now,
    );
    // ADR-105: a workspace without its attested certificate is not readable,
    // so its refusal is recorded from what the proxy sees of the handshake.
    await syncSpeChannels({
      hub: driver,
      append: (e) => appendSpeEvent(e, now),
      now,
    });
    await syncSpeActivity(driver);
    return true;
  } catch (err) {
    logger.warn({ err }, "SPE sync failed");
    return true;
  } finally {
    running = false;
  }
}

/**
 * The sync on a timer: once a few seconds after startup, then every
 * SPE_AUDIT_SYNC_MS. Only when a workspace is configured.
 */
export function startSpeSync(): void {
  if (timer || !(spe1IsWorkspace() || NEO4J_SPE2_URI) || SPE_AUDIT_SYNC_MS <= 0)
    return;
  first = setTimeout(
    () => void runSpeSync(),
    Math.min(5000, SPE_AUDIT_SYNC_MS),
  );
  first.unref();
  timer = setInterval(() => void runSpeSync(), SPE_AUDIT_SYNC_MS);
  timer.unref();
}

export function stopSpeSync(): void {
  if (first) clearTimeout(first);
  if (timer) clearInterval(timer);
  first = null;
  timer = null;
}
