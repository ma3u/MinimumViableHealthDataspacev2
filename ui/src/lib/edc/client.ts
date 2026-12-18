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
 * EDC-V / CFM API Client
 *
 * Type-safe client for all JAD Management, Identity, Issuer, Tenant, and
 * Provision Manager APIs. Uses openapi-typescript generated types with
 * a lightweight fetch wrapper.
 *
 * Usage:
 *   import { edcClient } from '@/lib/edc/client';
 *
 *   // List all assets for a participant
 *   const assets = await edcClient.management(
 *     '/v5/participants/{ctxId}/assets/request', 'POST',
 *     { '@context': [EDC_CONTEXT], '@type': 'QuerySpec' }
 *   );
 *
 *   // List tenants
 *   const tenants = await edcClient.tenant('/v1alpha1/tenants');
 *
 * Types are generated from JAD OpenAPI specs via:
 *   npm run generate:api
 *
 * @see {@link https://github.com/Metaform/jad} JAD repository
 */

// ---------------------------------------------------------------------------
// Configuration — base URLs for each API (Docker Compose defaults)
// ---------------------------------------------------------------------------

/**
 * Server-side env vars (no NEXT_PUBLIC_ prefix) use Docker-internal hostnames.
 * The NEXT_PUBLIC_ fallbacks use Traefik *.localhost for client-side/dev use.
 */
const API_ENDPOINTS = {
  /** EDC-V Management API (Control Plane — port 8081) */
  management:
    process.env.EDC_MANAGEMENT_URL ||
    process.env.NEXT_PUBLIC_EDC_MANAGEMENT_URL ||
    "http://health-dataspace-controlplane:8081/api/mgmt",
  /** DCP Identity API (IdentityHub — port 7081) */
  identity:
    process.env.EDC_IDENTITY_URL ||
    process.env.NEXT_PUBLIC_EDC_IDENTITY_URL ||
    "http://health-dataspace-identityhub:7081/api/identity",
  /** Issuer Admin API (IssuerService — port 10013) */
  issuer:
    process.env.EDC_ISSUER_URL ||
    process.env.NEXT_PUBLIC_EDC_ISSUER_URL ||
    "http://health-dataspace-issuerservice:10013/api/admin",
  /** CFM Tenant Manager API */
  tenant:
    process.env.EDC_TENANT_URL ||
    process.env.NEXT_PUBLIC_CFM_TENANT_URL ||
    "http://health-dataspace-tenant-manager:8080/api",
  /** CFM Provision Manager API */
  provision:
    process.env.EDC_PROVISION_URL ||
    process.env.NEXT_PUBLIC_CFM_PROVISION_URL ||
    "http://health-dataspace-provision-manager:8080/api",
} as const;

/** JSON-LD context the EDC Management API v5 expects (v5beta on EDC 0.18). */
export const EDC_CONTEXT = "https://w3id.org/edc/connector/management/v2";

/**
 * The QuerySpec for a list a person reads: newest first, one page of `limit`
 * rows from `offset`. The routes take the page from the request
 * (`pageFrom()` in lib/list-page.ts, 50 rows unless asked).
 *
 * Without a limit and a sort the Management API answers its default page, the
 * 50 oldest rows. A participant with more than 50 negotiations then never saw
 * its newest one: on 2026-11-11 a load test left 132 terminated negotiations
 * on pharmaco, and every live negotiation "did not finalize" in Demo Smoke
 * because the hub's list did not contain it, although the connector had
 * finalized it (#1076).
 */
export function newestFirstQuery(limit = 200, offset = 0) {
  return {
    "@context": [EDC_CONTEXT],
    "@type": "QuerySpec",
    filterExpression: [],
    sortField: "createdAt",
    sortOrder: "DESC",
    limit,
    offset,
  };
}

type ApiName = keyof typeof API_ENDPOINTS;

// ---------------------------------------------------------------------------
// Token management — Keycloak OAuth2 client credentials flow
// ---------------------------------------------------------------------------
interface TokenResponse {
  access_token: string;
  expires_in: number;
  token_type: string;
}

let cachedToken: { token: string; expiresAt: number } | null = null;

/**
 * Get an OAuth2 access token from Keycloak using client credentials grant.
 * Tokens are cached and refreshed 30s before expiry.
 */
async function getAccessToken(): Promise<string> {
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt > now + 30_000) {
    return cachedToken.token;
  }

  const keycloakUrl =
    process.env.KEYCLOAK_INTERNAL_URL ||
    process.env.NEXT_PUBLIC_KEYCLOAK_URL ||
    "http://keycloak:8080";
  const realm = process.env.NEXT_PUBLIC_KEYCLOAK_REALM || "edcv";
  const clientId =
    process.env.EDC_SERVICE_CLIENT_ID ||
    process.env.NEXT_PUBLIC_KEYCLOAK_CLIENT_ID ||
    "admin";
  const clientSecret =
    process.env.EDC_SERVICE_CLIENT_SECRET ||
    process.env.NEXT_PUBLIC_KEYCLOAK_CLIENT_SECRET ||
    "edc-v-admin-secret";

  const tokenUrl = `${keycloakUrl}/realms/${realm}/protocol/openid-connect/token`;

  const response = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });

  if (!response.ok) {
    throw new Error(
      `Keycloak token request failed: ${response.status} ${response.statusText}`,
    );
  }

  const data: TokenResponse = await response.json();
  cachedToken = {
    token: data.access_token,
    expiresAt: now + data.expires_in * 1000,
  };

  return cachedToken.token;
}

