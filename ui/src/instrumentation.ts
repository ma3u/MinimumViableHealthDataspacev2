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
 * Runs once when a UI server process starts (Next.js instrumentation hook).
 *
 * It warms the dataspace up (#1430, ADR-111): one DSP catalogue request per
 * participant, so the first negotiation of the day does not pay for the cold
 * DID and status-list hops. Only in a production server that talks to a
 * connector and is not in offline mode; `EDC_WARMUP=false` switches it off.
 * Never on the static site, in tests or in `next dev`.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (!shouldWarmUp(process.env)) return;
  const { scheduleDspWarmUp } = await import("@/lib/edc/warmup");
  scheduleDspWarmUp();
}

export function shouldWarmUp(env: NodeJS.ProcessEnv): boolean {
  return (
    env.NODE_ENV === "production" &&
    env.EDC_WARMUP !== "false" &&
    env.NEXT_PUBLIC_STATIC_EXPORT !== "true" &&
    env.LIVE_DEMO_OFFLINE !== "true" &&
    !!env.EDC_MANAGEMENT_URL
  );
}
