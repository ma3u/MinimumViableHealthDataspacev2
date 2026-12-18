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
 * Issue #271 (from discussion #265): the persona overview (J960 to J975).
 *
 * Four people, one question each, answered by state and not by structure:
 * the patient's parameters against their printed range, the researcher's
 * permits and clocks, the access body's broken chains of trust, the holder's
 * untrusted consumers and its own duties. Everything is fictional.
 *
 * What runs today is the data: the seed puts Maria Schmidt (P1) with 48
 * LOINC-coded measurements, her consents, twelve months of access events
 * and the quarterly quality assessments into the graph, and the existing
 * routes show it. M1 (the patient overview, `/api/overview?persona=patient`,
 * `/api/patient/observations`, `/overview`), M2 (the access body), M3 (the
 * holder), M4 (the researcher) and M5 (the static export) are in.
 *
 *   PLAYWRIGHT_BASE_URL=https://ehds.mabu.red \
 *     npx playwright test __tests__/e2e/journeys/44-persona-overview.spec.ts
 */
import { test, expect, type Page } from "@playwright/test";
import {
  apiGet,
  loginAs,
  loginAsAdmin,
  skipIfKeycloakDown,
  skipIfNeo4jDown,
} from "./helpers";

const P1 = "P1";
const PHARMACO = "did:web:pharmaco.de:research";
const LMC = "did:web:lmc.nl:clinic";
const IRS = "did:web:irs.fr:hdab";

/**
 * The months the seed's access events fall in (neo4j/seed-persona-overview.cypher,
 * 2025-10-02 to 2026-09-25). The audit route returns the newest events first,
 * and every run of the suite records more of them, dated today: read without
 * this window, the newest 200 held fewer and fewer seeded months, and none
 * at all on a graph that had seen enough runs (#1154).
 */
const SEED_WINDOW = "&dateFrom=2025-10-01&dateTo=2026-09-30";

/**
 * The last day of that window, as the overview's `asOf`. The overview's
 * twelve months end in the month of `asOf`, today by default: read today, the
 * newest month lies after the seed and holds no seeded access at all, so a
 * test of the latest month fails as soon as the calendar leaves the window.
 */
const SEED_AS_OF = "2026-09-30";

/**
 * Skip when the persona overview seed has not been applied to this graph.
 * Probes the patient list, which needs a session since ADR-044 (#404): call
 * it after the login. Under a patient login the list holds only their own
 * record, and its name is shown only to EDC_ADMIN and DATA_HOLDER (#475), so
 * a patient spec checks for P1 alone.
 */
async function skipIfSeedMissing(page: Page, { byName = true } = {}) {
  await skipIfNeo4jDown(page, "/api/patient");
  const list = await page.request.get("/api/patient");
  const data = list.ok() ? await list.json() : { patients: [] };
  const p1 = (data.patients ?? []).find((p: { id: string }) => p.id === P1);
  if (!p1 || (byName && p1.name !== "Maria Schmidt")) {
    test.skip(true, "seed-persona-overview.cypher not applied (no P1)");
  }
}

// ── The seeded data through the routes that exist today ────────────────────

test.describe("Issue #271 · M0 the seed is visible through today's routes", () => {
  test("J960 P1 is Maria Schmidt with her seven diagnoses and four medications", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await skipIfSeedMissing(page);
    const data = await apiGet(page, `/api/patient/profile?patientId=${P1}`);
    expect(data.patient.name).toBe("Maria Schmidt");
    expect(data.conditions.length).toBeGreaterThanOrEqual(7);
    expect(data.conditions.map((c: { code: string }) => c.code)).toContain(
      "44054006",
    );
    expect(data.medications.length).toBeGreaterThanOrEqual(4);
  });

  test("J961 her laboratory values carry a LOINC code and a unit", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await skipIfSeedMissing(page);
    const data = await apiGet(page, `/api/patient/profile?patientId=${P1}`);
    const labs: { code: string; unit: string }[] = data.observations ?? [];
    expect(labs.length).toBeGreaterThan(0);
    for (const lab of labs) {
      expect(lab.code).toMatch(/^\d{4,5}-\d$/);
      expect(lab.unit).not.toBe("");
    }
  });

  test("J962 twelve months of access events per consumer are in the audit log", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await skipIfSeedMissing(page);
    const data = await apiGet(
      page,
      `/api/admin/audit?type=accesslogs&limit=200${SEED_WINDOW}`,
    );
    const logs: {
      id: string;
      accessedAt: string;
      consumerDid: string;
      statusCode?: number;
    }[] = data.accesslogs ?? [];
    const monthly = logs.filter((l) => l.id?.startsWith("te-m-"));
    expect(monthly.length).toBeGreaterThan(0);
    const months = new Set(monthly.map((l) => l.accessedAt.slice(0, 7)));
    expect(months.size).toBeGreaterThanOrEqual(6);
    expect(monthly.some((l) => l.consumerDid === PHARMACO)).toBe(true);
    expect(monthly.some((l) => l.consumerDid === LMC)).toBe(true);
  });

  test("J963 the refused applicant's attempts are logged as refused, with the article", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await skipIfSeedMissing(page);
    const data = await apiGet(
      page,
      `/api/admin/audit?type=accesslogs&limit=200${SEED_WINDOW}&consumerDid=${encodeURIComponent(
        IRS,
      )}`,
    );
    const logs: {
      consumerDid: string;
      statusCode?: number;
      errorMessage?: string | null;
    }[] = (data.accesslogs ?? []).filter(
      (l: { consumerDid: string }) => l.consumerDid === IRS,
    );
    expect(logs.length).toBeGreaterThan(0);
    const refused = logs.filter((l) => l.statusCode === 403);
    expect(refused.length).toBeGreaterThan(0);
    expect(refused[0].errorMessage ?? "").toContain("Art. 61(1)");
  });
});

