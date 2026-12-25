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
 * The permit records each workspace's policy hash (#833). One permit covers
 * both workspaces on ACI, each group with its own ccePolicy; with a single
 * `policyHash` the second record-permit overwrote the first, so the policies
 * page could not say which hash opens which Trustee resource.
 */
import type { Session } from "neo4j-driver";
import { describe, expect, it, vi } from "vitest";
import {
  assignPatients,
  exportExtract,
  permitDatasets,
  recordPermit,
  type PatientRow,
  type PermitScope,
} from "../src/hub.js";
import { SPES, speOfPatient } from "../src/spes.js";

describe("recordPermit", () => {
  it("keeps the hash per workspace next to the last one recorded", async () => {
    const run = vi.fn().mockResolvedValue({ records: [] });
    const hash = `sha256:${"b".repeat(64)}`;
    await recordPermit({ run } as unknown as Session, {
      permitId: "hdab-medreg-spe-2026-001",
      policyHash: hash,
      speId: "SPE-2",
      keyPath: "default/spe-2/extract-key",
      holder: "Limburg Medical Centre",
    });
    const [cypher, params] = run.mock.calls[0];
    expect(cypher).toContain("a.policyHash = $policyHash");
    // Replaces this workspace's entry, keeps the other workspace's.
    expect(cypher).toMatch(
      /a\.policyHashBySpe = \[h IN coalesce\(a\.policyHashBySpe, \[\]\) WHERE NOT h STARTS WITH \(\$speId \+ '='\)\]\s+\+ \(\$speId \+ '=' \+ \$policyHash\)/,
    );
    expect(params).toMatchObject({ speId: "SPE-2", policyHash: hash });
  });
});

/**
 * The permit chooses what a workspace receives (ADR-121, #1514). Before, the
 * loader split every eligible patient on the hub in halves and the permit's
 * id only reached the header, so 3 of the 6 patients of AlphaKlinik Berlin's
 * openEHR dataset landed in Limburg Medical Centre's workspace.
 */
const ALPHA = SPES[1].holderDid;
const LMC = SPES[2].holderDid;
const NOW = new Date("2026-12-22T12:00:00Z");

const scope = (over: Partial<PermitScope> = {}): PermitScope => ({
  found: true,
  status: "APPROVED",
  revokedAt: null,
  validUntil: "2027-12-31T23:59:59Z",
  datasets: [{ datasetId: "dataset:a", holders: [ALPHA] }],
  ...over,
});

describe("permitDatasets", () => {
  it("names which SPE holds each dataset the permit grants", () => {
    const shares = permitDatasets(
      "permit-1",
      scope({
        datasets: [
          { datasetId: "dataset:alpha", holders: [ALPHA] },
          { datasetId: "dataset:lmc", holders: ["did:web:x:y", LMC] },
          { datasetId: "dataset:both", holders: [LMC, ALPHA] },
          { datasetId: "dataset:other", holders: ["did:web:x:y"] },
        ],
      }),
      NOW,
    );
    expect(shares).toEqual([
      { datasetId: "dataset:alpha", share: 1 },
      { datasetId: "dataset:lmc", share: 2 },
      { datasetId: "dataset:both", share: "both" },
      { datasetId: "dataset:other", share: "neither" },
    ]);
  });

  it.each([
    ["missing", scope({ found: false }), /is not on the hub/],
    ["pending", scope({ status: "PENDING" }), /is PENDING, not APPROVED/],
    ["without status", scope({ status: "" }), /without a status/],
    ["revoked", scope({ revokedAt: "2026-12-01T00:00:00Z" }), /was revoked/],
    ["expired", scope({ validUntil: "2026-12-21T23:59:59Z" }), /expired at/],
    ["expired date", scope({ validUntil: "2026-03-24" }), /expired at/],
    ["unreadable end", scope({ validUntil: "soon" }), /cannot read/],
    ["no dataset", scope({ datasets: [] }), /grants access to no dataset/],
  ])("refuses a permit that is %s", (_name, s, message) => {
    expect(() => permitDatasets("permit-1", s, NOW)).toThrow(message);
  });

  it("takes a zoned validity end and a permit with none", () => {
    expect(() =>
      permitDatasets(
        "p",
        scope({ validUntil: "2027-02-20T23:59:59+01:00[Europe/Berlin]" }),
        NOW,
      ),
    ).not.toThrow();
    expect(() =>
      permitDatasets("p", scope({ validUntil: null }), NOW),
    ).not.toThrow();
    // A date alone holds to the end of that day.
    expect(() =>
      permitDatasets("p", scope({ validUntil: "2026-12-22" }), NOW),
    ).not.toThrow();
  });
});