// ---------------------------------------------------------------------------
// Core fetch wrapper
// ---------------------------------------------------------------------------
interface RequestOptions {
  /** Skip OAuth2 token (for public endpoints) */
  noAuth?: boolean;
  /** Additional headers */
  headers?: Record<string, string>;
  /** AbortSignal for cancellation */
  signal?: AbortSignal;
  /** Request timeout in ms (default 8_000). Prevents hung fetches when the
   *  upstream ACA replica is unavailable (e.g. mvhd-tenant-mgr scaled to 0). */
  timeoutMs?: number;
}

/**
 * An answer from a JAD service that was not 2xx. `status` is the service's
 * own, so a route can tell "the connector has no such transfer" (404) from
 * "the connector did not answer" and not report both as a bad gateway.
 */
export class EdcApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "EdcApiError";
  }
}

/** True when a JAD service answered that the thing asked for does not exist. */
export function isEdcNotFound(err: unknown): boolean {
  return err instanceof EdcApiError && err.status === 404;
}

/** Default fetch timeout — short enough that a dead upstream doesn't stall
 *  operator dashboards, long enough for normal JAD startup latency. */
const DEFAULT_TIMEOUT_MS = 8_000;

/**
 * Make a typed API request to a JAD service.
 *
 * @param api - Which API to call (management, identity, issuer, tenant, provision)
 * @param path - API path (e.g., '/v5/participants/{ctxId}/assets/request')
 * @param method - HTTP method
 * @param body - Request body (will be JSON-serialized)
 * @param options - Additional request options
 * @returns Parsed JSON response
 */
async function apiRequest<T = unknown>(
  api: ApiName,
  path: string,
  method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH" = "GET",
  body?: unknown,
  options: RequestOptions = {},
): Promise<T> {
  const baseUrl = API_ENDPOINTS[api];
  const url = `${baseUrl}${path}`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    ...options.headers,
  };

  if (!options.noAuth) {
    try {
      const token = await getAccessToken();
      headers["Authorization"] = `Bearer ${token}`;
    } catch (err) {
      console.warn("Failed to get access token, proceeding without auth:", err);
    }
  }

  // Compose caller-supplied AbortSignal (if any) with a default timeout.
  // Without this, a dead ACA replica causes fetches to hang indefinitely,
  // which blocks the /api/admin/components route until the HTTP client
  // times out (and times out the test harness with it).
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeoutSignal])
    : timeoutSignal;

  const response = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal,
    cache: "no-store",
  });

  if (!response.ok) {
    const errorBody = await response.text().catch(() => "No error body");
    throw new EdcApiError(
      `EDC API error [${api}] ${method} ${path}: ${response.status} ${response.statusText}\n${errorBody}`,
      response.status,
    );
  }

  // Handle 204 No Content
  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Typed API client facade
// ---------------------------------------------------------------------------

/**
 * Management API version segment. Callers write '/v5/…' paths, the stable
 * Management API of EDC 1.0 (#881), which serves no other version. A
 * deployment still on EDC 0.18 sets EDC_MGMT_API_VERSION=v5beta and the client
 * rewrites the segment, so the cutover is a single env flip.
 *
 * Measured with a bearer token, not assumed:
 *
 *   EDC 0.18 (Azure until the 1.0 cutover)   /v5beta   200
 *   EDC 1.0.0-RC5 (docker-compose.jad.yml)   /v5       200, /v5beta 404
 *
 * A wrong segment is a 404 that GET /api/participants once turned into
 * bundled mock data (#317), so every deployment sets the variable explicitly.
 */
const MGMT_API_VERSION = process.env.EDC_MGMT_API_VERSION || "v5";

function withMgmtVersion(path: string): string {
  return path.replace(/^\/v5(alpha|beta)?\//, `/${MGMT_API_VERSION}/`);
}

/** Type-safe EDC-V / CFM API client */
export const edcClient = {
  /** EDC-V Management API — assets, policies, contracts, catalogs, transfers */
  management: <T = unknown>(
    path: string,
    method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH" = "GET",
    body?: unknown,
    options?: RequestOptions,
  ) =>
    apiRequest<T>("management", withMgmtVersion(path), method, body, options),

  /** DCP Identity API — participants, key pairs, credentials */
  identity: <T = unknown>(
    path: string,
    method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH" = "GET",
    body?: unknown,
    options?: RequestOptions,
  ) => apiRequest<T>("identity", path, method, body, options),

  /** Issuer Admin API — credential definitions, issuance */
  issuer: <T = unknown>(
    path: string,
    method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH" = "GET",
    body?: unknown,
    options?: RequestOptions,
  ) => apiRequest<T>("issuer", path, method, body, options),

  /** CFM Tenant Manager API — tenants, participant profiles, dataspaces */
  tenant: <T = unknown>(
    path: string,
    method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH" = "GET",
    body?: unknown,
    options?: RequestOptions,
  ) => apiRequest<T>("tenant", path, method, body, options),

  /** CFM Provision Manager API — provision requests, workflows */
  provision: <T = unknown>(
    path: string,
    method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH" = "GET",
    body?: unknown,
    options?: RequestOptions,
  ) => apiRequest<T>("provision", path, method, body, options),
} as const;

export type { ApiName, RequestOptions };