// ── M1 Patient ─────────────────────────────────────────────────────────────

test.describe("Issue #271 · M1 patient overview", () => {
  test("J964 /api/patient/observations returns a FHIR searchset with reference ranges", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const bundle = await apiGet(
      page,
      `/api/patient/observations?patientId=${P1}`,
    );
    expect(bundle.resourceType).toBe("Bundle");
    expect(bundle.type).toBe("searchset");
    expect(bundle.total).toBe(bundle.entry.length);
    for (const { resource } of bundle.entry) {
      expect(resource.subject.reference).toBe(`Patient/${P1}`);
      expect(resource.code.coding[0].system).toBe("http://loinc.org");
    }
    // The 48 parameter values of seed-persona-overview.cypher, each with its
    // printed range. The resting ECG of seed-study-results.cypher (ADR-059)
    // adds six intervals to the same bundle; a Q-T interval has no range.
    const params = bundle.entry.filter(
      ({ resource }: { resource: { id: string } }) =>
        resource.id.startsWith(`obs-${P1.toLowerCase()}-`),
    );
    expect(params).toHaveLength(48);
    for (const { resource } of params) {
      expect(resource.referenceRange[0].low.value).toBeDefined();
    }
    const ecg = bundle.entry.filter(
      ({ resource }: { resource: { id: string } }) =>
        resource.id.startsWith(`dr-ecg-${P1.toLowerCase()}-`),
    );
    expect(ecg).toHaveLength(6);
  });

  test("J965 /api/overview?persona=patient names HbA1c as the first, red signal", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const view = await apiGet(
      page,
      `/api/overview?persona=patient&patientId=${P1}`,
    );
    expect(view.persona).toBe("patient");
    expect(view.signals[0].severity).toBe("bad");
    expect(view.signals[0].nodeId).toBe("param:4548-4");
    const hba1c = view.nodes.find(
      (n: { id: string }) => n.id === "param:4548-4",
    );
    expect(hba1c.series).toHaveLength(6);
    expect(hba1c.range.high).toBe(6);
    expect(hba1c.status).toBe("bad");
  });

  test("J966 the patient view never contains another patient's name or a Neo4j label", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const view = await apiGet(
      page,
      `/api/overview?persona=patient&patientId=${P1}`,
    );
    const text = JSON.stringify(view);
    expect(text).not.toContain("OMOPConditionOccurrence");
    expect(text).not.toContain("FROM_DATASET");
    const people = view.nodes.filter(
      (n: { kind: string }) => n.kind === "Patient",
    );
    expect(people).toHaveLength(1);
    expect(people[0].label).toBe("Maria Schmidt");
  });

  test("J967 /overview: the list is readable without the canvas, a click opens the panel", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await loginAsAdmin(page);
    await page.goto(`/overview?persona=patient&patientId=${P1}`);
    await expect(page.getByTestId("overview-question")).toBeVisible({
      timeout: 45_000,
    });
    const first = page.getByTestId("overview-signal").first();
    await expect(first).toHaveAttribute("data-severity", "bad");
    await expect(page.getByTestId("overview-canvas")).toHaveCount(0);
    await first.click();
    await expect(page.getByTestId("overview-detail")).toBeVisible();
    await expect(page.getByTestId("overview-detail")).toContainText("HbA1c");
    await expect(page.getByTestId("overview-trend")).toContainText("rising");
    await expect(page.getByTestId("overview-series-row")).toHaveCount(6);
  });
});

