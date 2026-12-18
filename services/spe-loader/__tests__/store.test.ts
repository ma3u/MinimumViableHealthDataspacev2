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
 * ADR-110: a workspace gets its data as a prebuilt, sealed Neo4j store
 * instead of writing the extract one MERGE at a time (60 to 115 s of a
 * 3 min 15 s start on 2026-12-10). The rule of ADR-068 stays: no key, no
 * data. A store is opened only with the released key, only beside the
 * extract it was built from, only for the Neo4j image that wrote it, and it
 * is taken for the load only when Neo4j holds what its sealed header says.
 * Every other case loads the extract as before.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { newExtractKey, readHeader, seal } from "../src/crypto.js";
import type { Kbs } from "../src/kbs.js";
import { ingest, unlock, type WorkspacePort } from "../src/load.js";
import { SPES } from "../src/spes.js";
import {
  buildStore,
  openStore,
  packStore,
  STORE_FORMAT,
  unpackStore,
  type StoreEngine,
  type StoreFacts,
  type StoreSession,
} from "../src/store.js";
import { neo4jEngine } from "../src/store-engine.js";
import type { SpeAttestationRecord, SpeEventRecord } from "../src/workspace.js";
import { earToken, sampleExtract, sampleJsonl } from "./helpers.js";

const SPE2 = SPES[2];
const IMAGE = "registry.example.test/neo4j@sha256:" + "d".repeat(64);
const META = {
  speId: "SPE-2",
  permitId: "permit-test",
  keyPath: "default/spe-2/extract-key",
  policyHash: `sha256:${"a".repeat(64)}`,
  createdAt: "2026-10-31T08:00:00.000Z",
};

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "spe-store-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A data directory shaped like Neo4j's after a clean stop. */
function dataDir(): string {
  const root = tmp();
  mkdirSync(join(root, "databases/neo4j/schema/index"), { recursive: true });
  mkdirSync(join(root, "transactions/neo4j"), { recursive: true });
  mkdirSync(join(root, "databases/system"), { recursive: true });
  writeFileSync(join(root, "databases/neo4j/neostore"), "store-bytes");
  writeFileSync(join(root, "databases/neo4j/schema/index/a.idx"), "index");
  writeFileSync(join(root, "transactions/neo4j/neostore.transaction.db.0"), "");
  // The system database is not part of a store: the workspace makes its own.
  writeFileSync(join(root, "databases/system/neostore"), "system");
  return root;
}

function facts(over: Partial<StoreFacts> = {}): StoreFacts {
  return {
    format: STORE_FORMAT,
    neo4jImage: IMAGE,
    neo4jVersion: "5.26.34",
    extractSha256: "",
    extractCreatedAt: META.createdAt,
    patients: 2,
    keyed: 4,
    nodes: 4,
    relationships: 2,
    files: 3,
    bytes: 16,
    ...over,
  };
}

/** A sealed extract and its sealed store, under one key. */
function sealedPair(over: Partial<StoreFacts> = {}, storeKey?: Buffer) {
  const key = newExtractKey();
  const envelope = seal(sampleJsonl("SPE-2"), key, META);
  const extractSha256 = readHeader(envelope).header.plaintextSha256;
  const { archive } = packStore(dataDir());
  const storeEnvelope = seal(archive, storeKey ?? key, {
    ...META,
    content: "neo4j-store",
    store: facts({ extractSha256, ...over }),
  });
  return { key, envelope, storeEnvelope, archive };
}

