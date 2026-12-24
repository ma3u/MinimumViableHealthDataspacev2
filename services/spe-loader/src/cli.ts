#!/usr/bin/env node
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
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import neo4j, { type Driver } from "neo4j-driver";
import { newExtractKey, readHeader, seal, sealGzipped } from "./crypto.js";
import {
  gzipJsonl,
  parseJsonl,
  writeJsonl,
  type ExtractHeader,
} from "./extract.js";
import { exportExtract, recordPermit } from "./hub.js";
import {
  ATTESTATION_POLICY_ID,
  checkMinimum,
  KbsError,
  kbsAdmin,
  kbsClient,
  type ReferenceValue,
} from "./kbs.js";
import { ingestCommand } from "./ingest-command.js";
import {
  ingest,
  sessionWorkspace,
  unlock,
  type UnlockOutcome,
} from "./load.js";
import { hostDataMatchesPolicy, inspectPlatform } from "./platform.js";
import { policyHash, workloadFrom } from "./policy-hash.js";
import { renderResourcePolicy } from "./trustee-policy.js";
import { settleBoltTls, speCaFromEnv } from "./bolt-tls.js";
import { keyPath, speByNumber, tlsKeyPath } from "./spes.js";
import { provisionTlsKey } from "./tls-key.js";
import { createGateway, gatewayFromEnv, neo4jStore } from "./gateway.js";
import {
  buildStore,
  unpackStore,
  type BuiltStore,
  type StoreFacts,
  type StoreRecord,
} from "./store.js";
import { neo4jEngineFromEnv } from "./store-engine.js";

// ---------------------------------------------------------------------------
// spe-loader: one image, the subcommands of ADR-068's extract and workspace
// ---------------------------------------------------------------------------
const USAGE = `spe-loader <command> [options]

  policy-hash --workload <file.json>                 the permit's policy hash of a pod spec
  trustee-configure [--resource-policy <file.rego> | --resource-policy-template <file.tmpl>
                     --policy-hashes '{"spe-1":"sha256:..."}'] [--attestation-policy <file.rego>]
                     [--reference-values <file.json|json>]
                                                     the access body's policies and reference values
  record-permit --spe <1|2> --policy-hash <sha256:...> the permit records its policy hash (hub)
  export  --spe <1|2> [--out <file.jsonl>]           hub graph to a plain extract (for inspection)
  encrypt --in <file.jsonl> --out <file.enc>         seal it under a new key and put the key into Trustee
  extract --spe <1|2> --out <file.enc> [--record-permit]
          [--store-out <store.enc>]                  export + encrypt in memory: no plaintext on disk;
                                                     --store-out also seals a prebuilt Neo4j store of it under
                                                     the same key (ADR-110; only in the store builder image)
  tls-key --spe <1|2> --fqdn <name> --csr-out <file.csr> [--rekey]
                                                     a new Bolt TLS key into Trustee (default/spe-<n>/tls-key),
                                                     only its signing request out; kept when <file.csr> exists
  unlock  --spe <1|2> --in <file.enc> --work <dir>   attest, fetch the key, decrypt into <dir> (init container)
          [--bolt-tls <dir> --bolt-cert <public.crt>]
                                                     also fetch the TLS key and write Neo4j's Bolt directory;
                                                     no key: a throwaway one and no data (ADR-105)
          [--store-in <store.enc> --store-dir <dir>] also lay the prebuilt store into Neo4j's data directory
                                                     <dir> (ADR-110); absent, not this extract's or not this
                                                     Neo4j's (SPE_STORE_NEO4J_IMAGE): the extract is loaded
          [--loader-tls <dir>]                       also the Bolt trusted directory (the SPE CA from
                                                     SPE_BOLT_CLIENT_CA, this boot's loader certificate) and
                                                     the loader's client key in <dir> (ADR-106)
  ingest  --spe <1|2> --work <dir> [--stay]          load what unlock left into the workspace; --stay keeps
          [--gateway <bolt-tls dir>]                 running until SIGTERM (ACI sidecar), without it a one-shot;
                                                     --gateway also serves POST /federated/run with mutual TLS
                                                     on the key in <dir> (ADR-100; SPE_GATEWAY_* settings)
  load    --spe <1|2> --in <file.enc>                unlock + ingest (compose one-shot)

Options for export/extract: --permit <id> (SPE_PERMIT_ID), --workload <file.json> or
--policy-hash <sha256:...> (SPE_POLICY_HASH). Trustee: TRUSTEE_URL, TRUSTEE_ADMIN_TOKEN_FILE,
TRUSTEE_CERT_FILE. Neo4j: HUB_NEO4J_URI/_USER/_PASSWORD, WORKSPACE_NEO4J_URI/_USER/_PASSWORD,
WORKSPACE_NEO4J_CLIENT_CERT_FILE/_KEY_FILE (a client certificate, ADR-106).
Exit codes: 0 done, 1 error, 2 a database or Trustee did not answer, 3 the key was refused.`;