// ── M2 Access body ─────────────────────────────────────────────────────────

test.describe("Issue #271 · M2 access body overview", () => {
  test("J968 PharmaCo's accesses after credential expiry are a bad signal", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const view = await apiGet(page, "/api/overview?persona=hdab");
    const codes = view.signals.map((s: { code: string }) => s.code);
    expect(codes).toContain("access-after-credential-expiry");
    const s = view.signals.find(
      (x: { code: string }) => x.code === "access-after-credential-expiry",
    );
    expect(s.severity).toBe("bad");
    expect(s.nodeId).toBe(`p:${PHARMACO}`);
    expect(s.article).toContain("Art. 61(1)");
  });

  test("J969 the refused applicant's attempts are a matter for Art. 63", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    // IRS's refused attempts are seeded from April to September 2026.
    const view = await apiGet(
      page,
      `/api/overview?persona=hdab&asOf=${SEED_AS_OF}`,
    );
    const s = view.signals.find(
      (x: { code: string }) => x.code === "access-attempt-after-refusal",
    );
    expect(s.nodeId).toBe(`p:${IRS}`);
    expect(s.article).toContain("Art. 63");
    const irs = view.nodes.find((n: { id: string }) => n.id === `p:${IRS}`);
    expect(irs.measure).toContain("Refused");
    expect(irs.series.at(-1).value).toBeGreaterThan(0);
  });

  test("J970 my own overdue decisions are listed against the Art. 68(4) clock", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const view = await apiGet(page, "/api/overview?persona=hdab");
    const overdue = view.signals.filter(
      (s: { code: string }) => s.code === "decision-overdue",
    );
    // Regulation (EU) 2025/327: a data permit is issued or refused within
    // three months of a complete application (Art. 68(4)); a health data
    // request is assessed within three months of receipt (Art. 69(4)). Both
    // are my clocks, so the signals mix, and their order says nothing; since
    // 2026-12-01 the seeded request (req-pharmaco-20260901-demo) is overdue too.
    const kindOf = (nodeId: string) =>
      view.nodes.find((n: { id: string }) => n.id === nodeId)?.kind;
    const applications = overdue.filter(
      (s: { nodeId: string }) => kindOf(s.nodeId) === "Access application",
    );
    const requests = overdue.filter(
      (s: { nodeId: string }) => kindOf(s.nodeId) === "Health data request",
    );
    expect(applications.length).toBeGreaterThanOrEqual(2);
    for (const s of applications) expect(s.article).toContain("Art. 68(4)");
    for (const s of requests) expect(s.article).toContain("Art. 69(4)");
    const me = view.nodes.find((n: { id: string }) => n.id === "me");
    expect(me.measure).toContain("Pending applications");
    expect(me.range.high).toBe(2);
  });

  test("J971 the signals are ordered bad, warn, info, ok", async ({ page }) => {
    await loginAsAdmin(page);
    const view = await apiGet(page, "/api/overview?persona=hdab");
    const rank: Record<string, number> = { bad: 3, warn: 2, info: 1, ok: 0 };
    const ranks = view.signals.map(
      (s: { severity: string }) => rank[s.severity],
    );
    expect([...ranks].sort((a, b) => b - a)).toEqual(ranks);
  });
});

// ── M3 Holder ──────────────────────────────────────────────────────────────

test.describe("Issue #271 · M3 holder overview", () => {
  test("J972 Limburg's flow without a contract and the label below its band", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const view = await apiGet(page, "/api/overview?persona=hospital");
    const codes = view.signals.map((s: { code: string }) => s.code);
    expect(codes).toContain("transfer-without-contract");
    // Limburg's monthly accesses carry no contract reference; the two demo
    // events of the audit seed do, so on Azure the finding is "partly".
    const lmc = view.signals.find(
      (s: { code: string; nodeId: string }) =>
        /^transfer-.*without-contract$/.test(s.code) && s.nodeId === `c:${LMC}`,
    );
    expect(lmc?.severity).toBe("warn");
    const label = view.nodes.find((n: { id: string }) =>
      n.id.startsWith("vc:vc:data-quality-label"),
    );
    expect(label.series).toHaveLength(8);
    expect(label.series.at(-1).value).toBeLessThan(0.9);
    expect(label.higherIsWorse).toBe(false);
    expect(label.status).toBe("bad");
  });
});

