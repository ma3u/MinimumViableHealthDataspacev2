/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { spawn, type ChildProcess } from "node:child_process";
import { lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import neo4j from "neo4j-driver";
import type { StoreEngine, StoreSession } from "./store.js";
import {
  applyCypherFile,
  assertWorkspace,
  countKeyed,
  countPatients,
  writeExtract,
} from "./workspace.js";

// The Neo4j of the store builder image (services/spe-loader/
// store-builder.Dockerfile): the workspace's own Neo4j image with the loader
// in it. It is started by the image's entrypoint, loaded over Bolt on
// localhost without a password (nothing but this process can reach it), and
// stopped with SIGTERM, which Neo4j answers with a checkpoint and a clean
// shutdown. Only then are its files read.

export interface Neo4jEngineOptions {
  /** The command that starts Neo4j in the foreground. */
  command: string[];
  dataDir: string;
  image: string;
  uri?: string;
  /** How long Neo4j gets to answer, and to shut down. */
  startMs?: number;
  stopMs?: number;
  env?: NodeJS.ProcessEnv;
  log?: (msg: string) => void;
}

export function neo4jEngineFromEnv(
  env: NodeJS.ProcessEnv,
  log: (msg: string) => void,
): StoreEngine {
  const image = env.SPE_STORE_NEO4J_IMAGE;
  if (!image)
    throw new Error(
      "SPE_STORE_NEO4J_IMAGE is not set: --store-out runs in the store builder image, which says which Neo4j it is",
    );
  return neo4jEngine({
    command: (
      env.SPE_STORE_NEO4J_CMD ?? "/startup/docker-entrypoint.sh neo4j"
    ).split(" "),
    dataDir: env.SPE_STORE_DATA_DIR ?? "/data",
    image,
    env,
    log,
  });
}

/** What the Neo4j image sets for itself, and its entrypoint needs. */
const IMAGE_OWN = new Set([
  "NEO4J_HOME",
  "NEO4J_EDITION",
  "NEO4J_SHA256",
  "NEO4J_TARBALL",
]);

export function neo4jEngine(o: Neo4jEngineOptions): StoreEngine {
  const log = o.log ?? (() => undefined);
  const uri = o.uri ?? "bolt://127.0.0.1:7687";
  let child: ChildProcess | undefined;
  let exited: Promise<number | null> | undefined;
  /** Neo4j's own last lines: "Stopped." is what a clean shutdown ends with. */
  let tail = "";
  /** True once this engine started Neo4j on a directory it found empty. */
  let ours = false;

  return {
    dataDir: o.dataDir,
    image: o.image,
    async start(): Promise<StoreSession> {
      // The Neo4j image ships /data with empty databases/ and transactions/
      // directories; a file anywhere is somebody's database.
      const held = firstFile(o.dataDir);
      if (held)
        throw new Error(
          `${o.dataDir} is not empty (${held}): a store is built from an empty Neo4j`,
        );
      ours = true;
      // Neo4j's entrypoint writes every other NEO4J_* variable into
      // neo4j.conf as a setting, and Neo4j 5 refuses to start on one it does
      // not know. The job has NEO4J_URI and NEO4J_PASSWORD, for the hub.
      const inherited = Object.fromEntries(
        Object.entries(o.env ?? {}).filter(
          ([k]) => !k.startsWith("NEO4J_") || IMAGE_OWN.has(k),
        ),
      );
      child = spawn(o.command[0], o.command.slice(1), {
        env: {
          ...inherited,
          NEO4J_AUTH: "none",
          NEO4J_server_default__listen__address: "127.0.0.1",
          NEO4J_server_http_enabled: "false",
          NEO4J_server_memory_heap_initial__size: "512m",
          NEO4J_server_memory_heap_max__size: "512m",
          NEO4J_server_memory_pagecache_size: "256m",
          // A transaction log is otherwise 256 MB of zeros in every store,
          // and the log of the load itself three times the database: small
          // files, and only the last one kept at the checkpoint of the stop.
          NEO4J_db_tx__log_preallocate: "false",
          NEO4J_db_tx__log_rotation_size: "4m",
          NEO4J_db_tx__log_rotation_retention__policy: "keep_none",
        },
        stdio: ["ignore", "pipe", "inherit"],
      });
      const running = child;
      running.stdout?.on("data", (chunk: Buffer) => {
        tail = (tail + chunk.toString("utf8")).slice(-4000);
      });
      exited = new Promise((resolve) => {
        running.once("exit", (code) => resolve(code));
        running.once("error", () => resolve(-1));
      });
      const driver = neo4j.driver(uri, undefined, {
        connectionTimeout: 5000,
      });
      const deadline = Date.now() + (o.startMs ?? 180_000);
      for (;;) {
        try {
          await driver.verifyConnectivity();
          break;
        } catch (err) {
          let pause: NodeJS.Timeout | undefined;
          const gone = await Promise.race([
            exited.then(() => true),
            new Promise<false>((r) => {
              pause = setTimeout(() => r(false), 2000);
            }),
          ]).finally(() => clearTimeout(pause));
          if (gone || Date.now() > deadline) {
            await driver.close();
            throw new Error(
              gone
                ? "the builder's Neo4j ended before it answered"
                : `the builder's Neo4j did not answer: ${
                    (err as Error).message
                  }`,
            );
          }
        }
      }
      log(`the builder's Neo4j answers on ${uri}`);
      const session = driver.session({ database: "neo4j" });
      return {
        async version() {
          const res = await session.run(
            "CALL dbms.components() YIELD versions RETURN versions[0] AS v",
          );
          return String(res.records[0]?.get("v") ?? "unknown");
        },
        assertWorkspace: () => assertWorkspace(session),
        writeExtract: (e) => writeExtract(session, e),
        applyFile: (p) => applyCypherFile(session, p),
        countPatients: () => countPatients(session),
        countKeyed: () => countKeyed(session),
        async close() {
          await session.close();
          await driver.close();
        },
      };
    },
    async stop(): Promise<void> {
      if (!child || !exited) return;
      const running = child;
      child = undefined;
      if (running.exitCode === null) running.kill("SIGTERM");
      // The timer is cleared: left pending it would keep this process, and
      // the job it runs in, alive for two minutes after the work is done.
      let timer: NodeJS.Timeout | undefined;
      const code = await Promise.race([
        exited,
        new Promise<"late">((r) => {
          timer = setTimeout(() => r("late"), o.stopMs ?? 120_000);
        }),
      ]).finally(() => clearTimeout(timer));
      if (code === "late") {
        running.kill("SIGKILL");
        throw new Error(
          "the builder's Neo4j did not shut down; nothing is packed from it",
        );
      }
      // A JVM that ran its shutdown hooks on SIGTERM still exits 143, so the
      // exit code proves nothing: Neo4j's own "Stopped." does.
      if (!/\bStopped\.\s*$/m.test(tail))
        throw new Error(
          `the builder's Neo4j ended with ${String(
            code,
          )} without reporting a clean stop; nothing is packed from it`,
        );
      log("the builder's Neo4j shut down cleanly");
    },
    clear(): void {
      // Only what this engine wrote: a directory it refused to start on is
      // somebody's database and stays as it is.
      if (!ours) return;
      for (const entry of readdirSafe(o.dataDir))
        rmSync(join(o.dataDir, entry), { recursive: true, force: true });
    },
  };
}

/** The first regular file (or link, or device) under `dir`, or undefined. */
function firstFile(dir: string): string | undefined {
  for (const entry of readdirSafe(dir)) {
    const path = join(dir, entry);
    if (!lstatSync(path).isDirectory()) return path;
    const inside = firstFile(path);
    if (inside) return inside;
  }
  return undefined;
}

function readdirSafe(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}
