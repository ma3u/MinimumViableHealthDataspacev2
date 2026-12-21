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
 * ACI confidential containers (ADR-069): the SEV-SNP report's HOST_DATA is
 * the SHA-256 of the group's ccePolicy, so per-workload evidence carries the
 * permit's policy hash itself. The workspace records that hash as checked by
 * hardware once Trustee released the key; Trustee's Azure resource policy
 * is rendered with each permit's hash; the loader checks HOST_DATA against
 * the policy file the UVM enforces.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { newExtractKey, seal } from "../src/crypto.js";
import type { Kbs } from "../src/kbs.js";
import { ingest, unlock, type WorkspacePort } from "../src/load.js";
import { hostDataMatchesPolicy, inspectPlatform } from "../src/platform.js";
import { SPES } from "../src/spes.js";
import { renderResourcePolicy } from "../src/trustee-policy.js";
import type { SpeAttestationRecord, SpeEventRecord } from "../src/workspace.js";
import { earToken, sampleJsonl } from "./helpers.js";

const CCE_POLICY = 'package policy\napi_version := "0.10.0"\n';
const HOST_DATA = createHash("sha256").update(CCE_POLICY).digest("hex");

function workspace() {
  const attestations: SpeAttestationRecord[] = [];
  const events: SpeEventRecord[] = [];
  const ws: WorkspacePort = {
    assertWorkspace: vi.fn().mockResolvedValue(undefined),
    currentLoadId: vi.fn().mockResolvedValue(null),
    writeExtract: vi.fn().mockResolvedValue({ nodes: 4, relationships: 2 }),
    emptyWorkspace: vi.fn().mockResolvedValue(0),
    applyFile: vi.fn().mockResolvedValue(1),
    countPatients: vi.fn().mockResolvedValue(2),
    countKeyed: vi.fn().mockResolvedValue(0),
    recordAttestation: vi.fn(
      async (a: SpeAttestationRecord) => void attestations.push(a),
    ),
    recordEvents: vi.fn(async (e: SpeEventRecord[]) => void events.push(...e)),
  };
  return { ws, attestations, events };
}

async function runWith(token: string, released: boolean) {
  const key = newExtractKey();
  const envelope = seal(sampleJsonl("SPE-1"), key, {
    speId: "SPE-1",
    permitId: "permit-test",
    keyPath: "default/spe-1/extract-key",
    // Sealed before the ccePolicy existed.
    policyHash: null,
    createdAt: "2026-10-31T08:00:00.000Z",
  });
  const kbs: Kbs = {
    attest: vi.fn().mockResolvedValue(token),
    getResource: released
      ? vi.fn().mockResolvedValue(key)
      : vi.fn().mockRejectedValue(new Error("PolicyDeny")),
  };
  const { outcome, plaintext } = await unlock(envelope, { kbs, spe: SPES[1] });
  const { ws, attestations, events } = workspace();
  await ingest(outcome, plaintext, {
    workspace: ws,
    spe: SPES[1],
    runsOn: "ACI confidential container group mvhd-spe-1 (westeurope)",
    cypherDir: "/n",
  });
  return { attestations, events };
}

describe("per-workload SNP evidence (ACI)", () => {
  it("takes the policy hash from HOST_DATA and marks it checked by hardware once the key came", async () => {
    const { attestations, events } = await runWith(
      earToken("snp", "affirming", { init_data: HOST_DATA, measurement: "aa" }),
      true,
    );
    expect(attestations.at(-1)).toMatchObject({
      teeType: "AMD SEV-SNP",
      attestationScope: "workload",
      simulated: false,
      label: "Attested: confidential workload",
      policyHash: `sha256:${HOST_DATA}`,
      policyCheckedByHardware: true,
      status: "ready",
    });
    expect(events.every((e) => e.policyHash === `sha256:${HOST_DATA}`)).toBe(
      true,
    );
  });

  it("does not call a refused workload's hash checked", async () => {
    const { attestations } = await runWith(
      earToken("snp", "affirming", { init_data: "00".repeat(32) }),
      false,
    );
    expect(attestations.at(-1)).toMatchObject({
      status: "refused",
      policyCheckedByHardware: false,
    });
  });
});

