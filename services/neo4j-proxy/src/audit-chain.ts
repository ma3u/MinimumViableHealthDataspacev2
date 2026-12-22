/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash, randomUUID } from "node:crypto";
import type { Response } from "express";
import neo4j, { type Record as Neo4jRecord } from "neo4j-driver";
import { driver } from "./db.js";
import { currentLoadTest, logger } from "./logger.js";

// ---------------------------------------------------------------------------
// Tamper-evident query audit (ADR-045, plane 2; #418)
// ---------------------------------------------------------------------------
//
// Every NLQ and federated query leaves a FHIR R4 AuditEvent in the IHE BALP
// "Query" shape, chained to the one before it: each record carries the hash
// of its predecessor, and its own hash is SHA-256 over the RFC 8785 canonical
// JSON of {chain, seq, prevHash, resource}. Changing, removing or reordering
// any record breaks every hash after it, which verifyChain() reports.
//
// Decided 2026-10-04 on #418:
//   - fail closed: a query whose record cannot be written is not answered;
//   - no plaintext: the question and the generated Cypher are stored as
//     SHA-256 only (Cypher can carry values from the question, such as a
//     name), so the trail itself holds no health or identifying data;
//   - first slice: NLQ and federated queries.
//
// The chain is serialised on one (:AuditChain) head node: the write
// transaction locks it before reading seq and head, so two concurrent queries
// cannot both extend the same predecessor.
//
// Records are written in batches (#519). One lock and one transaction per
// query made the chain the ceiling for every audited query: one Neo4j write
// at a time, platform-wide. Now a call enqueues its record and the writer
// takes everything queued while the previous transaction ran, locks each
// chain once, numbers and hashes the records in queue order, and writes them
// in one transaction. Each caller still resolves only once its own record is
// committed, and rejects if the transaction fails, so nothing about fail
// closed changes; the chain in the database is the same single chain.
//
// Batching does nothing for the connector's callbacks (#1451): EDC 1.0 runs
// every asynchronous event subscriber on one thread
// (RuntimeCoreServicesExtension, Executors.newFixedThreadPool(1)), and its
// callback client waits for each answer, so callbacks arrive one at a time
// and each is a batch of one. What a callback waits for is one transaction,
// and that transaction used to look its EDC event id up by scanning every
// audit record of every chain, since no index held dedupeKey: about 130 ms
// on Azure on 2026-12-22, with some 50,000 records on the dsp chain alone,
// and longer with every load test. DEDUPE_INDEX makes the lookup a seek,
// whatever the size of the trail.

export const QUERY_CHAIN = "query";
export const GENESIS_HASH = "0".repeat(64);
const PROXY = "mvhd-neo4j-proxy";

/**
 * RFC 8785 (JCS) canonical JSON for the values an audit record holds:
 * objects (keys sorted by UTF-16 code units, which is what Array.sort does),
 * arrays, strings, finite numbers, booleans and null. JSON.stringify already
 * serialises strings and numbers the way JCS requires (ECMAScript rules).
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new Error("canonicalJson: non-finite number");
    return JSON.stringify(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .join(",")}}`;
  }
  throw new Error(`canonicalJson: unsupported type ${typeof value}`);
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** The permit a query ran under (Art. 68): its id and stated purpose (#779). */
export interface AuditPermit {
  permitId: string;
  purpose: string | null;
}

/**
 * The permits in the caller's ODRL scope, as the audit records them. The UI
 * puts the participant's valid permits in the scope (resolveOdrlScope); a
 * caller without a scope, or a data holder querying its own data, has none.
 */
export function auditPermits(
  scope: { permits?: AuditPermit[] } | undefined,
): AuditPermit[] | undefined {
  const permits = (scope?.permits ?? []).filter(
    (p) => typeof p?.permitId === "string" && p.permitId.length > 0,
  );
  return permits.length
    ? permits.map((p) => ({ permitId: p.permitId, purpose: p.purpose ?? null }))
    : undefined;
}

