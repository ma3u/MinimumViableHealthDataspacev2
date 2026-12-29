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
 * Journey 61: a person sees who wrote to their record in an openEHR system,
 * and the hub's own reads there (#1386 A5, EHDS Art. 9).
 *
 * The events go in where the import writes them, the neo4j-proxy's
 * `POST /audit/record`, so the journey covers the hash-chained record, the
 * overview's query and the page. The system is new on every run, so a graph
 * that has seen the journey before does not change what it counts.
 */
import { test, expect } from "@playwright/test";
import { apiGet, forgedSessions, loginAs } from "./helpers";

const PROXY = process.env.NEO4J_PROXY_URL ?? "http://localhost:9090";
const SYSTEM = `cdr-j61-${Date.now()}`;
const NODE = `record-system:${SYSTEM}`;

test.describe.configure({ mode: "serial" });

test.describe("#1386 A5: who wrote to and read my openEHR record", () => {
  test.beforeAll(async ({ request }) => {
    test.skip(
      !forgedSessions(),
      "writes to the audit trail, so it runs on a throwaway graph only",
    );
    const document = (version: number) => ({
      patientId: "P1",
      outcome: "success",
      documentId: `https://ehds.mabu.red/fhir/sid/openehr-version|${SYSTEM}::${version}`,
      documentType: "EPS Patient Summary",
      sourceSystem: SYSTEM,
      occurred: new Date().toISOString(),
    });
    const commit = {
      event: "cdr-commit",
      actorId: "dr-weber",
      actorRole: "DATA_HOLDER",
    };
    for (const data of [
      { ...document(1), ...commit, changeType: "249" },
      { ...document(2), ...commit, changeType: "251" },
      {
        ...document(2),
        event: "cdr-read",
        actorId: "mvhd-openehr-path1",
        actorRole: "SYSTEM",
      },
    ]) {
      const r = await request.post(`${PROXY}/audit/record`, { data });
      expect(r.status(), await r.text()).toBe(201);
    }
  });

  test("J1139 the patient opens the system and reads who, when and which document", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await loginAs(page, "patient1", "patient1");
    await page.goto("/overview");
    const signal = page
      .getByTestId("overview-signal")
      .filter({ hasText: SYSTEM });
    await expect(signal).toContainText(
      "written to 2 times and read by the hub once",
      { timeout: 45_000 },
    );
    await signal.click();
    const detail = page.getByTestId("overview-detail");
    for (const text of [
      "dr-weber",
      "mvhd-openehr-path1",
      "EPS Patient Summary",
      "no log of who else reads there",
    ]) {
      await expect(detail).toContainText(text);
    }
  });

  test("J1140 another patient does not see it", async ({ page }) => {
    const has = async () =>
      (await apiGet(page, "/api/overview?patientId=P1")).nodes.some(
        (n: { id: string }) => n.id === NODE,
      );
    await loginAs(page, "patient1", "patient1");
    expect(await has()).toBe(true);
    await page.context().clearCookies();
    await loginAs(page, "patient2", "patient2");
    expect(await has()).toBe(false);
  });
});
