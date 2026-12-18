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
 * What the components page asks the operator to look at (lib/operator-attention).
 */
import { describe, expect, it } from "vitest";
import {
  ATTENTION_MESSAGES,
  attentionItems,
  officeHours,
} from "@/lib/operator-attention";
import type { ManagedServicesResponse } from "@/lib/managed-services";
import { imageTag } from "@/app/admin/components/_components/ComponentRow";

const NOW = new Date("2026-11-29T12:00:00Z");

const managed = (
  over: Partial<ManagedServicesResponse> = {},
): ManagedServicesResponse => ({
  timestamp: NOW.toISOString(),
  deploymentTarget: "azure",
  services: [],
  fileShares: [],
  certificates: [],
  backups: [],
  warnings: [],
  ...over,
});

describe("attentionItems", () => {
  it("names a credential that ran out as critical, one about to as a warning", () => {
    const items = attentionItems(
      NOW,
      [
        {
          credentialId: "vc-1",
          credentialType: "Membership",
          holderName: "PharmaCo Research AG",
          expiresAt: "2026-09-30T00:00:00Z",
        },
        {
          credentialId: "vc-2",
          credentialType: "DataQuality",
          expiresAt: "2026-12-10T00:00:00Z",
        },
        {
          credentialId: "vc-3",
          credentialType: "Membership",
          expiresAt: "2027-06-01T00:00:00Z",
        },
        { credentialId: "vc-4", credentialType: "Membership", expiresAt: null },
      ],
      null,
    );
    expect(items.map((i) => [i.severity, i.title])).toEqual([
      ["critical", "Membership · PharmaCo Research AG"],
      ["warning", "DataQuality"],
    ]);
    expect(items[0].message).toEqual({
      key: "Expired {n} days ago ({date}) · {id}",
      params: { n: 61, date: "2026-09-30", id: "vc-1" },
    });
    expect(items[1].message.params?.n).toBe(10);
  });

  it("tells a certificate Azure renews from one renewed by hand", () => {
    const items = attentionItems(
      NOW,
      [],
      managed({
        certificates: [
          {
            name: "a",
            subject: "auth.ehds.mabu.red",
            expires: "2026-12-12T00:00:00Z",
            kind: "managed",
          },
          {
            name: "b",
            subject: "old.example",
            expires: "2026-11-01T00:00:00Z",
            kind: "uploaded",
          },
          {
            name: "c",
            subject: "ehds.mabu.red",
            expires: "2027-03-01T00:00:00Z",
            kind: "managed",
          },
        ],
      }),
    );
    expect(items.map((i) => [i.severity, i.title, i.message.key])).toEqual([
      [
        "critical",
        "TLS old.example",
        "Expired {n} days ago ({date}) · uploaded, renew it by hand",
      ],
      [
        "warning",
        "TLS auth.ehds.mabu.red",
        "Expires in {n} days ({date}) · managed by Azure, it should renew itself",
      ],
    ]);
  });

  it("warns about a data store without a backup, and names the audit chain for Neo4j", () => {
    const items = attentionItems(
      NOW,
      [],
      managed({
        backups: [
          {
            target: "PostgreSQL (mvhd-pg)",
            configured: true,
            retentionDays: 7,
            note: "",
          },
          { target: "Neo4j (mvhd-neo4j)", configured: false, note: "" },
        ],
      }),
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ severity: "warning", kind: "backup" });
    expect(items[0].message.key).toContain("not the audit chain");
  });

  describe("the graph's nightly dump (ADR-107)", () => {
    const neo4j = (over: object) =>
      managed({
        backups: [
          {
            target: "Neo4j (mvhd-neo4j)",
            configured: true,
            lastBackup: "2026-11-27T19:21:07Z",
            sizeBytes: 182_000_000,
            auditEvents: 4211,
            verified: true,
            note: "",
            ...over,
          },
        ],
      });

    it("asks nothing of a recent dump whose restore and chain check passed", () => {
      expect(attentionItems(NOW, [], neo4j({}))).toEqual([]);
    });

    it("calls a dump that failed its check critical, with its date", () => {
      const [item] = attentionItems(NOW, [], neo4j({ verified: false }));
      expect(item).toMatchObject({
        severity: "critical",
        kind: "backup",
        message: { params: { date: "2026-11-27" } },
      });
      expect(item.message.key).toContain("audit chain check failed");
    });

    it("warns when the newest dump is more than 7 days old", () => {
      expect(
        attentionItems(NOW, [], neo4j({ lastBackup: "2026-11-23T19:21:07Z" })),
      ).toEqual([]);
      const [item] = attentionItems(
        NOW,
        [],
        neo4j({ lastBackup: "2026-11-20T19:21:07Z" }),
      );
      expect(item).toMatchObject({
        severity: "warning",
        message: {
          key: "The newest dump is {n} days old ({date})",
          params: { n: 8, date: "2026-11-20" },
        },
      });
    });

    it("says so when the hub may not read the container", () => {
      const [item] = attentionItems(
        NOW,
        [],
        neo4j({ configured: false, unreadable: true, lastBackup: undefined }),
      );
      expect(item.message.key).toContain("Storage Blob Data Reader");
    });
  });

  it("puts a failed job first", () => {
    const items = attentionItems(
      NOW,
      [
        {
          credentialId: "vc",
          credentialType: "X",
          expiresAt: "2026-12-05T00:00:00Z",
        },
      ],
      managed({
        services: [
          {
            name: "mvhd-offhours-stop",
            type: "Microsoft.App/jobs",
            service: "Container Apps job",
            category: "jobs",
            status: "failed",
            state: "last run Failed",
            sku: "Schedule",
            details: [],
            billing: "usage",
            portalUrl: "",
          },
        ],
      }),
    );
    expect(items[0]).toMatchObject({
      severity: "critical",
      kind: "job",
      title: "mvhd-offhours-stop",
      message: { key: "The newest run failed" },
    });
  });

  it("only uses message keys the dictionary test knows", () => {
    const keys = attentionItems(
      NOW,
      [
        {
          credentialId: "a",
          credentialType: "X",
          expiresAt: "2026-01-01T00:00:00Z",
        },
        {
          credentialId: "b",
          credentialType: "X",
          expiresAt: "2026-12-01T00:00:00Z",
        },
      ],
      managed({
        certificates: [
          {
            name: "a",
            subject: "a",
            expires: "2026-01-01T00:00:00Z",
            kind: "managed",
          },
          {
            name: "b",
            subject: "b",
            expires: "2026-12-01T00:00:00Z",
            kind: "uploaded",
          },
        ],
        backups: [
          { target: "Other", configured: false, note: "" },
          { target: "Neo4j", configured: false, unreadable: true, note: "" },
          {
            target: "Neo4j",
            configured: true,
            lastBackup: "2026-11-01T19:00:00Z",
            verified: false,
            note: "",
          },
          {
            target: "Neo4j",
            configured: true,
            lastBackup: "2026-11-01T19:00:00Z",
            verified: true,
            note: "",
          },
        ],
      }),
    ).map((i) => i.message.key);
    for (const k of keys) expect(ATTENTION_MESSAGES).toContain(k);
  });
});

