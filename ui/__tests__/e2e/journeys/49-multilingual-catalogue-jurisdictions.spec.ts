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
 * Issue #782, phase 1: dataset descriptions in more than one language and
 * the national implementation profiles (J1006 to J1024).
 *
 * The catalogue shows a dataset's title and description in the language a
 * visitor picks in the menu bar and falls back to English, marked as such; the HealthDCAT-AP
 * description tags each value with its language. /jurisdictions shows how DE,
 * AT, BE, FR, NL and ES implement secondary use, and which of the hub's
 * fictional access bodies acts under which.
 *
 *   PLAYWRIGHT_BASE_URL=http://localhost:3003 \
 *     npx playwright test __tests__/e2e/journeys/49-multilingual-catalogue-jurisdictions.spec.ts
 */
import { test, expect, type Page } from "@playwright/test";
import { apiGet, loginAs, skipIfKeycloakDown } from "./helpers";
import { checkLanguages } from "./i18n-helpers";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      sessionStorage.setItem("demo-password-banner-dismissed", "true");
    } catch {
      /* ignore */
    }
  });
});

test.describe("Issue #782 · multilingual catalogue, national profiles", () => {
  test("J1006 the language picker in the menu switches the catalogue to German and back", async ({
    page,
  }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
    await page.goto("/catalog");
    await expect(page.locator("h3 [lang]").first()).toBeVisible({
      timeout: 20_000,
    });

    await languagePicker(page).selectOption("de");
    // At least one card title is now in German, and says so to a reader.
    await expect(page.locator('h3 [lang="de"]').first()).toBeVisible();

    // The choice is kept for the next visit.
    await page.reload();
    await expect(languagePicker(page)).toHaveValue("de", { timeout: 20_000 });

    await languagePicker(page).selectOption("en");
    await expect(page.locator('h3 [lang="de"]')).toHaveCount(0);
  });

  test("J1007 /api/catalog hands over the German titles", async ({ page }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
    // apiGet throws on any status but 2xx.
    const rows = (await apiGet(page, "/api/catalog")) as {
      id: string;
      title: string;
      translations?: { de?: { title?: string } };
    }[];
    const german = rows.filter((r) => r.translations?.de?.title);
    expect(german.length).toBeGreaterThan(0);
    for (const r of rows) expect(typeof r.title).toBe("string");
  });

  test("J1008 the HealthDCAT-AP description tags its title with English and German", async ({
    page,
  }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
    const doc = (await apiGet(
      page,
      "/api/catalog/jsonld?id=dataset:omop-cdm-v54-analytics",
    )) as Record<string, unknown>;
    const title = doc["dct:title"];
    const values = (Array.isArray(title) ? title : [title]) as {
      "@language"?: string;
    }[];
    expect(values.map((v) => v["@language"])).toEqual(
      expect.arrayContaining(["en", "de"]),
    );
  });

  test("J1009 /jurisdictions needs a session and then shows six member states", async ({
    page,
  }) => {
    await page.goto("/jurisdictions");
    await expect(page).toHaveURL(/signin/);
    await skipIfKeycloakDown();
    await loginAs(page, "regulator", "regulator");
    await page.goto("/jurisdictions");
    await expect(
      page.getByRole("heading", {
        name: "National implementation of the EHDS",
      }),
    ).toBeVisible({ timeout: 15_000 });
    for (const code of ["DE", "AT", "BE", "FR", "NL", "ES"]) {
      await expect(page.getByTestId(`jurisdiction-${code}`)).toBeVisible();
    }
    await expect(page.getByTestId("jurisdiction-DE")).toContainText(
      "MedReg DE",
    );
    await expect(page.getByTestId("jurisdiction-ES")).toContainText(
      "MedReg ES",
    );
    await expect(page.getByTestId("jurisdiction-FR")).toContainText(
      "Institut de Recherche Santé",
    );
  });

  test("J1010 the information page links each access body to its national rules", async ({
    page,
  }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "regulator", "regulator");
    await page.goto("/information");
    const link = page
      .getByTestId("info-e")
      .getByRole("link", { name: "national rules" })
      .first();
    await expect(link).toBeVisible({ timeout: 15_000 });
    await link.click();
    await expect(page).toHaveURL(/\/jurisdictions#[a-z]{2}$/);
  });

  test("J1011 the catalogue journey in every language it offers", async ({
    page,
  }, testInfo) => {
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
    await page.goto("/catalog");
    const picker = languagePicker(page);
    await expect(page.locator("h3 [lang]").first()).toBeVisible({
      timeout: 20_000,
    });
    const names = (await picker.locator("option").allTextContents()).map((n) =>
      n.trim(),
    );
    // English plus at least German; French and Dutch where datasets have them.
    expect(names[0]).toBe("English");
    expect(names).toContain("Deutsch");

    const CODES: Record<string, string> = {
      English: "en",
      Deutsch: "de",
      Français: "fr",
      Nederlands: "nl",
      Español: "es",
    };
    for (const name of names) {
      const lang = CODES[name];
      await picker.selectOption(lang);
      await expect(picker).toHaveValue(lang);
      const titles = page.locator("h3 [lang]");
      await expect(titles.first()).toBeVisible();
      const langs = await titles.evaluateAll((els) =>
        els.map((e) => e.getAttribute("lang")),
      );
      // Every title is in the chosen language or, marked, in English.
      expect(
        langs.every((l) => l === lang || l === "en"),
        name,
      ).toBe(true);
      if (lang === "en") {
        await expect(page.getByTestId("english-fallback")).toHaveCount(0);
      } else {
        expect(langs, `${name}: a title in ${lang}`).toContain(lang);
        const fallbacks = langs.filter((l) => l === "en").length;
        await expect(page.getByTestId("english-fallback")).toHaveCount(
          await countMarks(page, name, fallbacks),
        );
      }
      // The detail of the first dataset carries the same language.
      await page.getByTestId("dataset-details").first().click();
      await expect(page.locator(".fixed [lang]").first()).toHaveAttribute(
        "lang",
        new RegExp(`^(${lang}|en)$`),
      );
      await page.keyboard.press("Escape");
      await page.mouse.click(5, 5);
      await page.screenshot({
        path: testInfo.outputPath(`catalog-${lang}.png`),
        fullPage: false,
      });
    }
  });

  test("J1012 the national profiles of every country, from the catalogue", async ({
    page,
  }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
    await page.goto("/catalog");
    await page.getByRole("link", { name: /National EHDS rules/ }).click();
    await expect(page).toHaveURL(/\/jurisdictions$/);
    for (const code of ["DE", "AT", "BE", "FR", "NL", "ES"]) {
      await page
        .getByRole("navigation", { name: "Countries" })
        .getByRole("link", { name: new RegExp(`^${code} ·`) })
        .click();
      await expect(page).toHaveURL(new RegExp(`#${code.toLowerCase()}$`));
      const profile = page.getByTestId(`jurisdiction-${code}`);
      await expect(profile).toBeInViewport();
      // The national law is linked to its official source.
      await expect(
        profile.getByRole("link").filter({ hasText: /\S/ }).first(),
      ).toHaveAttribute("href", /^https:\/\//);
    }
  });
});

test.describe("Issue #782 · the browser's language", () => {
  test.use({ locale: "de-DE" });

  test("J1013 a German browser sees German descriptions; ?lang=en and a stored choice win", async ({
    page,
  }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");

    await page.goto("/catalog");
    await expect(languagePicker(page)).toHaveValue("de", { timeout: 20_000 });
    await expect(page.locator('h3 [lang="de"]').first()).toBeVisible();

    // A shared English link stays English.
    await page.goto("/catalog?lang=en");
    await expect(languagePicker(page)).toHaveValue("en", { timeout: 20_000 });
    await expect(page.locator('h3 [lang="de"]')).toHaveCount(0);

    // So does a visitor who chose English once.
    await languagePicker(page).selectOption("en");
    await page.goto("/catalog");
    await expect(languagePicker(page)).toHaveValue("en", { timeout: 20_000 });
  });
});

test.describe("Issue #782 · the interface follows the picker", () => {
  test("J1014 menu, sign-in page and catalogue switch to German, French, Dutch and Spanish", async ({
    page,
  }) => {
    // Signed out: the sign-in page and the menu bar.
    await page.goto("/auth/signin");
    const picker = languagePicker(page);
    const cases: [string, string, string, string][] = [
      ["de", "Mit Keycloak anmelden", "Entdecken", "Sprache"],
      ["fr", "Se connecter avec Keycloak", "Explorer", "Langue"],
      ["nl", "Inloggen met Keycloak", "Verkennen", "Taal"],
      ["es", "Iniciar sesión con Keycloak", "Explorar", "Idioma"],
    ];
    for (const [lang, signIn, explore, language] of cases) {
      await picker.selectOption(lang);
      await expect(page.getByRole("button", { name: signIn })).toBeVisible();
      await expect(
        page.getByRole("navigation", { name: MAIN_NAV }),
      ).toContainText(explore);
      await expect(page.getByRole("combobox", { name: language })).toHaveValue(
        lang,
      );
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
    }
    await picker.selectOption("en");
    await expect(
      page.getByRole("button", { name: "Sign in with Keycloak" }),
    ).toBeVisible();

    // Signed in: the catalogue's own texts follow too.
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
    await page.goto("/catalog");
    await languagePicker(page).selectOption("de");
    await expect(
      page.getByRole("heading", { name: "Datensatzkatalog" }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByPlaceholder("Datensätze suchen…")).toBeVisible();
    await languagePicker(page).selectOption("en");
  });
});

test.describe("Issue #782 · the start page follows the picker", () => {
  test("J1015 the start page in German, French, Dutch and Spanish, and back", async ({
    page,
  }) => {
    await page.goto("/");
    const cases: [string, string, string][] = [
      ["de", "Europäischer Gesundheitsdatenraum", "Für Forschende"],
      ["fr", "Espace européen des données de santé", "Pour les chercheurs"],
      ["nl", "Europese ruimte voor gezondheidsgegevens", "Voor onderzoekers"],
      ["es", "Espacio Europeo de Datos de Salud", "Para investigadores"],
      ["en", "European Health Data Space", "For Researchers"],
    ];
    for (const [lang, title, card] of cases) {
      await languagePicker(page).selectOption(lang);
      await expect(
        page.getByRole("heading", { level: 1, name: title }),
      ).toBeVisible();
      await expect(page.getByRole("heading", { name: card })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
    }
  });
});

test.describe("Issue #782 · the access body's public pages follow the picker", () => {
  test("J1017 the information page and the register in German, French, Dutch and Spanish", async ({
    page,
  }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "regulator", "regulator");
    const cases: [string, string, string][] = [
      [
        "de",
        "Sekundärnutzung von Gesundheitsdaten: was Sie wissen sollten",
        "Register der Datengenehmigungen",
      ],
      [
        "fr",
        "Utilisation secondaire des données de santé : ce que vous devez savoir",
        "Registre des autorisations de traitement de données",
      ],
      [
        "nl",
        "Secundair gebruik van gezondheidsgegevens: wat u moet weten",
        "Register van gegevensvergunningen",
      ],
      [
        "es",
        "Uso secundario de los datos de salud: lo que debe saber",
        "Registro de permisos de datos",
      ],
    ];
    for (const [lang, info, register] of cases) {
      await page.goto(`/information?lang=${lang}`);
      await expect(
        page.getByRole("heading", { level: 1, name: info }),
      ).toBeVisible({ timeout: 15_000 });
      await page.goto(`/permits?lang=${lang}`);
      await expect(
        page.getByRole("heading", { level: 1, name: register }),
      ).toBeVisible({ timeout: 15_000 });
    }
  });
});

test.describe("Issue #782 · the compliance page follows the picker", () => {
  test("J1018 the compliance overview in German, French, Dutch and Spanish", async ({
    page,
  }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "regulator", "regulator");
    const cases: [string, string, string][] = [
      ["de", "EHDS-Compliance-Übersicht", "Compliance-Matrix der Teilnehmer"],
      [
        "fr",
        "Vue d’ensemble de la conformité à l’EEDS",
        "Matrice de conformité des participants",
      ],
      ["nl", "Overzicht EHDS-naleving", "Nalevingsmatrix per deelnemer"],
      [
        "es",
        "Resumen del cumplimiento del EEDS",
        "Matriz de cumplimiento de los participantes",
      ],
    ];
    for (const [lang, title, matrix] of cases) {
      await page.goto(`/compliance?lang=${lang}`);
      await expect(
        page.getByRole("heading", { level: 1, name: title }),
      ).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(matrix).first()).toBeVisible();
    }
  });
});