const env = (name: string, fallback = ""): string =>
  process.env[name] ?? fallback;
// With the time: `az container logs` has none, and on 2026-12-10 that left
// how long a load takes to be worked out from the hub's audit sync.
const log = (msg: string) =>
  process.stderr.write(`[spe-loader] ${new Date().toISOString()} ${msg}\n`);

function cypherDir(): string {
  const configured = process.env.SPE_CYPHER_DIR;
  if (configured) return configured;
  if (existsSync("/app/neo4j/init-schema.cypher")) return "/app/neo4j";
  return resolve(dirname(fileURLToPath(import.meta.url)), "../../../neo4j");
}

async function connect(
  prefix: "HUB" | "WORKSPACE",
  fallbackUri: string,
  attempts = 60,
): Promise<Driver> {
  const uri = env(`${prefix}_NEO4J_URI`, fallbackUri);
  // A password file (ACI: the group's secret volume) wins over the variable.
  const passwordFile = process.env[`${prefix}_NEO4J_PASSWORD_FILE`];
  const password = passwordFile
    ? readFileSync(passwordFile, "utf8").trim()
    : env(`${prefix}_NEO4J_PASSWORD`, "healthdataspace");
  // A client certificate for a Neo4j whose Bolt requires one (ADR-106):
  // spe-unlock's loader certificate, as files. The driver takes a provider
  // object on every URI scheme; a plain one only on +s and +ssc.
  const certfile = process.env[`${prefix}_NEO4J_CLIENT_CERT_FILE`];
  const keyfile = process.env[`${prefix}_NEO4J_CLIENT_KEY_FILE`];
  const driver = neo4j.driver(
    uri,
    neo4j.auth.basic(env(`${prefix}_NEO4J_USER`, "neo4j"), password),
    certfile && keyfile
      ? {
          clientCertificate: {
            getClientCertificate: () => ({ certfile, keyfile }),
            hasUpdate: () => false,
          },
        }
      : {},
  );
  for (let i = 1; ; i++) {
    try {
      await driver.verifyConnectivity();
      log(`${prefix.toLowerCase()} answers at ${uri}`);
      return driver;
    } catch (err) {
      if (i >= attempts) {
        await driver.close();
        log(
          `${prefix.toLowerCase()} did not answer at ${uri}: ${
            (err as Error).message
          }`,
        );
        process.exit(2);
      }
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

/**
 * The permit's policy hash: from a workload description (compose), given
 * as sha256:<hex> (ACI: the ccePolicy's hash, from 21-aci-confidential-spe.sh
 * --policy), or none yet when `optional` (ACI extracts are sealed before the
 * policy exists; the workspace's own evidence then supplies it).
 */
function resolvePolicyHash(
  values: Record<string, unknown>,
  optional = false,
): string | null {
  const file =
    (values.workload as string | undefined) ?? process.env.SPE_WORKLOAD_FILE;
  if (file)
    return policyHash(workloadFrom(JSON.parse(readFileSync(file, "utf8"))));
  const given =
    (values["policy-hash"] as string | undefined) ??
    process.env.SPE_POLICY_HASH;
  if (given && /^sha256:[0-9a-f]{64}$/.test(given)) return given;
  if (given) throw new Error("--policy-hash must be sha256:<64 lowercase hex>");
  if (optional) return null;
  throw new Error(
    "a policy hash is needed: --workload <pod spec json> or --policy-hash sha256:<64 hex>",
  );
}

/** A JSON object given inline (starts with `{`) or as a file path. */
function jsonArg<T>(value: string): T {
  return JSON.parse(
    value.trim().startsWith("{") ? value : readFileSync(value, "utf8"),
  ) as T;
}

function trusteeUrl(): string {
  const url = env("TRUSTEE_URL");
  if (!url) throw new Error("TRUSTEE_URL is not set");
  return url;
}

function adminToken(): string {
  const file = env("TRUSTEE_ADMIN_TOKEN_FILE");
  if (!file || !existsSync(file))
    throw new Error("TRUSTEE_ADMIN_TOKEN_FILE does not name a readable file");
  return file;
}

/** Retries an admin call while Trustee is still starting (a refusal is not retried). */
async function withTrustee(
  call: () => Promise<void>,
  attempts = 30,
): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      return await call();
    } catch (err) {
      if ((err instanceof KbsError && err.denied) || i >= attempts) throw err;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function sealAndStore(
  /** The gzipped JSON lines (gzipJsonl): never the plaintext whole. */
  gzipped: Buffer,
  header: ExtractHeader,
  n: 1 | 2,
  built?: BuiltStore,
): Promise<{ envelope: Buffer; storeEnvelope: Buffer | null }> {
  const key = newExtractKey();
  try {
    const meta = {
      speId: header.speId,
      permitId: header.permitId,
      keyPath: keyPath(n),
      policyHash: header.policyHash,
      createdAt: header.createdAt,
    };
    const envelope = sealGzipped(gzipped, key, meta);
    // ADR-110: the same key, and the extract's digest in the store's header,
    // so a store is only ever opened beside the extract it was built from.
    const storeEnvelope = built
      ? seal(built.archive, key, {
          ...meta,
          content: "neo4j-store",
          store: {
            ...built.facts,
            extractSha256: readHeader(envelope).header.plaintextSha256,
          },
        })
      : null;
    const admin = kbsAdmin({
      url: trusteeUrl(),
      adminTokenFile: adminToken(),
      certFile: process.env.TRUSTEE_CERT_FILE,
      binary: process.env.KBS_CLIENT,
    });
    await withTrustee(() => admin.setResource(keyPath(n), key));
    log(
      `key for ${header.speId} put into Trustee at ${keyPath(
        n,
      )} (not written anywhere else)`,
    );
    return { envelope, storeEnvelope };
  } finally {
    key.fill(0);
  }
}

/** The opened store into Neo4j's data directory; a failure leaves it empty. */
function layDownStore(
  store: { archive: Buffer; facts: StoreFacts },
  dir: string,
  record: StoreRecord | undefined,
): StoreRecord {
  try {
    const laid = unpackStore(store.archive, dir);
    log(
      `prebuilt store laid into ${dir}: ${laid.files} files, ${laid.bytes} bytes (Neo4j ${store.facts.neo4jVersion})`,
    );
    return { laidDown: true, facts: store.facts };
  } catch (err) {
    const reason = `the store could not be laid down: ${
      (err as Error).message
    }`;
    log(`${reason}; the extract is loaded instead`);
    return { ...record, laidDown: false, facts: undefined, reason };
  } finally {
    store.archive.fill(0);
  }
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      spe: { type: "string" },
      permit: { type: "string" },
      workload: { type: "string" },
      "policy-hash": { type: "string" },
      in: { type: "string" },
      out: { type: "string" },
      work: { type: "string" },
      "record-permit": { type: "boolean", default: false },
      "resource-policy": { type: "string" },
      "resource-policy-template": { type: "string" },
      "policy-hashes": { type: "string" },
      "attestation-policy": { type: "string" },
      "reference-values": { type: "string" },
      stay: { type: "boolean", default: false },
      fqdn: { type: "string" },
      "csr-out": { type: "string" },
      rekey: { type: "boolean", default: false },
      "bolt-tls": { type: "string" },
      "bolt-cert": { type: "string" },
      "loader-tls": { type: "string" },
      gateway: { type: "string" },
      "store-out": { type: "string" },
      "store-in": { type: "string" },
      "store-dir": { type: "string" },
    },
    allowPositionals: false,
  });
  const permitId =
    (values.permit as string | undefined) ??
    env("SPE_PERMIT_ID", "hdab-medreg-spe-2026-001");

  switch (command) {
    case "policy-hash": {
      process.stdout.write(`${resolvePolicyHash(values)}\n`);
      return 0;
    }
    case "trustee-configure": {
      // The access body's side of Trustee: the resource policy, the
      // attestation policy (TCB minimums, ADR-073) and the reference values
      // it compares the evidence with. Everything is checked before the
      // first call, so a bad file changes nothing.
      const attestationPolicy = values["attestation-policy"] as
        | string
        | undefined;
      if (attestationPolicy && !existsSync(attestationPolicy))
        throw new Error(`no attestation policy file ${attestationPolicy}`);
      const rvArg = values["reference-values"] as string | undefined;
      const rv = rvArg
        ? jsonArg<Record<string, ReferenceValue>>(rvArg)
        : undefined;
      const entries = Object.entries(rv ?? {}).filter(
        ([n]) => !n.startsWith("_"),
      );
      for (const [name, value] of entries) {
        if (JSON.stringify(value).includes("REPLACE")) {
          throw new Error(
            `reference value '${name}' is still a placeholder; take it from the first attestation (21-aci-confidential-spe.sh --check)`,
          );
        }
        checkMinimum(name, value);
      }
      const admin = kbsAdmin({
        url: trusteeUrl(),
        adminTokenFile: adminToken(),
        certFile: process.env.TRUSTEE_CERT_FILE,
        binary: process.env.KBS_CLIENT,
      });
      let policy = values["resource-policy"] as string | undefined;
      const template = values["resource-policy-template"] as string | undefined;
      if (template) {
        const hashes = jsonArg<Record<string, string>>(
          (values["policy-hashes"] as string | undefined) ??
            env("SPE_POLICY_HASHES", "{}"),
        );
        const dir = mkdtempSync(join(tmpdir(), "spe-policy-"));
        policy = join(dir, "resource.rego");
        writeFileSync(
          policy,
          renderResourcePolicy(readFileSync(template, "utf8"), hashes),
        );
        log(
          `resource policy rendered from ${template} for ${Object.keys(hashes)
            .sort()
            .join(", ")}`,
        );
      }
      if (policy) {
        const file = policy;
        await withTrustee(() => admin.setResourcePolicy(file));
        log(`resource policy set from ${file}`);
      }
      if (attestationPolicy) {
        await withTrustee(() => admin.setAttestationPolicy(attestationPolicy));
        log(
          `attestation policy ${ATTESTATION_POLICY_ID} set from ${attestationPolicy}`,
        );
      }
      if (rv) {
        for (const [name, value] of entries)
          await withTrustee(() => admin.setReferenceValue(name, value));
        const minimums = entries
          .filter(([n]) => n.endsWith("_min"))
          .map(([n, v]) => `${n}=${String(v)}`);
        log(
          `${entries.length} reference values set${
            minimums.length > 0 ? ` (TCB minimums: ${minimums.join(", ")})` : ""
          }`,
        );
      }
      return 0;
    }
    case "record-permit": {
      // ACI: the permit records the ccePolicy hash once --policy has it.
      const spe = speByNumber(String(values.spe));
      const hash = resolvePolicyHash(values);
      if (!hash) throw new Error("record-permit needs --policy-hash");
      const hub = await connect("HUB", "bolt://neo4j:7687");
      try {
        const w = hub.session({ database: "neo4j" });
        await recordPermit(w, {
          permitId,
          policyHash: hash,
          speId: spe.id,
          keyPath: keyPath(spe.n),
          holder: spe.holder,
        });
        await w.close();
        log(`permit ${permitId} records ${hash} for ${spe.id}`);
        return 0;
      } finally {
        await hub.close();
      }
    }
    case "export":
    case "extract": {
      const spe = speByNumber(String(values.spe));
      const hash = resolvePolicyHash(values, true);
      const hub = await connect("HUB", "bolt://neo4j:7687");
      try {
        const session = hub.session({
          database: "neo4j",
          defaultAccessMode: neo4j.session.READ,
        });
        const extract = await exportExtract(session, spe, {
          permitId,
          policyHash: hash,
        });
        await session.close();
        const h = extract.header;
        log(
          `${spe.id} (${spe.holder}): ${h.patients} of ${
            h.eligible
          } eligible patients of permit ${permitId} (${(h.datasets ?? []).join(
            ", ",
          )}; ${h.withheld ?? 0} withheld), ${h.nodes} nodes, ${
            h.relationships
          } relationships`,
        );
        if (command === "export") {
          await writeJsonl(
            extract,
            values.out
              ? createWriteStream(values.out as string, { mode: 0o600 })
              : process.stdout,
          );
          return 0;
        }
        if (!values.out) throw new Error("extract needs --out <file.enc>");
        // ADR-110: built before any key exists, so a build that fails leaves
        // the key Trustee holds, and the workspaces that use it, alone.
        const storeOut = values["store-out"] as string | undefined;
        const built = storeOut
          ? await buildStore(extract, {
              engine: neo4jEngineFromEnv(process.env, log),
              spe,
              cypherDir: cypherDir(),
              log,
            })
          : undefined;
        const { envelope, storeEnvelope } = await sealAndStore(
          await gzipJsonl(extract),
          h,
          spe.n,
          built,
        );
        writeFileSync(values.out as string, envelope);
        log(
          `sealed extract written to ${values.out} (${envelope.length} bytes)`,
        );
        if (storeOut && storeEnvelope) {
          writeFileSync(storeOut, storeEnvelope);
          log(
            `sealed store written to ${storeOut} (${storeEnvelope.length} bytes)`,
          );
        }
        if (values["record-permit"] && hash) {
          const w = hub.session({ database: "neo4j" });
          await recordPermit(w, {
            permitId,
            policyHash: hash,
            speId: spe.id,
            keyPath: keyPath(spe.n),
            holder: spe.holder,
          });
          await w.close();
          log(`permit ${permitId} records ${hash} for ${spe.id}`);
        }
        return 0;
      } finally {
        await hub.close();
      }
    }
    case "encrypt": {
      if (!values.in || !values.out)
        throw new Error("encrypt needs --in and --out");
      const plaintext = readFileSync(values.in as string);
      const { header } = parseJsonl(plaintext);
      const n = speByNumber(header.speId).n;
      writeFileSync(
        values.out as string,
        (await sealAndStore(gzipSync(plaintext), header, n)).envelope,
      );
      log(`sealed ${header.speId}'s extract to ${values.out}`);
      return 0;
    }
    case "tls-key": {
      // ADR-105 decision 1: run in the Trustee admin job, never on a laptop.
      const spe = speByNumber(String(values.spe));
      const fqdn = values.fqdn as string | undefined;
      const csrOut = values["csr-out"] as string | undefined;
      if (!fqdn || !csrOut)
        throw new Error("tls-key needs --fqdn <name> and --csr-out <file.csr>");
      const admin = kbsAdmin({
        url: trusteeUrl(),
        adminTokenFile: adminToken(),
        certFile: process.env.TRUSTEE_CERT_FILE,
        binary: process.env.KBS_CLIENT,
      });
      await provisionTlsKey({
        admin,
        n: spe.n,
        fqdn,
        csrOut,
        rekey: Boolean(values.rekey),
        withTrustee: (call) => withTrustee(call),
        log,
      });
      return 0;
    }
    case "unlock":
    case "load": {
      const spe = speByNumber(String(values.spe));
      if (!values.in) throw new Error(`${command} needs --in <file.enc>`);
      const boltDir = values["bolt-tls"] as string | undefined;
      if (boltDir && command !== "unlock")
        throw new Error("--bolt-tls is for unlock (the ACI init container)");
      if (boltDir && !values["bolt-cert"])
        throw new Error("--bolt-tls needs --bolt-cert <public.crt>");
      // ADR-106: checked before Trustee is asked, so a template without the
      // SPE CA fails at once rather than after the attestation.
      const loaderDir = values["loader-tls"] as string | undefined;
      if (loaderDir && !boltDir)
        throw new Error("--loader-tls goes with --bolt-tls");
      const loader = loaderDir
        ? {
            dir: loaderDir,
            speCaPem: speCaFromEnv(process.env.SPE_BOLT_CLIENT_CA),
          }
        : undefined;
      const envelope = readFileSync(values.in as string);
      // ADR-110: a prebuilt store beside the extract, for a workspace whose
      // Neo4j data directory this container can write (the ACI group).
      const storeIn = values["store-in"] as string | undefined;
      const storeDir = values["store-dir"] as string | undefined;
      if (Boolean(storeIn) !== Boolean(storeDir))
        throw new Error("--store-in and --store-dir go together");
      if (storeIn && command !== "unlock")
        throw new Error("--store-in is for unlock (the ACI init container)");
      const storeEnvelope =
        storeIn && existsSync(storeIn) ? readFileSync(storeIn) : undefined;
      if (storeIn && !storeEnvelope)
        log(`no prebuilt store at ${storeIn}; the extract is loaded instead`);
      const platform = inspectPlatform(process.env, log);
      const kbs = kbsClient({
        url: trusteeUrl(),
        certFile: process.env.TRUSTEE_CERT_FILE,
        binary: process.env.KBS_CLIENT,
      });
      let result: Awaited<ReturnType<typeof unlock>>;
      try {
        result = await unlock(envelope, {
          kbs,
          spe,
          attempts: Number(env("TRUSTEE_ATTEMPTS", "40")),
          intervalMs: Number(env("TRUSTEE_INTERVAL_MS", "15000")),
          // ADR-105: the Bolt key in the same session, only for a workspace
          // that serves Bolt with TLS (ACI); compose speaks plain Bolt.
          ...(boltDir ? { tlsKeyPath: tlsKeyPath(spe.n) } : {}),
          storeEnvelope,
          neo4jImage: process.env.SPE_STORE_NEO4J_IMAGE,
          log,
        });
      } finally {
        kbs.close();
      }
      if (boltDir) {
        // Before anything else is written: with no key, no data either.
        const settled = settleBoltTls(result, {
          dir: boltDir,
          certificateFile: values["bolt-cert"] as string,
          loader,
          log,
        });
        result = {
          outcome: settled.outcome,
          plaintext: settled.plaintext,
          tlsKey: null,
          // No Bolt key, no data: in either form.
          store: settled.plaintext ? result.store : null,
        };
      }
      if (result.store && storeDir && result.plaintext) {
        result.outcome.store = layDownStore(
          result.store,
          storeDir,
          result.outcome.store,
        );
      } else if (result.outcome.store?.facts && !result.plaintext) {
        result.outcome.store = {
          laidDown: false,
          reason: "no data without the key",
        };
      }
      const a = result.outcome.attestation;
      const matches = hostDataMatchesPolicy(
        platform,
        a?.record.claims.hostData ?? null,
      );
      result.outcome.platform = {
        ...platform,
        hostDataMatchesSecurityPolicy: matches,
      };
      if (matches === false)
        log(
          "HOST_DATA in the report is NOT the hash of the UVM's security policy file",
        );
      if (a && !a.simulated) {
        // Public platform values, for the access body to pin as reference
        // values on the first run (21-aci-confidential-spe.sh --check).
        log(`pinnable claims: ${JSON.stringify(a.evidence)}`);
      }
      if (command === "unlock") {
        const work = (values.work as string | undefined) ?? "/work";
        mkdirSync(work, { recursive: true });
        writeFileSync(
          join(work, "unlock.json"),
          JSON.stringify(result.outcome, null, 2),
          { mode: 0o600 },
        );
        if (result.plaintext)
          writeFileSync(join(work, "extract.jsonl"), result.plaintext, {
            mode: 0o600,
          });
        log(
          result.outcome.ok
            ? "unlocked; the sidecar loads it"
            : `refused: ${result.outcome.reason}`,
        );
        // 0 either way: the group must start, so spe-ingest records the
        // refusal in the workspace; the proxy, which cannot read a workspace
        // that has no key, records it as unattested (ADR-105 decision 3).
        return 0;
      }
      return runIngest(spe.n, result.outcome, result.plaintext, false);
    }
    case "ingest": {
      const spe = speByNumber(String(values.spe));
      const stay = Boolean(values.stay);
      const gatewayDir = values.gateway as string | undefined;
      if (gatewayDir && !stay) throw new Error("--gateway goes with --stay");
      return ingestCommand(
        (values.work as string | undefined) ?? "/work",
        stay,
        {
          load: (outcome, plaintext) =>
            runIngest(spe.n, outcome, plaintext, stay),
          log,
          serve: gatewayDir
            ? () => serveGateway(spe.id, gatewayDir)
            : undefined,
        },
      );
    }
    default:
      process.stderr.write(`${USAGE}\n`);
      return command ? 1 : 0;
  }
}

