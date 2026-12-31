/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Role } from "@/lib/auth";
import { NEO4J_PROXY_URL } from "@/lib/proxy";

/**
 * Who registers a data asset, and where its data address may point
 * (ADR-137).
 *
 * A data address is what the provider's data plane fetches on the holder's
 * behalf once a transfer runs. The hub registers assets with its own service
 * token, so a caller who chose the address would choose what the data plane
 * fetches. The hub therefore builds the address itself: an `HttpData`
 * address whose base URL is on the list of data sources the deployment
 * names, nothing else from the caller.
 */

/** A data holder registers its data; the operator registers for any context. */
export const ASSET_ROLES: Role[] = ["EDC_ADMIN", "DATA_HOLDER"];

/** The data source an asset gets when the form names none. */
const DEFAULT_SOURCE = "http://neo4j-proxy:9090";

function originOf(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

/**
 * The origins a data address may point at: `ASSET_BACKEND_ORIGINS`, a comma
 * separated list, or by default the neo4j-proxy as the compose stack names it
 * and as `NEO4J_PROXY_URL` names it (Azure).
 */
function assetSourceOrigins(): string[] {
  const listed = (process.env.ASSET_BACKEND_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const origins = (listed.length ? listed : [DEFAULT_SOURCE, NEO4J_PROXY_URL])
    .map(originOf)
    .filter((o): o is string => o !== null);
  return [...new Set(origins)];
}

export interface HttpDataAddress {
  "@type": "DataAddress";
  type: "HttpData";
  baseUrl: string;
}

/**
 * The data address for an asset, built from the form's `baseUrl`, or an
 * error for the caller. No `baseUrl` is the default source.
 */
export function assetDataAddress(
  baseUrl: unknown,
): { address: HttpDataAddress } | { error: string } {
  const build = (url: string): { address: HttpDataAddress } => ({
    address: { "@type": "DataAddress", type: "HttpData", baseUrl: url },
  });
  if (baseUrl === undefined || baseUrl === null) return build(DEFAULT_SOURCE);
  if (typeof baseUrl !== "string") return { error: "baseUrl must be a URL" };
  if (!baseUrl.trim()) return build(DEFAULT_SOURCE);
  let url: URL;
  try {
    url = new URL(baseUrl.trim());
  } catch {
    return { error: "baseUrl must be an http or https URL" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { error: "baseUrl must be an http or https URL" };
  }
  if (url.username || url.password) {
    return { error: "baseUrl must not carry credentials" };
  }
  if (!assetSourceOrigins().includes(url.origin)) {
    return {
      error: "baseUrl must point at a data source this hub is configured for",
    };
  }
  // The parsed form, so the data plane reads the URL this check read.
  return build(url.href);
}
