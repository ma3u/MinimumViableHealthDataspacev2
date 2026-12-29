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
 * Issue #1386 A8: from an openEHR CDR to a secure processing environment
 * (J1130 to J1136).
 *
 * AlphaKlinik Berlin (fictional) keeps records in openEHR. The hub shows
 * where a diagnosis came from, what the EEHRxF validator says about it and
 * the dataset in the catalogue; a researcher gets nothing without a data
 * permit (Art. 61(1)), applies (Art. 67), and under the permit (Art. 68) the
 * SPE loader releases exactly that dataset to the holder's workspace and
 * nothing to the other one (ADR-121). Revoked, everything closes again.
 *
 * No CDR runs here: the records come with neo4j/seed.sh (ADR-127). Reading a
 * live CDR is what openehr-roundtrip.yml tests.
 *
 * The permit is for the real dataset, so the last test revokes it, and
 * afterAll does when an earlier one failed: a permit left behind would let a
 * second run in before it applied.
 *
 * J1135 runs the SPE loader's read-only `export` against the graph
 * (`npm run build` in services/spe-loader) and needs Bolt, NEO4J_URI.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { test, expect, type Browser, type Page } from "@playwright/test";
import {
  apiGet,
  forgedSessions,
  loginAs,
  ownContextId,
  skipIfKeycloakDown,
  skipIfNeo4jDown,
} from "./helpers";

test.describe.configure({ mode: "serial" });

const DATASET = "dataset:alphaklinik-openehr-cdr";
const TITLE = "AlphaKlinik Berlin openEHR records";
const HYPERTENSION = "38341003";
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
const QUESTION = {
  question: "How many patients are there?",
  datasetId: DATASET,
};
const LOADER = path.resolve(
  __dirname,
  "../../../../services/spe-loader/dist/cli.js",
);

let applicationId = "";
let permitId = "";
let revoked = false;

async function as(
  browser: Browser,
  user: string,
  act: (page: Page) => Promise<void>,
) {
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    await loginAs(page, user, user);
    await act(page);
  } finally {
    await ctx.close();
  }
}

/** The dataset's catalogue entry; a graph without the seed skips, CI's fails. */
async function openEhrDataset(page: Page) {
  await skipIfNeo4jDown(page, "/api/catalog");
  const datasets = (await apiGet(page, "/api/catalog")) as {
    id: string;
    title: string;
    conformsTo: string | string[];
  }[];
  const found = datasets.find((d) => d.id === DATASET);
  if (!forgedSessions()) {
    test.skip(!found, "neo4j/seed.sh with ADR-127's records has not run here");
  }
  expect(found, `${DATASET} is not in the catalogue`).toBeTruthy();
  return found!;
}

async function revoke(page: Page) {
  const r = await page.request.post("/api/compliance/permits/revoke", {
    data: { permitId, reason: "Journey 60 is over (Art. 63(3))." },
  });
  expect(r.status(), await r.text()).toBe(200);
  revoked = true;
}

async function expectRefused(page: Page) {
  const transfer = await page.request.post("/api/transfers", {
    data: {
      ...TRANSFER,
      participantId: await ownContextId(page, "pharmaco"),
    },
  });
  expect(transfer.status(), await transfer.text()).toBe(403);
  expect((await transfer.json()).error).toBe(
    "No data permit covers this transfer",
  );
  const query = await page.request.post("/api/nlq", { data: QUESTION });
  expect(query.status(), await query.text()).toBe(403);
  const body = await query.json();
  expect(body.error).toBe("No data permit covers this query");
  return body.reason as string;
}

type Line = {
  k: string;
  labels?: string[];
  props?: Record<string, unknown>;
  permitId?: string;
  datasets?: string[];
  patients?: number;
};

/**
 * What the SPE loader would release to one workspace under the permit. Into a
 * file: the loader exits before a pipe has taken more than its first 64 kB.
 */
async function speExport(spe: 1 | 2) {
  const out = test.info().outputPath(`spe-${spe}.jsonl`);
  try {
    await promisify(execFile)(
      process.execPath,
      [
        LOADER,
        "export",
        "--spe",
        String(spe),
        "--permit",
        permitId,
        "--out",
        out,
      ],
      {
        timeout: 60_000,
        env: {
          ...process.env,
          HUB_NEO4J_URI: process.env.NEO4J_URI,
          HUB_NEO4J_USER: process.env.NEO4J_USER ?? "neo4j",
          HUB_NEO4J_PASSWORD: process.env.NEO4J_PASSWORD ?? "healthdataspace",
        },
      },
    );
    const lines = (await readFile(out, "utf8"))
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Line);
    return { lines, refusal: "" };
  } catch (e) {
    return { lines: [], refusal: (e as { stderr?: string }).stderr ?? `${e}` };
  } finally {
    await rm(out, { force: true });
  }
}

