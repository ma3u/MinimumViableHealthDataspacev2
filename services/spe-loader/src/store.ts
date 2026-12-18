/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  ExtractKeyError,
  open,
  readHeader,
  type EnvelopeHeader,
} from "./crypto.js";
import type { Extract } from "./extract.js";
import type { SpeDefinition } from "./spes.js";

// ---------------------------------------------------------------------------
// A sealed, prebuilt Neo4j store (ADR-110)
// ---------------------------------------------------------------------------
//
// A workspace used to get its data twice over: the sealed extract was opened
// and then written into an empty Neo4j one MERGE at a time, with the schema's
// indexes built afterwards. Measured on 2026-12-10 that took 60 to 115 s of a
// 3 min 15 s start, on 1.5 confidential vCPUs.
//
// The store is the same graph, written once where the extract is made: a
// Neo4j of the workspace's own image loads the extract with the loader's own
// code, is stopped cleanly, and its database files are sealed with the
// extract's key. spe-unlock opens them with the key Trustee released and lays
// them into Neo4j's data volume before Neo4j starts.
//
// What does not change: no key, no data. The store is ciphertext in the
// image like the extract; it is opened only with the released key, only when
// its header says it was built from this extract, and only for the Neo4j
// image that wrote it. Anything else, and the workspace loads the extract the
// old way.

/** The database files a store holds, relative to Neo4j's data directory. */
export const STORE_DIRS = ["databases/neo4j", "transactions/neo4j"] as const;
export const STORE_FORMAT = "mvhd-neo4j-store/1";
const ARCHIVE_MAGIC = Buffer.from("MVHDSTORE1\n", "ascii");
/** Far above any store of ours; a length field gone wrong stops here. */
const MAX_ARCHIVE_BYTES = 1024 * 1024 * 1024;

export interface StoreFacts {
  format: typeof STORE_FORMAT;
  /** The image whose Neo4j wrote the files; the workspace must run the same. */
  neo4jImage: string;
  neo4jVersion: string;
  /** plaintextSha256 of the sealed extract this store was built from. */
  extractSha256: string;
  extractCreatedAt: string;
  patients: number;
  /** Nodes that carry the extract's key: what a load checks the store by. */
  keyed: number;
  nodes: number;
  relationships: number;
  files: number;
  bytes: number;
}

/** What unlock.json says about the store, for spe-ingest. */
export interface StoreRecord {
  /** True once the files are in Neo4j's data directory. */
  laidDown: boolean;
  facts?: StoreFacts;
  reason?: string;
}

// ── the archive ─────────────────────────────────────────────────────────────
//
// Our own few lines rather than tar: both ends are this file, nothing but
// directories and regular files is ever in it, and a name that leaves the
// target directory is refused by the one function that reads it.
//
//   MVHDSTORE1\n, then per entry:
//   u8 kind (1 directory, 2 file) | u32 name length | name | u64 size | bytes

const KIND_DIR = 1;
const KIND_FILE = 2;