const row = (id: string, datasetId: string): PatientRow => ({
  id: `e-${id}`,
  sortKey: id,
  datasetId,
});

describe("assignPatients", () => {
  it("gives a dataset one holder holds to that holder's SPE only", () => {
    const rows = ["P1", "P2", "P3", "P4", "P5", "P6"].map((id) =>
      row(id, "dataset:alphaklinik-openehr-cdr"),
    );
    const a = assignPatients(rows, [
      { datasetId: "dataset:alphaklinik-openehr-cdr", share: 1 },
    ]);
    expect(a.spe[1]).toHaveLength(6);
    expect(a.spe[2]).toEqual([]);
    expect(a).toMatchObject({ eligible: 6, withheld: 0 });
  });

  it("shares out a dataset both hold by each patient's own id (ADR-125)", () => {
    const ids = Array.from({ length: 60 }, (_, i) => `patient-${2000 + i}`);
    const shared = [{ datasetId: "dataset:s", share: "both" as const }];
    const a = assignPatients(
      [...ids].reverse().map((id) => row(id, "dataset:s")),
      shared,
    );
    const on = (n: 1 | 2) =>
      ids.filter((id) => speOfPatient(id) === n).map((id) => `e-${id}`);
    expect(a.spe[1]).toEqual(on(1));
    expect(a.spe[2]).toEqual(on(2));
    expect(a.spe[1].length + a.spe[2].length).toBe(60);
    expect(Math.min(a.spe[1].length, a.spe[2].length)).toBeGreaterThan(20);
  });

  it("keeps every patient where they are when the dataset grows", () => {
    const shared = [{ datasetId: "dataset:s", share: "both" as const }];
    const before = ["b", "d", "f", "h"].map((id) => row(id, "dataset:s"));
    const a = assignPatients(before, shared);
    const b = assignPatients(
      [...["a", "c", "e"].map((id) => row(id, "dataset:s")), ...before],
      shared,
    );
    expect(b.spe[1]).toEqual(expect.arrayContaining(a.spe[1]));
    expect(b.spe[2]).toEqual(expect.arrayContaining(a.spe[2]));
  });

  it("sends a patient a holder's own dataset reaches there, not into the split", () => {
    const rows = [
      ...["a", "b", "c", "d"].map((id) => row(id, "dataset:shared")),
      row("a", "dataset:lmc"),
      row("b", "dataset:lmc"),
    ];
    const a = assignPatients(rows, [
      { datasetId: "dataset:shared", share: "both" },
      { datasetId: "dataset:lmc", share: 2 },
    ]);
    // a and b are LMC's own, whatever their hash; c and d are shared out.
    const shared = (n: 1 | 2) =>
      ["c", "d"].filter((id) => speOfPatient(id) === n).map((id) => `e-${id}`);
    expect(a.spe[1]).toEqual(shared(1));
    expect(a.spe[2]).toEqual(["e-a", "e-b", ...shared(2)]);
    expect(a.eligible).toBe(4);
  });

  it("withholds a patient each holder holds alone, and never puts one in both", () => {
    const rows = [
      row("a", "dataset:alpha"),
      row("a", "dataset:lmc"),
      row("b", "dataset:alpha"),
      row("c", "dataset:other"),
    ];
    const a = assignPatients(rows, [
      { datasetId: "dataset:alpha", share: 1 },
      { datasetId: "dataset:lmc", share: 2 },
      { datasetId: "dataset:other", share: "neither" },
    ]);
    expect(a.spe[1]).toEqual(["e-b"]);
    expect(a.spe[2]).toEqual([]);
    expect(a).toMatchObject({ eligible: 3, withheld: 1 });
  });
});