test.describe("Issue #1386 · openEHR CDR to EEHRxF, permit and SPE", () => {
  test.setTimeout(120_000);

  test.beforeEach(async () => {
    await skipIfKeycloakDown();
  });

  test.afterAll(async ({ browser }) => {
    if (permitId && !revoked) await as(browser, "regulator", revoke);
  });

  test("J1130 the patient's diagnosis names its openEHR source", async ({
    browser,
  }) => {
    await as(browser, "patient1", async (page) => {
      await openEhrDataset(page);
      const { conditions } = (await apiGet(
        page,
        "/api/patient/profile?patientId=P1",
      )) as {
        conditions: {
          code: string;
          source?: { system: string; templateId?: string };
        }[];
      };
      const hypertension = conditions.find((c) => c.code === HYPERTENSION);
      expect(hypertension?.source).toMatchObject({
        system: "openEHR",
        templateId: "EPS Patient Summary",
      });
    });
  });

  test("J1131 the EEHRxF page shows what the validator says about openEHR's output", async ({
    browser,
  }) => {
    await as(browser, "clinicuser", async (page) => {
      await page.goto("/eehrxf");
      await page
        .getByText("Condition (EU core)", { exact: true })
        .first()
        .locator("xpath=ancestor::div[.//button][1]")
        .getByRole("button", { name: "View resources" })
        .click({ timeout: 30_000 });
      const viewer = page.getByTestId("validation-viewer");
      await viewer.getByLabel("Source").selectOption("openehr");
      await expect(
        viewer.getByText("From the optional openEHR overlay"),
      ).toBeVisible();
      await expect(
        viewer.getByTestId("validation-viewer-issues"),
      ).toBeVisible();
    });
  });

  test("J1132 the researcher finds the dataset and how an openEHR system connects", async ({
    browser,
  }) => {
    await as(browser, "researcher", async (page) => {
      const dataset = await openEhrDataset(page);
      expect(dataset.title).toContain(TITLE);
      expect(String(dataset.conformsTo)).toMatch(/openehr/i);

      await page.goto("/catalog?search=openEHR");
      await expect(page.getByText(TITLE).first()).toBeVisible({
        timeout: 30_000,
      });
      await page
        .getByRole("button", { name: "View dataset details" })
        .first()
        .click();
      await page
        .getByRole("link", { name: "How an openEHR system connects" })
        .click();
      await expect(
        page.getByRole("heading", { name: "Connect your own openEHR system" }),
      ).toBeVisible({ timeout: 30_000 });
    });
  });

  test("J1133 without a permit the transfer and the query are refused (Art. 61(1))", async ({
    browser,
  }) => {
    await as(browser, "researcher", async (page) => {
      await openEhrDataset(page);
      await expectRefused(page);
    });
  });

  test("J1134 the researcher applies, the access body issues the permit, both go through (Art. 67, 68)", async ({
    browser,
  }) => {
    await as(browser, "researcher", async (page) => {
      await openEhrDataset(page);
      await page.goto("/applications");
      const form = page.getByRole("form", { name: "Data permit application" });
      await form.getByLabel("(d) Dataset").fill(DATASET);
      await form
        .locator("#apply-namedPersons")
        .fill("Research Analyst (researcher@pharmaco.de)");
      const filed = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/compliance/applications") &&
          r.request().method() === "POST",
      );
      await form.getByRole("button", { name: "File the application" }).click();
      const response = await filed;
      expect(response.status(), await response.text()).toBe(201);
      applicationId = (await response.json()).applicationId;
      await expect(form.getByRole("status")).toContainText(applicationId);
    });

    await as(browser, "regulator", async (page) => {
      const r = await page.request.post("/api/compliance/permits", {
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
      expect(r.status(), await r.text()).toBe(200);
      permitId = (await r.json()).permitId;
    });

    await as(browser, "researcher", async (page) => {
      const transfer = await page.request.post("/api/transfers", {
        data: {
          ...TRANSFER,
          participantId: await ownContextId(page, "pharmaco"),
        },
      });
      expect(transfer.status(), await transfer.text()).toBe(201);
      expect(await transfer.json()).toMatchObject({
        permitId,
        permitDatasetMatched: true,
      });
      const query = await page.request.post("/api/nlq", {
        data: QUESTION,
        timeout: 90_000,
      });
      expect(query.status(), await query.text()).toBe(200);
    });
  });

  test("J1135 the loader releases this dataset to AlphaKlinik's workspace and nothing to the other (ADR-121)", async () => {
    if (!forgedSessions()) {
      test.skip(
        !process.env.NEO4J_URI || !existsSync(LOADER),
        "needs NEO4J_URI and a built services/spe-loader",
      );
    }
    expect(existsSync(LOADER), `${LOADER} is not built`).toBe(true);

    const spe1 = await speExport(1);
    expect(spe1.refusal).toBe("");
    const [header, ...rest] = spe1.lines;
    expect(header).toMatchObject({ permitId, datasets: [DATASET] });
    expect(header.patients).toBeGreaterThan(0);
    const nodes = rest.filter((l) => l.k === "node");
    expect(
      nodes.some(
        (n) =>
          n.labels?.includes("Condition") && n.props?.code === HYPERTENSION,
      ),
      "P1's hypertension, recorded in openEHR, is not in the extract",
    ).toBe(true);
    expect(nodes.filter((n) => n.labels?.includes("OptedOut"))).toEqual([]);

    const spe2 = await speExport(2);
    expect(spe2.lines).toEqual([]);
    expect(spe2.refusal).toContain("nothing is released to SPE-2");
  });

  test("J1136 revoked, the transfer, the query and the release stop (Art. 63(3))", async ({
    browser,
  }) => {
    await as(browser, "regulator", revoke);
    await as(browser, "researcher", async (page) => {
      const reason = await expectRefused(page);
      expect(reason).toContain(permitId);
      expect(reason).toContain("Art. 63(3)");
    });
    if (process.env.NEO4J_URI && existsSync(LOADER)) {
      const spe1 = await speExport(1);
      expect(spe1.lines).toEqual([]);
      expect(spe1.refusal).toContain("nothing is released");
    }
  });
});
