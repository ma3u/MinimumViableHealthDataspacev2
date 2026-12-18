/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export const PORT = parseInt(process.env.PORT ?? "9090", 10);
export const NEO4J_URI = process.env.NEO4J_URI ?? "bolt://localhost:7687";
export const NEO4J_USER = process.env.NEO4J_USER ?? "neo4j";
export const NEO4J_PASSWORD = process.env.NEO4J_PASSWORD ?? "healthdataspace";

// SPE-1 as a workspace of its own (ADR-068 decision 3, ADR-069). Unset, SPE-1
// is the hub graph, as it always was. Set, it changes exactly two paths: the
// federated path (POST /federated/query, GET /federated/stats, POST /nlq with
// `federated: true`) and the spe_access template ask this workspace for
// SPE-1. Everything else still reads the hub graph, including a question to
// POST /nlq without `federated`: that is the single-SPE path, and it answers
// from the hub (all patients, the catalog, permits) whether or not this is set.
// The audit chain and the access log are always the hub's.
export const NEO4J_SPE1_URI = process.env.NEO4J_SPE1_URI || undefined;

/**
 * A workspace password as the workspace has it. The Key Vault secrets were
 * stored with a trailing newline, which the shell drops when the workspace
 * gets the password and a Key Vault reference keeps, so the proxy was
 * refused (Neo.ClientError.Security.Unauthorized, #774). A password never
 * ends in a line break.
 */
export function workspacePassword(
  value: string | undefined,
  fallback: string,
): string {
  return value === undefined ? fallback : value.replace(/[\r\n]+$/, "");
}

export const NEO4J_SPE1_USER = process.env.NEO4J_SPE1_USER ?? NEO4J_USER;
export const NEO4J_SPE1_PASSWORD = workspacePassword(
  process.env.NEO4J_SPE1_PASSWORD,
  NEO4J_PASSWORD,
);

// Phase 5: Second SPE for federated queries (optional)
export const NEO4J_SPE2_URI = process.env.NEO4J_SPE2_URI;
export const NEO4J_SPE2_USER = process.env.NEO4J_SPE2_USER ?? NEO4J_USER;
export const NEO4J_SPE2_PASSWORD = workspacePassword(
  process.env.NEO4J_SPE2_PASSWORD,
  NEO4J_PASSWORD,
);
// Bolt over TLS to the ACI workspaces (ADR-069): the CA that signed their
// server certificates, as PEM text (an ACA secret) or a file. Set, the proxy
// trusts that CA and no other for SPE-1 and SPE-2; unset, the URIs decide.
export const NEO4J_SPE_CA_CERT = process.env.NEO4J_SPE_CA_CERT || undefined;
export const NEO4J_SPE_CA_FILE = process.env.NEO4J_SPE_CA_FILE || undefined;
const int = (name: string, fallback: number) =>
  parseInt(process.env[name] ?? String(fallback), 10);
// The workspaces are connected in the background, never before the proxy
// listens (ADR-069): each try gives up after SPE_CONNECT_TIMEOUT_MS, and the
// proxy tries again for as long as it runs, 15 s apart at first, doubling up
// to SPE_CONNECT_MAX_INTERVAL_MS. A status read that asks for a workspace not
// reached yet ends the wait at once (Nudge in db.ts), so a workspace someone
// waits for is not found a minute late. A workspace that stops answering
// later is reconnected by the driver itself.
export const SPE_CONNECT_TIMEOUT_MS = int("SPE_CONNECT_TIMEOUT_MS", 5000);
export const SPE_CONNECT_INTERVAL_MS = int("SPE_CONNECT_INTERVAL_MS", 15000);
export const SPE_CONNECT_MAX_INTERVAL_MS = int(
  "SPE_CONNECT_MAX_INTERVAL_MS",
  60000,
);
/** The longest the sync waits for one workspace read before it moves on. */
export const SPE_READ_TIMEOUT_MS = int("SPE_READ_TIMEOUT_MS", 10000);

// GET /spe/status (#774): where this proxy runs and the access body's Trustee.
export const SPE_ENVIRONMENT: "local" | "azure" =
  process.env.SPE_ENVIRONMENT === "azure" ? "azure" : "local";
export const TRUSTEE_URL = process.env.TRUSTEE_URL ?? "";
/** Where the proxy itself reaches Trustee, when that is not the URL shown. */
export const TRUSTEE_PROBE_URL = process.env.TRUSTEE_PROBE_URL || TRUSTEE_URL;
export const TRUSTEE_OPERATOR =
  process.env.TRUSTEE_OPERATOR ?? "MedReg DE (access body)";
export const TRUSTEE_VERIFIER =
  process.env.TRUSTEE_VERIFIER ??
  (SPE_ENVIRONMENT === "azure" ? "snp" : "sample");
