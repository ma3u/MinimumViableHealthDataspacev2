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
 * Issue #206 — revocation and the public register (J930–J933).
 *
 * Regulation (EU) 2025/327: a permit stays valid until the access body revokes
 * it (Art. 63(3)); the body publishes applications, decisions and measures
 * (Art. 57(1)(j)) for everyone, sign-in or not (Art. 58(1)(f)). This journey
 * issues a permit, transfers under it, revokes it, sees the same transfer and
 * a query on the dataset refused, and reads it all back on /permits without
 * a session.
 *
 * The dataset id is unique per run for the same reason as in journey 40.
 *
 *   PLAYWRIGHT_BASE_URL=https://ehds.mabu.red \
 *   KEYCLOAK_PUBLIC_URL=https://<the deployment's Keycloak> \
 *     npx playwright test __tests__/e2e/journeys/41-permit-revocation.spec.ts
 */
import { test, expect, type Browser, type Page } from "@playwright/test";
import { loginAs, ownContextId, skipIfKeycloakDown } from "./helpers";

test.describe.configure({ mode: "serial" });

const DATASET = `dataset:journey41-${Date.now().toString(36)}`;
// The participantId is PharmaCo's own context, looked up as the researcher:
// a session acts only as its own organisation's (ADR-129).
const TRANSFER = {
  contractId: `demo-agreement:${DATASET}`,
  // The dataset offered under its own id: the gate checks the asset's dataset,
  // not one the caller names beside it (ADR-128, ADR-130).
  assetId: DATASET,
  counterPartyAddress: "https://alpha-klinik.de/dsp/2025-1",
  datasetId: DATASET,
};
const REASON =
  "Journey 41: output left the SPE with direct identifiers (Art. 61(2)).";

let applicationId = "";
let permitId = "";

async function signedInAs(browser: Browser, user: string): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await loginAs(page, user, user);
  return page;
}

test.describe("Issue #206 · revocation and the public register", () => {
  test.beforeEach(async () => {
    await skipIfKeycloakDown();
  });

  test("J930 a permit is issued and the transfer starts", async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    const researcher = await signedInAs(browser, "researcher");
    const applied = await researcher.request.post(
      "/api/compliance/applications",
      {
        data: {
          datasetId: DATASET,
          purpose: "SCIENTIFIC_RESEARCH",
          justification: "Journey 41: cohort analysis, aggregate output only.",
          periodMonths: 6,
          // The persons who will access the data, checked at every query (#1236).
          namedPersons: "Research Analyst (researcher@pharmaco.de)",
        },
      },
    );
    expect(applied.status(), await applied.text()).toBe(201);
    applicationId = (await applied.json()).applicationId;
    await researcher.context().close();

    const regulator = await signedInAs(browser, "regulator");
    const issued = await regulator.request.post("/api/compliance/permits", {
      data: {
        applicationId,
        decision: "APPROVED",
        purpose: "SCIENTIFIC_RESEARCH",
        conditions: [
          "Access only in the secure processing environment (Art. 73)",
        ],
        datasetId: DATASET,
      },
    });
    expect(issued.status(), await issued.text()).toBe(200);
    permitId = (await issued.json()).permitId;
    await regulator.context().close();

    const again = await signedInAs(browser, "researcher");
    const transfer = await again.request.post("/api/transfers", {
      data: {
        ...TRANSFER,
        participantId: await ownContextId(again, "pharmaco"),
      },
    });
    expect(transfer.status(), await transfer.text()).toBe(201);
    expect((await transfer.json()).permitId).toBe(permitId);
    await again.context().close();
  });

  test("J931 the access body revokes it and the next transfer and query are refused (Art. 63(3))", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const regulator = await signedInAs(browser, "regulator");
    const revoked = await regulator.request.post(
      "/api/compliance/permits/revoke",
      {
        data: { permitId, reason: REASON },
      },
    );
    expect(revoked.status(), await revoked.text()).toBe(200);
    expect((await revoked.json()).article).toContain("Art. 63(3)");
    await regulator.context().close();

    const researcher = await signedInAs(browser, "researcher");
    const transfer = await researcher.request.post("/api/transfers", {
      data: {
        ...TRANSFER,
        participantId: await ownContextId(researcher, "pharmaco"),
      },
    });
    expect(transfer.status(), await transfer.text()).toBe(403);
    const body = await transfer.json();
    expect(body.reason).toContain("revoked");
    expect(body.reason).toContain("Art. 63(3)");

    // The secure processing environment closes with the permit.
    const query = await researcher.request.post("/api/nlq", {
      data: { question: "How many patients are there?", datasetId: DATASET },
    });
    expect(query.status(), await query.text()).toBe(403);
    const refused = await query.json();
    expect(refused.error).toBe("No data permit covers this query");
    expect(refused.reason).toContain(`Data permit ${permitId}`);
    expect(refused.reason).toContain("Art. 63(3)");
    await researcher.context().close();
  });

  test("J932 the register lists it for any signed-in participant, and refuses an anonymous one", async ({
    browser,
  }) => {
    const anyone = await browser.newContext();
    const refused = await (await anyone.newPage()).request.get("/api/permits");
    expect(refused.status()).toBe(401);
    await anyone.close();

    const page = await signedInAs(browser, "researcher");
    const r = await page.request.get("/api/permits");
    expect(r.status()).toBe(200);
    const entries = (await r.json()).entries as {
      applicationId: string;
      outcome: string;
      revocationReason: string | null;
      publishBy: string | null;
    }[];
    const mine = entries.find((e) => e.applicationId === applicationId);
    expect(mine?.outcome).toBe("permit revoked");
    expect(mine?.revocationReason).toBe(REASON);
    expect(mine?.publishBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await page.context().close();
  });

  test("J933 the register page shows the measure, signed in (ADR-044)", async ({
    browser,
  }) => {
    const anyone = await browser.newContext();
    const visitor = await anyone.newPage();
    await visitor.goto("/permits");
    await expect(visitor).toHaveURL(/signin/);
    await anyone.close();

    const page = await signedInAs(browser, "researcher");
    await page.goto("/permits");
    await expect(page).not.toHaveURL(/signin/);
    await expect(page.getByText("Data permits register")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(REASON).first()).toBeVisible({
      timeout: 15_000,
    });
    await page.context().close();
  });
});
