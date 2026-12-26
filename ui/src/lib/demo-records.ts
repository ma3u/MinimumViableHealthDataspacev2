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
 * Store for the DSP records the demonstrator has to invent because the
 * connector cannot hold them.
 *
 * Why it exists: the Azure EDC stack has no ACTIVATED participant context
 * (issue #25, a deliberate scope split under ADR-022). So `/api/participants`
 * serves demo participants, `/api/negotiations` serves a demo catalogue, and a
 * negotiation against one of those offers is recorded rather than sent. Nothing
 * reaches the connector, which means a later GET has nowhere to read it back
 * from, and the next step of the walkthrough is a different page: the transfer
 * page builds its agreement list from `GET /api/negotiations`. Without this
 * store the negotiation the user just made is invisible one click later.
 *
 * Records are keyed by scope, which is the consumer participant context id for
 * negotiations and transfers, so one participant's demo records never surface in
 * another's list. Onboarding has no participant context to key on (that is the
 * thing it failed to create), so it uses one shared bucket.
 *
 * Every replica sees them (lib/shared-state.ts, ADR-126): the page that shows a
 * record is rarely served by the replica that wrote it. They last a day after
 * the last one, which is the right lifetime for a record that was never real:
 * the lists fall back to the bundled fixtures. The durable path is a seeded
 * controlplane, not a better store.
 */

import { changeState, readState } from "@/lib/shared-state";

export type DemoRecordKind = "negotiation" | "transfer" | "participant";

export type DemoRecord = Record<string, unknown> & { "@id": string };

/** Per participant and kind. Oldest records are dropped beyond this. */
const LIMIT = 20;

const KIND = "demo";
const TTL_MS = 24 * 60 * 60 * 1000;

function key(kind: DemoRecordKind, scope: string): string {
  return `${kind}:${scope}`;
}

/**
 * Keep a demo record for later reads. Most recent first, so the thing the user
 * just did is at the top of the list it appears in. Re-recording the same `@id`
 * replaces the earlier copy rather than duplicating it: a demo negotiation id is
 * derived from the asset, so negotiating the same offer twice is expected.
 */
export async function recordDemo(
  kind: DemoRecordKind,
  scope: string,
  record: DemoRecord,
): Promise<void> {
  try {
    await changeState<DemoRecord[]>(
      KIND,
      key(kind, scope),
      (existing = []) =>
        [record, ...existing.filter((r) => r["@id"] !== record["@id"])].slice(
          0,
          LIMIT,
        ),
      TTL_MS,
    );
  } catch (err) {
    unavailable(err);
  }
}

/** Demo records of one kind for one scope, most recent first. */
export async function listDemo(
  kind: DemoRecordKind,
  scope: string,
): Promise<DemoRecord[]> {
  try {
    return (await readState<DemoRecord[]>(KIND, key(kind, scope))) ?? [];
  } catch (err) {
    unavailable(err);
    return [];
  }
}

/** A list without its demo records is still right about the connector. */
function unavailable(err: unknown): void {
  console.warn(
    "Demo records unavailable:",
    err instanceof Error ? err.message : String(err),
  );
}

/** The single bucket for records that have no participant context to key on. */
export const DEMO_ONBOARDING_SCOPE = "onboarding";
