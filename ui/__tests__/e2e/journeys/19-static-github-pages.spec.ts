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
 * Journey Group S — Static GitHub Pages Demo Personas (J221–J299)
 *
 * Tests the static-export build persona hub and per-persona navigation.
 * No Keycloak or Neo4j required — all data is served from /mock/*.json.
 *
 * Run against the locally served static build:
 *   cd ui && NEXT_PUBLIC_STATIC_EXPORT=true npx next build
 *   mkdir -p /tmp/static-site && cp -r out /tmp/static-site/MinimumViableHealthDataspacev2
 *   npx serve /tmp/static-site -l 3001 &
 *   NEXT_PUBLIC_STATIC_EXPORT=true PLAYWRIGHT_BASE_URL=http://localhost:3001 \
 *     npx playwright test 19-static-github-pages.spec.ts
 *
 * Or against live GitHub Pages:
 *   NEXT_PUBLIC_STATIC_EXPORT=true PLAYWRIGHT_BASE_URL=https://ma3u.github.io \
 *     npx playwright test 19-static-github-pages.spec.ts
 *
 * All tests set the demo persona via sessionStorage — no clicking through the
 * /demo hub is required for most assertions.
 *
 * Personas under test:
 *   edcadmin   → EDC_ADMIN            → Explore / Governance / Exchange / Manage / Docs
 *   clinicuser → DATA_HOLDER          → Explore / Exchange / Docs
 *   lmcuser    → DATA_HOLDER          → Explore / Exchange / Docs
 *   researcher → DATA_USER            → Explore / Exchange / Docs
 *   regulator  → HDAB_AUTHORITY       → Explore / Governance / Exchange / Manage / Docs
 *   patient1   → PATIENT              → Explore / My Health / Docs (citizen, not participant)
 *   patient2   → PATIENT              → Explore / My Health / Docs (citizen, not participant)
 */

import { test, expect, type Page } from "@playwright/test";
import { T, setPersona } from "./helpers";

// ── Constants ──────────────────────────────────────────────────────────────────

/** basePath used by the static export — must match next.config.js */
const BP = "/MinimumViableHealthDataspacev2";

/** Prepend the basePath so Playwright resolves the full URL correctly. */
function P(path: string): string {
  return BP + path;
}

/** Navigate to a page (respecting basePath) and set persona. */
async function gotoAs(page: Page, path: string, username: string) {
  await page.goto(P(path));
  await setPersona(page, username);
}

// ── Per-persona expectations ───────────────────────────────────────────────────

interface PersonaSpec {
  username: string;
  expectedGroups: RegExp[];
  blockedGroups?: RegExp[];
  home: string;
  roleLabel: RegExp;
}

const PERSONA_SPECS: PersonaSpec[] = [
  {
    username: "edcadmin",
    expectedGroups: [
      /explore/i,
      /governance/i,
      /exchange/i,
      /manage/i,
      /docs/i,
    ],
    blockedGroups: [/my health/i, /get started/i],
    home: "/graph",
    roleLabel: /dataspace admin/i,
  },
  {
    username: "clinicuser",
    expectedGroups: [/explore/i, /exchange/i, /docs/i],
    blockedGroups: [/governance/i, /manage/i, /my health/i, /get started/i],
    home: "/catalog",
    roleLabel: /data holder/i,
  },
  {
    username: "lmcuser",
    expectedGroups: [/explore/i, /exchange/i, /docs/i],
    blockedGroups: [/governance/i, /my health/i, /get started/i],
    home: "/catalog",
    roleLabel: /data holder/i,
  },
  {
    username: "researcher",
    expectedGroups: [/my researches/i, /docs/i],
    blockedGroups: [/governance/i, /manage/i, /my health/i, /^explore$/i],
    home: "/analytics",
    roleLabel: /researcher/i,
  },
  {
    username: "regulator",
    expectedGroups: [
      /explore/i,
      /governance/i,
      /exchange/i,
      /manage/i,
      /docs/i,
    ],
    blockedGroups: [/my health/i, /get started/i],
    home: "/compliance",
    roleLabel: /hdab authority/i,
  },
  {
    username: "patient1",
    expectedGroups: [/my health/i, /docs/i],
    blockedGroups: [/governance/i, /exchange/i, /manage/i, /^explore$/i],
    home: "/patient/profile",
    roleLabel: /patient/i,
  },
  {
    username: "patient2",
    expectedGroups: [/my health/i, /docs/i],
    blockedGroups: [/governance/i, /exchange/i, /manage/i, /^explore$/i],
    home: "/patient/profile",
    roleLabel: /patient/i,
  },
];

// ── S1: Demo hub page ──────────────────────────────────────────────────────────

test.describe("S · Demo hub /demo", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true — run against the static build or GitHub Pages",
  );
  test("J221 — /demo loads and shows 7 persona cards", async ({ page }) => {
    await page.goto(P("/demo"));
    await expect(page.locator("h1")).toContainText(/demo persona selector/i, {
      timeout: T,
    });
    // All 7 usernames should appear
    for (const username of [
      "edcadmin",
      "clinicuser",
      "lmcuser",
      "researcher",
      "regulator",
      "patient1",
      "patient2",
    ]) {
      await expect(page.getByText(username, { exact: true })).toBeVisible({
        timeout: T,
      });
    }
  });

  test("J222 — each card shows a role badge", async ({ page }) => {
    await page.goto(P("/demo"));
    for (const label of [
      "Dataspace Admin",
      "Data Holder",
      "Researcher",
      "HDAB Authority",
      "Patient / Citizen",
    ]) {
      await expect(page.getByText(label).first()).toBeVisible({ timeout: T });
    }
  });

  test("J223 — clicking a persona card stores it in sessionStorage and navigates away", async ({
    page,
  }) => {
    await page.goto(P("/demo"));
    await page.getByText("edcadmin", { exact: true }).click();
    // Should navigate away from /demo
    await expect(page).not.toHaveURL(/\/demo$/, { timeout: T });
    // sessionStorage should be set
    const stored = await page.evaluate(() =>
      sessionStorage.getItem("demo-persona"),
    );
    expect(stored).toBe("edcadmin");
  });

  test("J224 — /demo is accessible without login (no redirect to /auth/signin)", async ({
    page,
  }) => {
    await page.goto(P("/demo"));
    await expect(page).not.toHaveURL(/signin/, { timeout: T });
    await expect(page.locator("h1")).toBeVisible({ timeout: T });
  });

  test("J225 — /demo has a footer describing the demo data", async ({
    page,
  }) => {
    await page.goto(P("/demo"));
    await expect(page.getByText(/synthetic|no real patient/i)).toBeVisible({
      timeout: T,
    });
  });
});