/**
 * The gateway on the key spe-unlock wrote (ADR-100 decision 2), with its
 * own driver to the workspace, closed with it on SIGTERM.
 */
async function serveGateway(
  speId: string,
  boltTlsDir: string,
): Promise<() => Promise<void>> {
  const ws = await connect("WORKSPACE", "bolt://localhost:7687", 120);
  const { options, port } = gatewayFromEnv(
    process.env,
    boltTlsDir,
    speId,
    neo4jStore(ws, speId),
    log,
  );
  const server = createGateway(options);
  await new Promise<void>((resolve) => server.listen(port, resolve));
  log(`gateway: POST /federated/run on port ${port}, mutual TLS`);
  return async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await ws.close();
  };
}

async function runIngest(
  n: 1 | 2,
  outcome: UnlockOutcome,
  plaintext: Buffer | null,
  stay: boolean,
): Promise<number> {
  const spe = speByNumber(n);
  const ws = await connect(
    "WORKSPACE",
    "bolt://localhost:7687",
    stay ? 120 : 60,
  );
  try {
    const session = ws.session({ database: "neo4j" });
    try {
      const res = await ingest(outcome, plaintext, {
        workspace: sessionWorkspace(session),
        spe,
        // Never a place it may not be: an ACI group whose SPE_RUNS_ON was
        // missing recorded "Docker Compose (local)" (2026-11-02). The proxy's
        // SPE<n>_RUNS_ON wins over this record on Azure anyway.
        runsOn:
          env("SPE_RUNS_ON") || `SPE-${n} workspace (SPE_RUNS_ON not set)`,
        cypherDir: cypherDir(),
        log,
      });
      return res.status === "refused" ? 3 : 0;
    } finally {
      await session.close();
    }
  } finally {
    await ws.close();
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    log(`error: ${(err as Error).message}`);
    process.exit(1);
  },
);
