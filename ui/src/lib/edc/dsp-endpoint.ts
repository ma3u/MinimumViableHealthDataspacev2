/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { DSP_PROTOCOL } from "@/lib/dsp-protocol";

/**
 * The connector's DSP base, as the containers next to it reach it. Shared by
 * /api/negotiations and the start-up warm-up (lib/edc/warmup.ts, #1430), so
 * both send the address the connector routes.
 */
export const DSP_BASE =
  process.env.EDC_PROTOCOL_URL || "http://controlplane:8082/api/dsp";

/** Before EDC 0.18 a participant's DSP address ended in the DSP version. */
const LEGACY_VERSION_SUFFIX = "/2025-1";

/**
 * Build the full per-participant DSP endpoint from a base URL + ctx ID.
 * EDC 0.18 format: {dspBase}/{providerCtxId}/{profileId}. The connector routes
 * /{participantContextId}/{profileId}/catalog|negotiations|transfers, so the
 * last segment is the profile id; /{ctx}/2025-1 answers 404 (#542). An address
 * still ending in /2025-1 has that segment replaced.
 *
 * Examples:
 *   buildDspEndpoint("http://controlplane:8082/api/dsp", "abc123")
 *   → "http://controlplane:8082/api/dsp/abc123/http-dsp-profile-2025-1"
 */
export function buildDspEndpoint(base: string, ctxId: string): string {
  let clean = base; // strip trailing slashes; a loop, as /\/+$/ backtracks
  while (clean.endsWith("/")) clean = clean.slice(0, -1);
  if (clean.endsWith(`/${DSP_PROTOCOL}`)) return clean;
  if (clean.endsWith(LEGACY_VERSION_SUFFIX)) {
    return `${clean.slice(0, -LEGACY_VERSION_SUFFIX.length)}/${DSP_PROTOCOL}`;
  }
  // If ctxId already embedded, just add the profile id
  if (clean.includes(ctxId)) return `${clean}/${DSP_PROTOCOL}`;
  return `${clean}/${ctxId}/${DSP_PROTOCOL}`;
}