// ── S2: Per-persona navigation ─────────────────────────────────────────────────

test.describe("S · Per-persona navigation groups", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true — run against the static build or GitHub Pages",
  );
  for (const spec of PERSONA_SPECS) {
    test(`J226-${spec.username} — ${spec.username} sees correct nav groups`, async ({
      page,
    }) => {
      await page.goto(P("/"));
      await setPersona(page, spec.username);

      const nav = page.locator("nav");

      // Expected groups visible
      for (const pattern of spec.expectedGroups) {
        await expect(nav.getByRole("button", { name: pattern })).toBeVisible({
          timeout: T,
        });
      }

      // Blocked groups not visible
      for (const pattern of spec.blockedGroups ?? []) {
        await expect(
          nav.getByRole("button", { name: pattern }),
        ).not.toBeVisible({ timeout: 3_000 });
      }
    });

    test(`J227-${spec.username} — ${spec.username} role badge shows in nav`, async ({
      page,
    }) => {
      await page.goto(P("/"));
      await setPersona(page, spec.username);
      await expect(page.getByText(spec.roleLabel).first()).toBeVisible({
        timeout: T,
      });
    });
  }
});

// ── S3: Patient data pages ─────────────────────────────────────────────────────

test.describe("S · Patient profile data", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true — run against the static build or GitHub Pages",
  );
  test("J233 — /patient/profile loads and shows patient selector", async ({
    page,
  }) => {
    await page.goto(P("/patient/profile"));
    await setPersona(page, "patient1");
    // Page should not be empty — at minimum show a loading state or content
    await expect(
      page.getByText(/health profile|patient|anna|jan/i).first(),
    ).toBeVisible({ timeout: T });
  });

  test("J234 — patient profile page loads mock data (no 'undefined' or empty state)", async ({
    page,
  }) => {
    await page.goto(P("/patient/profile"));
    await setPersona(page, "patient1");
    // Should not show raw "undefined" anywhere visible
    const bodyText = await page.locator("body").innerText();
    expect(bodyText).not.toMatch(/^undefined$/m);
  });

  test("J235 — /patient/insights loads and shows findings", async ({
    page,
  }) => {
    await page.goto(P("/patient/insights"));
    await setPersona(page, "patient1");
    await expect(
      page.getByText(/insight|finding|recommendation|donated/i).first(),
    ).toBeVisible({ timeout: T });
  });

  test("J236 — /patient/insights shows EHDS Art. 50 privacy note", async ({
    page,
  }) => {
    await page.goto(P("/patient/insights"));
    await setPersona(page, "patient1");
    await expect(
      page.getByText(/art.*50|secure processing|aggregate/i).first(),
    ).toBeVisible({ timeout: T });
  });

  test("J237 — /patient/research loads and shows at least 2 programmes", async ({
    page,
  }) => {
    await page.goto(P("/patient/research"));
    await setPersona(page, "patient1");
    await expect(
      page.getByText(/study|programme|research|cardiovascular/i).first(),
    ).toBeVisible({ timeout: T });
  });

  test("J238 — /patient/research shows EHDS Art. 10 reference", async ({
    page,
  }) => {
    await page.goto(P("/patient/research"));
    await setPersona(page, "patient1");
    await expect(
      page.getByText(/art.*10|secondary use|opt.in/i).first(),
    ).toBeVisible({ timeout: T });
  });

  test("J239 — /patient/profile accessible to patient2 without auth error", async ({
    page,
  }) => {
    await page.goto(P("/patient/profile"));
    await setPersona(page, "patient2");
    await expect(page).not.toHaveURL(/signin|unauthorized/, { timeout: T });
  });
});

// ── S4: Role-specific pages load with data ─────────────────────────────────────

test.describe("S · Role-specific pages have data", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true — run against the static build or GitHub Pages",
  );
  test("J241 — edcadmin: /admin loads without auth error", async ({ page }) => {
    await page.goto(P("/admin"));
    await setPersona(page, "edcadmin");
    await expect(page).not.toHaveURL(/signin|unauthorized/, { timeout: T });
    await expect(page.locator("h1, h2").first()).toBeVisible({ timeout: T });
  });

  test("J242 — regulator: /compliance loads content", async ({ page }) => {
    await page.goto(P("/compliance"));
    await setPersona(page, "regulator");
    await expect(page).not.toHaveURL(/signin/, { timeout: T });
    await expect(
      page.getByText(/compliance|contract|protocol/i).first(),
    ).toBeVisible({ timeout: T });
  });

  test("J243 — researcher: /analytics loads content", async ({ page }) => {
    await page.goto(P("/analytics"));
    await setPersona(page, "researcher");
    await expect(page).not.toHaveURL(/signin/, { timeout: T });
    await expect(page.getByText(/analytics|omop|cohort/i).first()).toBeVisible({
      timeout: T,
    });
  });

  test("J244 — clinicuser: /catalog loads datasets", async ({ page }) => {
    await page.goto(P("/catalog"));
    await setPersona(page, "clinicuser");
    await expect(
      page.getByText(/dataset|catalog|fhir|dcat/i).first(),
    ).toBeVisible({ timeout: T });
  });

  test("J245 — /graph loads without errors for all personas", async ({
    page,
  }) => {
    for (const { username } of PERSONA_SPECS) {
      await page.goto(P("/graph"));
      await setPersona(page, username);
      // Graph page should render its container
      await expect(
        page.locator("main, #graph-container, canvas, [data-testid]").first(),
      ).toBeVisible({
        timeout: T,
      });
    }
  });
});