// ── M4 Researcher ──────────────────────────────────────────────────────────

test.describe("Issue #271 · M4 researcher overview", () => {
  test("J973 my pending application shows its clock and my expired credential is red", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const view = await apiGet(page, "/api/overview?persona=researcher");
    const app = view.nodes.find((n: { id: string }) =>
      n.id.startsWith("app:app-pharmaco-medreg-2026-002"),
    );
    expect(
      app.facts.some(([k]: [string, string]) => k === "decision due"),
    ).toBe(true);
    const cred = view.nodes.find((n: { id: string }) =>
      n.id.startsWith("vc:vc:data-processing-purpose"),
    );
    expect(cred.status).toBe("bad");
    const studies = view.nodes.filter(
      (n: { kind: string }) => n.kind === "Study",
    );
    expect(studies.length).toBeGreaterThanOrEqual(3);
    expect(
      studies.every((s: { series: unknown[] }) => s.series.length === 10),
    ).toBe(true);
  });
});

// ── M5 Static export ───────────────────────────────────────────────────────

test.describe("Issue #271 · M5 static export", () => {
  test("J974 the observations fixture is served and matches the API shape", async ({
    page,
  }) => {
    const res = await page.request.get("/mock/patient_observations.json");
    test.skip(!res.ok(), "mock fixtures are not served by this deployment");
    const bundle = await res.json();
    expect(bundle.resourceType).toBe("Bundle");
    expect(bundle.total).toBe(48);
    expect(bundle.meta.tag[0].code).toBe("fictional");
  });

  test("J975 the four overview fixtures exist for the static site", async ({
    page,
  }) => {
    for (const persona of ["patient", "researcher", "hdab", "hospital"]) {
      const res = await page.request.get(`/mock/overview_${persona}.json`);
      expect(res.ok(), persona).toBe(true);
      const view = await res.json();
      expect(view.persona).toBe(persona);
      expect(view.signals.length).toBeGreaterThan(0);
    }
  });
});

// ── M6 The data behind the views ───────────────────────────────────────────

test.describe("Issue #271 · M6 the data behind the views", () => {
  test("J976 the patient's access log names who read her record (Art. 9)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await skipIfSeedMissing(page);
    const view = await apiGet(
      page,
      `/api/overview?persona=patient&patientId=${P1}`,
    );
    const log = view.signals.find(
      (s: { code: string }) => s.code === "access-log",
    );
    expect(log.text).toContain("read my record");
    // Art. 9 of Regulation (EU) 2025/327 as adopted; the proposal's Art. 8
    // until the article numbers were corrected (#699).
    expect(log.article).toContain("Art. 9");
    const readers = view.nodes.filter((n: { id: string }) =>
      n.id.startsWith("access:"),
    );
    expect(readers.length).toBeGreaterThan(0);
    expect(
      readers.every((n: { sub: string }) => n.sub.includes("read my record")),
    ).toBe(true);
  });

  test("J977 an opted-out study shows the withdrawal date (Art. 71)", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await skipIfSeedMissing(page);
    const view = await apiGet(
      page,
      `/api/overview?persona=patient&patientId=${P1}`,
    );
    const consent = view.nodes.find(
      (n: { id: string }) => n.id === "consent:CONSENT-003",
    );
    expect(consent.status).toBe("none");
    expect(consent.label).toContain("withdrawn");
    const s = view.signals.find(
      (x: { code: string }) => x.code === "consent-withdrawn",
    );
    expect(s.nodeId).toBe("consent:CONSENT-003");
    expect(s.article).toContain("GDPR Art. 7(3)");
  });

  test("J978 the holder's datasets carry their Art. 77 description completeness", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    const view = await apiGet(page, "/api/overview?persona=hospital");
    const datasets = view.nodes.filter(
      (n: { kind: string }) => n.kind === "Dataset",
    );
    expect(datasets.length).toBeGreaterThan(0);
    for (const d of datasets) {
      const fact = d.facts.find(([k]: [string, string]) =>
        k.startsWith("description (Art. 77)"),
      );
      expect(fact, d.id).toBeDefined();
      expect(fact[1]).toMatch(/^\d of 9 fields/);
    }
    const cat = view.signals.find(
      (s: { code: string }) => s.code === "catalogue",
    );
    expect(cat.text).toMatch(/\d+ fully described/);
  });
});

// ── The roles themselves, not the admin ────────────────────────────────────
// Every journey above logs in as edcadmin, which is why a 403 for the patient
// login and a scene that threw on Azure went unseen.