describe("the store archive", () => {
  it("carries the database directories and nothing beside them", () => {
    const { archive, files, bytes } = packStore(dataDir());
    expect(files).toBe(3);
    expect(bytes).toBe("store-bytes".length + "index".length);

    const target = tmp();
    expect(unpackStore(archive, target)).toEqual({ files, bytes });
    expect(readFileSync(join(target, "databases/neo4j/neostore"), "utf8")).toBe(
      "store-bytes",
    );
    expect(
      readFileSync(join(target, "databases/neo4j/schema/index/a.idx"), "utf8"),
    ).toBe("index");
    expect(
      existsSync(join(target, "transactions/neo4j/neostore.transaction.db.0")),
    ).toBe(true);
    expect(existsSync(join(target, "databases/system"))).toBe(false);
  });

  it("leaves the files writable for Neo4j's group, whatever the umask", () => {
    const target = tmp();
    const before = process.umask(0o022);
    try {
      unpackStore(packStore(dataDir()).archive, target);
    } finally {
      process.umask(before);
    }
    const file = statSync(join(target, "databases/neo4j/neostore")).mode;
    const dir = statSync(join(target, "databases/neo4j")).mode;
    expect(file & 0o060).toBe(0o060);
    expect(dir & 0o070).toBe(0o070);
    // A directory the archive names only through a file in it, too.
    expect(
      statSync(join(target, "databases/neo4j/schema/index")).mode & 0o070,
    ).toBe(0o070);
  });

  it("refuses a link in the data directory rather than following it", () => {
    const root = dataDir();
    symlinkSync("/etc/hostname", join(root, "databases/neo4j/link"));
    expect(() => packStore(root)).toThrow(/neither a file nor a directory/);
  });

  it("refuses an entry that would leave the database directories, and writes nothing", () => {
    // An archive with one file whose name climbs out of the target.
    const entry = (name: string, data: string) => {
      const n = Buffer.from(name);
      const head = Buffer.alloc(5);
      head.writeUInt8(2, 0);
      head.writeUInt32BE(n.length, 1);
      const size = Buffer.alloc(8);
      size.writeBigUInt64BE(BigInt(data.length));
      return Buffer.concat([head, n, size, Buffer.from(data)]);
    };
    const magic = Buffer.from("MVHDSTORE1\n");
    const target = tmp();
    for (const name of [
      "../escaped",
      "databases/neo4j/../../escaped",
      "/etc/escaped",
      "databases/system/neostore",
      "conf/neo4j.conf",
    ]) {
      const archive = Buffer.concat([
        magic,
        entry("databases/neo4j/neostore", "x"),
        entry(name, "x"),
      ]);
      expect(() => unpackStore(archive, target), name).toThrow();
      // What was written before the bad entry is gone again.
      expect(existsSync(join(target, "databases/neo4j")), name).toBe(false);
    }
    expect(existsSync(join(target, "..", "escaped"))).toBe(false);
  });

  it("refuses a truncated archive and one that is no archive", () => {
    const { archive } = packStore(dataDir());
    const target = tmp();
    expect(() => unpackStore(archive.subarray(0, 40), target)).toThrow(
      /truncated/,
    );
    expect(existsSync(join(target, "databases/neo4j"))).toBe(false);
    expect(() => unpackStore(Buffer.from("PK\u0003\u0004"), target)).toThrow(
      /not a store archive/,
    );
  });

  it("does not lay a store over a database that is already there", () => {
    const target = dataDir();
    expect(() => unpackStore(packStore(dataDir()).archive, target)).toThrow(
      /already holds a database/,
    );
  });
});