function safeName(name: string): string {
  const parts = name.split("/");
  if (
    name === "" ||
    name.startsWith("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    parts.some((p) => p === "" || p === "." || p === "..")
  ) {
    throw new Error(`refusing the store entry '${name}'`);
  }
  return name;
}

/** Packs the given subdirectories of `root`; a link or device in them is an error. */
export function packStore(
  root: string,
  dirs: readonly string[] = STORE_DIRS,
): { archive: Buffer; files: number; bytes: number } {
  const chunks: Buffer[] = [ARCHIVE_MAGIC];
  let files = 0;
  let bytes = 0;
  const entry = (kind: number, name: string, data?: Buffer) => {
    const nameBytes = Buffer.from(safeName(name), "utf8");
    const head = Buffer.alloc(1 + 4);
    head.writeUInt8(kind, 0);
    head.writeUInt32BE(nameBytes.length, 1);
    const size = Buffer.alloc(8);
    size.writeBigUInt64BE(BigInt(data?.length ?? 0));
    chunks.push(head, nameBytes, size);
    if (data) chunks.push(data);
  };
  const walk = (rel: string) => {
    const stat = lstatSync(join(root, rel));
    if (stat.isDirectory()) {
      entry(KIND_DIR, rel);
      for (const child of readdirSync(join(root, rel)).sort())
        walk(`${rel}/${child}`);
    } else if (stat.isFile()) {
      const data = readFileSync(join(root, rel));
      entry(KIND_FILE, rel, data);
      files += 1;
      bytes += data.length;
      if (bytes > MAX_ARCHIVE_BYTES)
        throw new Error("the store is larger than a store of ours can be");
    } else {
      throw new Error(`'${rel}' is neither a file nor a directory`);
    }
  };
  for (const dir of dirs) walk(safeName(dir));
  if (files === 0) throw new Error(`no database files under ${root}`);
  return { archive: Buffer.concat(chunks), files, bytes };
}

/**
 * Lays an archive into `root`. The files are group-writable: spe-unlock
 * runs as 1000:7474 and Neo4j as 7474:7474 (the Bolt key is shared the same
 * way). A failure removes what was written, so Neo4j never starts on half a
 * store.
 */
export function unpackStore(
  archive: Buffer,
  root: string,
  dirs: readonly string[] = STORE_DIRS,
): { files: number; bytes: number } {
  if (
    archive.length < ARCHIVE_MAGIC.length ||
    !archive.subarray(0, ARCHIVE_MAGIC.length).equals(ARCHIVE_MAGIC)
  ) {
    throw new Error("not a store archive");
  }
  const allowed = (name: string) =>
    dirs.some((d) => name === d || name.startsWith(`${d}/`));
  let files = 0;
  let bytes = 0;
  try {
    for (const dir of dirs) {
      if (readdirSafe(join(root, dir)).length > 0)
        throw new Error(`${join(root, dir)} already holds a database`);
    }
    let at = ARCHIVE_MAGIC.length;
    while (at < archive.length) {
      if (at + 5 > archive.length) throw new Error("store archive truncated");
      const kind = archive.readUInt8(at);
      const nameLength = archive.readUInt32BE(at + 1);
      at += 5;
      if (nameLength > 4096 || at + nameLength + 8 > archive.length)
        throw new Error("store archive truncated");
      const name = safeName(
        archive.subarray(at, at + nameLength).toString("utf8"),
      );
      at += nameLength;
      const size = Number(archive.readBigUInt64BE(at));
      at += 8;
      if (!allowed(name))
        throw new Error(`'${name}' is outside the database directories`);
      const target = join(root, name);
      if (kind === KIND_DIR) {
        if (size !== 0) throw new Error("store archive: a directory with data");
        sharedDir(root, name);
      } else if (kind === KIND_FILE) {
        if (at + size > archive.length)
          throw new Error("store archive truncated");
        sharedDir(root, dirname(name));
        writeFileSync(target, archive.subarray(at, at + size));
        chmodSync(target, 0o660);
        at += size;
        files += 1;
        bytes += size;
      } else {
        throw new Error(`store archive: unknown entry kind ${kind}`);
      }
    }
    if (files === 0) throw new Error("store archive holds no file");
    return { files, bytes };
  } catch (err) {
    for (const dir of dirs)
      rmSync(join(root, dir), { recursive: true, force: true });
    throw err;
  }
}

/**
 * Makes `rel` under `root`, each new directory 0770 whatever the umask is:
 * a mode given to mkdir or writeFile loses its group bits to a umask of 022,
 * and Neo4j, in the group, could then not write its own database.
 */
function sharedDir(root: string, rel: string): void {
  let at = root;
  for (const part of rel.split("/")) {
    at = join(at, part);
    if (existsSync(at)) continue;
    mkdirSync(at);
    chmodSync(at, 0o770);
  }
}

function readdirSafe(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

// ── opening a sealed store ──────────────────────────────────────────────────

export type OpenedStore =
  | { archive: Buffer; facts: StoreFacts }
  | { archive: null; reason: string };

/**
 * Opens a sealed store with the key that opened the extract. It is used only
 * when it is this extract's store for this Neo4j image; every other outcome
 * is a reason, never an error: the extract itself is loaded instead.
 */
export function openStore(
  envelope: Buffer,
  key: Buffer,
  extract: EnvelopeHeader,
  neo4jImage: string | undefined,
): OpenedStore {
  const no = (reason: string): OpenedStore => ({ archive: null, reason });
  let header: EnvelopeHeader;
  try {
    header = readHeader(envelope).header;
  } catch (err) {
    return no(`not a sealed store: ${(err as Error).message}`);
  }
  const facts = header.store;
  if (header.content !== "neo4j-store" || !facts)
    return no("the envelope is not a Neo4j store");
  if (facts.format !== STORE_FORMAT)
    return no(`unknown store format ${String(facts.format)}`);
  if (header.speId !== extract.speId || header.permitId !== extract.permitId)
    return no(
      `the store is ${header.speId}'s for ${header.permitId}, the extract is ${extract.speId}'s for ${extract.permitId}`,
    );
  if (facts.extractSha256 !== extract.plaintextSha256)
    return no("the store was built from another extract");
  if (!neo4jImage)
    return no(
      "SPE_STORE_NEO4J_IMAGE is not set: which Neo4j runs here is unknown",
    );
  if (facts.neo4jImage !== neo4jImage)
    return no(
      `the store was written by ${facts.neo4jImage}, the workspace runs ${neo4jImage}`,
    );
  try {
    return { archive: open(envelope, key).plaintext, facts };
  } catch (err) {
    return no(
      err instanceof ExtractKeyError
        ? `the released key does not open the store: ${err.message}`
        : String(err),
    );
  }
}

// ── building a store ────────────────────────────────────────────────────────

/** A Neo4j that starts empty and can be stopped cleanly (the builder image's own). */
export interface StoreEngine {
  /** Starts Neo4j on an empty data directory and waits until it answers. */
  start(): Promise<StoreSession>;
  /** Stops it and returns only once it has shut down cleanly. */
  stop(): Promise<void>;
  /** Empties the data directory: no plaintext graph is left where it was built. */
  clear(): void;
  /** Neo4j's data directory, read after stop(). */
  dataDir: string;
  /** The image this Neo4j comes from. */
  image: string;
}

/** What building needs of the running Neo4j: the same calls a load makes. */
export interface StoreSession {
  version(): Promise<string>;
  assertWorkspace(): Promise<void>;
  writeExtract(
    extract: Extract,
  ): Promise<{ nodes: number; relationships: number }>;
  applyFile(path: string): Promise<number>;
  countPatients(): Promise<number>;
  countKeyed(): Promise<number>;
  close(): Promise<void>;
}

export interface BuildStoreDeps {
  engine: StoreEngine;
  spe: SpeDefinition;
  cypherDir: string;
  log?: (msg: string) => void;
}

export type BuiltStore = {
  archive: Buffer;
  facts: Omit<StoreFacts, "extractSha256">;
};

/**
 * Loads the extract into the engine exactly as spe-ingest would (the same
 * writeExtract, the same schema and registration files), stops it, and packs
 * its database files. The engine is stopped whatever happens, and nothing is
 * packed from a Neo4j that did not shut down cleanly.
 */
export async function buildStore(
  extract: Extract,
  deps: BuildStoreDeps,
): Promise<BuiltStore> {
  const log = deps.log ?? (() => undefined);
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await deps.engine.stop();
  };
  try {
    const session = await deps.engine.start();
    let facts: Omit<StoreFacts, "extractSha256" | "files" | "bytes">;
    try {
      await session.assertWorkspace();
      if ((await session.countKeyed()) !== 0)
        throw new Error("the builder's Neo4j is not empty");
      const neo4jVersion = await session.version();
      const written = await session.writeExtract(extract);
      await session.applyFile(join(deps.cypherDir, "init-schema.cypher"));
      await session.applyFile(
        join(deps.cypherDir, deps.spe.registration.replace(/^neo4j\//, "")),
      );
      facts = {
        format: STORE_FORMAT,
        neo4jImage: deps.engine.image,
        neo4jVersion,
        extractCreatedAt: extract.header.createdAt,
        patients: await session.countPatients(),
        keyed: await session.countKeyed(),
        nodes: written.nodes,
        relationships: written.relationships,
      };
    } finally {
      await session.close();
    }
    await stop();
    const packed = packStore(deps.engine.dataDir);
    log(
      `store built by Neo4j ${facts.neo4jVersion}: ${facts.patients} patients, ${facts.nodes} nodes, ${facts.relationships} relationships, ${packed.files} files, ${packed.bytes} bytes`,
    );
    return {
      archive: packed.archive,
      facts: { ...facts, files: packed.files, bytes: packed.bytes },
    };
  } finally {
    await stop().catch(() => undefined);
    deps.engine.clear();
  }
}