test.describe("Issue #271 · the roles open their own overview", () => {
  test("J979 the patient login opens its own overview, no Forbidden", async ({
    page,
  }) => {
    await loginAs(page, "patient1", "patient1");
    await skipIfSeedMissing(page, { byName: false });
    const res = await page.request.get("/api/overview");
    expect(res.status(), await res.text()).toBe(200);
    const view = await res.json();
    expect(view.persona).toBe("patient");
    expect(view.me.id).toBe(P1);
    await page.goto("/overview");
    await expect(page.getByTestId("overview-question")).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.getByTestId("overview-error")).toHaveCount(0);
  });

  test("J982 the patient page says when the record was last synced", async ({
    page,
  }) => {
    await loginAs(page, "patient1", "patient1");
    await skipIfSeedMissing(page, { byName: false });
    const res = await page.request.get("/api/patient");
    expect(res.status(), await res.text()).toBe(200);
    const list = await res.json();
    expect(list.restricted).toBe(true);
    // the seed pins the sync to the evening before the demo date, and the
    // "Request EHR data" flow stamps a later one; either way an instant
    expect(list.lastEhrSync?.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
    await page.goto("/patient");
    const line = page.getByTestId("last-ehr-sync");
    await expect(line).toContainText("Last EHR sync:", { timeout: 45_000 });
    await expect(line.locator("time")).toHaveAttribute(
      "datetime",
      list.lastEhrSync.at,
    );
    // date and time, in the browser's locale
    await expect(line.locator("time")).toHaveText(/\d{4}.*\d{1,2}:\d{2}/);
  });

  test("J983 finishing the Request EHR data flow stamps a fresh sync", async ({
    page,
  }) => {
    await loginAs(page, "patient1", "patient1");
    await skipIfSeedMissing(page, { byName: false });
    const before = (await (await page.request.get("/api/patient")).json())
      .lastEhrSync?.at as string | undefined;
    await page.goto("/patient");
    await page.getByRole("button", { name: /Request EHR data/i }).click();
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 45_000 });
    const tap = (name: string) =>
      page.getByRole("button", { name, exact: true }).first().click();
    await tap("Authenticate");
    await tap("Allow access");
    await expect(page.getByRole("button", { name: "Done" })).toBeVisible({
      timeout: 45_000,
    });
    await tap("Done");
    await expect(
      page.getByText(/was transferred into the portal as FHIR R4/i),
    ).toBeVisible({ timeout: 45_000 });
    // the line now shows the moment the flow completed, and the graph agrees
    const time = page.getByTestId("last-ehr-sync").locator("time");
    await expect(time).not.toHaveAttribute("datetime", before ?? "", {
      timeout: 15_000,
    });
    const shown = await time.getAttribute("datetime");
    const after = (await (await page.request.get("/api/patient")).json())
      .lastEhrSync.at as string;
    expect(after).toBe(shown);
    expect(Date.now() - new Date(after).getTime()).toBeLessThan(120_000);
  });

  test("J980 the researcher login renders its scene without a page error", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await loginAs(page, "researcher", "researcher");
    await page.goto("/overview");
    await expect(page.getByTestId("overview-question")).toBeVisible({
      timeout: 45_000,
    });
    await expect(
      page.getByTestId("overview-canvas").locator("canvas"),
    ).toHaveCount(1, { timeout: 30_000 });
    await page.waitForTimeout(3000);
    expect(
      pageErrors.filter((m) => /tick|three|WebGL|undefined/i.test(m)),
    ).toEqual([]);
  });
});

// ── After login, the overview ──────────────────────────────────────────────

test.describe("Issue #271 · the persona buttons land on the overview", () => {
  test("J981 signing in as patient1 from the sign-in page lands on /overview", async ({
    page,
  }) => {
    // The Keycloak login form itself, which a forged session never shows.
    await skipIfKeycloakDown({ realKeycloak: true });
    await page.goto("/auth/signin", { waitUntil: "networkidle" });
    await page
      .getByRole("button", { name: /patient1/i })
      .first()
      .click();
    await page.waitForURL(/protocol\/openid-connect\/auth/, {
      timeout: 20_000,
    });
    await page.getByLabel(/username or email/i).fill("patient1");
    await page.locator("#password").fill("patient1");
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/overview(\?|$)/, { timeout: 30_000 });
    await expect(page.getByTestId("overview-question")).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.getByTestId("overview-question")).toContainText(
      "Which parameters put me at risk",
    );
  });
});