describe("opening a sealed store", () => {
  it("opens with the extract's key, beside its extract, for its Neo4j image", () => {
    const { key, envelope, storeEnvelope, archive } = sealedPair();
    const opened = openStore(
      storeEnvelope,
      key,
      readHeader(envelope).header,
      IMAGE,
    );
    expect(opened.archive?.equals(archive)).toBe(true);
  });

  it.each([
    [
      "another key",
      () => sealedPair({}, newExtractKey()),
      IMAGE,
      /does not open the store/,
    ],
    [
      "another extract",
      () => sealedPair({ extractSha256: "f".repeat(64) }),
      IMAGE,
      /built from another extract/,
    ],
    [
      "another Neo4j image",
      () => sealedPair(),
      "registry.example.test/neo4j@sha256:" + "e".repeat(64),
      /the workspace runs/,
    ],
    ["no image named", () => sealedPair(), undefined, /SPE_STORE_NEO4J_IMAGE/],
    [
      "an unknown format",
      () => sealedPair({ format: "mvhd-neo4j-store/9" as never }),
      IMAGE,
      /unknown store format/,
    ],
  ])("gives a reason and no data for %s", (_n, make, image, reason) => {
    const { key, envelope, storeEnvelope } = make();
    const opened = openStore(
      storeEnvelope,
      key,
      readHeader(envelope).header,
      image,
    );
    expect(opened.archive).toBeNull();
    expect((opened as { reason: string }).reason).toMatch(reason);
  });

  it("does not take an extract for a store", () => {
    const { key, envelope } = sealedPair();
    const header = readHeader(envelope).header;
    const opened = openStore(envelope, key, header, IMAGE);
    expect(opened).toEqual({
      archive: null,
      reason: "the envelope is not a Neo4j store",
    });
  });

  it("a store changed by one byte is not opened", () => {
    const { key, envelope, storeEnvelope } = sealedPair();
    const changed = Buffer.from(storeEnvelope);
    changed[changed.length - 20] ^= 1;
    const opened = openStore(changed, key, readHeader(envelope).header, IMAGE);
    expect(opened.archive).toBeNull();
  });
});

function kbsWith(key: Buffer | Error): Kbs {
  return {
    attest: vi.fn().mockResolvedValue(earToken("sample")),
    getResource:
      key instanceof Error
        ? vi.fn().mockRejectedValue(key)
        : vi.fn().mockResolvedValue(Buffer.from(key)),
  };
}

describe("unlock with a store", () => {
  it("returns the store's files once the key opened the extract", async () => {
    const { key, envelope, storeEnvelope, archive } = sealedPair();
    const res = await unlock(envelope, {
      kbs: kbsWith(key),
      spe: SPE2,
      storeEnvelope,
      neo4jImage: IMAGE,
    });
    expect(res.outcome.ok).toBe(true);
    expect(res.store?.archive.equals(archive)).toBe(true);
    // Not laid down yet: only the command that writes the files says so.
    expect(res.outcome.store).toMatchObject({
      laidDown: false,
      facts: { neo4jVersion: "5.26.34", patients: 2 },
    });
  });

  it("no key, no store: a refused key opens neither form of the data", async () => {
    const { envelope, storeEnvelope } = sealedPair();
    const res = await unlock(envelope, {
      kbs: kbsWith(new Error("denied")),
      spe: SPE2,
      storeEnvelope,
      neo4jImage: IMAGE,
    });
    expect(res.outcome.ok).toBe(false);
    expect(res.plaintext).toBeNull();
    expect(res.store ?? null).toBeNull();
    expect(res.outcome.store).toBeUndefined();
  });

  it("a store that is not this extract's leaves the load to the extract, and says why", async () => {
    const { key, envelope, storeEnvelope } = sealedPair({
      extractSha256: "f".repeat(64),
    });
    const log = vi.fn();
    const res = await unlock(envelope, {
      kbs: kbsWith(key),
      spe: SPE2,
      storeEnvelope,
      neo4jImage: IMAGE,
      log,
    });
    expect(res.outcome.ok).toBe(true);
    expect(res.plaintext).not.toBeNull();
    expect(res.store).toBeNull();
    expect(res.outcome.store).toEqual({
      laidDown: false,
      reason: "the store was built from another extract",
    });
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("the extract is loaded instead"),
    );
  });
});