test.describe("Issue #782 · the access body's procedures follow the picker", () => {
  /** [lang, heading, one label inside the page] per page. */
  test("J1021 a data user's applications and statistical requests in every language", async ({
    page,
  }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "researcher", "researcher");
    await checkLanguages(page, "/applications", [
      ["de", "Anträge auf Datengenehmigung", "Datengenehmigung beantragen"],
      [
        "fr",
        "Demandes d’autorisation de traitement de données",
        "Demander une autorisation de traitement de données",
      ],
      [
        "nl",
        "Aanvragen voor een gegevensvergunning",
        "Een gegevensvergunning aanvragen",
      ],
      [
        "es",
        "Solicitudes de permiso de datos",
        "Solicitar un permiso de datos",
      ],
      ["en", "Data permit applications", "Apply for a data permit"],
    ]);
    await checkLanguages(page, "/requests", [
      ["de", "Gesundheitsdatenanfragen", "Statistik anfragen"],
      ["fr", "Demandes de données de santé", "Demander une statistique"],
      ["nl", "Verzoeken om gezondheidsgegevens", "Een statistiek vragen"],
      ["es", "Peticiones de datos de salud", "Pedir una estadística"],
      ["en", "Statistical requests", "Ask for a statistic"],
    ]);
  });

  test("J1022 supervision and the activity report in every language", async ({
    page,
  }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "regulator", "regulator");
    await checkLanguages(page, "/supervision", [
      ["de", "Aufsicht", "Feststellung eines Verstoßes erfassen"],
      ["fr", "Supervision", "Enregistrer une constatation de non-conformité"],
      ["nl", "Toezicht", "Een bevinding van niet-naleving vastleggen"],
      ["es", "Supervisión", "Registrar una constatación de incumplimiento"],
      ["en", "Supervision", "Record a finding of non-compliance"],
    ]);
    await checkLanguages(page, "/activity-report", [
      [
        "de",
        "Tätigkeitsbericht der Zugangsstelle für Gesundheitsdaten",
        "Anträge auf Zugang, Genehmigungen und abgerufene Daten",
      ],
      [
        "fr",
        "Rapport d’activité de l’organisme responsable de l’accès aux données de santé",
        "Demandes d’accès, autorisations et données consultées",
      ],
      [
        "nl",
        "Activiteitenverslag van de instantie voor toegang tot gezondheidsgegevens",
        "Aanvragen voor toegang, vergunningen en geraadpleegde gegevens",
      ],
      [
        "es",
        "Informe de actividad del organismo de acceso a datos de salud",
        "Solicitudes de acceso, permisos y datos consultados",
      ],
      [
        "en",
        "Activity report of the health data access body",
        "Applications for access, permits and the data accessed",
      ],
    ]);
  });
});

