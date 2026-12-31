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
import { edcClient, newestFirstQuery } from "@/lib/edc";
import { keptTaskList } from "@/lib/edc/kept-reads";
import { requireAuth, isAuthError, type AuthSession } from "@/lib/auth-guard";
import { connectorErrorSummary } from "@/lib/edc/caller-error";
import {
  EXCHANGE_ROLES,
  actsAs,
  actsAsEveryContext,
  identityOfContextId,
} from "@/lib/edc/own-context";
import { NEO4J_PROXY_URL, callerHeaders, loadTestHeaders } from "@/lib/proxy";
import { syncTaskStore } from "@/lib/task-store-sync";
import { startServerTiming } from "@/lib/server-timing";
import { serviceErrorSummary } from "@/lib/backend-error";

export const dynamic = "force-dynamic";

/* ── Helpers ── */

/** Read a field from an EDC object that may be edc:-prefixed or unprefixed */
function f(obj: Record<string, unknown>, field: string): string {
  return (obj[field] ?? obj[`edc:${field}`] ?? "") as string;
}

/**
 * Approved fictional participants — DID slug → display name.
 * Matches the lookup in participants/route.ts and negotiate/page.tsx.
 */
const SLUG_NAMES: Record<string, string> = {
  "alpha-klinik": "AlphaKlinik Berlin",
  pharmaco: "PharmaCo Research AG",
  medreg: "MedReg DE",
  lmc: "Limburg Medical Centre",
  irs: "Institut de Recherche Santé",
};

function didToName(did: string): string {
  const slug = decodeURIComponent(did).split(":").pop()?.toLowerCase() ?? "";
  return SLUG_NAMES[slug] || slug || did.slice(0, 16);
}