export interface QueryAuditInput {
  participantId?: string;
  question: string;
  cypher: string | null;
  method: string;
  resultCount: number;
  odrlEnforced: boolean;
  /** "refused" for a query the proxy blocked; reason says which guard. */
  outcome: "success" | "refused";
  reason?: string;
  federated?: {
    contributors: string[];
    aggregateSuppressed: boolean;
    suppressionReason: string | null;
  };
  /** The k6 run that sent this query (X-Load-Test), so test traffic stays told apart (#571). */
  loadTest?: string;
  /** The permits the query ran under, so each agent query is tied to one (#779). */
  permits?: AuditPermit[];
  /** The id of a federated query, the same in every workspace's log (ADR-100). */
  federationQueryId?: string;
}

/** FHIR R4 AuditEvent, BALP Query pattern, with no plaintext query. */
export function buildQueryAuditEvent(
  input: QueryAuditInput,
  meta: { id: string; recorded: string },
): Record<string, unknown> {
  const detail = (type: string, value: string) => ({
    type,
    valueString: value,
  });
  const details = [
    detail("questionSha256", sha256Hex(input.question)),
    detail("cypherSha256", sha256Hex(input.cypher ?? "")),
    detail("method", input.method),
    detail("resultCount", String(input.resultCount)),
    detail("odrlEnforced", String(input.odrlEnforced)),
  ];
  if (input.federated) {
    details.push(
      detail("contributors", input.federated.contributors.join(",")),
      detail(
        "aggregateSuppressed",
        String(input.federated.aggregateSuppressed),
      ),
    );
    if (input.federated.suppressionReason) {
      details.push(
        detail("suppressionReason", input.federated.suppressionReason),
      );
    }
  }
  if (input.permits?.length) {
    details.push(
      detail("permitIds", input.permits.map((p) => p.permitId).join(",")),
      detail(
        "permitPurposes",
        input.permits.map((p) => p.purpose ?? "").join(","),
      ),
    );
  }
  if (input.loadTest) details.push(detail("loadTest", input.loadTest));
  if (input.federationQueryId) {
    details.push(detail("federationQueryId", input.federationQueryId));
  }
  return {
    resourceType: "AuditEvent",
    id: meta.id,
    meta: {
      profile: [
        "https://profiles.ihe.net/ITI/BALP/StructureDefinition/IHE.BasicAudit.Query",
      ],
    },
    type: {
      system: "http://dicom.nema.org/resources/ontology/DCM",
      code: "110112",
      display: "Query",
    },
    subtype: [
      {
        system: "http://hl7.org/fhir/restful-interaction",
        code: "search",
        display: "search",
      },
    ],
    action: "E",
    recorded: meta.recorded,
    outcome: input.outcome === "success" ? "0" : "4",
    ...(input.reason ? { outcomeDesc: input.reason } : {}),
    agent: [
      {
        who: { identifier: { value: input.participantId ?? "anonymous" } },
        requestor: true,
      },
      { who: { display: PROXY }, requestor: false },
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
    entity: [
      {
        type: {
          system: "http://terminology.hl7.org/CodeSystem/audit-entity-type",
          code: "2",
          display: "System Object",
        },
        role: {
          system: "http://terminology.hl7.org/CodeSystem/object-role",
          code: "24",
          display: "Query",
        },
        detail: details,
      },
    ],
  };
}

export interface ChainedEvent {
  chain: string;
  seq: number;
  prevHash: string;
  hash: string;
  resource: Record<string, unknown>;
  /** Set when the chain already held this event (same dedupeKey). */
  duplicate?: boolean;
}

export function chainEvent(
  resource: Record<string, unknown>,
  chain: string,
  seq: number,
  prevHash: string,
): ChainedEvent {
  const hash = sha256Hex(canonicalJson({ chain, seq, prevHash, resource }));
  return { chain, seq, prevHash, hash, resource };
}

export type ChainCheck =
  | { ok: true; count: number; head: string }
  | { ok: false; seq: number; reason: string };

/**
 * Checks a chain record by record, in seq order from its first one, and keeps
 * only the previous hash: a chain of any length takes the same memory.
 * `next` returns the check once it has failed, else null.
 */
export function chainChecker(): {
  next(e: ChainedEvent): ChainCheck | null;
  done(): ChainCheck;
} {
  let prev = GENESIS_HASH;
  let count = 0;
  let failed: ChainCheck | null = null;
  const fail = (seq: number, reason: string): ChainCheck =>
    (failed = { ok: false, seq, reason });
  return {
    next(e) {
      if (failed) return failed;
      if (e.seq !== count + 1)
        return fail(e.seq, `expected seq ${count + 1}, found ${e.seq}`);
      if (e.prevHash !== prev)
        return fail(
          e.seq,
          "prevHash does not match the previous record's hash",
        );
      if (chainEvent(e.resource, e.chain, e.seq, e.prevHash).hash !== e.hash)
        return fail(e.seq, "hash does not match the record's content");
      prev = e.hash;
      count += 1;
      return null;
    },
    done: () => failed ?? { ok: true, count, head: prev },
  };
}

/** Checks a chain read back in seq order, from its first record. */
export function verifyChain(events: ChainedEvent[]): ChainCheck {
  const checker = chainChecker();
  for (const e of events) if (checker.next(e)) break;
  return checker.done();
}

function toNumber(v: unknown): number {
  return neo4j.isInt(v) ? (v as { toNumber(): number }).toNumber() : Number(v);
}

/**
 * Appends one query audit record to the chain in Neo4j. Resolves only once
 * the record is committed; rejects otherwise, and the caller must then not
 * release the query's results (fail closed).
 */
export async function appendQueryAudit(
  input: QueryAuditInput,
): Promise<ChainedEvent> {
  const loadTest = input.loadTest ?? currentLoadTest();
  const resource = buildQueryAuditEvent(
    loadTest ? { ...input, loadTest } : input,
    {
      id: randomUUID(),
      recorded: new Date().toISOString(),
    },
  );
  return appendAuditEvent(QUERY_CHAIN, resource, {
    participantId: input.participantId ?? "anonymous",
    outcome: input.outcome,
    ...(input.federationQueryId
      ? { properties: { federationQueryId: input.federationQueryId } }
      : {}),
  });
}

export interface AuditIndex {
  /** Indexed on the node for the UI and queries; the resource is the record. */
  participantId: string;
  outcome: string;
  /**
   * A key the same event always carries, such as an EDC event id. An event
   * whose key the chain already holds is not appended again, so a retried
   * callback leaves one record, and the existing one is returned.
   */
  dedupeKey?: string;
  /**
   * Further properties of the (:AuditEvent) node, for the readers that filter
   * on them (the SPE events: speId, permitId, policyHash, teeType,
   * attestationScope, simulated; #774). Indexing only, outside the hash: the
   * resource is the record and holds the same values.
   */
  properties?: Record<string, string | boolean | null>;
}

/**
 * Appends one AuditEvent resource to a chain. Resolves once committed,
 * rejects otherwise. The record is written with whatever else is queued, in
 * one transaction that holds the chain's (:AuditChain) head lock.
 */
export async function appendAuditEvent(
  chain: string,
  resource: Record<string, unknown>,
  index: AuditIndex,
): Promise<ChainedEvent> {
  if (!driver) throw new Error("audit: no Neo4j driver");
  // A record that cannot be serialised fails here, alone, before it joins a
  // batch whose other members it would otherwise take down with it.
  canonicalJson(resource);
  return new Promise<ChainedEvent>((resolve, reject) => {
    queue.push({ chain, resource, index, resolve, reject });
    // One microtask later, so records enqueued in the same tick share a batch.
    queueMicrotask(() => void flush());
  });
}

/**
 * Appends one record in a transaction of its own, outside the shared queue.
 * For background writers (the SPE sync, #774): a failure of theirs must never
 * share a batch with a query's record, whose caller would then answer 503.
 * The chain head is still locked, so the chain stays one chain.
 */
export async function appendAuditEventAlone(
  chain: string,
  resource: Record<string, unknown>,
  index: AuditIndex,
): Promise<ChainedEvent> {
  if (!driver) throw new Error("audit: no Neo4j driver");
  canonicalJson(resource);
  const [event] = await writeBatch([
    {
      chain,
      resource,
      index,
      resolve: () => undefined,
      reject: () => undefined,
    },
  ]);
  return event;
}

interface PendingRecord {
  chain: string;
  resource: Record<string, unknown>;
  index: AuditIndex;
  resolve: (event: ChainedEvent) => void;
  reject: (err: unknown) => void;
}

/** Records waiting for the next transaction, in arrival order. */
const queue: PendingRecord[] = [];
let flushing = false;
/** Upper bound for one transaction; the rest waits for the next one. */
const BATCH_MAX = Math.max(
  1,
  parseInt(process.env.AUDIT_BATCH_MAX ?? "100", 10) || 100,
);

/** Writes batches until the queue is empty. One flush runs at a time. */
async function flush(): Promise<void> {
  if (flushing) return;
  flushing = true;
  try {
    while (queue.length > 0) {
      const batch = queue.splice(0, BATCH_MAX);
      try {
        const events = await writeBatch(batch);
        batch.forEach((p, i) => p.resolve(events[i]));
      } catch (err) {
        // Fail closed for everyone in the transaction: none was committed.
        batch.forEach((p) => p.reject(err));
      }
    }
  } finally {
    flushing = false;
  }
}

/**
 * The index the dedupe lookup needs. Without it each lookup read every
 * (:AuditEvent) of every chain, inside the transaction that holds the
 * chain's head lock, once per keyed record (#1451). init-schema.cypher
 * declares it too; the proxy creates it as well, because the live graph only
 * runs init-schema on a reset.
 */
export const DEDUPE_INDEX =
  "CREATE INDEX audit_event_chain_dedupe IF NOT EXISTS FOR (e:AuditEvent) ON (e.chain, e.dedupeKey)";

/** The records a batch's keys already have on their chains. */
export const DEDUPE_LOOKUP = `UNWIND $keys AS k
           MATCH (e:AuditEvent {chain: k.chain, dedupeKey: k.key})
           RETURN k.chain AS chain, k.key AS key, e.seq AS seq,
                  e.prevHash AS prevHash, e.hash AS hash, e.resource AS resource`;

/**
 * One transaction for a batch: lock each chain's head (in a fixed order, so
 * two replicas never wait on each other), find the keys the chains already
 * hold, then number, hash and write the rest in queue order.
 */
async function writeBatch(batch: PendingRecord[]): Promise<ChainedEvent[]> {
  if (!driver) throw new Error("audit: no Neo4j driver");
  // Before the first keyed write only; a write goes ahead without the index,
  // as slowly as it always did, if it cannot be created.
  if (batch.some((p) => p.index.dedupeKey)) await ensureIndex(DEDUPE_INDEX);
  const session = driver.session({ database: "neo4j" });
  try {
    const events = await session.executeWrite(async (tx) => {
      const heads = new Map<string, { seq: number; head: string }>();
      for (const chain of [...new Set(batch.map((p) => p.chain))].sort()) {
        // SET before RETURN: takes the head node's write lock first, so the
        // seq and head read below cannot change until this commits.
        const head = await tx.run(
          `MERGE (c:AuditChain {id: $chain})
             ON CREATE SET c.seq = 0, c.head = $genesis
           SET c.lockedAt = datetime()
           RETURN c.seq AS seq, c.head AS head`,
          { chain, genesis: GENESIS_HASH },
        );
        const record = head.records[0];
        heads.set(chain, {
          seq: toNumber(record.get("seq")),
          head: String(record.get("head")),
        });
      }

      // An event whose key the chain already holds is not appended again, so
      // a retried callback leaves one record; the same key twice in one batch
      // leaves one record too.
      const dedupeId = (p: PendingRecord) =>
        p.index.dedupeKey ? `${p.chain}\u0000${p.index.dedupeKey}` : null;
      const known = new Map<string, ChainedEvent>();
      const keyed = batch.filter((p) => p.index.dedupeKey);
      if (keyed.length > 0) {
        const seen = await tx.run(DEDUPE_LOOKUP, {
          keys: keyed.map((p) => ({
            chain: p.chain,
            key: p.index.dedupeKey,
          })),
        });
        for (const r of seen.records) {
          known.set(`${String(r.get("chain"))}\u0000${String(r.get("key"))}`, {
            chain: String(r.get("chain")),
            seq: toNumber(r.get("seq")),
            prevHash: String(r.get("prevHash")),
            hash: String(r.get("hash")),
            resource: JSON.parse(String(r.get("resource"))),
            duplicate: true,
          });
        }
      }

      const out: ChainedEvent[] = [];
      const rows: Array<Record<string, unknown>> = [];
      for (const p of batch) {
        const key = dedupeId(p);
        const prior = key ? known.get(key) : undefined;
        if (prior) {
          out.push(prior);
          continue;
        }
        const head = heads.get(p.chain)!;
        const event = chainEvent(p.resource, p.chain, head.seq + 1, head.head);
        head.seq = event.seq;
        head.head = event.hash;
        out.push(event);
        if (key) known.set(key, { ...event, duplicate: true });
        rows.push({
          chain: p.chain,
          id: p.resource.id,
          seq: neo4j.int(event.seq),
          prevHash: event.prevHash,
          hash: event.hash,
          recorded: p.resource.recorded,
          participantId: p.index.participantId,
          outcome: p.index.outcome,
          resource: canonicalJson(p.resource),
          dedupeKey: p.index.dedupeKey ?? null,
          eventType: auditType(p.resource),
          extra: p.index.properties ?? {},
        });
      }
      if (rows.length > 0) {
        await tx.run(
          `UNWIND $events AS ev
           CREATE (e:AuditEvent {
             id: ev.id, chain: ev.chain, seq: ev.seq, prevHash: ev.prevHash, hash: ev.hash,
             recorded: datetime(ev.recorded), participantId: ev.participantId,
             outcome: ev.outcome, resource: ev.resource, dedupeKey: ev.dedupeKey,
             eventType: ev.eventType
           })
           SET e += ev.extra`,
          { events: rows },
        );
        await tx.run(
          `UNWIND $heads AS h
           MATCH (c:AuditChain {id: h.chain})
           SET c.seq = h.seq, c.head = h.head`,
          {
            heads: [...heads].map(([chain, h]) => ({
              chain,
              seq: neo4j.int(h.seq),
              head: h.head,
            })),
          },
        );
      }
      return out;
    });
    // A Plane 1 copy for dashboards (ADR-045 decision 12): what kind of
    // record, never who or which data. The chain stays the evidence.
    const committedAt = Date.now();
    events.forEach((committed, i) => {
      const { chain, resource, index } = batch[i];
      if (committed.duplicate) {
        logger.info(
          { audit: { chain, seq: committed.seq } },
          "audit duplicate ignored",
        );
        return;
      }
      // How long after the connector reported it the event was on the chain:
      // what a load test reads to see whether the trail keeps up (#1451).
      const reportedAt = Date.parse(detailValue(resource, "edcEventAt") ?? "");
      logger.info(
        {
          audit: {
            chain,
            seq: committed.seq,
            type: auditType(resource),
            outcome: index.outcome,
            source: detailValue(resource, "source"),
            demo: detailValue(resource, "demo") === "true",
            ...(detailValue(resource, "loadTest")
              ? { load_test: detailValue(resource, "loadTest") }
              : {}),
            ...(Number.isFinite(reportedAt)
              ? { lag_ms: committedAt - reportedAt }
              : {}),
            batch: batch.length,
          },
        },
        "audit recorded",
      );
    });
    return events;
  } finally {
    await session.close();
  }
}

/** The record's kind: its first subtype code (search, transfer-process.started, ...). */
export function auditType(resource: Record<string, unknown>): string {
  const subtype = resource.subtype as Array<{ code?: string }> | undefined;
  return subtype?.[0]?.code ?? "unknown";
}

function detailValue(
  resource: Record<string, unknown>,
  type: string,
): string | undefined {
  for (const entity of (resource.entity ?? []) as Array<{
    detail?: Array<{ type: string; valueString?: string }>;
  }>) {
    const found = entity.detail?.find((d) => d.type === type);
    if (found) return found.valueString;
  }
  return undefined;
}

export interface AuditSummary {
  seq: number;
  recorded: string;
  type: string;
  outcome: string;
  outcomeDesc?: string;
  agents: string[];
  entities: Record<string, string>;
  source?: string;
  demo: boolean;
  /** Set when a load test run wrote the record (#571). */
  loadTest?: string;
  hash: string;
}

/**
 * One record reduced to what an operator scans in a table: what happened,
 * how it ended, who took part and under which agreement and permit. The
 * query chain stores questions as hashes only, so nothing here is health data.
 */
export function summarize(event: ChainedEvent): AuditSummary {
  const r = event.resource;
  const entities: Record<string, string> = {};
  for (const e of (r.entity ?? []) as Array<{
    what?: { identifier?: { system?: string; value?: string } };
  }>) {
    const id = e.what?.identifier;
    if (id?.system && id.value)
      entities[id.system.replace(/^urn:/, "")] = id.value;
  }
  return {
    seq: event.seq,
    recorded: String(r.recorded),
    type: auditType(r),
    outcome: String(r.outcome),
    ...(r.outcomeDesc ? { outcomeDesc: String(r.outcomeDesc) } : {}),
    agents: (
      (r.agent ?? []) as Array<{
        who?: { identifier?: { value?: string }; display?: string };
      }>
    )
      .map((a) => a.who?.identifier?.value ?? a.who?.display ?? "")
      .filter(Boolean),
    entities,
    source: detailValue(r, "source"),
    demo: detailValue(r, "demo") === "true",
    ...(detailValue(r, "loadTest")
      ? { loadTest: detailValue(r, "loadTest") }
      : {}),
    hash: event.hash,
  };
}

// ---- Reading the trail back --------------------------------------------------
//
// Grafana's dashboards ask for the same thing once per panel: each chain's
// check three times, the counts of a range up to ten times. Each request used
// to read every record into memory, and with 46,811 records on the dsp chain
// that was more than the proxy's 512 MB: opening the audit dashboard took it
// down (2026-12-22). So the records are streamed, and requests for the same
// thing share one read.

/** Records the driver holds at a time while a chain is streamed. */
const STREAM_FETCH_SIZE = 500;
/** How long a finished read answers the next request for the same thing. */
export const READ_TTL_MS = 30_000;
const SHARED_READS_MAX = 64;
const sharedReads = new Map<
  string,
  { until: number; result: Promise<unknown> }
>();

/**
 * One read for everyone who asks for the same thing, while it runs and for
 * READ_TTL_MS after. A failed read is not kept: the next request tries again.
 */
export function sharedRead<T>(key: string, read: () => Promise<T>): Promise<T> {
  const now = Date.now();
  for (const [k, v] of sharedReads) if (now >= v.until) sharedReads.delete(k);
  const hit = sharedReads.get(key);
  if (hit) return hit.result as Promise<T>;
  while (sharedReads.size >= SHARED_READS_MAX) {
    sharedReads.delete(sharedReads.keys().next().value as string);
  }
  const result = read();
  const entry = { until: Infinity, result };
  sharedReads.set(key, entry);
  result.then(
    () => {
      entry.until = Date.now() + READ_TTL_MS;
    },
    () => {
      if (sharedReads.get(key) === entry) sharedReads.delete(key);
    },
  );
  return result;
}

/** For tests: forget what was read, and the index attempts. */
export function resetSharedReads(): void {
  sharedReads.clear();
  lastChecks.clear();
  ensuredIndexes.clear();
  failedIndexes.clear();
}

/**
 * Runs a read and hands over its records one at a time. The driver stops
 * asking Neo4j while its queue is full, so memory does not grow with the
 * result. `each` ends the read early by returning false.
 */
export async function streamRecords(
  cypher: string,
  params: Record<string, unknown>,
  each: (record: Neo4jRecord) => boolean | void,
): Promise<void> {
  if (!driver) throw new Error("audit: no Neo4j driver");
  const session = driver.session({
    database: "neo4j",
    fetchSize: STREAM_FETCH_SIZE,
  });
  try {
    for await (const record of session.run(cypher, params)) {
      if (each(record) === false) break;
    }
  } finally {
    await session.close();
  }
}

/** The last `limit` records of a chain, newest first. */
export async function readRecent(
  chain: string,
  limit: number,
): Promise<ChainedEvent[]> {
  if (!driver) throw new Error("audit: no Neo4j driver");
  const session = driver.session({ database: "neo4j" });
  try {
    const res = await session.run(
      `MATCH (e:AuditEvent {chain: $chain})
       RETURN e.seq AS seq, e.prevHash AS prevHash, e.hash AS hash, e.resource AS resource
       ORDER BY e.seq DESC LIMIT $limit`,
      { chain, limit: neo4j.int(limit) },
    );
    return res.records.map((r) => ({
      chain,
      seq: toNumber(r.get("seq")),
      prevHash: String(r.get("prevHash")),
      hash: String(r.get("hash")),
      resource: JSON.parse(String(r.get("resource"))),
    }));
  } finally {
    await session.close();
  }
}

const OUTCOME_TEXT: Record<string, string> = {
  "0": "success",
  "4": "refused",
  "8": "failure",
};

export interface AuditStats {
  from: string;
  to: string;
  bucketSeconds: number;
  totals: Array<{ type: string; outcome: string; count: number }>;
  series: Array<{ time: string; type: string; count: number }>;
}

/**
 * The index the time-range count needs. Without it every count read every
 * record of the chain: after the EDC 1.0 load test (#1451) the dsp chain held
 * 46,811 records, an empty hour took 6.7 s, and Grafana gave up on the
 * 24-hour range after 60 s and drew every panel as 0 (2026-12-22).
 * init-schema.cypher declares it too; the proxy creates it as well, because
 * the live graph only runs init-schema on a reset.
 */
export const STATS_INDEX =
  "CREATE INDEX audit_event_chain_recorded IF NOT EXISTS FOR (e:AuditEvent) ON (e.chain, e.recorded)";

/** The indexes this process has created, or is creating, by statement. */
const ensuredIndexes = new Map<string, Promise<void>>();
/** When an index could last not be created, by statement. */
const failedIndexes = new Map<string, number>();
/** How long after a failed attempt the next caller tries again. */
export const INDEX_RETRY_MS = 60_000;

/**
 * Creates an index once per process, in a session of its own (Neo4j does not
 * mix schema and data changes in one transaction). Never rejects: what needs
 * the index still works without it, only slowly. After a failure the next
 * attempt waits INDEX_RETRY_MS, so a Neo4j that refuses the index does not
 * cost every audit write a schema call and a warning.
 */
function ensureIndex(statement: string): Promise<void> {
  if (!driver) throw new Error("audit: no Neo4j driver");
  let ensured = ensuredIndexes.get(statement);
  if (!ensured) {
    const failedAt = failedIndexes.get(statement);
    if (failedAt !== undefined && Date.now() - failedAt < INDEX_RETRY_MS) {
      return Promise.resolve();
    }
    ensured = (async () => {
      const session = driver.session({ database: "neo4j" });
      try {
        await session.run(statement);
      } finally {
        await session.close();
      }
    })().catch((err) => {
      ensuredIndexes.delete(statement);
      failedIndexes.set(statement, Date.now());
      logger.warn(
        { err, index: /INDEX (\S+)/.exec(statement)?.[1] },
        "audit index could not be created",
      );
    });
    ensuredIndexes.set(statement, ensured);
  }
  return ensured;
}

/**
 * Counts a chain's records in [from, to] by kind and outcome, in total and per
 * time bucket. Counted from the records themselves, so a dashboard shows what
 * the evidence holds, not what a log pipeline happened to deliver.
 *
 * Every panel of the EDC dashboard asks for the same range in the same
 * refresh, about ten at once, so they share one read.
 */
export function chainStats(
  chain: string,
  fromMs: number,
  toMs: number,
  bucketSeconds: number,
): Promise<AuditStats> {
  return sharedRead(
    `stats|${chain}|${fromMs}|${toMs}|${bucketSeconds}`,
    async () => {
      await ensureIndex(STATS_INDEX);
      const totals = new Map<
        string,
        { type: string; outcome: string; count: number }
      >();
      const series = new Map<
        string,
        { time: string; type: string; count: number }
      >();
      const bucketMs = bucketSeconds * 1000;
      await streamRecords(
        `MATCH (e:AuditEvent {chain: $chain})
         WHERE e.recorded >= datetime({epochMillis: $from})
           AND e.recorded <= datetime({epochMillis: $to})
         RETURN e.recorded.epochMillis AS at, e.resource AS resource`,
        { chain, from: neo4j.int(fromMs), to: neo4j.int(toMs) },
        (r) => {
          const resource = JSON.parse(String(r.get("resource")));
          const type = auditType(resource);
          const outcome =
            OUTCOME_TEXT[String(resource.outcome)] ?? String(resource.outcome);
          const tKey = `${type}|${outcome}`;
          const total = totals.get(tKey) ?? { type, outcome, count: 0 };
          total.count += 1;
          totals.set(tKey, total);
          const at = toNumber(r.get("at"));
          const bucket = new Date(
            Math.floor(at / bucketMs) * bucketMs,
          ).toISOString();
          const sKey = `${bucket}|${type}`;
          const point = series.get(sKey) ?? { time: bucket, type, count: 0 };
          point.count += 1;
          series.set(sKey, point);
        },
      );
      // A range without records says so: Grafana cannot tell an empty list from
      // a query that failed, and would show "not read" for both.
      if (totals.size === 0)
        totals.set("none", { type: "none", outcome: "none", count: 0 });
      return {
        from: new Date(fromMs).toISOString(),
        to: new Date(toMs).toISOString(),
        bucketSeconds,
        totals: [...totals.values()].sort((a, b) =>
          a.type.localeCompare(b.type),
        ),
        series: [...series.values()].sort((a, b) =>
          a.time.localeCompare(b.time),
        ),
      };
    },
  );
}

/**
 * Recomputes every hash and link of a chain in Neo4j, from its first record.
 * `checkedAt` says when the check began, since panels share one result.
 */
export function checkChain(chain = QUERY_CHAIN): Promise<DatedCheck> {
  return sharedRead(`check|${chain}`, async () => {
    const checkedAt = new Date().toISOString();
    const checker = chainChecker();
    await streamRecords(
      `MATCH (e:AuditEvent {chain: $chain})
       RETURN e.seq AS seq, e.prevHash AS prevHash, e.hash AS hash, e.resource AS resource
       ORDER BY e.seq`,
      { chain },
      (r) =>
        checker.next({
          chain,
          seq: toNumber(r.get("seq")),
          prevHash: String(r.get("prevHash")),
          hash: String(r.get("hash")),
          resource: JSON.parse(String(r.get("resource"))),
        }) === null,
    );
    return { ...checker.done(), checkedAt };
  });
}

type DatedCheck = ChainCheck & { checkedAt: string };

/** How old a finished check may be and still answer a dashboard. */
export const CHECK_MAX_AGE_MS = 15 * 60_000;
const lastChecks = new Map<string, DatedCheck>();

/**
 * The chain's check for a dashboard: the last finished one if it began less
 * than CHECK_MAX_AGE_MS ago, while a new one runs, and otherwise the new one.
 *
 * A check takes longer with every record: 54,467 took more than the 60 seconds
 * Grafana waited, on the proxy's quarter of a core (2026-12-22). A check that
 * fails drops the last one, so a chain that cannot be read stops saying that it
 * is intact.
 */
export function latestCheck(chain = QUERY_CHAIN): Promise<DatedCheck> {
  const last = lastChecks.get(chain);
  const next = checkChain(chain).then(
    (check) => {
      lastChecks.set(chain, check);
      return check;
    },
    (err) => {
      lastChecks.delete(chain);
      throw err;
    },
  );
  if (!last || Date.now() - Date.parse(last.checkedAt) >= CHECK_MAX_AGE_MS)
    return next;
  next.catch((err) =>
    logger.error({ err, chain }, "audit chain could not be read"),
  );
  return Promise.resolve(last);
}

/** The answer when the record could not be written: no data, a 503. */
export function auditUnavailable(res: Response, err: unknown): void {
  logger.error({ err }, "audit write failed, query not answered");
  res.status(503).json({
    error:
      "The query was not answered: its audit record could not be written. Try again; every query must be on the audit trail (ADR-045).",
  });
}
