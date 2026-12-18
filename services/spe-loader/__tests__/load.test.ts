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
 * No key, no data (ADR-068 decision 2): a workspace is loaded only after
 * Trustee released the key, and the key opened the extract. An attestation
 * that fails, a key Trustee refuses and a key that does not open the extract
 * all end with the refusal on record and nothing of the permit's data in
 * the workspace.
 */
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { newExtractKey, seal } from "../src/crypto.js";
import { KbsError, type Kbs } from "../src/kbs.js";
import { ingest, unlock, type WorkspacePort } from "../src/load.js";
import { SPES, tlsKeyPath } from "../src/spes.js";
import type { SpeAttestationRecord, SpeEventRecord } from "../src/workspace.js";
import { earToken, sampleJsonl } from "./helpers.js";

const SPE2 = SPES[2];

function sealed(key: Buffer, speId = "SPE-2") {
  return seal(sampleJsonl(speId as "SPE-2"), key, {
    speId,
    permitId: "permit-test",
    keyPath: `default/spe-${speId.slice(-1)}/extract-key`,
    policyHash: `sha256:${"a".repeat(64)}`,
    createdAt: "2026-10-31T08:00:00.000Z",
  });
}

function fakeKbs(over: Partial<Kbs> = {}): Kbs {
  return {
    attest: vi.fn().mockResolvedValue(earToken("sample")),
    getResource: vi.fn(),
    ...over,
  };
}

function fakeWorkspace() {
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
    emptyWorkspace: vi.fn().mockResolvedValue(0),
    applyFile: vi.fn().mockResolvedValue(3),
    countPatients: vi.fn().mockResolvedValue(0),
    countKeyed: vi.fn().mockResolvedValue(0),
    recordAttestation: vi.fn(async (a: SpeAttestationRecord) => {
      attestations.push(a);
    }),
    recordEvents: vi.fn(async (e: SpeEventRecord[]) => {
      events.push(...e);
    }),
  };
  return ws;
}

const ingestDeps = (workspace: WorkspacePort) => ({
  workspace,
  spe: SPE2,
  runsOn: "test",
  cypherDir: "/repo/neo4j",
});