function assetLabel(id: string): string {
  return id.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/* ── Types ── */

interface Task {
  id: string;
  type: "negotiation" | "transfer";
  participant: string; // human-readable participant name
  participantId: string; // UUID context ID
  asset: string; // human-readable asset name
  assetId: string; // raw asset ID
  state: string; // DSP state (REQUESTED, STARTED, FINALIZED, COMPLETED, etc.)
  counterParty: string; // human-readable counter-party name
  timestamp: number; // last state update
  contractId?: string; // contract agreement ID (if available)
  transferType?: string; // e.g. HttpData-PULL
  edrAvailable?: boolean; // DPS: true when contentDataAddress has an endpoint (transfer STARTED)
}

interface EdcParticipant {
  "@id": string;
  participantId?: string;
  identity?: string;
  [key: string]: unknown;
}

const EMPTY_COUNTS = { total: 0, negotiations: 0, transfers: 0, active: 0 };

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const LIST_PATHS = {
  negotiations: "contractnegotiations",
  transfers: "transferprocesses",
} as const;

/** How many of a context's negotiations, and of its transfers, the list shows. */
const TASK_LIST_ROWS = 50;

/**
 * The context's newest negotiations or transfers, TASK_LIST_ROWS of each,
 * kept a few seconds per context (`keptTaskList()` in lib/edc/kept-reads.ts).
 * Asked without a sort, the control plane answered its default page of 50 in
 * no set order, so a context with more could miss its newest, as the
 * negotiation and transfer lists did before #1076. A failed read is not kept:
 * it counts as an empty list, as before, and the next call asks again.
 * `onRead` runs when this call asks the connector, not when it finds the
 * list kept or already being read for another call.
 */
function listOf(
  ctxId: string,
  kind: keyof typeof LIST_PATHS,
  onRead: () => void,
): Promise<Record<string, unknown>[]> {
  return keptTaskList(ctxId, kind, async () => {
    onRead();
    const rows = await edcClient.management<Record<string, unknown>[]>(
      `/v5/participants/${ctxId}/${LIST_PATHS[kind]}/request`,
      "POST",
      newestFirstQuery(TASK_LIST_ROWS),
    );
    return Array.isArray(rows) ? rows : [];
  }).catch(() => []);
}

/** How many tasks there are, of each kind, and how many are still open. */
function countsOf(tasks: Task[]) {
  return {
    total: tasks.length,
    negotiations: tasks.filter((t) => t.type === "negotiation").length,
    transfers: tasks.filter((t) => t.type === "transfer").length,
    active: tasks.filter(
      (t) =>
        !["FINALIZED", "COMPLETED", "TERMINATED", "ERROR"].includes(
          t.state?.toUpperCase() || "",
        ),
    ).length,
  };
}

/**
 * The stored tasks of the contexts the session acts as (ADR-129): every one
 * for an operator. A stored task names its context by id only, so each id
 * is looked up once (lib/edc/own-context.ts).
 */
async function ownStoredTasks(
  session: AuthSession,
  tasks: Task[],
): Promise<Task[]> {
  if (actsAsEveryContext(session.roles)) return tasks;
  const mine = new Set<string>();
  await Promise.all(
    [...new Set(tasks.map((t) => t.participantId))].map(async (id) => {
      if (actsAs(session, await identityOfContextId(id))) mine.add(id);
    }),
  );
  return tasks.filter((t) => mine.has(t.participantId));
}

/**
 * GET /api/tasks: aggregate the negotiations and transfers of the
 * participant contexts the session acts as into a unified task list: its
 * own organisation's, or every context for an operator (ADR-129).
 *
 * Aligns with the EDC Data Plane Signaling (DPS) framework:
 * - Negotiations follow DSP: REQUESTED → OFFERED → ACCEPTED → AGREED → VERIFIED → FINALIZED
 * - Transfers follow DSP: REQUESTED → STARTED → SUSPENDED → COMPLETED
 * - EDR availability is checked for STARTED transfers via contentDataAddress
 *
 * Returns: { tasks: Task[], counts: { total, negotiations, transfers, active },
 *            source: "edc" | "store", backend?: { edc?: string, store?: string } }
 *
 * `source` says who answered. When the connector's management API cannot be
 * reached, the hub serves the tasks it last synced to its store and says so in
 * `backend.edc`; when the store is down too, it answers 502 with both errors.
 * It never serves fixtures: under load on Azure the fixtures hid an EDC 404
 * on every call (#571).
 *
 * Each context's two lists are kept for a few seconds
 * (lib/edc/kept-reads.ts): under `load` on Azure the page's p95 was 13 s
 * with the control plane saturated at 0.5 vCPU, before ADR-120, and these
 * lists add to its load (#1451). The hub drops them when it starts a
 * negotiation, or starts or closes a transfer, for the context.
 * The participant contexts are read on every call, so a connector that
 * cannot be reached still sends the page to the store.
 *
 * The list goes to the store without the caller waiting for it
 * (lib/task-store-sync.ts). Each call used to wait while the proxy wrote it,
 * one statement per task (#1451).
 *
 * The answer says where its time went, in a `Server-Timing` header
 * (lib/server-timing.ts): `participants`, the read of the participant
 * contexts; `lists`, the contexts' lists, with how many of them this call
 * asked the connector for (not those it found kept or already being read
 * for another call); `store`, the task store when the connector could not
 * be reached; and `total`. After #1538 this was still the slowest API
 * route under `load`; k6 reads the header to tell which part the slow
 * calls wait for (load-tests/server-timing.js).
 */
export async function GET(request: Request) {
  const timing = startServerTiming();
  const auth = await requireAuth(EXCHANGE_ROLES);
  if (isAuthError(auth)) return auth;

  try {
    // 1. List all participant contexts
    const participants = await timing.time("participants", () =>
      edcClient.management<EdcParticipant[]>("/v5/participants"),
    );

    if (!Array.isArray(participants) || participants.length === 0) {
      // The connector answered and holds no participant context: no tasks.
      return timing.stamp(
        NextResponse.json({ tasks: [], counts: EMPTY_COUNTS, source: "edc" }),
      );
    }

    const tasks: Task[] = [];

    // 2. For each context the session acts as, fetch negotiations + transfers
    //    in parallel (HDABs can have negotiations too)
    const own = participants.filter((p) =>
      actsAs(auth.session, p.identity ?? p.participantId),
    );
    let reads = 0;
    const countRead = () => {
      reads += 1;
    };
    const listsDone = timing.start("lists");
    await Promise.all(
      own.map(async (p) => {
        const ctxId = p["@id"];
        const did = (p.participantId || p.identity || ctxId) as string;
        const pName = didToName(did);

        const [negotiations, transfers] = await Promise.all([
          listOf(ctxId, "negotiations", countRead),
          listOf(ctxId, "transfers", countRead),
        ]);

        // Map negotiations → tasks
        if (Array.isArray(negotiations)) {
          for (const n of negotiations) {
            const state = f(n, "state");
            const assetId = f(n, "assetId");
            const counterPartyId = f(n, "counterPartyId");
            const ts = (n.stateTimestamp ??
              n["edc:stateTimestamp"] ??
              0) as number;

            tasks.push({
              id: n["@id"] as string,
              type: "negotiation",
              participant: pName,
              participantId: ctxId,
              asset: assetId ? assetLabel(assetId) : "Unknown Asset",
              assetId,
              state,
              counterParty: counterPartyId ? didToName(counterPartyId) : "—",
              timestamp: ts,
              contractId: f(n, "contractAgreementId") || undefined,
            });
          }
        }

        // Map transfers → tasks (with DPS EDR indicator)
        if (Array.isArray(transfers)) {
          for (const t of transfers) {
            const state = f(t, "state");
            const assetId = (t.assetId as string) || f(t, "assetId");
            const ts = (t.stateTimestamp ??
              t["edc:stateTimestamp"] ??
              0) as number;
            const contractId = f(t, "contractId");

            // Resolve counter-party from the transfer's counterPartyAddress or correlationId
            const counterPartyAddr = f(t, "counterPartyAddress");
            const counterPartyId = f(t, "counterPartyId");
            let counterParty = "—";
            if (counterPartyId) {
              counterParty = didToName(counterPartyId);
            } else if (counterPartyAddr) {
              // Extract DID-like slug from DSP address
              const match = counterPartyAddr.match(/\/([^/]+)\/dsp/);
              if (match) counterParty = match[1];
            }

            // DPS: Check contentDataAddress for EDR availability
            // When the Control Plane signals the Data Plane via DPS /api/control/v1/dataflows,
            // the Data Plane writes back an EDR with endpoint + authorization token
            const cda = t.contentDataAddress as
              | Record<string, unknown>
              | undefined;
            const edrEndpoint =
              cda?.["https://w3id.org/edc/v0.0.1/ns/endpoint"] ??
              cda?.["edc:endpoint"] ??
              cda?.endpoint;
            const edrAvailable =
              !!edrEndpoint && state?.toUpperCase() === "STARTED";

            tasks.push({
              id: t["@id"] as string,
              type: "transfer",
              participant: pName,
              participantId: ctxId,
              asset: assetId ? assetLabel(assetId) : "Unknown Asset",
              assetId,
              state,
              counterParty,
              timestamp: ts,
              contractId: contractId || undefined,
              transferType: f(t, "transferType") || "HttpData-PULL",
              edrAvailable,
            });
          }
        }
      }),
    );
    listsDone(`${reads} of ${own.length * 2} from the connector`);

    // 3. Sort by timestamp descending (newest first)
    tasks.sort((a, b) => b.timestamp - a.timestamp);

    // 4. Hand the list to the task store (neo4j-proxy → PostgreSQL), without
    //    waiting for it: the route reads the store only when it cannot reach
    //    the connector.
    syncTaskStore(
      tasks.map((t) => ({
        id: t.id,
        type: t.type,
        participant: t.participant,
        participant_id: t.participantId,
        asset: t.asset,
        asset_id: t.assetId,
        state: t.state,
        counter_party: t.counterParty,
        timestamp_ms: t.timestamp,
        contract_id: t.contractId ?? null,
        transfer_type: t.transferType ?? null,
        edr_available: t.edrAvailable ?? false,
      })),
      { ...loadTestHeaders(request), ...callerHeaders(auth.session) },
    );

    // 5. Compute counts
    return timing.stamp(
      NextResponse.json({ tasks, counts: countsOf(tasks), source: "edc" }),
    );
  } catch (err) {
    console.error("Failed to aggregate tasks from EDC-V:", errorText(err));
    // The caller gets the hub's summary: the connector's own message names
    // the management path and carries its answer (ADR-137).
    const edcError = connectorErrorSummary(err);

    // The tasks the hub last synced to its store (Postgres via the proxy),
    // marked as such.
    let storeError: string;
    try {
      const storeRes = await timing.time("store", () =>
        fetch(`${NEO4J_PROXY_URL}/tasks`, {
          headers: {
            ...loadTestHeaders(request),
            ...callerHeaders(auth.session),
          },
          signal: AbortSignal.timeout(5000),
        }),
      );
      if (storeRes.ok) {
        const data = (await storeRes.json()) as {
          tasks?: Task[];
          counts?: typeof EMPTY_COUNTS;
        };
        const stored = data.tasks ?? [];
        const tasks = await ownStoredTasks(auth.session, stored);
        return timing.stamp(
          NextResponse.json({
            tasks,
            counts:
              tasks === stored ? data.counts ?? EMPTY_COUNTS : countsOf(tasks),
            source: "store",
            backend: { edc: edcError },
          }),
        );
      }
      // What the store said can be the database's own message: it stays in
      // the log, the caller gets the status (ADR-137).
      const body = (await storeRes.json().catch(() => ({}))) as {
        error?: string;
      };
      console.error(
        "The task store answered %s:",
        storeRes.status,
        body.error ?? "",
      );
      storeError = `the task store answered ${storeRes.status}`;
    } catch (storeErr) {
      console.error("The task store did not answer:", errorText(storeErr));
      storeError = serviceErrorSummary("the task store", storeErr);
    }

    return timing.stamp(
      NextResponse.json(
        {
          error: `Tasks unavailable: the connector (${edcError}) and the task store (${storeError}) both failed`,
          tasks: [],
          counts: EMPTY_COUNTS,
          backend: { edc: edcError, store: storeError },
        },
        { status: 502 },
      ),
    );
  }
}