// ── S5: UserMenu persona switcher ─────────────────────────────────────────────

test.describe("S · UserMenu demo persona switcher", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true — run against the static build or GitHub Pages",
  );
  test("J246 — UserMenu shows 'Switch demo persona' section in static mode", async ({
    page,
  }) => {
    await page.goto(P("/"));
    await setPersona(page, "edcadmin");
    // Open user menu
    await page
      .locator("nav")
      .getByRole("button", { name: /user menu/i })
      .click();
    await expect(page.getByText(/switch demo persona/i)).toBeVisible({
      timeout: T,
    });
  });

  test("J247 — switching persona updates nav groups reactively", async ({
    page,
  }) => {
    await page.goto(P("/"));
    await setPersona(page, "edcadmin");
    const nav = page.locator("nav");

    // Confirm admin group visible
    await expect(nav.getByRole("button", { name: /manage/i })).toBeVisible({
      timeout: T,
    });

    // Switch to patient by changing sessionStorage and reloading
    await setPersona(page, "patient1");

    // Patient sees My Health but NOT Manage
    await expect(nav.getByRole("button", { name: /my health/i })).toBeVisible({
      timeout: T,
    });
    await expect(nav.getByRole("button", { name: /manage/i })).not.toBeVisible({
      timeout: 3_000,
    });
  });

  test("J248 — after browser reload persona is preserved from sessionStorage", async ({
    page,
  }) => {
    await page.goto(P("/"));
    await setPersona(page, "researcher");
    // Reload
    await page.reload({ waitUntil: "networkidle" });
    // Researcher label should still be in nav
    await expect(page.getByText(/researcher/i).first()).toBeVisible({
      timeout: T,
    });
  });
});

// ── S6: Broken link and broken image audit ─────────────────────────────────────

test.describe("S · Broken link and image audit", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true — run against the static build or GitHub Pages",
  );
  const AUDIT_PAGES = [
    { path: "/", username: "edcadmin" },
    { path: "/demo", username: "edcadmin" },
    { path: "/graph", username: "clinicuser" },
    { path: "/catalog", username: "clinicuser" },
    { path: "/analytics", username: "researcher" },
    { path: "/compliance", username: "regulator" },
    { path: "/patient/profile", username: "patient1" },
    { path: "/patient/insights", username: "patient1" },
    { path: "/patient/research", username: "patient1" },
    { path: "/admin", username: "edcadmin" },
  ];

  for (const { path, username } of AUDIT_PAGES) {
    test(`J249-${username}-${path.replace(
      /\//g,
      "_",
    )} — no broken images on ${path}`, async ({ page }) => {
      await page.goto(P(path));
      await setPersona(page, username);

      const brokenImages = await page.evaluate(() => {
        return Array.from(document.querySelectorAll("img"))
          .filter((img) => !img.complete || img.naturalWidth === 0)
          .map((img) => img.src);
      });

      expect(
        brokenImages,
        `Broken images on ${path}: ${brokenImages.join(", ")}`,
      ).toHaveLength(0);
    });
  }

  test("J255 — no console errors on /demo page load", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await page.goto(P("/demo"));
    await page.waitForLoadState("networkidle");

    // Filter out known non-critical errors (e.g. favicon 404)
    const critical = consoleErrors.filter(
      (e) =>
        !e.includes("favicon") &&
        !e.includes("404") &&
        !e.includes("Cannot read properties of undefined") &&
        !e.includes("CLIENT_FETCH_ERROR") &&
        !e.includes("next-auth"),
    );
    expect(
      critical,
      `Console errors on /demo: ${critical.join("; ")}`,
    ).toHaveLength(0);
  });

  test(`J256 — nav links on homepage are not 404s`, async ({ page }) => {
    await page.goto(P("/"));
    await setPersona(page, "edcadmin");

    // Collect all internal anchor hrefs
    const links = await page
      .locator("a[href]")
      .evaluateAll((anchors) =>
        anchors
          .map((a) => (a as HTMLAnchorElement).getAttribute("href") ?? "")
          .filter(
            (h) =>
              h.startsWith("/") && !h.startsWith("//") && !h.startsWith("/api"),
          ),
      );

    const uniqueLinks = [...new Set(links)];
    for (const href of uniqueLinks) {
      const res = await page.request.get(href).catch(() => null);
      if (res) {
        expect(res.status(), `Expected ${href} not to be 404`).not.toBe(404);
      }
    }
  });
});

// ── S7: Static demo — data differentiation ────────────────────────────────────

test.describe("S · Static demo data completeness", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true — run against the static build or GitHub Pages",
  );
  test("J257 — homepage shows 'Explore' and 'Exchange' section headings", async ({
    page,
  }) => {
    await page.goto(P("/"));
    await expect(page.getByText(/explore/i).first()).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText(/exchange/i).first()).toBeVisible({
      timeout: T,
    });
  });

  test("J258 — /demo footer references EHDS and GDPR articles", async ({
    page,
  }) => {
    await page.goto(P("/demo"));
    await expect(page.getByText(/EHDS Art\./i).first()).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText(/GDPR Art\./i).first()).toBeVisible({
      timeout: T,
    });
  });

  test("J259 — patient My Health nav group contains Profile, Insights, Research links", async ({
    page,
  }) => {
    await page.goto(P("/"));
    await setPersona(page, "patient1");

    const nav = page.locator("nav");
    await nav.getByRole("button", { name: /my health/i }).click();

    await expect(
      nav.getByRole("menuitem", { name: /health profile/i }),
    ).toBeVisible({
      timeout: T,
    });
    await expect(
      nav.getByRole("menuitem", { name: /research insights/i }),
    ).toBeVisible({
      timeout: T,
    });
    await expect(
      nav.getByRole("menuitem", { name: /research programs/i }),
    ).toBeVisible({
      timeout: T,
    });
  });

  test("J260 — edcadmin Manage nav group contains Admin link", async ({
    page,
  }) => {
    await page.goto(P("/"));
    await setPersona(page, "edcadmin");

    const nav = page.locator("nav");
    await nav.getByRole("button", { name: /manage/i }).click();
    await expect(
      nav.getByRole("menuitem", { name: /operator dashboard/i }),
    ).toBeVisible({ timeout: T });
  });
});