describe("officeHours (ADR-053)", () => {
  it("is open on a weekday afternoon in Berlin, winter time", () => {
    // Fri 2026-11-27 13:00 UTC = 14:00 CET
    expect(officeHours(new Date("2026-11-27T13:00:00Z"))).toEqual({
      open: true,
      berlin: "Fri 14:00",
    });
  });

  it("is closed from 20:00, and opens at 07:00 in summer time", () => {
    expect(officeHours(new Date("2026-11-27T19:00:00Z")).open).toBe(false); // 20:00 CET
    expect(officeHours(new Date("2026-06-15T04:59:00Z")).open).toBe(false); // 06:59 CEST
    expect(officeHours(new Date("2026-06-15T05:00:00Z")).open).toBe(true); // 07:00 CEST
  });

  it("is closed all weekend", () => {
    expect(officeHours(NOW)).toEqual({ open: false, berlin: "Sun 13:00" });
  });
});

describe("imageTag", () => {
  it("keeps the image name and tag, and shortens a digest", () => {
    expect(imageTag("acrmvhdehds.azurecr.io/mvhd/ui:9f3c2a1")).toBe(
      "ui:9f3c2a1",
    );
    expect(imageTag("neo4j@sha256:0123456789abcdef0123456789abcdef")).toBe(
      "neo4j@0123456789ab",
    );
    expect(imageTag(undefined)).toBeUndefined();
  });
});
