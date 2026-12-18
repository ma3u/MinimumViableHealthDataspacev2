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
 * GET /api/admin/components/managed: the managed Azure services beside the
 * Container Apps, read from ARM with the UI's identity. ARM is stubbed; the
 * env readers stay real, so each test turns the Azure path on with stubEnv.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const mockList = vi.fn();
const mockGet = vi.fn();
const mockChildren = vi.fn();
const mockCertEnd = vi.fn();

vi.mock("@/lib/azure-arm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/azure-arm")>()),
  listResourceGroupResources: (...a: unknown[]) => mockList(...a),
  getArmResource: (...a: unknown[]) => mockGet(...a),
  listArmChildren: (...a: unknown[]) => mockChildren(...a),
}));

const mockReadBackup = vi.fn();
vi.mock("@/lib/neo4j-backup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/neo4j-backup")>()),
  readNeo4jBackup: (...a: unknown[]) => mockReadBackup(...a),
}));

// The TLS handshake that reads a managed certificate's end (ARM gives none).
vi.mock("@/lib/tls-certificate", () => ({
  presentedCertificateEnd: (...a: unknown[]) => mockCertEnd(...a),
}));

import { GET } from "@/app/api/admin/components/managed/route";
import { __resetCacheForTests } from "@/lib/server-cache";
import { managedStatus } from "@/lib/managed-services";

const RG = "/subscriptions/sub-123/resourceGroups/rg-mvhd-dev/providers";
const res = (type: string, name: string, extra: object = {}) => ({
  id: `${RG}/${type}/${name}`,
  name,
  type,
  ...extra,
});

const RESOURCES = [
  res("Microsoft.App/containerApps", "mvhd-ui"),
  res("Microsoft.ContainerInstance/containerGroups", "mvhd-spe-1"),
  res("Microsoft.DBforPostgreSQL/flexibleServers", "mvhd-pg-b53a0449"),
  res("Microsoft.EventHub/namespaces", "evhns-mvhd-b53a0449"),
  res("Microsoft.Storage/storageAccounts", "stmvhddev3e2079", {
    sku: { name: "Standard_LRS" },
    provisioningState: "Succeeded",
  }),
  // As the group list returns it: the state at the top, no properties.
  res("Microsoft.KeyVault/vaults", "kv-mvhd-b53a0449", {
    provisioningState: "Succeeded",
  }),
  res("Microsoft.App/jobs", "mvhd-offhours-stop"),
  res("Microsoft.App/managedEnvironments", "mvhd-env", {
    provisioningState: "Succeeded",
  }),
  // Listed by the group too; read through the environment, so not twice.
  res(
    "Microsoft.App/managedEnvironments/managedCertificates",
    "mvhd-env/auth-ehds",
  ),
];

function armDetails(id: string) {
  if (id.includes("flexibleServers"))
    return res(
      "Microsoft.DBforPostgreSQL/flexibleServers",
      "mvhd-pg-b53a0449",
      {
        sku: { name: "Standard_B1ms", tier: "Burstable" },
        properties: {
          state: "Stopped",
          version: "16",
          storage: { storageSizeGB: 32 },
          backup: {
            backupRetentionDays: 7,
            earliestRestoreDate: "2026-11-22T06:17:00Z",
            geoRedundantBackup: "Disabled",
          },
        },
      },
    );
  if (id.includes("EventHub"))
    return res("Microsoft.EventHub/namespaces", "evhns-mvhd-b53a0449", {
      sku: { name: "Standard", tier: "Standard", capacity: 1 },
      properties: { status: "Active", kafkaEnabled: true },
    });
  if (id.includes("jobs"))
    return res("Microsoft.App/jobs", "mvhd-offhours-stop", {
      properties: {
        configuration: {
          triggerType: "Schedule",
          scheduleTriggerConfig: { cronExpression: "13 18,19 * * *" },
        },
      },
    });
  throw new Error(`unexpected ${id}`);
}

function armChildren(id: string, child: string) {
  if (child === "eventhubs") return [{}, {}, {}];
  if (child === "fileServices/default/shares")
    return [
      { name: "neo4j-data", properties: { shareQuota: 10 } },
      { name: "vault-data", properties: { shareQuota: 2 } },
    ];
  // ARM's real shape: a managed certificate has no expirationDate.
  if (child === "managedCertificates")
    return [
      {
        name: "auth-ehds",
        properties: {
          subjectName: "auth.ehds.mabu.red",
          provisioningState: "Succeeded",
        },
      },
    ];
  if (child === "certificates")
    return [
      {
        name: "verifier-upload",
        properties: {
          subjectName: "verifier.ehds.mabu.red",
          expirationDate: "2026-12-12T09:14:00Z",
        },
      },
    ];
  if (child === "executions")
    return [
      {
        properties: { status: "Succeeded", startTime: "2026-11-28T18:13:00Z" },
      },
      { properties: { status: "Failed", startTime: "2026-11-28T21:52:49Z" } },
    ];
  throw new Error(`unexpected ${id}/${child}`);
}