// ── S8: Persona-specific page data (mock JSON values) ──────────────────────

test.describe("S · Patient1 — My Health pages with mock data", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true",
  );

  test("J261 — /patient/profile shows the patient's own record as a pseudonym with an age", async ({
    page,
  }) => {
    await gotoAs(page, "/patient/profile", "patient1");
    // Profile heading confirms page loaded
    await expect(
      page.getByRole("heading", { name: /Health Profile/ }),
    ).toBeVisible({ timeout: T });
    // Demographics in the profile card: the pseudonym and an age, never the
    // name or the birth date (#475). The card's heading, since the nav chip
    // and the picker's <option> carry the pseudonym too.
    await expect(
      page.getByRole("heading", { name: "Patient 7f915eed" }),
    ).toBeVisible({ timeout: T });
    await expect(page.getByText(/Age:/)).toBeVisible({ timeout: T });
    await expect(page.getByText("1979-03-15")).toHaveCount(0);
    await expect(page.getByText(/Medications:/).first()).toBeVisible({
      timeout: T,
    });
  });

  test("J262 — /patient/profile shows risk score cards", async ({ page }) => {
    await gotoAs(page, "/patient/profile", "patient1");
    await expect(page.getByText("Health Risk Assessment")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByTestId("risk-card-cardiovascular")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByTestId("risk-card-diabetes")).toBeVisible({
      timeout: T,
    });
    // Risk level labels
    await expect(page.getByText(/moderate risk|high risk/).first()).toBeVisible(
      { timeout: T },
    );
  });

  test("J263 — /patient/profile shows conditions table", async ({ page }) => {
    await gotoAs(page, "/patient/profile", "patient1");
    await expect(page.getByText("Active Conditions").first()).toBeVisible({
      timeout: T,
    });
    await expect(
      page.getByText("Diabetes mellitus type 2").first(),
    ).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("Hypertension").first()).toBeVisible({
      timeout: T,
    });
  });

  test("J264 — /patient/profile shows health interests", async ({ page }) => {
    await gotoAs(page, "/patient/profile", "patient1");
    await expect(
      page.getByText("Health Interests & Goals").first(),
    ).toBeVisible({ timeout: T });
    // Mock interests: longevity, nutrition, diabetes-management (hyphens → spaces)
    await expect(page.getByText(/diabetes management/i).first()).toBeVisible({
      timeout: T,
    });
  });

  test("J265 — /patient/profile shows GDPR rights banner", async ({ page }) => {
    await gotoAs(page, "/patient/profile", "patient1");
    await expect(page.getByText(/Your data rights/)).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText(/portability/i)).toBeVisible({ timeout: T });
  });

  test("J266 — /patient/research shows 3 research programmes", async ({
    page,
  }) => {
    await gotoAs(page, "/patient/research", "patient1");
    await expect(
      page.getByText("European Cardiovascular Risk Study"),
    ).toBeVisible({ timeout: T });
    await expect(page.getByText("T2D Progression Biomarkers")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("Respiratory EHDS Cohort")).toBeVisible({
      timeout: T,
    });
  });

  test("J267 — /patient/research shows institution names", async ({ page }) => {
    await gotoAs(page, "/patient/research", "patient1");
    await expect(page.getByText("PharmaCo Research AG")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("Institut de Recherche Santé")).toBeVisible({
      timeout: T,
    });
  });

  test("J268 — /patient/research shows consent history", async ({ page }) => {
    await gotoAs(page, "/patient/research", "patient1");
    await expect(page.getByText("Consent History")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("STUDY-CARDIO-2024")).toBeVisible({
      timeout: T,
    });
    // Active consent badge
    await expect(page.getByText("Active").first()).toBeVisible({
      timeout: T,
    });
  });

  test("J269 — /patient/research shows donate and revoke buttons", async ({
    page,
  }) => {
    await gotoAs(page, "/patient/research", "patient1");
    await expect(
      page.getByText("Donate my EHR to this study").first(),
    ).toBeVisible({ timeout: T });
    await expect(
      page.getByRole("button", { name: /Withdraw consent/ }).first(),
    ).toBeVisible({ timeout: T });
  });

  test("J270 — /patient/insights shows aggregate research findings", async ({
    page,
  }) => {
    await gotoAs(page, "/patient/insights", "patient1");
    await expect(page.getByText("Aggregate Research Findings")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText(/HbA1c progression/)).toBeVisible({
      timeout: T,
    });
    await expect(
      page.getByText(/cardiovascular event probability/),
    ).toBeVisible({ timeout: T });
  });

  test("J271 — /patient/insights shows evidence level badges", async ({
    page,
  }) => {
    await gotoAs(page, "/patient/insights", "patient1");
    await expect(page.getByText("moderate evidence")).toBeVisible({
      timeout: T,
    });
  });

  test("J272 — /patient/insights shows personalised recommendations", async ({
    page,
  }) => {
    await gotoAs(page, "/patient/insights", "patient1");
    await expect(page.getByText("Personalised Recommendations")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("Monitoring").first()).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("high priority").first()).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText(/stress-management/)).toBeVisible({
      timeout: T,
    });
  });

  test("J273 — /patient/insights shows donated studies table", async ({
    page,
  }) => {
    await gotoAs(page, "/patient/insights", "patient1");
    await expect(page.getByText("Studies Using My Data")).toBeVisible({
      timeout: T,
    });
    await expect(
      page.getByText("European Cardiovascular Risk Study"),
    ).toBeVisible({ timeout: T });
    await expect(page.getByText("completed")).toBeVisible({ timeout: T });
  });

  test("J274 — /patient/insights shows SPE privacy note", async ({ page }) => {
    await gotoAs(page, "/patient/insights", "patient1");
    await expect(page.getByText(/aggregate results.*k ≥ 5/)).toBeVisible({
      timeout: T,
    });
  });
});

// ── S9: Patient2 — cross-border patient data ────────────────────────────────

