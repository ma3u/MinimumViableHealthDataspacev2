/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { edcClient, EDC_CONTEXT } from "@/lib/edc";
import type { ContextRow } from "@/lib/edc/context-lookup";
import { DSP_BASE, buildDspEndpoint } from "@/lib/edc/dsp-endpoint";
import { DSP_PROTOCOL } from "@/lib/dsp-protocol";

/**
 * The first negotiation of the day pays for the cold hops (#1430, ADR-111).
 *
 * The control plane and the IdentityHub start empty every morning (ADR-053):
 * no DID document and no status list is cached, so the first DSP message
 * between two participants resolves the sender's DID and fetches the
 * issuer's status list on top of its token and presentation hops. This
 * makes those calls before anyone is waiting: one catalogue request per
 * participant context, in a ring (each asks the next), so every context is
 * once the consumer whose DID the provider resolves and once the provider.
 *
 * Catalogue requests only: no negotiation, no agreement, nothing on the
 * audit trail. Run when the UI server starts (instrumentation.ts), which is
 * the last step of the morning start and of every deploy.
 */

export interface WarmUpResult {
  contexts: number;
  asked: number;
  answered: number;
  ms: number;
}

/** At most this many requests, whatever the control plane holds. */
const MAX_CONTEXTS = 10;

/** The contexts a ring is made of: real ones with a DID, ACTIVATED first. */
export function ringOf(rows: ContextRow[]): ContextRow[] {
  const withDid = rows.filter(
    (r) =>
      r["@id"] &&
      typeof r.identity === "string" &&
      r.identity.startsWith("did:"),
  );
  const state = (r: ContextRow) => (r as { state?: string }).state;
  const activated = withDid.filter((r) => state(r) === "ACTIVATED");
  // On Azure every context stays CREATED (#876); they are the real ones.
  return (activated.length >= 2 ? activated : withDid).slice(0, MAX_CONTEXTS);
}

export async function warmUpDsp(): Promise<WarmUpResult> {
  const began = Date.now();
  const rows = await edcClient.management<ContextRow[]>("/v5/participants");
  const ring = ringOf(Array.isArray(rows) ? rows : []);
  if (ring.length < 2) {
    return {
      contexts: ring.length,
      asked: 0,
      answered: 0,
      ms: Date.now() - began,
    };
  }
  let answered = 0;
  // One after another: the control plane has half a vCPU, and nobody waits.
  for (let i = 0; i < ring.length; i += 1) {
    const consumer = ring[i];
    const provider = ring[(i + 1) % ring.length];
    try {
      await edcClient.management(
        `/v5/participants/${consumer["@id"]}/catalog/request`,
        "POST",
        {
          "@context": [EDC_CONTEXT],
          "@type": "CatalogRequest",
          counterPartyAddress: buildDspEndpoint(
            DSP_BASE,
            provider["@id"] as string,
          ),
          counterPartyId: provider.identity,
          protocol: DSP_PROTOCOL,
        },
      );
      answered += 1;
    } catch {
      // A context that cannot be asked stays cold; the rest still warm up.
    }
  }
  return {
    contexts: ring.length,
    asked: ring.length,
    answered,
    ms: Date.now() - began,
  };
}

/**
 * Warms up once, after `delayMs`, and tries again up to `retries` times a
 * minute apart while nothing answered (the control plane may still start).
 * Never throws: a failed warm-up costs the first user the cold hops, no more.
 */
export function scheduleDspWarmUp(
  delayMs = Number(process.env.EDC_WARMUP_DELAY_MS ?? 30_000),
  retries = 3,
): void {
  const attempt = async (left: number) => {
    try {
      const r = await warmUpDsp();
      // A line in the container log on every start, as the runbook reads it.
      console.warn(
        `[warmup] DSP: ${r.answered} of ${r.asked} catalogue requests answered across ${r.contexts} contexts in ${r.ms} ms`,
      );
      if (r.asked > 0 && r.answered > 0) return;
    } catch (err) {
      console.warn(
        `[warmup] DSP: the control plane did not answer (${
          err instanceof Error ? err.message : String(err)
        })`,
      );
    }
    if (left > 0) setTimeout(() => void attempt(left - 1), 60_000).unref?.();
  };
  setTimeout(() => void attempt(retries), delayMs).unref?.();
}