beforeEach(() => {
  __resetCacheForTests();
  mockList.mockReset();
  mockGet.mockReset();
  mockChildren.mockReset();
  mockReadBackup.mockReset();
  mockReadBackup.mockResolvedValue(null);
  mockCertEnd.mockReset();
  mockList.mockResolvedValue(RESOURCES);
  mockCertEnd.mockResolvedValue({ end: "2027-03-03T23:59:59.000Z" });
  mockGet.mockImplementation(async (id: string) => armDetails(id));
  mockChildren.mockImplementation(async (id: string, c: string) =>
    armChildren(id, c),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function azure() {
  vi.stubEnv("DEPLOYMENT_TARGET", "azure");
  vi.stubEnv("AZURE_SUBSCRIPTION_ID", "sub-123");
  vi.stubEnv("AZURE_RESOURCE_GROUP", "rg-mvhd-dev");
}

describe("GET /api/admin/components/managed", () => {
  it("lists nothing off Azure: the compose stack runs these as containers", async () => {
    vi.stubEnv("DEPLOYMENT_TARGET", "docker");
    const data = await (await GET()).json();
    expect(data).toMatchObject({ deploymentTarget: "docker", services: [] });
    expect(mockList).not.toHaveBeenCalled();
  });

  it("leaves out the apps and the SPE groups, which have their own sections", async () => {
    azure();
    const data = await (await GET()).json();
    const types = data.services.map((s: { type: string }) => s.type);
    expect(types).not.toContain("Microsoft.App/containerApps");
    expect(types).not.toContain("Microsoft.ContainerInstance/containerGroups");
    expect(data.services).toHaveLength(6);
  });

  it("reports the Flexible Server stopped off hours, billed office hours", async () => {
    azure();
    const data = await (await GET()).json();
    const pg = data.services.find(
      (s: { name: string }) => s.name === "mvhd-pg-b53a0449",
    );
    expect(pg).toMatchObject({
      status: "stopped",
      state: "Stopped",
      sku: "Standard_B1ms",
      billing: "office",
      adr: "ADR-041",
    });
    expect(pg.details).toContain("32 GB storage");
  });

  it("reports Event Hubs active, 24x7, with its hub count", async () => {
    azure();
    const data = await (await GET()).json();
    const eh = data.services.find(
      (s: { name: string }) => s.name === "evhns-mvhd-b53a0449",
    );
    expect(eh).toMatchObject({
      status: "ready",
      sku: "Standard, 1 TU",
      billing: "always",
      adr: "ADR-096",
    });
    expect(eh.details).toContain("3 of 10 event hubs");
  });

  it("lists the file shares with their quotas", async () => {
    azure();
    const data = await (await GET()).json();
    expect(data.fileShares).toEqual([
      { name: "neo4j-data", quotaGiB: 10 },
      { name: "vault-data", quotaGiB: 2 },
    ]);
  });

  it("shows a job's newest run, here a failure", async () => {
    azure();
    const data = await (await GET()).json();
    const job = data.services.find(
      (s: { name: string }) => s.name === "mvhd-offhours-stop",
    );
    expect(job).toMatchObject({
      category: "jobs",
      status: "failed",
      state: "last run Failed",
    });
    expect(job.details[0]).toBe("cron 13 18,19 * * * (UTC)");
  });

  it("keeps the rest when one provider fails, and says which", async () => {
    azure();
    mockGet.mockImplementation(async (id: string) => {
      if (id.includes("EventHub")) throw new Error("403 Forbidden");
      return armDetails(id);
    });
    const data = await (await GET()).json();
    expect(data.services).toHaveLength(6);
    expect(data.warnings.join()).toContain("evhns-mvhd-b53a0449");
  });

  it("answers with a warning, not an error, when ARM cannot list the group", async () => {
    azure();
    mockList.mockRejectedValue(new Error("no identity"));
    const res = await GET();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.services).toEqual([]);
    expect(data.warnings[0]).toContain("rg-mvhd-dev");
  });
});

describe("GET /api/admin/components/managed, backups and certificates", () => {
  it("lists the Flexible Server's backups, and Neo4j as having none", async () => {
    azure();
    const data = await (await GET()).json();
    expect(data.backups).toEqual([
      {
        target: "PostgreSQL (mvhd-pg-b53a0449)",
        configured: true,
        retentionDays: 7,
        earliestRestore: "2026-11-22T06:17:00Z",
        note: "automatic, same region",
      },
      expect.objectContaining({
        target: "Neo4j (mvhd-neo4j)",
        configured: false,
      }),
    ]);
  });

  it("reads the graph's newest dump from the storage account (ADR-107)", async () => {
    azure();
    const dump = {
      target: "Neo4j (mvhd-neo4j)",
      configured: true,
      retentionDays: 35,
      lastBackup: "2026-11-27T19:21:07.000Z",
      sizeBytes: 182417920,
      auditEvents: 4211,
      verified: true,
      note: "nightly dump after the evening stop, 19 in daily/",
    };
    mockReadBackup.mockResolvedValue(dump);
    const data = await (await GET()).json();
    expect(mockReadBackup).toHaveBeenCalledWith("stmvhddev3e2079");
    expect(data.backups[1]).toEqual(dump);
  });

  it("says when the hub may not read the dumps", async () => {
    azure();
    mockReadBackup.mockResolvedValue({
      target: "Neo4j (mvhd-neo4j)",
      configured: false,
      unreadable: true,
      note: "the hub may not read neo4j-backup in stmvhddev3e2079 (Storage Blob Data Reader)",
    });
    const data = await (await GET()).json();
    expect(data.backups[1]).toMatchObject({ unreadable: true });
  });

  it("lists the environment's certificates with their end, soonest first, once", async () => {
    azure();
    const data = await (await GET()).json();
    expect(data.certificates).toEqual([
      {
        name: "verifier-upload",
        subject: "verifier.ehds.mabu.red",
        expires: "2026-12-12T09:14:00Z",
        kind: "uploaded",
      },
      {
        name: "auth-ehds",
        subject: "auth.ehds.mabu.red",
        expires: "2027-03-03T23:59:59.000Z",
        kind: "managed",
      },
    ]);
    expect(data.services.map((s: { type: string }) => s.type)).not.toContain(
      "Microsoft.App/managedEnvironments/managedCertificates",
    );
  });
});

describe("GET /api/admin/components/managed, what ARM really returns (#1342)", () => {
  it("reads the state the group list puts at the top level", async () => {
    azure();
    const data = await (await GET()).json();
    const kv = data.services.find(
      (s: { name: string }) => s.name === "kv-mvhd-b53a0449",
    );
    expect(kv).toMatchObject({ status: "ready", state: "Succeeded" });
    const env = data.services.find(
      (s: { name: string }) => s.name === "mvhd-env",
    );
    expect(env).toMatchObject({ status: "ready", state: "Succeeded" });
  });

  it("still reads a state from properties, where a provider puts it there", async () => {
    azure();
    mockList.mockResolvedValue([
      res("Microsoft.KeyVault/vaults", "kv-mvhd-b53a0449", {
        properties: { provisioningState: "Failed" },
      }),
    ]);
    const data = await (await GET()).json();
    expect(data.services[0]).toMatchObject({ status: "failed" });
  });

  it("reads a managed certificate's end from the domain, since ARM has none", async () => {
    azure();
    await GET();
    expect(mockCertEnd).toHaveBeenCalledWith("auth.ehds.mabu.red");
    expect(mockCertEnd).not.toHaveBeenCalledWith("verifier.ehds.mabu.red");
  });

  it("says which certificate it could not date, and leaves it out", async () => {
    azure();
    mockCertEnd.mockResolvedValue(null);
    const data = await (await GET()).json();
    expect(
      data.certificates.map((c: { subject: string }) => c.subject),
    ).toEqual(["verifier.ehds.mabu.red"]);
    expect(data.warnings).toContain(
      "certificate auth.ehds.mabu.red: no end date",
    );
  });

  it("puts an expired managed certificate in front, though its date is unreadable", async () => {
    azure();
    mockCertEnd.mockResolvedValue({ expired: true });
    const data = await (await GET()).json();
    const auth = data.certificates.find(
      (c: { subject: string }) => c.subject === "auth.ehds.mabu.red",
    );
    expect(Date.parse(auth.expires)).toBeLessThanOrEqual(Date.now());
    expect(data.warnings).toContain("certificate auth.ehds.mabu.red: expired");
  });
});

describe("managedStatus", () => {
  it("folds Azure's states into four", () => {
    expect(managedStatus("Ready")).toBe("ready");
    expect(managedStatus("Active")).toBe("ready");
    expect(managedStatus("Stopped")).toBe("stopped");
    expect(managedStatus("Failed")).toBe("failed");
    expect(managedStatus("Updating")).toBe("unknown");
    expect(managedStatus(undefined)).toBe("unknown");
  });
});

describe("the static mock", () => {
  it("has the response's shape", () => {
    const mock = JSON.parse(
      readFileSync(
        path.resolve("public/mock/admin_components_managed.json"),
        "utf8",
      ),
    );
    expect(mock.deploymentTarget).toBe("azure");
    expect(mock.services.length).toBeGreaterThan(5);
    expect(mock.fileShares.length).toBeGreaterThan(0);
    expect(mock.warnings).toEqual([]);
    expect(mock.backups.length).toBeGreaterThan(0);
    expect(mock.certificates.length).toBeGreaterThan(0);
  });
});