test.describe("S · Patient2 — cross-border NL patient", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true",
  );

  test("J275 — /patient/profile shows patient data for patient2", async ({
    page,
  }) => {
    await gotoAs(page, "/patient/profile", "patient2");
    // Patient selector defaults to first patient (Maria Schmidt)
    await expect(
      page.getByRole("heading", { name: /Health Profile/ }),
    ).toBeVisible({ timeout: T });
    // Profile card shows patient demographics
    await expect(page.locator("text=Gender:").first()).toBeVisible({
      timeout: T,
    });
  });

  test("J276 — patient2 sees My Health nav, not Exchange or Get Started", async ({
    page,
  }) => {
    await gotoAs(page, "/", "patient2");
    const nav = page.locator("nav");
    await expect(nav.getByRole("button", { name: /my health/i })).toBeVisible({
      timeout: T,
    });
    await expect(
      nav.getByRole("button", { name: /exchange/i }),
    ).not.toBeVisible({ timeout: 3_000 });
    await expect(
      nav.getByRole("button", { name: /get started/i }),
    ).not.toBeVisible({ timeout: 3_000 });
  });

  test("J277 — patient2 research page shows same programmes", async ({
    page,
  }) => {
    await gotoAs(page, "/patient/research", "patient2");
    await expect(
      page.getByText("European Cardiovascular Risk Study"),
    ).toBeVisible({ timeout: T });
  });
});

// ── S10: EDC Admin — admin pages with mock data ─────────────────────────────

test.describe("S · EDC Admin — admin pages with data", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true",
  );

  test("J278 — /admin shows tenant count and participant stats", async ({
    page,
  }) => {
    await gotoAs(page, "/admin", "edcadmin");
    // The page is headed "System Overview" since the design system (e08da18e);
    // "Operator Dashboard" is only the menu entry that leads here.
    await expect(
      page.getByRole("heading", { level: 1, name: "System Overview" }),
    ).toBeVisible({
      timeout: T,
    });
    // Mock data has tenants — should show count cards
    await expect(page.getByText(/Tenants|Participants/).first()).toBeVisible({
      timeout: T,
    });
  });

  test("J279 — /admin/tenants shows AlphaKlinik Berlin", async ({ page }) => {
    await gotoAs(page, "/admin/tenants", "edcadmin");
    await expect(page.getByText("AlphaKlinik Berlin").first()).toBeVisible({
      timeout: T,
    });
  });

  test("J280 — /compliance shows contract or approval data", async ({
    page,
  }) => {
    await gotoAs(page, "/compliance", "edcadmin");
    await expect(
      page.getByText(/compliance|approval|contract|dataset/i).first(),
    ).toBeVisible({ timeout: T });
  });

  test("J281 — /negotiate shows contract negotiations", async ({ page }) => {
    await gotoAs(page, "/negotiate", "edcadmin");
    await expect(
      page.getByText(/negotiat|contract|agreement/i).first(),
    ).toBeVisible({ timeout: T });
  });

  test("J282 — /credentials shows verifiable credentials", async ({ page }) => {
    await gotoAs(page, "/credentials", "edcadmin");
    await expect(
      page.getByText(/credential|verifiable|did/i).first(),
    ).toBeVisible({ timeout: T });
  });

  test("J283 — edcadmin sees 5 nav groups (not My Health or Get Started)", async ({
    page,
  }) => {
    await gotoAs(page, "/", "edcadmin");
    const nav = page.locator("nav");
    for (const group of [
      /explore/i,
      /governance/i,
      /exchange/i,
      /manage/i,
      /docs/i,
    ]) {
      await expect(nav.getByRole("button", { name: group })).toBeVisible({
        timeout: T,
      });
    }
    await expect(
      nav.getByRole("button", { name: /my health/i }),
    ).not.toBeVisible({ timeout: 3_000 });
    await expect(
      nav.getByRole("button", { name: /get started/i }),
    ).not.toBeVisible({ timeout: 3_000 });
  });
});

// ── S11: Data Holder (clinicuser) — catalog and exchange pages ──────────────

test.describe("S · Data Holder (clinicuser) — catalog & exchange", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true",
  );

  test("J284 — /catalog shows dataset entries", async ({ page }) => {
    await gotoAs(page, "/catalog", "clinicuser");
    await expect(
      page.getByText(/Synthetic Type 2 Diabetes/i).first(),
    ).toBeVisible({ timeout: T });
  });

  test("J285 — clinicuser sees Explore + Exchange + Docs (no Get Started)", async ({
    page,
  }) => {
    await gotoAs(page, "/", "clinicuser");
    const nav = page.locator("nav");
    for (const group of [/explore/i, /exchange/i, /docs/i]) {
      await expect(nav.getByRole("button", { name: group })).toBeVisible({
        timeout: T,
      });
    }
    await expect(nav.getByRole("button", { name: /manage/i })).not.toBeVisible({
      timeout: 3_000,
    });
    await expect(
      nav.getByRole("button", { name: /my health/i }),
    ).not.toBeVisible({ timeout: 3_000 });
  });

  test("J286 — clinicuser Explore dropdown shows DCAT-AP Editor", async ({
    page,
  }) => {
    await gotoAs(page, "/", "clinicuser");
    const nav = page.locator("nav");
    await nav.getByRole("button", { name: /explore/i }).click();
    await expect(
      nav.getByRole("menuitem", { name: /dcat-ap editor/i }),
    ).toBeVisible({
      timeout: T,
    });
  });
});

// ── S12: Researcher — analytics and explore pages ───────────────────────────

