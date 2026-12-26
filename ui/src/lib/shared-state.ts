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
 * The state one request to the UI writes and another reads, whichever replica
 * serves them (ADR-126): a wallet sign-in in flight (eudi-store.ts) and the
 * demonstrator's own records (demo-records.ts). A cache does not belong here;
 * one per replica is fine (server-cache.ts).
 *
 * `UI_STATE_STORE=proxy` keeps it in Postgres, through the neo4j-proxy
 * (`/ui-state/:key`, ADR-043), which has the credentials and the pool. Any
 * deployment with more than one replica needs it. Without it the state is in
 * this process, which is all that `npm run dev` or a compose stack needs.
 *
 * The proxy has no caller check, so it gets nothing it could use. A value is
 * sealed with AES-256-GCM under a key derived from NEXTAUTH_SECRET and bound
 * to its own key, so nobody without the secret can read a sign-in, forge a
 * completed one or move one to another `sid`. The key is a hash of the id.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { NEO4J_PROXY_URL } from "@/lib/proxy";

/** The store did not answer: not the same as "there is no such entry". */
export class StateUnavailableError extends Error {}

interface Entry {
  /** the value as JSON; null when this hub cannot open it */
  json: string | null;
  /** goes up with every write; 0 stands for "no entry" */
  version: number;
}

interface Backend {
  read(key: string): Promise<Entry | null>;
  /** False when the entry is no longer at `version`, or expired. */
  write(
    key: string,
    json: string,
    version: number,
    ttlMs?: number,
  ): Promise<boolean>;
}

/* ── In this process ── */

// Anchored on globalThis: Next.js compiles each route on its own, and a
// module-level Map would give each route a store of its own.
const g = globalThis as unknown as {
  __uiState?: Map<string, Entry & { expiresAt: number }>;
};
const held = g.__uiState ?? (g.__uiState = new Map());

const memory: Backend = {
  async read(key) {
    const now = Date.now();
    for (const [k, entry] of held) if (entry.expiresAt <= now) held.delete(k);
    return held.get(key) ?? null;
  },
  async write(key, json, version, ttlMs) {
    const now = Date.now();
    const found = held.get(key);
    const current = found && found.expiresAt > now ? found : undefined;
    if ((current?.version ?? 0) !== version) return false;
    held.set(key, {
      json,
      version: version + 1,
      expiresAt: ttlMs === undefined ? current!.expiresAt : now + ttlMs,
    });
    return true;
  },
};

/* ── Shared by the replicas ── */

/** How long the hub waits for the store before it goes on without it. */
const TIMEOUT_MS = 3_000;
const IV_BYTES = 12;
const TAG_BYTES = 16;

function sealingKey(): Buffer {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new StateUnavailableError("NEXTAUTH_SECRET is not set");
  return Buffer.from(hkdfSync("sha256", secret, "", "ehds-ui-state-v1", 32));
}

function seal(key: string, json: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", sealingKey(), iv);
  cipher.setAAD(Buffer.from(key));
  const sealed = Buffer.concat([cipher.update(json, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64");
}

/**
 * Null for a value this hub did not seal for this key, or sealed before
 * NEXTAUTH_SECRET was rotated: it counts as no value, and may be replaced.
 */
function open(key: string, value: string): string | null {
  const secret = sealingKey();
  try {
    const raw = Buffer.from(value, "base64");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      secret,
      raw.subarray(0, IV_BYTES),
      { authTagLength: TAG_BYTES },
    );
    decipher.setAAD(Buffer.from(key));
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([
      decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

async function ask(key: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(`${NEO4J_PROXY_URL}/ui-state/${key}`, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new StateUnavailableError(
      `state store: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

const proxy: Backend = {
  async read(key) {
    const res = await ask(key);
    if (res.status === 404) {
      // The store's own 404 is JSON with this error; a proxy from before
      // ADR-126 answers 404 to the path, which is no answer about the entry.
      const body = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (body?.error === "Not found") return null;
    }
    if (!res.ok) {
      throw new StateUnavailableError(`state store: HTTP ${res.status}`);
    }
    const entry = (await res.json()) as { value: string; version: number };
    return { json: open(key, entry.value), version: entry.version };
  },
  async write(key, json, version, ttlMs) {
    const res = await ask(key, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: seal(key, json), version, ttlMs }),
    });
    if (res.status === 409) return false;
    if (!res.ok) {
      throw new StateUnavailableError(`state store: HTTP ${res.status}`);
    }
    return true;
  },
};

/* ── What the stores use ── */

// Read at call time, so a test can switch it.
const backend = () => (process.env.UI_STATE_STORE === "proxy" ? proxy : memory);

const keyOf = (kind: string, id: string) =>
  `${kind}:${createHash("sha256").update(id, "utf8").digest("hex")}`;

const valueOf = <T>(entry: Entry | null): T | undefined =>
  entry?.json ? (JSON.parse(entry.json) as T) : undefined;

/** The entry, or undefined when there is none or it expired. */
export async function readState<T>(
  kind: string,
  id: string,
): Promise<T | undefined> {
  return valueOf<T>(await backend().read(keyOf(kind, id)));
}

/** Writers that met on one entry this often in a row: something is wrong. */
const MAX_TRIES = 8;

/**
 * Replaces the entry with what `change` makes of it, and returns that. When
 * another request wrote in between, `change` is asked again with the newer
 * value, so two replicas never overwrite each other and a decision made in
 * `change` ("not consumed yet") holds. `change` returns undefined to leave the
 * entry alone; so does this then. Without `ttlMs` the entry, which must
 * exist, keeps the lifetime it has.
 */
export async function changeState<T>(
  kind: string,
  id: string,
  change: (current: T | undefined) => T | undefined,
  ttlMs?: number,
): Promise<T | undefined> {
  const store = backend();
  const key = keyOf(kind, id);
  for (let i = 0; i < MAX_TRIES; i++) {
    const entry = await store.read(key);
    const next = change(valueOf<T>(entry));
    if (next === undefined) return undefined;
    const json = JSON.stringify(next);
    if (await store.write(key, json, entry?.version ?? 0, ttlMs)) {
      return JSON.parse(json) as T;
    }
  }
  throw new StateUnavailableError("state store: the entry kept changing");
}

/** Test-only: forget what this process holds. */
export function __resetSharedStateForTests(): void {
  held.clear();
}