test.describe("Issue #782 · the patient's pages follow the picker", () => {
  /** [lang, heading, one text inside the page] per page. */
  type Case = [string, string, string];
  async function check(page: Page, path: string, cases: Case[]) {
    for (const [lang, title, text] of cases) {
      await page.goto(`${path}?lang=${lang}`);
      await expect(
        page.getByRole("heading", { level: 1, name: title }),
      ).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(text).first()).toBeVisible({
        timeout: 15_000,
      });
    }
  }

  test("J1023 the patient's record, profile and personal research in every language", async ({
    page,
  }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "patient1", "patient1");
    await check(page, "/patient", [
      ["de", "Patientenreise", "ePA-Daten anfordern"],
      ["fr", "Parcours patient", "Demander les données du dossier"],
      ["nl", "Patiëntreis", "EPD-gegevens opvragen"],
      ["es", "Recorrido del paciente", "Solicitar datos de la HCE"],
      ["en", "Patient Journey", "Request EHR data"],
    ]);
    await check(page, "/patient/profile", [
      ["de", "Gesundheitsprofil und Risikobewertung", "Ihre Datenrechte:"],
      [
        "fr",
        "Profil de santé et évaluation des risques",
        "Vos droits sur vos données :",
      ],
      ["nl", "Gezondheidsprofiel en risicobeoordeling", "Uw gegevensrechten:"],
      [
        "es",
        "Perfil de salud y evaluación de riesgos",
        "Sus derechos sobre los datos:",
      ],
      ["en", "Health Profile & Risk Assessment", "Your data rights:"],
    ]);
    await check(page, "/patient/query", [
      [
        "de",
        "Persönliche Forschung",
        "Nur Ihre eigenen Daten · synthetisch · keine medizinische Beratung",
      ],
      [
        "fr",
        "Recherche personnelle",
        "Uniquement vos propres données · synthétique · pas un avis médical",
      ],
      [
        "nl",
        "Persoonlijk onderzoek",
        "Alleen uw eigen gegevens · synthetisch · geen medisch advies",
      ],
      [
        "es",
        "Investigación personal",
        "Solo sus propios datos · sintético · no es consejo médico",
      ],
      [
        "en",
        "Personal Research",
        "Your own records only · synthetic · not medical advice",
      ],
    ]);
  });

  test("J1024 research programmes, the Art. 71 opt-out, insights and the wallet in every language", async ({
    page,
  }) => {
    await skipIfKeycloakDown();
    await loginAs(page, "patient1", "patient1");
    await check(page, "/patient/research", [
      [
        "de",
        "Forschungsprogramme",
        "Sekundärnutzung Ihrer Gesundheitsdaten (EHDS Art. 71)",
      ],
      [
        "fr",
        "Programmes de recherche",
        "Utilisation secondaire de vos données de santé (EEDS, art. 71)",
      ],
      [
        "nl",
        "Onderzoeksprogramma’s",
        "Secundair gebruik van uw gezondheidsgegevens (EHDS art. 71)",
      ],
      [
        "es",
        "Programas de investigación",
        "Uso secundario de sus datos de salud (EEDS, art. 71)",
      ],
      [
        "en",
        "Research Programs",
        "Secondary use of your health data (EHDS Art. 71)",
      ],
    ]);
    await check(page, "/patient/insights", [
      [
        "de",
        "Forschungserkenntnisse und medizinische Empfehlungen",
        "Wie funktioniert das?",
      ],
      [
        "fr",
        "Résultats de recherche et recommandations médicales",
        "Comment cela fonctionne-t-il ?",
      ],
      ["nl", "Onderzoeksinzichten en medische aanbevelingen", "Hoe werkt dit?"],
      [
        "es",
        "Resultados de investigación y recomendaciones médicas",
        "¿Cómo funciona?",
      ],
      [
        "en",
        "Research Insights & Medical Recommendations",
        "How does this work?",
      ],
    ]);
    await check(page, "/patient/wallet", [
      ["de", "EUDI-Wallet verbinden", "d-you verbinden"],
      ["fr", "Connecter votre portefeuille EUDI", "Connecter d-you"],
      ["nl", "Uw EUDI-wallet koppelen", "d-you koppelen"],
      ["es", "Conectar su cartera EUDI", "Conectar d-you"],
      ["en", "Connect your EUDI wallet", "Connect d-you"],
    ]);
  });
});

/** The menu bar's name in each language: it follows the picker since #832. */
const MAIN_NAV =
  /^(Main navigation|Hauptnavigation|Navigation principale|Hoofdnavigatie|Navegación principal)$/;

/** The language picker in the menu bar (components/LanguagePicker.tsx). */
function languagePicker(page: Page) {
  // By place, not by name: its label is "Sprache" once German is picked.
  return page.getByRole("navigation", { name: MAIN_NAV }).getByRole("combobox");
}

/** The marks shown for English fallbacks: one per title, plus one per
 * description that falls back too, so at least the titles' count. */
async function countMarks(page: Page, name: string, titles: number) {
  const marks = await page.getByTestId("english-fallback").count();
  expect(marks).toBeGreaterThanOrEqual(titles);
  return marks;
}