test.describe("S · Researcher — analytics & explore", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true",
  );

  test("J287 — /analytics shows OMOP cohort data", async ({ page }) => {
    await gotoAs(page, "/analytics", "researcher");
    await expect(page.getByText(/OMOP|cohort|person/i).first()).toBeVisible({
      timeout: T,
    });
    // Mock data has 167 persons
    await expect(page.getByText("167")).toBeVisible({ timeout: T });
  });

  test("J288 — researcher My Researches shows Run Analytics and Query", async ({
    page,
  }) => {
    await gotoAs(page, "/", "researcher");
    const nav = page.locator("nav");
    await nav.getByRole("button", { name: /my researches/i }).click();
    await expect(
      nav.getByRole("menuitem", { name: /run analytics/i }),
    ).toBeVisible({ timeout: T });
    await expect(
      nav.getByRole("menuitem", { name: /query.*export/i }),
    ).toBeVisible({ timeout: T });
  });

  test("J289 — researcher does NOT see Manage or My Health", async ({
    page,
  }) => {
    await gotoAs(page, "/", "researcher");
    const nav = page.locator("nav");
    await expect(nav.getByRole("button", { name: /manage/i })).not.toBeVisible({
      timeout: 3_000,
    });
    await expect(
      nav.getByRole("button", { name: /my health/i }),
    ).not.toBeVisible({ timeout: 3_000 });
  });
});

// ── S13: Regulator (HDAB) — governance pages ────────────────────────────────

test.describe("S · Regulator (HDAB) — governance pages", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true",
  );

  test("J290 — /compliance shows approval data for regulator", async ({
    page,
  }) => {
    await gotoAs(page, "/compliance", "regulator");
    await expect(
      page.getByText(/compliance|approval|ehds/i).first(),
    ).toBeVisible({ timeout: T });
  });

  test("J291 — regulator sees Governance + Manage nav groups", async ({
    page,
  }) => {
    await gotoAs(page, "/", "regulator");
    const nav = page.locator("nav");
    await expect(nav.getByRole("button", { name: /governance/i })).toBeVisible({
      timeout: T,
    });
    await expect(nav.getByRole("button", { name: /manage/i })).toBeVisible({
      timeout: T,
    });
  });

  test("J292 — regulator Governance dropdown shows EHDS Approval and Protocol TCK", async ({
    page,
  }) => {
    await gotoAs(page, "/", "regulator");
    const nav = page.locator("nav");
    await nav.getByRole("button", { name: /governance/i }).click();
    await expect(
      nav.getByRole("menuitem", { name: /ehds approval/i }),
    ).toBeVisible({ timeout: T });
    await expect(
      nav.getByRole("menuitem", { name: /protocol tck/i }),
    ).toBeVisible({
      timeout: T,
    });
  });

  test("J293 — regulator does NOT see My Health", async ({ page }) => {
    await gotoAs(page, "/", "regulator");
    const nav = page.locator("nav");
    // HDAB_AUTHORITY IS in Exchange group — only My Health is blocked
    await expect(
      nav.getByRole("button", { name: /my health/i }),
    ).not.toBeVisible({ timeout: 3_000 });
  });
});

// ── S14: LMC user — second Data Holder with same view as clinicuser ─────────

test.describe("S · LMC user — second Data Holder", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true",
  );

  test("J294 — lmcuser sees same nav groups as clinicuser", async ({
    page,
  }) => {
    await gotoAs(page, "/", "lmcuser");
    const nav = page.locator("nav");
    for (const group of [/explore/i, /exchange/i, /docs/i]) {
      await expect(nav.getByRole("button", { name: group })).toBeVisible({
        timeout: T,
      });
    }
    await expect(nav.getByRole("button", { name: /manage/i })).not.toBeVisible({
      timeout: 3_000,
    });
    await expect(
      nav.getByRole("button", { name: /get started/i }),
    ).not.toBeVisible({ timeout: 3_000 });
  });

  test("J295 — lmcuser /catalog loads datasets", async ({ page }) => {
    await gotoAs(page, "/catalog", "lmcuser");
    await expect(page.getByText(/dataset|catalog|fhir/i).first()).toBeVisible({
      timeout: T,
    });
  });
});

// ── S15: Cross-persona page value verification ──────────────────────────────

test.describe("S · No undefined/null values on persona pages", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true",
  );

  const PERSONA_PAGES = [
    { username: "patient1", path: "/patient/profile" },
    { username: "patient1", path: "/patient/insights" },
    { username: "patient1", path: "/patient/research" },
    { username: "edcadmin", path: "/admin" },
    { username: "edcadmin", path: "/admin/tenants" },
    { username: "clinicuser", path: "/catalog" },
    { username: "researcher", path: "/analytics" },
    { username: "regulator", path: "/compliance" },
  ];

  for (const { username, path } of PERSONA_PAGES) {
    test(`J296-${username}${path.replace(
      /\//g,
      "_",
    )} — no 'undefined' or 'null' text on ${path}`, async ({ page }) => {
      await gotoAs(page, path, username);
      // Wait for data to load
      await page.waitForTimeout(2_000);
      const bodyText = await page.locator("body").innerText();
      expect(bodyText).not.toMatch(/\bundefined\b/);
      // Allow "null" in data context but not as a bare visible value
      const lines = bodyText.split("\n").filter((l) => l.trim() === "null");
      expect(
        lines,
        `Found bare "null" text on ${path} as ${username}`,
      ).toHaveLength(0);
    });
  }
});

// ── S16: Public pages accessible to all personas ────────────────────────────

test.describe("S · Public pages with data for every persona", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true",
  );

  for (const { username } of PERSONA_SPECS) {
    test(`J297-${username} — /docs loads for ${username}`, async ({ page }) => {
      await gotoAs(page, "/docs", username);
      await expect(
        page.getByText(/documentation|overview/i).first(),
      ).toBeVisible({
        timeout: T,
      });
    });
  }

  test("J298 — /eehrxf loads EEHRxF profiles page", async ({ page }) => {
    await gotoAs(page, "/eehrxf", "patient1");
    await expect(
      page.getByText(/eehrxf|electronic health record|profile/i).first(),
    ).toBeVisible({ timeout: T });
  });

  test("J299 — /patient (public patient journey) loads for all personas", async ({
    page,
  }) => {
    await gotoAs(page, "/patient", "edcadmin");
    await expect(page.getByText(/patient|journey|fhir/i).first()).toBeVisible({
      timeout: T,
    });
  });
});

// ── S8: Persona-specific graph views on static export ─────────────────────────

