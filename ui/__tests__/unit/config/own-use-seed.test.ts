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
 * ADR-133: an app account and what its app sends carry OwnUseOnly, whether the
 * hub writes them today or wrote them before the label existed.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { OWN_USE_LABEL, PERSON_LABELS } from "@/lib/opt-out";
import { DEVICE_KINDS, OTHER_DEVICE } from "@/lib/patient/app-wearables";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const count = (text: string, part: string) => text.split(part).length - 1;

describe("app accounts are marked for own use", () => {
  it.each([
    ["ui/src/lib/app-accounts.ts", `p:${OWN_USE_LABEL}`, 3],
    ["ui/src/lib/patient/app-observations.ts", `o:${OWN_USE_LABEL}`, 1],
    ["ui/src/lib/patient/app-wearables.ts", `o:${OWN_USE_LABEL}`, 1],
    ["ui/src/lib/app-connections.ts", `SET a:${OWN_USE_LABEL}`, 1],
    ["ui/src/lib/fhir-documents/store.ts", `SET n:${OWN_USE_LABEL}`, 1],
    ["ui/src/lib/fhir-documents/store.ts", `SET d:${OWN_USE_LABEL}`, 1],
  ])("%s writes %s", (file, label, times) => {
    expect(count(read(file), label)).toBe(times);
  });

  it("the seed marks older ones, through the labels the filter covers", () => {
    const seed = read("neo4j/mark-own-use-records.cypher");
    expect(seed).toContain(`x:${PERSON_LABELS.join("|")})`);
  });

  it("the seed names an older device by the kinds the hub knows (ADR-142)", () => {
    const seed = read("neo4j/mark-own-use-records.cypher");
    expect(seed).toContain(
      `[k IN [${DEVICE_KINDS.map((k) => `'${k}'`).join(", ")}]`,
    );
    expect(seed).toContain(`THEN '${OTHER_DEVICE}'`);
  });

  it("the full and the demo-only phase mark them before a dataset counts people", () => {
    const seedSh = read("neo4j/seed.sh");
    const [demo, full] = [
      seedSh.slice(
        seedSh.indexOf('= "demo-only" ]'),
        seedSh.indexOf('= "openehr-only" ]'),
      ),
      seedSh.slice(seedSh.indexOf('= "openehr-only" ]')),
    ];
    for (const phase of [demo, full]) {
      const mark = phase.indexOf("mark-own-use-records.cypher");
      expect(mark).toBeGreaterThan(-1);
      for (const file of phase.matchAll(
        /register-(?:fhir-dataset|healthdcat-ap)\S*\.cypher/g,
      )) {
        // openehr-only, at the head of the second part, writes no app account.
        if (phase === full && file.index < phase.indexOf("  finish")) continue;
        expect(file.index).toBeGreaterThan(mark);
      }
      expect(phase).toContain("check_app_accounts_marked\n");
    }
  });
});