// The workspaces' gateways (ADR-100 decision 2, spe-dispatch.ts): a federated
// query goes to POST <url>/federated/run with mutual TLS. The proxy presents
// the coordinator's client certificate, signed by the SPE CA
// (scripts/azure/sign-coordinator-cert.sh), and trusts NEO4J_SPE_CA_* for the
// workspace's. Key and certificate as PEM text or as files; the key is never
// logged. A workspace with a gateway URL is asked only through it.
export const NEO4J_SPE1_GATEWAY_URL =
  process.env.NEO4J_SPE1_GATEWAY_URL || undefined;
export const NEO4J_SPE2_GATEWAY_URL =
  process.env.NEO4J_SPE2_GATEWAY_URL || undefined;
export const NEO4J_SPE_CLIENT_KEY =
  process.env.NEO4J_SPE_CLIENT_KEY || undefined;
export const NEO4J_SPE_CLIENT_KEY_FILE =
  process.env.NEO4J_SPE_CLIENT_KEY_FILE || undefined;
export const NEO4J_SPE_CLIENT_CERT =
  process.env.NEO4J_SPE_CLIENT_CERT || undefined;
export const NEO4J_SPE_CLIENT_CERT_FILE =
  process.env.NEO4J_SPE_CLIENT_CERT_FILE || undefined;
/** How long the proxy waits for one gateway's answer. */
export const SPE_GATEWAY_TIMEOUT_MS = int("SPE_GATEWAY_TIMEOUT_MS", 30000);
/**
 * The direct path: a workspace without a gateway URL is asked over Bolt, as
 * before ADR-100 step 4. On unless set to "false": the compose stack has no
 * gateway. On Azure it is set to "false" together with the gateway URLs and
 * the client key (the Key Vault wiring that follows ADR-100 step 4), so no
 * workspace is asked over Bolt there once the gateways are rolled out. The hub graph standing in for
 * SPE-1 is not a workspace and is always read directly.
 */
export const SPE_DIRECT_BOLT = process.env.SPE_DIRECT_BOLT !== "false";
/** Where each SPE runs, for an SPE whose workspace has not said so itself. */
export const SPE1_RUNS_ON = process.env.SPE1_RUNS_ON;
export const SPE2_RUNS_ON = process.env.SPE2_RUNS_ON;
/**
 * How often the SPE sync runs (spe-status.ts): opt-outs into the workspaces,
 * their events onto the audit chain. Also once a few seconds after start.
 */
export const SPE_AUDIT_SYNC_MS = parseInt(
  process.env.SPE_AUDIT_SYNC_MS ?? "60000",
  10,
);

// A push into an SPE (ADR-095, spe-inbox.ts): how long an inbox's token is
// valid, and the address the provider's data plane is told to push to.
export const SPE_INBOX_TTL_SECONDS = int("SPE_INBOX_TTL_SECONDS", 900);
/**
 * The most records one stream (HttpStream-PUSH, Kafka-PUSH, Kafka-PULL) may
 * write. A 24 hour Holter recording in 30 s strips is 2,880.
 */
export const SPE_INBOX_STREAM_MAX_RECORDS = int(
  "SPE_INBOX_STREAM_MAX_RECORDS",
  5000,
);
export const SPE_INBOX_PUBLIC_URL = (
  process.env.SPE_INBOX_PUBLIC_URL || "http://neo4j-proxy:9090"
).replace(/\/+$/, "");

// GDPR / EHDS: k-anonymity minimum cohort size for federated queries.
// Callers may request a HIGHER threshold via the request body, but never lower.
// Set to 0 to disable enforcement (not recommended for production).
export const MIN_COHORT_SIZE = parseInt(process.env.MIN_COHORT_SIZE ?? "5", 10);

// Phase 5c: Optional LLM endpoint for Text2Cypher
export const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
export const OPENAI_MODEL = process.env.OPENAI_MODEL ?? "gpt-4o-mini";
export const OLLAMA_URL = process.env.OLLAMA_URL; // e.g. http://localhost:11434
export const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? "llama3.1";
export const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
export const ANTHROPIC_MODEL =
  process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-6";
export const AZURE_OPENAI_GPT4O_URL = process.env.AZURE_OPENAI_GPT4O_URL;
export const AZURE_OPENAI_API_KEY = process.env.AZURE_OPENAI_API_KEY;

// $validate on the FHIR facade (#1174) is forwarded to a validator, never
// written here: Matchbox, its FHIR base URL. Locally docker-compose.matchbox.yml
// (http://health-dataspace-matchbox:8080/matchboxv3/fhir), on Azure the
// internal Container App mvhd-matchbox (http://mvhd-matchbox/matchboxv3/fhir,
// set by scripts/azure/22-matchbox.sh, ADR-097). Read per request, so a test
// can set it. Unset, $validate answers 503 and /fhir/metadata does not list it.
export function matchboxUrl(): string {
  return (process.env.MATCHBOX_URL ?? "").replace(/\/+$/, "");
}
/** How long a validation may take; Matchbox builds an engine on first use. */
export const MATCHBOX_TIMEOUT_MS = parseInt(
  process.env.MATCHBOX_TIMEOUT_MS ?? "120000",
  10,
);
