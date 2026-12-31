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
import { isSharedSource, type SharedSource } from "@/lib/offer-options";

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
 *
 * A path names a search of the neo4j-proxy itself, the source the Share Data
 * page offers (ADR-141): the hub resolves it against the proxy's address, and
 * the proxy serves the asset from that search (`servedSource`).
 */

/** A data holder registers its data; the operator registers for any context. */
export const ASSET_ROLES: Role[] = ["EDC_ADMIN", "DATA_HOLDER"];

/**
 * The compose stack's name for the neo4j-proxy, the one its data planes use
 * (jad/siglet-edc1.toml, `DATAPLANE_PROXY_URL` in docker-compose.jad.yml).
 */
const COMPOSE_SOURCE = "http://neo4j-proxy:9090";

/** A host on the UI's own machine, which no data plane shares with it. */
function isLoopback(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "[::1]" ||
    hostname === "0.0.0.0" ||
    /^127(\.\d{1,3}){3}$/.test(hostname)
  );
}

/**
 * The data source an asset gets when the form names none: the neo4j-proxy
 * at the address the deployment gives the UI, `NEO4J_PROXY_URL`. On Azure
 * that is `http://mvhd-neo4j-proxy`, the host every seeded asset names and
 * every app in the environment reaches. An address on the UI's own machine
 * (the UI started on a laptop, the E2E runs) reaches no data plane, so there
 * it is the compose name.
 */
function defaultSource(): string {
  let url: URL;
  try {
    url = new URL(NEO4J_PROXY_URL.trim());
  } catch {
    return COMPOSE_SOURCE;
  }
  const usable =
    (url.protocol === "http:" || url.protocol === "https:") &&
    !url.username &&
    !url.password &&
    !isLoopback(url.hostname);
  return usable ? url.href.replace(/\/+$/, "") : COMPOSE_SOURCE;
}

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
  const origins = (listed.length ? listed : [COMPOSE_SOURCE, NEO4J_PROXY_URL])
    .map(originOf)
    .filter((o): o is string => o !== null);
  return [...new Set(origins)];
}

export interface HttpDataAddress {
  "@type": "DataAddress";
  type: "HttpData";
  baseUrl: string;
}

const NOT_CONFIGURED =
  "baseUrl must point at a data source this hub is configured for";

/**
 * The data address for an asset, built from the form's `baseUrl`, or an
 * error for the caller. No `baseUrl` is the neo4j-proxy (`defaultSource`); a
 * path is a route of the neo4j-proxy.
 */
export function assetDataAddress(
  baseUrl: unknown,
): { address: HttpDataAddress } | { error: string } {
  const build = (url: string): { address: HttpDataAddress } => ({
    address: { "@type": "DataAddress", type: "HttpData", baseUrl: url },
  });
  if (baseUrl === undefined || baseUrl === null) return build(defaultSource());
  if (typeof baseUrl !== "string") return { error: "baseUrl must be a URL" };
  if (!baseUrl.trim()) return build(defaultSource());
  if (baseUrl.trim().startsWith("/")) {
    // Still on the proxy's origin after resolving, so "//host" and "/\host",
    // which a URL parser reads as another host, stay refused.
    const source = defaultSource();
    let url: URL;
    try {
      url = new URL(baseUrl.trim(), source);
    } catch {
      return { error: "baseUrl must be an http or https URL" };
    }
    if (url.username || url.password) {
      return { error: "baseUrl must not carry credentials" };
    }
    if (url.origin !== originOf(source)) return { error: NOT_CONFIGURED };
    return build(url.href);
  }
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
    return { error: NOT_CONFIGURED };
  }
  // The parsed form, so the data plane reads the URL this check read.
  return build(url.href);
}

/** The neo4j-proxy's origins: as the compose stack, the deployment and the default name it. */
function proxyOrigins(): string[] {
  const origins = [COMPOSE_SOURCE, NEO4J_PROXY_URL, defaultSource()]
    .map(originOf)
    .filter((o): o is string => o !== null);
  return [...new Set(origins)];
}

/**
 * The search of the neo4j-proxy a data address names, or null when it names
 * none (ADR-141): on the proxy's origin, one of the shared searches, with no
 * query. The hub offers the asset only then, and the proxy serves it from
 * that search alone, never from the address.
 */
export function servedSource(baseUrl: unknown): SharedSource | null {
  if (typeof baseUrl !== "string") return null;
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return null;
  }
  if (url.search || url.hash || url.username || url.password) return null;
  if (!proxyOrigins().includes(url.origin)) return null;
  const path = url.pathname.replace(/\/+$/, "");
  return isSharedSource(path) ? path : null;
}
