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
import { DSP_BASE } from "@/lib/edc/dsp-endpoint";
import { identityOfContextId } from "@/lib/edc/own-context";
import { isPlainId } from "@/lib/edc/path-id";

/**
 * The DSP address the connector may call for a negotiation or a transfer
 * (ADR-137).
 *
 * The hub starts negotiations and transfers with its own service token, and
 * the connector sends DSP messages to whatever counterparty address the
 * request names. A caller's address would have the connector reach any host
 * the caller chose. So the connector is given only this deployment's DSP base
 * (`DSP_BASE`, the address the catalogue names for every provider here)
 * followed by a participant context the hub knows: on the control plane, or
 * in the bundled participant list.
 */

/** Before EDC 0.18 a participant's DSP address ended in the DSP version. */
const LEGACY_VERSION = "2025-1";

function withoutTrailingSlashes(path: string): string {
  let clean = path;
  while (clean.endsWith("/")) clean = clean.slice(0, -1);
  return clean;
}

/**
 * The provider context an address names under the DSP base, or the given
 * counterparty id for the base itself; null when the address is another
 * host, carries credentials, a query or a fragment, or has a path the
 * connector does not route.
 */
function contextOf(address: string, counterPartyId: unknown): string | null {
  let url: URL;
  let base: URL;
  try {
    url = new URL(address);
    base = new URL(DSP_BASE);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.origin !== base.origin) return null;
  const basePath = withoutTrailingSlashes(base.pathname);
  const path = withoutTrailingSlashes(url.pathname);
  if (path === basePath) {
    return typeof counterPartyId === "string" ? counterPartyId : null;
  }
  if (!path.startsWith(`${basePath}/`)) return null;
  const [ctx, profile, ...rest] = path.slice(basePath.length + 1).split("/");
  if (rest.length > 0) return null;
  if (profile !== undefined && profile !== DSP_PROTOCOL) {
    if (profile !== LEGACY_VERSION) return null;
  }
  return ctx ?? null;
}

/**
 * The address to give the connector for this counterparty, rebuilt from
 * `DSP_BASE` and a known context, or null when the request names any other.
 * No address means this deployment's own DSP base.
 */
export async function knownDspAddress(
  address: unknown,
  counterPartyId?: unknown,
): Promise<string | null> {
  if (
    address !== undefined &&
    address !== null &&
    typeof address !== "string"
  ) {
    return null;
  }
  const ctx = contextOf(address || DSP_BASE, counterPartyId);
  if (!ctx || !isPlainId(ctx)) return null;
  if ((await identityOfContextId(ctx)) === null) return null;
  // Built here rather than by buildDspEndpoint(), which keeps an address
  // that merely contains the id.
  return `${withoutTrailingSlashes(DSP_BASE)}/${ctx}/${DSP_PROTOCOL}`;
}