function workspace(keyed: number, patients: number) {
  const attestations: SpeAttestationRecord[] = [];
  const events: SpeEventRecord[] = [];
  const ws: WorkspacePort & {
    attestations: typeof attestations;
    events: typeof events;
  } = {
    attestations,
    events,
    assertWorkspace: vi.fn().mockResolvedValue(undefined),
    currentLoadId: vi.fn().mockResolvedValue(null),
    writeExtract: vi.fn().mockResolvedValue({ nodes: 4, relationships: 2 }),
    emptyWorkspace: vi.fn().mockResolvedValue(keyed),
    applyFile: vi.fn().mockResolvedValue(3),
    countPatients: vi.fn().mockResolvedValue(patients),
    countKeyed: vi.fn().mockResolvedValue(keyed),
    recordAttestation: vi.fn(async (a: SpeAttestationRecord) => {
      attestations.push(a);
    }),
    recordEvents: vi.fn(async (e: SpeEventRecord[]) => {
      events.push(...e);
    }),
  };
  return ws;
}

async function unlocked(laidDown: boolean, over: Partial<StoreFacts> = {}) {
  const { key, envelope, storeEnvelope } = sealedPair(over);
  const res = await unlock(envelope, {
    kbs: kbsWith(key),
    spe: SPE2,
    storeEnvelope,
    neo4jImage: IMAGE,
  });
  res.outcome.store = { laidDown, facts: res.outcome.store?.facts };
  return res;
}

const deps = (ws: WorkspacePort) => ({
  workspace: ws,
  spe: SPE2,
  runsOn: "test",
  cypherDir: "/repo/neo4j",
});

describe("ingest with a store", () => {
  it("is ready without writing the extract when Neo4j holds what the store says", async () => {
    const { outcome, plaintext } = await unlocked(true);
    const ws = workspace(4, 2);
    const res = await ingest(outcome, plaintext, deps(ws));
    expect(res).toEqual({
      status: "ready",
      patients: 2,
      nodes: 4,
      relationships: 2,
      from: "store",
    });
    expect(ws.writeExtract).not.toHaveBeenCalled();
    expect(ws.applyFile).not.toHaveBeenCalled();
    expect(ws.emptyWorkspace).not.toHaveBeenCalled();
    // The same record and the same events as a load from the extract.
    expect(ws.attestations.at(-1)).toMatchObject({
      status: "ready",
      patients: 2,
    });
    expect(ws.events.map((e) => e.type)).toEqual([
      "spe.attestation",
      "spe.key_release",
      "spe.workspace_loaded",
    ]);
    expect(ws.events.at(-1)!.detail).toMatchObject({
      from: "store",
      patients: 2,
      nodes: 4,
      relationships: 2,
      extractCreatedAt: META.createdAt,
    });
  });

  it("writes the extract when Neo4j started without the store", async () => {
    const { outcome, plaintext } = await unlocked(true);
    const ws = workspace(0, 0);
    vi.mocked(ws.countPatients)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(2);
    const res = await ingest(outcome, plaintext, deps(ws));
    expect(res).toMatchObject({ status: "ready", from: "extract" });
    expect(ws.writeExtract).toHaveBeenCalledOnce();
    // Nothing was there, so nothing is emptied first.
    expect(ws.emptyWorkspace).not.toHaveBeenCalled();
    expect(ws.events.at(-1)!.detail).toMatchObject({ from: "extract" });
  });

  it("empties a store that holds something else, then writes the extract", async () => {
    const { outcome, plaintext } = await unlocked(true);
    const ws = workspace(3, 2);
    const res = await ingest(outcome, plaintext, deps(ws));
    expect(res).toMatchObject({ status: "ready", from: "extract" });
    expect(ws.emptyWorkspace).toHaveBeenCalledOnce();
    expect(
      vi.mocked(ws.emptyWorkspace).mock.invocationCallOrder[0],
    ).toBeLessThan(vi.mocked(ws.writeExtract).mock.invocationCallOrder[0]);
  });

  it("does not trust a store built from an older extract of the same name", async () => {
    const { outcome, plaintext } = await unlocked(true, {
      extractCreatedAt: "2026-01-01T00:00:00.000Z",
    });
    const ws = workspace(4, 2);
    const res = await ingest(outcome, plaintext, deps(ws));
    expect(res).toMatchObject({ from: "extract" });
    expect(ws.writeExtract).toHaveBeenCalledOnce();
  });

  it("writes the extract when the store was opened but not laid down", async () => {
    const { outcome, plaintext } = await unlocked(false);
    const ws = workspace(0, 0);
    await ingest(outcome, plaintext, deps(ws));
    expect(ws.countKeyed).not.toHaveBeenCalled();
    expect(ws.writeExtract).toHaveBeenCalledOnce();
  });

  it("records a refusal exactly as before: a store changes nothing about no key", async () => {
    const { envelope, storeEnvelope } = sealedPair();
    const { outcome, plaintext } = await unlock(envelope, {
      kbs: kbsWith(new Error("denied")),
      spe: SPE2,
      storeEnvelope,
      neo4jImage: IMAGE,
    });
    const ws = workspace(0, 0);
    const res = await ingest(outcome, plaintext, deps(ws));
    expect(res.status).toBe("refused");
    expect(ws.writeExtract).not.toHaveBeenCalled();
    expect(ws.events.map((e) => e.type)).toContain("spe.key_refused");
  });
});