describe("renderResourcePolicy", () => {
  const template = readFileSync(
    resolve(__dirname, "../../../trustee/policies/resource-azure.rego.tmpl"),
    "utf8",
  );

  it("writes each permit's hash, without the prefix, into the committed template", () => {
    const out = renderResourcePolicy(template, {
      "spe-2": `sha256:${"b".repeat(64)}`,
      "spe-1": `sha256:${HOST_DATA}`,
    });
    expect(out).toContain(
      `permit_policy_hash := {\n\t"spe-1": "${HOST_DATA}",\n\t"spe-2": "${"b".repeat(
        64,
      )}",\n}`,
    );
    expect(out).not.toContain("permit_policy_hash := {}");
  });

  it("refuses a malformed hash or SPE name", () => {
    expect(() => renderResourcePolicy(template, { "spe-1": "abc" })).toThrow(
      /sha256/,
    );
    expect(() =>
      renderResourcePolicy(template, { x: `sha256:${HOST_DATA}` }),
    ).toThrow(/not an SPE/);
    expect(() => renderResourcePolicy(template, {})).toThrow(/no permit/);
  });
});

describe("the UVM's security context", () => {
  it("checks HOST_DATA against the policy file and records the files' digests", () => {
    const dir = mkdtempSync(join(tmpdir(), "uvm-"));
    writeFileSync(
      join(dir, "security-policy-base64"),
      Buffer.from(CCE_POLICY).toString("base64"),
    );
    writeFileSync(
      join(dir, "reference-info-base64"),
      Buffer.from("cose").toString("base64"),
    );
    const facts = inspectPlatform({
      UVM_SECURITY_CONTEXT_DIR: dir,
      SPE_SNP_DEVICE: "/nonexistent",
    });
    expect(facts.securityPolicySha256).toBe(HOST_DATA);
    expect(facts.referenceInfoSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(facts.hostAmdCertSha256).toBeNull();
    expect(hostDataMatchesPolicy(facts, HOST_DATA.toUpperCase())).toBe(true);
    expect(hostDataMatchesPolicy(facts, "00")).toBe(false);
    expect(hostDataMatchesPolicy(facts, null)).toBeNull();
  });
});

/**
 * ADR-105: the Bolt TLS key reaches Neo4j from Trustee through spe-unlock and
 * an in-memory volume, never through the secret volume, which HOST_DATA does
 * not cover (a copy of the template with other secrets attests the same).
 */
describe("the workspace template (ADR-105)", () => {
  type Mount = { name: string; mountPath: string; readOnly?: boolean };
  type Props = {
    command: string[];
    volumeMounts: Mount[];
    environmentVariables: Array<{ name: string; value: string }>;
    securityContext?: { runAsUser?: number; runAsGroup?: number };
  };
  const template = JSON.parse(
    readFileSync(
      resolve(
        __dirname,
        "../../../scripts/azure/aci/spe-workspace.template.json",
      ),
      "utf8",
    ),
  );
  const group = template.resources[0].properties;
  const unlockC: Props = group.initContainers[0].properties;
  const byName = (n: string): Props =>
    group.containers.find((c: { name: string }) => c.name === n).properties;
  const neo4jC = byName("neo4j");
  const env = (p: Props, name: string) =>
    p.environmentVariables.find((e) => e.name === name)?.value;
  const mount = (p: Props, name: string) =>
    p.volumeMounts.find((m) => m.name === name);

  it("has no private key in the secret volume or the parameters", () => {
    const secrets = group.volumes.find(
      (v: { name: string }) => v.name === "secrets",
    ).secret;
    expect(Object.keys(secrets).sort()).toEqual([
      "neo4j-auth",
      "neo4j-password",
      "public.crt",
    ]);
    expect(template.parameters.boltTlsKey).toBeUndefined();
    expect(JSON.stringify(template)).not.toContain("boltTlsKey");
    // Neo4j still reads a file of that name, from the in-memory volume.
    expect(env(neo4jC, "NEO4J_dbms_ssl_policy_bolt_private__key")).toBe(
      "private.key",
    );
  });

  it("keeps the key in memory: bolt-tls is an emptyDir, written by spe-unlock, read by neo4j as its Bolt directory", () => {
    expect(
      group.volumes.find((v: { name: string }) => v.name === "bolt-tls"),
    ).toEqual({ name: "bolt-tls", emptyDir: {} });
    expect(mount(unlockC, "bolt-tls")).toEqual({
      name: "bolt-tls",
      mountPath: "/bolt-tls",
    });
    expect(mount(neo4jC, "bolt-tls")).toEqual({
      name: "bolt-tls",
      mountPath: "/ssl/bolt",
      readOnly: true,
    });
    expect(env(neo4jC, "NEO4J_dbms_ssl_policy_bolt_base__directory")).toBe(
      "/ssl/bolt",
    );
    // The secret volume is no longer Neo4j's Bolt directory.
    expect(mount(neo4jC, "secrets")?.mountPath).toBe("/secrets");
    // spe-ingest reads it, for the gateway (ADR-100 decision 2), and
    // cannot change it.
    expect(mount(byName("spe-ingest"), "bolt-tls")).toEqual({
      name: "bolt-tls",
      mountPath: "/bolt-tls",
      readOnly: true,
    });
  });

  it("spe-unlock asks Trustee for the TLS key and takes the certificate from the secret volume", () => {
    const c = unlockC.command;
    expect(c.slice(0, 2)).toEqual(["spe-loader", "unlock"]);
    expect(c[c.indexOf("--bolt-tls") + 1]).toBe("/bolt-tls");
    expect(c[c.indexOf("--bolt-cert") + 1]).toBe("/secrets/public.crt");
    expect(mount(unlockC, "secrets")).toMatchObject({
      mountPath: "/secrets",
      readOnly: true,
    });
  });

  // ADR-110: the prebuilt store reaches Neo4j the way the key does, through
  // spe-unlock and a volume of the group, after the key was released.
  it("spe-unlock lays the prebuilt store into the volume Neo4j has as /data, and knows which Neo4j runs", () => {
    const c = unlockC.command;
    expect(c[c.indexOf("--store-in") + 1]).toBe("/extracts/spe.store.enc");
    expect(c[c.indexOf("--store-dir") + 1]).toBe("/neo4j-data");
    expect(mount(unlockC, "neo4j-data")).toEqual({
      name: "neo4j-data",
      mountPath: "/neo4j-data",
    });
    expect(mount(neo4jC, "neo4j-data")).toEqual({
      name: "neo4j-data",
      mountPath: "/data",
    });
    expect(
      group.volumes.find((v: { name: string }) => v.name === "neo4j-data"),
    ).toEqual({ name: "neo4j-data", emptyDir: {} });
    // The same parameter names the image Neo4j runs and the image a store
    // must have been written by: they cannot drift apart in a deployment.
    expect(env(unlockC, "SPE_STORE_NEO4J_IMAGE")).toBe(
      "[parameters('neo4jImage')]",
    );
    expect(
      group.containers.find((x: { name: string }) => x.name === "neo4j")
        .properties.image,
    ).toBe("[parameters('neo4jImage')]");
    // spe-ingest never sees Neo4j's files: it talks Bolt, as before.
    expect(mount(byName("spe-ingest"), "neo4j-data")).toBeUndefined();
  });

  it("the store builder is the loader in the Neo4j image it is told, and says which", () => {
    const dockerfile = readFileSync(
      resolve(__dirname, "../store-builder.Dockerfile"),
      "utf8",
    );
    expect(dockerfile).toMatch(/^FROM \$\{NEO4J_IMAGE\}$/m);
    expect(dockerfile).toMatch(/SPE_STORE_NEO4J_IMAGE=\$\{NEO4J_IMAGE\}/);
    // Not root: the last USER is the loader's own, as in its image.
    expect(dockerfile.match(/^USER .+$/gm)?.at(-1)).toBe("USER 1000:7474");
  });

  it("writes the key as uid 1000 with Neo4j's group 7474, set in the image: ACI refuses a securityContext other than privileged", () => {
    // ACI answered SecurityContextNotSupported to runAsUser/runAsGroup
    // (2026-11-29); the image's USER carries them instead.
    for (const c of [...group.initContainers, ...group.containers])
      expect((c.properties as Props).securityContext, c.name).toBeUndefined();
    const dockerfile = readFileSync(
      resolve(__dirname, "../Dockerfile"),
      "utf8",
    );
    expect(dockerfile).toMatch(/^USER 1000:7474$/m);
  });

  it("spe-ingest serves the gateway on the key, with what it trusts in the measured environment (ADR-100)", () => {
    const ingestC = byName("spe-ingest");
    const c = ingestC.command;
    expect(c.slice(0, 2)).toEqual(["spe-loader", "ingest"]);
    expect(c).toContain("--stay");
    expect(c[c.indexOf("--gateway") + 1]).toBe("/bolt-tls");
    // An environment value, not the secret volume: confcom measures it, so
    // a copy with another CA has another policy hash and gets no key.
    expect(env(ingestC, "SPE_GATEWAY_CLIENT_CA")).toBe(
      "[parameters('federationCaCert')]",
    );
    expect(template.parameters.federationCaCert.type).toBe("string");
    expect(env(ingestC, "SPE_GATEWAY_COORDINATOR")).toBe(
      "mvhd federation coordinator",
    );
    expect(Number(env(ingestC, "SPE_GATEWAY_MIN_K"))).toBeGreaterThanOrEqual(5);
    expect(env(ingestC, "SPE_GATEWAY_PORT")).toBe("8443");
    expect(group.ipAddress.ports).toContainEqual({
      protocol: "TCP",
      port: 8443,
    });
  });

  it("Bolt asks for a client certificate and trusts only what spe-unlock wrote (ADR-106)", () => {
    // OPTIONAL until the rollout switches it; REQUIRE is the other value.
    expect(template.parameters.boltClientAuth).toMatchObject({
      allowedValues: ["OPTIONAL", "REQUIRE"],
      defaultValue: "OPTIONAL",
    });
    expect(env(neo4jC, "NEO4J_dbms_ssl_policy_bolt_client__auth")).toBe(
      "[parameters('boltClientAuth')]",
    );
    // <base directory>/trusted, in the in-memory bolt-tls volume.
    expect(env(neo4jC, "NEO4J_dbms_ssl_policy_bolt_trusted__dir")).toBe(
      "trusted",
    );
    // spe-unlock gets the SPE CA as a measured value and writes the loader's
    // key into loader-tls, which only it and spe-ingest mount.
    const c = unlockC.command;
    expect(c[c.indexOf("--loader-tls") + 1]).toBe("/loader-tls");
    expect(env(unlockC, "SPE_BOLT_CLIENT_CA")).toBe(
      "[parameters('federationCaCert')]",
    );
    expect(
      group.volumes.find((v: { name: string }) => v.name === "loader-tls"),
    ).toEqual({ name: "loader-tls", emptyDir: {} });
    expect(mount(unlockC, "loader-tls")).toEqual({
      name: "loader-tls",
      mountPath: "/loader-tls",
    });
    const ingestC = byName("spe-ingest");
    expect(mount(ingestC, "loader-tls")).toEqual({
      name: "loader-tls",
      mountPath: "/loader-tls",
      readOnly: true,
    });
    expect(mount(neo4jC, "loader-tls")).toBeUndefined();
    expect(env(ingestC, "WORKSPACE_NEO4J_CLIENT_CERT_FILE")).toBe(
      "/loader-tls/client.crt",
    );
    expect(env(ingestC, "WORKSPACE_NEO4J_CLIENT_KEY_FILE")).toBe(
      "/loader-tls/client.key",
    );
  });

  it("NEO4J_AUTH_PATH reads the password where it is, in the secret volume", () => {
    expect(env(neo4jC, "NEO4J_AUTH_PATH")).toBe("/secrets/neo4j-auth");
    expect(env(neo4jC, "NEO4J_server_bolt_tls__level")).toBe("REQUIRED");
  });
});