describe("unlock and ingest", () => {
  it("loads the workspace once the key is released and opens the extract", async () => {
    const key = newExtractKey();
    const kbs = fakeKbs({
      getResource: vi.fn().mockResolvedValue(Buffer.from(key)),
    });
    const { outcome, plaintext } = await unlock(sealed(key), {
      kbs,
      spe: SPE2,
    });
    expect(outcome.ok).toBe(true);
    expect(kbs.getResource).toHaveBeenCalledWith(
      "default/spe-2/extract-key",
      expect.any(String),
    );

    const ws = fakeWorkspace();
    vi.mocked(ws.countPatients).mockResolvedValue(2);
    const res = await ingest(outcome, plaintext, ingestDeps(ws));
    expect(res).toEqual({
      status: "ready",
      patients: 2,
      nodes: 4,
      relationships: 2,
      from: "extract",
    });
    expect(ws.writeExtract).toHaveBeenCalledOnce();
    // No store came with the extract: nothing is counted to look for one.
    expect(ws.countKeyed).not.toHaveBeenCalled();
    expect(vi.mocked(ws.applyFile).mock.calls.map((c) => c[0])).toEqual([
      "/repo/neo4j/init-schema.cypher",
      "/repo/neo4j/register-fhir-dataset-hdcatap-spe2.cypher",
    ]);
    expect(ws.events.map((e) => e.type)).toEqual([
      "spe.attestation",
      "spe.key_release",
      "spe.workspace_loaded",
    ]);
    const last = ws.attestations.at(-1)!;
    expect(last).toMatchObject({
      speId: "SPE-2",
      holder: "Limburg Medical Centre",
      status: "ready",
      simulated: true,
      teeType: "none",
      attestationScope: "none",
      label: "Simulated attestation",
      policyCheckedByHardware: false,
      patients: 2,
      permitId: "permit-test",
    });
    expect(last.keyReleasedAt).not.toBeNull();
    for (const e of ws.events) {
      expect(e).toMatchObject({
        speId: "SPE-2",
        permitId: "permit-test",
        policyHash: `sha256:${"a".repeat(64)}`,
        simulated: true,
      });
    }
  });

  it("loads nothing when the attestation fails", async () => {
    const kbs = fakeKbs({
      attest: vi
        .fn()
        .mockRejectedValue(new KbsError("PolicyDeny: evidence refused", true)),
      getResource: vi.fn(),
    });
    const { outcome, plaintext } = await unlock(sealed(newExtractKey()), {
      kbs,
      spe: SPE2,
      attempts: 5,
      sleep: vi.fn(),
    });
    expect(outcome).toMatchObject({ ok: false, stage: "attestation" });
    expect(plaintext).toBeNull();
    expect(kbs.attest).toHaveBeenCalledOnce();
    expect(kbs.getResource).not.toHaveBeenCalled();

    const ws = fakeWorkspace();
    const res = await ingest(outcome, plaintext, ingestDeps(ws));
    expect(res.status).toBe("refused");
    expect(ws.writeExtract).not.toHaveBeenCalled();
    expect(ws.applyFile).not.toHaveBeenCalled();
    expect(ws.emptyWorkspace).toHaveBeenCalledOnce();
    expect(ws.attestations.at(-1)).toMatchObject({
      status: "refused",
      keyReleasedAt: null,
    });
    expect(ws.attestations.at(-1)?.attestation).toMatchObject({
      verifier: null,
      result: "fail",
      claims: { tee: null, measurement: null },
      refusalReason: expect.stringContaining("attestation failed"),
    });
    expect(ws.events.map((e) => e.type)).toEqual(["spe.key_refused"]);
  });

  it("loads nothing when Trustee refuses the key (a warning token)", async () => {
    const kbs = fakeKbs({
      attest: vi.fn().mockResolvedValue(earToken("sample", "warning")),
      getResource: vi
        .fn()
        .mockRejectedValue(new KbsError("Access denied by policy", true)),
    });
    const { outcome, plaintext } = await unlock(sealed(newExtractKey()), {
      kbs,
      spe: SPE2,
    });
    expect(outcome).toMatchObject({ ok: false, stage: "key" });
    expect(outcome.attestation?.earStatus).toBe("warning");
    expect(plaintext).toBeNull();

    const ws = fakeWorkspace();
    await ingest(outcome, plaintext, ingestDeps(ws));
    expect(ws.writeExtract).not.toHaveBeenCalled();
    expect(ws.events.map((e) => [e.type, e.outcome])).toEqual([
      ["spe.attestation", "refused"],
      ["spe.key_refused", "refused"],
    ]);
  });

  it("loads nothing when the released key does not open the extract", async () => {
    const kbs = fakeKbs({
      getResource: vi.fn().mockResolvedValue(newExtractKey()),
    });
    const { outcome, plaintext } = await unlock(sealed(newExtractKey()), {
      kbs,
      spe: SPE2,
    });
    expect(outcome).toMatchObject({ ok: false, stage: "decrypt" });
    expect(plaintext).toBeNull();
    const ws = fakeWorkspace();
    await ingest(outcome, plaintext, ingestDeps(ws));
    expect(ws.writeExtract).not.toHaveBeenCalled();
    expect(ws.attestations.at(-1)?.status).toBe("refused");
  });

  it("waits for a Trustee that does not answer yet, and never retries a refusal", async () => {
    const key = newExtractKey();
    const attest = vi
      .fn()
      .mockRejectedValueOnce(new KbsError("connection refused", false))
      .mockRejectedValueOnce(new KbsError("connection refused", false))
      .mockResolvedValue(earToken("sample"));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const kbs = fakeKbs({
      attest,
      getResource: vi.fn().mockResolvedValue(key),
    });
    const { outcome } = await unlock(sealed(key), {
      kbs,
      spe: SPE2,
      attempts: 5,
      intervalMs: 15000,
      sleep,
    });
    expect(outcome.ok).toBe(true);
    expect(attest).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledWith(15000);
  });

  it("refuses an extract meant for the other SPE before asking Trustee", async () => {
    const kbs = fakeKbs();
    await expect(
      unlock(sealed(newExtractKey(), "SPE-1"), { kbs, spe: SPE2 }),
    ).rejects.toThrow(/SPE-1's/);
    expect(kbs.attest).not.toHaveBeenCalled();
  });

  it("does not load the same unlock twice", async () => {
    const key = newExtractKey();
    const kbs = fakeKbs({ getResource: vi.fn().mockResolvedValue(key) });
    const { outcome, plaintext } = await unlock(sealed(key), {
      kbs,
      spe: SPE2,
    });
    const ws = fakeWorkspace();
    vi.mocked(ws.currentLoadId).mockResolvedValue(outcome.loadId);
    expect(await ingest(outcome, plaintext, ingestDeps(ws))).toEqual({
      status: "unchanged",
    });
    expect(ws.writeExtract).not.toHaveBeenCalled();
  });

  it("labels Azure SEV-SNP vTPM evidence as an attested node, not simulated", async () => {
    const key = newExtractKey();
    const kbs = fakeKbs({
      attest: vi
        .fn()
        .mockResolvedValue(
          earToken("az-snp-vtpm", "affirming", { measurement: "m1" }),
        ),
      getResource: vi.fn().mockResolvedValue(key),
    });
    const { outcome, plaintext } = await unlock(sealed(key), {
      kbs,
      spe: SPE2,
    });
    const ws = fakeWorkspace();
    await ingest(outcome, plaintext, ingestDeps(ws));
    expect(ws.attestations.at(-1)).toMatchObject({
      teeType: "AMD SEV-SNP",
      attestationScope: "node",
      simulated: false,
      label: "Attested: SEV-SNP node",
    });
  });
});

/**
 * The Bolt server key (ADR-100 decision 3, #1236) is asked for in the same
 * kbs-client session, against the same token, as the extract key, and only
 * once Trustee released that one. It never reaches a log or unlock.json.
 */
describe("unlock and the Bolt TLS key", () => {
  const TLS = "default/spe-2/tls-key";

  function tlsPem(): Buffer {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    return Buffer.from(
      privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    );
  }

  /** Answers each path from `resources`; a missing path is a policy denial. */
  function byPath(resources: Record<string, Buffer>) {
    return vi.fn(async (path: string, _token: string) => {
      const r = resources[path];
      if (!r) throw new KbsError("Access denied by policy", true);
      return Buffer.from(r);
    });
  }

  it("fetches the TLS key with the extract key's token once that was released", async () => {
    const key = newExtractKey();
    const pem = tlsPem();
    const getResource = byPath({
      "default/spe-2/extract-key": key,
      [TLS]: pem,
    });
    const logged: string[] = [];
    const { outcome, plaintext, tlsKey } = await unlock(sealed(key), {
      kbs: fakeKbs({ getResource }),
      spe: SPE2,
      tlsKeyPath: tlsKeyPath(2),
      log: (m) => logged.push(m),
    });
    expect(outcome.ok).toBe(true);
    expect(plaintext).not.toBeNull();
    expect(getResource.mock.calls.map((c) => c[0])).toEqual([
      "default/spe-2/extract-key",
      TLS,
    ]);
    // One token for both: the same attested workload gets the two.
    expect(getResource.mock.calls[1][1]).toBe(getResource.mock.calls[0][1]);
    expect(tlsKey?.toString("utf8")).toBe(pem.toString("utf8"));
    expect(outcome.tlsKey).toEqual({
      path: TLS,
      releasedAt: expect.any(String),
    });
    const body = pem.toString("utf8").split("\n")[1];
    expect(JSON.stringify(outcome)).not.toContain(body);
    expect(logged.join("\n")).not.toContain(body);
  });

  it("does not ask for the TLS key when it was not configured", async () => {
    const key = newExtractKey();
    const getResource = byPath({ "default/spe-2/extract-key": key });
    const { outcome, tlsKey } = await unlock(sealed(key), {
      kbs: fakeKbs({ getResource }),
      spe: SPE2,
    });
    expect(getResource).toHaveBeenCalledOnce();
    expect(tlsKey).toBeNull();
    expect(outcome.tlsKey).toBeUndefined();
  });

  it("does not ask for the TLS key when the attestation failed", async () => {
    const getResource = vi.fn();
    const { tlsKey, outcome } = await unlock(sealed(newExtractKey()), {
      kbs: fakeKbs({
        attest: vi
          .fn()
          .mockRejectedValue(
            new KbsError("PolicyDeny: evidence refused", true),
          ),
        getResource,
      }),
      spe: SPE2,
      tlsKeyPath: TLS,
    });
    expect(outcome.stage).toBe("attestation");
    expect(getResource).not.toHaveBeenCalled();
    expect(tlsKey).toBeNull();
  });

  it("does not ask for the TLS key when Trustee refused the extract key", async () => {
    const getResource = byPath({});
    const { tlsKey, outcome } = await unlock(sealed(newExtractKey()), {
      kbs: fakeKbs({
        attest: vi.fn().mockResolvedValue(earToken("sample", "warning")),
        getResource,
      }),
      spe: SPE2,
      tlsKeyPath: TLS,
    });
    expect(outcome).toMatchObject({ ok: false, stage: "key" });
    expect(getResource.mock.calls.map((c) => c[0])).toEqual([
      "default/spe-2/extract-key",
    ]);
    expect(tlsKey).toBeNull();
    expect(outcome.tlsKey).toBeUndefined();
  });

  it("still fetches it when the released key does not open the extract", async () => {
    const pem = tlsPem();
    const { outcome, tlsKey } = await unlock(sealed(newExtractKey()), {
      kbs: fakeKbs({
        getResource: byPath({
          "default/spe-2/extract-key": newExtractKey(),
          [TLS]: pem,
        }),
      }),
      spe: SPE2,
      tlsKeyPath: TLS,
    });
    expect(outcome).toMatchObject({ ok: false, stage: "decrypt" });
    expect(tlsKey?.toString("utf8")).toBe(pem.toString("utf8"));
    expect(outcome.tlsKey?.releasedAt).toEqual(expect.any(String));
  });

  it("records a refused TLS key without changing the extract's outcome", async () => {
    const key = newExtractKey();
    const logged: string[] = [];
    const { outcome, plaintext, tlsKey } = await unlock(sealed(key), {
      kbs: fakeKbs({
        getResource: byPath({ "default/spe-2/extract-key": key }),
      }),
      spe: SPE2,
      tlsKeyPath: TLS,
      log: (m) => logged.push(m),
    });
    expect(outcome.ok).toBe(true);
    expect(plaintext).not.toBeNull();
    expect(tlsKey).toBeNull();
    expect(outcome.tlsKey).toEqual({
      path: TLS,
      reason: expect.stringContaining(`Trustee refused ${TLS}`),
    });
    expect(logged.some((m) => m.startsWith("no Bolt TLS key"))).toBe(true);
  });

  it("refuses a released resource that is not a private key, without quoting it", async () => {
    const key = newExtractKey();
    const junk = Buffer.from("bm90LWEta2V5LWJ1dC1zZWNyZXQ=");
    const { outcome, tlsKey } = await unlock(sealed(key), {
      kbs: fakeKbs({
        getResource: byPath({ "default/spe-2/extract-key": key, [TLS]: junk }),
      }),
      spe: SPE2,
      tlsKeyPath: TLS,
    });
    expect(outcome.ok).toBe(true);
    expect(tlsKey).toBeNull();
    expect(outcome.tlsKey?.reason).toMatch(/not PEM/);
    expect(JSON.stringify(outcome)).not.toContain("bm90LWEta2V5");
  });
});