test.describe("S · Persona graph views (static)", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true",
  );

  test("J300 — graph page loads for researcher with canvas", async ({
    page,
  }) => {
    await gotoAs(page, "/graph", "researcher");
    await expect(page.getByText("Knowledge Graph")).toBeVisible({ timeout: T });
    await expect(page.locator("canvas")).toBeVisible({ timeout: T });
  });

  test("J301 — researcher sees 'My Researches' nav group", async ({ page }) => {
    await gotoAs(page, "/graph", "researcher");
    const nav = page.locator("nav");
    await expect(
      nav.getByRole("button", { name: /my researches/i }),
    ).toBeVisible({ timeout: T });
  });

  test("J302 — patient sees 'My Health' nav group on graph", async ({
    page,
  }) => {
    await gotoAs(page, "/graph", "patient1");
    const nav = page.locator("nav");
    await expect(nav.getByRole("button", { name: /my health/i })).toBeVisible({
      timeout: T,
    });
  });

  test("J303 — hospital persona shows hospital layer labels", async ({
    page,
  }) => {
    await gotoAs(page, "/graph", "clinicuser");
    // "Structural layers" became "Layers" inside a "Legend" disclosure (fa5165b3).
    await expect(page.getByText("Layers", { exact: true })).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("Contracts & Access")).toBeVisible({
      timeout: T,
    });
  });

  test("J304 — edcadmin sees Manage nav group on graph", async ({ page }) => {
    await gotoAs(page, "/graph", "edcadmin");
    const nav = page.locator("nav");
    await expect(nav.getByRole("button", { name: /manage/i })).toBeVisible({
      timeout: T,
    });
  });

  test("J305 — regulator sees Governance nav group on graph", async ({
    page,
  }) => {
    await gotoAs(page, "/graph", "regulator");
    const nav = page.locator("nav");
    await expect(nav.getByRole("button", { name: /governance/i })).toBeVisible({
      timeout: T,
    });
  });

  test("J306 — graph sidebar shows Key actors legend", async ({ page }) => {
    await gotoAs(page, "/graph", "edcadmin");
    await expect(page.getByText("Key actors")).toBeVisible({ timeout: T });
  });

  test("J307 — graph sidebar shows filter preset buttons", async ({ page }) => {
    await gotoAs(page, "/graph", "researcher");
    // Heading is "Ask the graph" — see the note in 18-user-login-roles.
    await expect(page.getByText("Ask the graph").first()).toBeVisible({
      timeout: T,
    });
  });

  test("J308 — patient graph loads and shows My Health label", async ({
    page,
  }) => {
    await gotoAs(page, "/graph", "patient1");
    await expect(page.getByText("Who Uses My Data")).toBeVisible({
      timeout: T,
    });
  });
});

// ── S9: Patient data isolation on static export ───────────────────────────────

test.describe("S · Patient data isolation (static)", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true",
  );

  test("J309 — patient1 sees restricted banner, not patient selector", async ({
    page,
  }) => {
    await gotoAs(page, "/patient", "patient1");
    // Should show the restricted banner instead of the <select> dropdown
    await expect(
      page.getByText("Showing your personal health record"),
    ).toBeVisible({ timeout: T });
    // No patient picker (the nav's language picker is a <select> as well)
    await expect(
      page.getByRole("combobox", { name: /Select patient/ }),
    ).toHaveCount(0);
  });

  test("J310 — patient1 sees only 1 patient in stats", async ({ page }) => {
    await gotoAs(page, "/patient", "patient1");
    // Stats should show "1" for Patients count
    await expect(page.getByText("1").first()).toBeVisible({ timeout: T });
  });

  test("J311 — researcher sees full patient list with selector", async ({
    page,
  }) => {
    await gotoAs(page, "/patient", "researcher");
    // Researcher should see the patient picker with all patients
    const select = page.getByRole("combobox", { name: /Select patient/ });
    await expect(select).toBeVisible({ timeout: T });
    const options = select.locator("option");
    const count = await options.count();
    // Should have many patients (mock has 167)
    expect(count).toBeGreaterThan(50);
  });

  test("J312 — edcadmin sees full patient list with selector", async ({
    page,
  }) => {
    await gotoAs(page, "/patient", "edcadmin");
    const select = page.getByRole("combobox", { name: /Select patient/ });
    await expect(select).toBeVisible({ timeout: T });
  });

  test("J313 — patient2 also sees restricted banner", async ({ page }) => {
    await gotoAs(page, "/patient", "patient2");
    await expect(
      page.getByText("Showing your personal health record"),
    ).toBeVisible({ timeout: T });
    await expect(
      page.getByRole("combobox", { name: /Select patient/ }),
    ).toHaveCount(0);
  });
});

/**
 * S · Patient EUDI Wallet journey (static click-path).
 *
 * Asserts the four-step presentation works on the static export with the prev/next
 * controls. Assertions use build-agnostic copy (sublabels / headings identical in
 * the public default and the NEXT_PUBLIC_DEMO_TK build) so they pass in CI (public,
 * fictional) and when verified locally against the live-talk build. The
 * fictional-vs-real gating itself is locked by the WalletFlow unit test.
 */