function engine(root: string, over: Partial<StoreSession> = {}) {
  const calls: string[] = [];
  const session: StoreSession = {
    version: vi.fn(async () => "5.26.34"),
    assertWorkspace: vi.fn(async () => undefined),
    writeExtract: vi.fn(async () => {
      calls.push("write");
      return { nodes: 4, relationships: 2 };
    }),
    applyFile: vi.fn(async (p: string) => {
      calls.push(`apply ${p}`);
      return 1;
    }),
    countPatients: vi.fn(async () => 2),
    countKeyed: vi.fn().mockResolvedValueOnce(0).mockResolvedValue(4),
    close: vi.fn(async () => {
      calls.push("close");
    }),
    ...over,
  };
  const e: StoreEngine = {
    dataDir: root,
    image: IMAGE,
    start: vi.fn(async () => {
      calls.push("start");
      return session;
    }),
    stop: vi.fn(async () => {
      calls.push("stop");
    }),
    clear: vi.fn(),
  };
  return { e, session, calls };
}

describe("building a store", () => {
  it("loads as a workspace load does, stops Neo4j, and only then packs", async () => {
    const root = dataDir();
    const { e, calls } = engine(root);
    const built = await buildStore(sampleExtract("SPE-2"), {
      engine: e,
      spe: SPE2,
      cypherDir: "/repo/neo4j",
    });
    expect(calls).toEqual([
      "start",
      "write",
      "apply /repo/neo4j/init-schema.cypher",
      "apply /repo/neo4j/register-fhir-dataset-hdcatap-spe2.cypher",
      "close",
      "stop",
    ]);
    expect(built.facts).toEqual({
      format: STORE_FORMAT,
      neo4jImage: IMAGE,
      neo4jVersion: "5.26.34",
      extractCreatedAt: "2026-10-31T08:00:00.000Z",
      patients: 2,
      keyed: 4,
      nodes: 4,
      relationships: 2,
      files: 3,
      bytes: 16,
    });
    const target = tmp();
    unpackStore(built.archive, target);
    expect(existsSync(join(target, "databases/neo4j/neostore"))).toBe(true);
    // The plaintext graph does not stay where it was built.
    expect(e.clear).toHaveBeenCalledOnce();
  });

  it("packs nothing from a Neo4j that did not stop cleanly", async () => {
    const { e } = engine(dataDir());
    vi.mocked(e.stop).mockRejectedValue(new Error("did not shut down"));
    await expect(
      buildStore(sampleExtract("SPE-2"), {
        engine: e,
        spe: SPE2,
        cypherDir: "/repo/neo4j",
      }),
    ).rejects.toThrow(/did not shut down/);
  });

  it("stops Neo4j when the load fails, and reports the load's error", async () => {
    const { e, session } = engine(dataDir(), {
      writeExtract: vi.fn().mockRejectedValue(new Error("constraint")),
    });
    await expect(
      buildStore(sampleExtract("SPE-2"), {
        engine: e,
        spe: SPE2,
        cypherDir: "/repo/neo4j",
      }),
    ).rejects.toThrow(/constraint/);
    expect(session.close).toHaveBeenCalled();
    expect(e.stop).toHaveBeenCalledOnce();
    expect(e.clear).toHaveBeenCalledOnce();
  });

  it("refuses to build on a Neo4j that already holds data", async () => {
    const { e, session } = engine(dataDir(), {
      countKeyed: vi.fn().mockResolvedValue(7),
    });
    await expect(
      buildStore(sampleExtract("SPE-2"), {
        engine: e,
        spe: SPE2,
        cypherDir: "/repo/neo4j",
      }),
    ).rejects.toThrow(/not empty/);
    expect(session.writeExtract).not.toHaveBeenCalled();
    expect(e.stop).toHaveBeenCalledOnce();
  });
});

