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
 * Issue #205 — the Access Logs tab of /admin/audit shows what the platform
 * records (J910–J912).
 *
 * The neo4j-proxy writes a TransferEvent for every data request it serves,
 * with the caller's DID from the X-Participant header. This journey produces
 * one such event as the PharmaCo researcher, then reads it back through the
 * audit API and the audit page as the EDC admin. Running it against a stack
 * is therefore also the way to fill the tab: every run adds one entry.
 *
 *   PLAYWRIGHT_BASE_URL=https://ehds.mabu.red \
 *   KEYCLOAK_PUBLIC_URL=https://<the deployment's Keycloak> \
 *     npx playwright test __tests__/e2e/journeys/39-access-logs.spec.ts
 *
 * Auth: Keycloak, through the shared loginAs helper. The researcher and
 * edcadmin users come from jad/keycloak-realm.json. Skips when Keycloak is
 * unreachable, like the other authenticated journeys.
 */
import { test, expect, type Page } from "@playwright/test";
import { apiGet, loginAs, loginAsAdmin, skipIfKeycloakDown } from "./helpers";

const RESEARCHER_DID = "did:web:pharmaco.de:research";
const RESEARCHER_NAME = "PharmaCo Research AG";
const QUESTION = "How many patients are there?";

interface AccessLog {
  id?: string;
  consumerDid?: string;
  consumerName?: string;
  accessedAt?: string;
  accessType?: string;
  endpoint?: string;
  purpose?: string;
}

/** Neo4j prints nine fractional digits; Date.parse wants at most three. */
function parseNeo4jTime(iso: string): number {
  return Date.parse(iso.replace(/(\.\d{3})\d+/, "$1"));
}

/**
 * The researcher's newest access, or the newest to `endpoint`. Other specs
 * read as the researcher in parallel (federated stats, the query page), so
 * the newest access overall need not be this spec's.
 */
async function newestResearcherLog(
  page: Page,
  endpoint?: string,
): Promise<AccessLog | undefined> {
  const body = await apiGet(
    page,
    "/api/admin/audit?type=accesslogs&limit=50" +
      `&consumerDid=${encodeURIComponent(RESEARCHER_DID)}`,
  );
  const logs = body.accesslogs as AccessLog[];
  return endpoint ? logs.find((l) => l.endpoint === endpoint) : logs[0];
}

test.describe("Issue #205 · access logs are recorded and shown", () => {
  test.beforeEach(async () => {
    await skipIfKeycloakDown();
  });

  test("J910 a researcher query is recorded with the researcher's DID", async ({
    browser,
  }) => {
    // Two Keycloak logins plus one NLQ call. On Azure the neo4j-proxy runs
    // at zero minimum replicas, so the first question after an idle period
    // waits for a cold start of 20 to 30 seconds; the default 30 s budget
    // ended the test mid-request.
    test.setTimeout(150_000);

    // The researcher asks one question. The proxy answers it and records
    // the request; nothing else in this test writes to the graph.
    const researcher = await browser.newContext();
    const rPage = await researcher.newPage();
    await loginAs(rPage, "researcher", "researcher");
    const startedAt = Date.now();
    const q = await rPage.request.post("/api/nlq", {
      data: { question: QUESTION },
      timeout: 90_000,
    });
    expect(q.status(), "NLQ must answer, or nothing gets recorded").toBe(200);
    await researcher.close();

    // The admin reads it back. The proxy writes the event after answering
    // (fire-and-forget), so poll briefly rather than assert at once. Five
    // minutes of clock skew between the runner and the server is tolerated.
    const admin = await browser.newContext();
    const aPage = await admin.newPage();
    await loginAsAdmin(aPage);
    let newest: AccessLog | undefined;
    await expect
      .poll(
        async () => {
          newest = await newestResearcherLog(aPage, "/nlq");
          return newest?.accessedAt ? parseNeo4jTime(newest.accessedAt) : 0;
        },
        {
          timeout: 20_000,
          message: "no access event for the researcher's query showed up",
        },
      )
      .toBeGreaterThanOrEqual(startedAt - 5 * 60_000);

    expect(newest?.consumerDid).toBe(RESEARCHER_DID);
    expect(newest?.consumerName).toBe(RESEARCHER_NAME);
    expect(newest?.accessType).toBe("QUERY");
    expect(newest?.endpoint).toBe("/nlq");
    await admin.close();
  });

  test("J911 the Access Logs tab lists the researcher", async ({ page }) => {
    await loginAsAdmin(page);
    // The overview answers before the click, always. In that order the page
    // drew the tab from the overview's answer, which carries no access logs,
    // and this test read "Data Access Logs (0)" every time (2026-12-29).
    // Clicking at once hid it, except on a busy machine.
    const overview = page.waitForResponse((r) =>
      r.url().includes("/api/admin/audit?type=all"),
    );
    await page.goto("/admin/audit");
    await overview;
    await expect(page.getByText("Querying Neo4j…")).toHaveCount(0, {
      timeout: 15_000,
    });
    await page.getByRole("button", { name: /Access Logs/ }).click();

    const heading = page.getByText(/Data Access Logs \(\d+\)/);
    await expect(heading).toBeVisible({ timeout: 15_000 });
    const count = Number(
      /\((\d+)\)/.exec((await heading.textContent()) ?? "")?.[1] ?? 0,
    );
    expect(
      count,
      "J910 has run at least once against this stack",
    ).toBeGreaterThan(0);
    await expect(page.getByText("No access logs recorded")).toHaveCount(0);
    await expect(
      page.getByRole("cell", { name: new RegExp(RESEARCHER_NAME) }).first(),
    ).toBeVisible();
  });

  test("J913 the researcher's newest event names its permit and dataset", async ({
    page,
  }) => {
    // Since issue #206 the UI sends X-Permit and X-Dataset with every query
    // it forwards, and the proxy stores them on the event. PharmaCo holds a
    // permit on every stack that ran journey 40 or the seed.
    await loginAsAdmin(page);
    const newest = await newestResearcherLog(page);
    expect(newest, "J910 recorded an event").toBeDefined();
    const row = newest as AccessLog & {
      permitId?: string | null;
      assetId?: string | null;
      bytesAccessed?: number | null;
    };
    expect(row.permitId, "the event carries the permit it ran under").toMatch(
      /^(permit-|hdab-)/,
    );
    expect(row.assetId, "the event carries the dataset").toMatch(/^dataset:/);
    expect(typeof row.bytesAccessed).toBe("number");
  });

  test("J912 the overview counts access events per consumer", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const body = await apiGet(page, "/api/admin/audit?type=all");
    expect(body.summary.nodeCounts.TransferEvent).toBeGreaterThan(0);
    const consumers = body.summary.accessByConsumer as {
      consumerName: string;
      totalAccesses: number;
    }[];
    const pharmaco = consumers.find((c) => c.consumerName === RESEARCHER_NAME);
    expect(pharmaco?.totalAccesses).toBeGreaterThan(0);
  });
});