/** A hub session that answers the loader's queries from a small graph. */
function hub(opts: {
  scope: Record<string, unknown> | null;
  patients: { id: string; sortKey: string; datasetId: string }[];
  labels?: Record<string, string[]>;
}) {
  const record = (o: Record<string, unknown>) => ({
    get: (k: string) => o[k],
  });
  const run = vi.fn(async (q: string, params: Record<string, unknown> = {}) => {
    if (q.includes("GRANTS_ACCESS_TO"))
      return { records: opts.scope ? [record(opts.scope)] : [] };
    if (q.includes("FROM_DATASET"))
      return {
        records: opts.patients
          .filter((p) => (params.datasets as string[]).includes(p.datasetId))
          .map(record),
      };
    if (q.includes("RETURN id, labels(n)"))
      return {
        records: (params.ids as string[]).map((id) =>
          record({
            id,
            labels: opts.labels?.[id] ?? ["Patient"],
            props: { resourceId: id },
          }),
        ),
      };
    return { records: [] };
  });
  return { run } as unknown as Session & { run: typeof run };
}

const scopeRecord = (datasets: { datasetId: string; holders: string[] }[]) => ({
  found: true,
  status: "APPROVED",
  revokedAt: null,
  validUntil: null,
  datasets,
});

describe("exportExtract", () => {
  const openEhr = ["P1", "P2", "P3", "P4", "P5", "P6"].map((id) => ({
    id,
    sortKey: id,
    datasetId: "dataset:alphaklinik-openehr-cdr",
  }));

  it("releases AlphaKlinik's dataset to SPE-1 only, labels and all", async () => {
    const session = hub({
      scope: scopeRecord([
        { datasetId: "dataset:alphaklinik-openehr-cdr", holders: [ALPHA] },
      ]),
      patients: openEhr,
      labels: { P2: ["OptedOut", "Patient"] },
    });
    const extract = await exportExtract(session, SPES[1], {
      permitId: "permit-openehr",
      policyHash: null,
      now: NOW,
    });
    expect(extract.header).toMatchObject({
      permitId: "permit-openehr",
      eligible: 6,
      patients: 6,
      datasets: ["dataset:alphaklinik-openehr-cdr"],
      withheld: 0,
    });
    // ADR-062: the opt-out label travels; the workspace enforces it.
    const p2 = extract.nodes.find((n) => n.key.includes("P2"));
    expect(p2?.labels).toEqual(["OptedOut", "Patient"]);
    // The patient query keeps the app and PID exclusions.
    const select = session.run.mock.calls.find(([q]) =>
      String(q).includes("FROM_DATASET"),
    );
    expect(select?.[0]).toContain("coalesce(p.sandbox, false) = false");
    expect(select?.[0]).toContain("p.appAccount IS NULL");
    expect(select?.[0]).toContain("NOT (p)-[:HAS_APP_CONNECTION]->()");
    expect(select?.[1]).toEqual({
      datasets: ["dataset:alphaklinik-openehr-cdr"],
    });
  });

  it("refuses SPE-2 when the permit covers no dataset its holder holds", async () => {
    const session = hub({
      scope: scopeRecord([
        { datasetId: "dataset:alphaklinik-openehr-cdr", holders: [ALPHA] },
      ]),
      patients: openEhr,
    });
    await expect(
      exportExtract(session, SPES[2], {
        permitId: "permit-openehr",
        policyHash: null,
        now: NOW,
      }),
    ).rejects.toThrow(
      /covers no dataset Limburg Medical Centre holds .*nothing is released to SPE-2/,
    );
  });

  it("refuses a permit that is not on the hub before reading any patient", async () => {
    const session = hub({ scope: null, patients: openEhr });
    await expect(
      exportExtract(session, SPES[1], {
        permitId: "permit-unknown",
        policyHash: null,
        now: NOW,
      }),
    ).rejects.toThrow(/permit permit-unknown is not on the hub/);
    expect(session.run).toHaveBeenCalledTimes(1);
  });

  it("refuses when the datasets hold no eligible patient", async () => {
    const session = hub({
      scope: scopeRecord([{ datasetId: "dataset:empty", holders: [ALPHA] }]),
      patients: [],
    });
    await expect(
      exportExtract(session, SPES[1], {
        permitId: "permit-1",
        policyHash: null,
        now: NOW,
      }),
    ).rejects.toThrow(/gives SPE-1 no patient/);
  });
});