describe("the builder's Neo4j", () => {
  // Found on the first local run: the Neo4j image ships /data with empty
  // databases/ and transactions/ directories.
  it("refuses a data directory that holds a file, and never clears it", async () => {
    const root = dataDir();
    const e = neo4jEngine({ command: ["false"], dataDir: root, image: IMAGE });
    await expect(e.start()).rejects.toThrow(/is not empty/);
    e.clear();
    expect(readFileSync(join(root, "databases/neo4j/neostore"), "utf8")).toBe(
      "store-bytes",
    );
  });

  it("takes empty directories for an empty Neo4j, and clears what it started on", async () => {
    const root = tmp();
    mkdirSync(join(root, "databases"));
    mkdirSync(join(root, "transactions"));
    // A command that ends at once: the start fails, but past the emptiness check.
    const e = neo4jEngine({
      command: ["false"],
      dataDir: root,
      image: IMAGE,
      uri: "bolt://127.0.0.1:1",
    });
    await expect(e.start()).rejects.toThrow(/ended before it answered/);
    writeFileSync(join(root, "databases/left-behind"), "x");
    // It never reported a clean stop, so nothing would be packed from it.
    await expect(e.stop()).rejects.toThrow(/without reporting a clean stop/);
    e.clear();
    expect(existsSync(join(root, "databases"))).toBe(false);
  });

  // Found on the second local run, both ways: the job's NEO4J_URI would be a
  // setting Neo4j 5 does not know, and without NEO4J_HOME it does not start.
  it("gives Neo4j the image's own variables and its settings, and none of the job's", async () => {
    const root = tmp();
    const seen = join(tmp(), "env.json");
    const e = neo4jEngine({
      command: [
        process.execPath,
        "-e",
        `require("fs").writeFileSync(${JSON.stringify(
          seen,
        )}, JSON.stringify(process.env))`,
      ],
      dataDir: root,
      image: IMAGE,
      uri: "bolt://127.0.0.1:1",
      env: {
        PATH: process.env.PATH,
        NEO4J_HOME: "/var/lib/neo4j",
        NEO4J_EDITION: "community",
        NEO4J_URI: "bolt://hub:7687",
        NEO4J_PASSWORD: "the-hub's",
        NEO4J_AUTH: "neo4j/the-hub's",
        NEO4J_server_memory_heap_max__size: "8g",
      },
    });
    await expect(e.start()).rejects.toThrow(/ended before it answered/);
    const env = JSON.parse(readFileSync(seen, "utf8")) as Record<
      string,
      string
    >;
    expect(env.NEO4J_HOME).toBe("/var/lib/neo4j");
    expect(env.NEO4J_EDITION).toBe("community");
    expect(env.NEO4J_URI).toBeUndefined();
    expect(env.NEO4J_PASSWORD).toBeUndefined();
    // Its own: no password inside the builder, and a store without the
    // load's transaction log.
    expect(env.NEO4J_AUTH).toBe("none");
    expect(env.NEO4J_server_memory_heap_max__size).toBe("512m");
    expect(env.NEO4J_db_tx__log_rotation_retention__policy).toBe("keep_none");
    e.clear();
  });
});