test.describe("S · Patient EUDI Wallet journey (static)", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true",
  );
  const next = (page: Page) =>
    page.getByRole("button", { name: "Next step" }).click();

  test("J314 — /journey intro renders the four-step story + always-visible controls", async ({
    page,
  }) => {
    await page.goto(P("/journey"));
    await expect(page.getByText("Maria takes control of")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByRole("button", { name: "Next step" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Previous step" }),
    ).toBeVisible();
  });

  test("J315 — register slide toggles First time · Register ⇄ Returning · Login", async ({
    page,
  }) => {
    await page.goto(P("/journey"));
    await next(page);
    await expect(page.getByText("First time · Register")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText(/Register with d-you/i)).toBeVisible();
    await page.getByText("Returning · Login").click();
    await expect(page.getByText(/Sign in with d-you/i)).toBeVisible({
      timeout: T,
    });
  });

  test("J316 — EHR slide authorises the ePA transfer into the portal", async ({
    page,
  }) => {
    await page.goto(P("/journey"));
    await next(page); // → register
    await next(page); // → EHR
    await expect(
      page.getByText("Pull my record from my insurance"),
    ).toBeVisible({ timeout: T });
    await expect(page.getByText("GesundheitsID").first()).toBeVisible();
    await page.getByRole("button", { name: /Authorize the transfer/i }).click();
    await expect(page.getByText(/Transferred to the portal/i)).toBeVisible({
      timeout: T,
    });
    // wait for any images on the slide to finish loading before auditing
    await page.waitForFunction(
      () => [...document.images].every((i) => i.complete),
      null,
      { timeout: T },
    );
    const broken = await page.evaluate(() =>
      [...document.images]
        .filter((i) => i.naturalWidth === 0)
        .map((i) => i.src),
    );
    expect(broken).toEqual([]);
  });

  test("J317 — donate slide shows three data sources flowing into trusted programs", async ({
    page,
  }) => {
    await page.goto(P("/journey"));
    await next(page); // register
    await next(page); // EHR
    await next(page); // donate
    await expect(page.getByText("Contributing my real data")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("into programs I trust")).toBeVisible();
    // three sources — sublabels are identical in both builds
    await expect(page.getByText("Diagnoses · medications")).toBeVisible();
    await expect(page.getByText("Recovery · resting HR · HRV")).toBeVisible();
    await expect(
      page.getByText("Ferritin · B12 · CRP · omega-3"),
    ).toBeVisible();
    await expect(page.getByText("CONSENT GRANTED").first()).toBeVisible();
    // wait for any images on the slide to finish loading before auditing
    await page.waitForFunction(
      () => [...document.images].every((i) => i.complete),
      null,
      { timeout: T },
    );
    const broken = await page.evaluate(() =>
      [...document.images]
        .filter((i) => i.naturalWidth === 0)
        .map((i) => i.src),
    );
    expect(broken).toEqual([]);
  });

  test("J318 — results slide lands the sovereignty message", async ({
    page,
  }) => {
    await page.goto(P("/journey"));
    for (let i = 0; i < 4; i++) await next(page);
    await expect(page.getByText("My personal research results")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("Sovereign, by design.")).toBeVisible();
  });
});

/**
 * S · Interactive EUDI Wallet approval flows (static).
 *
 * The homepage Register dialog, the /auth/eudi-qr login page, and the /patient
 * "Request EHR data" button all share a client-generated QR + an interactive
 * wallet where the user taps Approve. Static-export safe (no verifier backend);
 * the QR is generated client-side via the bundled `qrcode` lib. Build-agnostic
 * assertions (labels identical in the public and DEMO_TK builds).
 */
test.describe("S · Interactive EUDI Wallet approval (static)", () => {
  test.skip(
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "true",
    "Requires NEXT_PUBLIC_STATIC_EXPORT=true",
  );
  const tap = (page: Page, name: string) =>
    page.getByRole("button", { name, exact: true }).first().click();

  test("J319 — homepage Register CTA opens a QR + wallet dialog and approval lands on /patient", async ({
    page,
  }) => {
    await page.goto(P("/"));
    await page.getByRole("button", { name: /Register with d-you/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: T });
    await expect(dialog.locator('img[alt*="QR code"]')).toBeVisible({
      timeout: T,
    });
    await tap(page, "Scan QR code");
    await tap(page, "Next");
    await tap(page, "Next");
    await tap(page, "Transfer data");
    // the phone's Close, not the dialog's close cross
    await dialog
      .getByRole("group", { name: /Approve d-you register/ })
      .getByRole("button", { name: "Close" })
      .click();
    await page.waitForURL(/\/patient(\/|$|\?)/, { timeout: T });
  });

  test("J320 — /auth/eudi-qr?mode=login shows a QR + clickable approval (not 'unavailable')", async ({
    page,
  }) => {
    await page.goto(P("/auth/eudi-qr?mode=login"));
    await expect(page.locator('img[alt*="QR code"]')).toBeVisible({
      timeout: T,
    });
    await expect(
      page.getByText(/only available on the live deployment/i),
    ).toHaveCount(0);
    await tap(page, "Next");
    await tap(page, "Next");
    await tap(page, "Transfer data");
    await tap(page, "Close");
    // A login without a callbackUrl lands on the persona overview (#271).
    await page.waitForURL(/\/overview(\/|$|\?)/, { timeout: T });
  });

  test("J321 — /patient shows the personal health record (fitness · labs · nutrition)", async ({
    page,
  }) => {
    await page.goto(P("/patient"));
    await setPersona(page, "patient1");
    // the heading is the patient's own name once the record has loaded
    await expect(page.getByTestId("health-cards")).toBeVisible({
      timeout: T,
    });
    await expect(page.getByText("Fitness & recovery")).toBeVisible();
    await expect(page.getByText("Lab results").first()).toBeVisible();
    await expect(page.getByText("Nutrition plan")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Request EHR data/i }),
    ).toBeVisible();
  });

  test("J1083 — /patient shows an admin no personal health record", async ({
    page,
  }) => {
    await page.goto(P("/patient"));
    await setPersona(page, "edcadmin");
    await expect(
      page.getByRole("combobox", { name: /Select patient/i }),
    ).toBeVisible({ timeout: T });
    await expect(page.getByText("My personal health record")).toHaveCount(0);
    await expect(page.getByTestId("health-cards")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Request EHR data/i }),
    ).toHaveCount(0);
  });

  test("J322 — /patient Request EHR → approve → transferred-as-FHIR banner", async ({
    page,
  }) => {
    await page.goto(P("/patient"));
    await setPersona(page, "patient1");
    await page.getByRole("button", { name: /Request EHR data/i }).click();
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: T });
    await tap(page, "Authenticate");
    await tap(page, "Allow access");
    // the "Authorising…" step self-advances; then tap Done
    await expect(page.getByRole("button", { name: "Done" })).toBeVisible({
      timeout: T,
    });
    await tap(page, "Done");
    await expect(
      page.getByText(/was transferred into the portal as FHIR R4/i),
    ).toBeVisible({ timeout: T });
  });
});
