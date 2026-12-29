/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";

import {
  ArrowDown,
  ArrowLeftRight,
  ArrowRight,
  FileHeart,
  Globe,
  Hospital,
  KeyRound,
  LayoutDashboard,
  Server,
  Smartphone,
  TableProperties,
  Unplug,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import facts from "@/app/docs/docs-facts.json";
import { useT } from "@/lib/i18n/translate";

// The architecture on one screen: plain page elements, so it follows the
// language, the theme and the width. Lists inside lists, so a screen reader
// reads it from top to bottom. Versions come from docs-facts.json.

const REPO = "https://github.com/ma3u/MinimumViableHealthDataspacev2";
const APPS = "https://github.com/ma3u/relate-hackathon-team/tree/main/apps";

interface Card {
  icon: LucideIcon;
  title: string;
  text: string;
  /** Where the claim can be checked. */
  href: string;
  /** Beta, optional: what a reader must not miss. */
  tag?: string;
}

function CardBody({ icon: Icon, title, text, href, tag }: Card) {
  return (
    <>
      <Icon
        size={24}
        aria-hidden="true"
        className="mx-auto mb-1 text-indigo-700 dark:text-indigo-400"
      />
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-sm font-bold underline decoration-dotted decoration-(--text-secondary) underline-offset-4 hover:text-(--accent)"
      >
        {title}
      </a>
      {tag && (
        <span className="ml-2 inline-block text-xs border border-(--border) bg-(--surface-2) rounded-full px-2">
          {tag}
        </span>
      )}
      <span className="block mt-1 text-xs text-(--text-secondary)">{text}</span>
    </>
  );
}

const CARD =
  "flex-1 min-w-0 border border-(--border) rounded-xl p-3 text-center";

function Cards({ label, cards }: { label: string; cards: Card[] }) {
  return (
    <ul aria-label={label} className="flex flex-col sm:flex-row gap-3">
      {cards.map((card) => (
        <li key={card.title} className={CARD}>
          <CardBody {...card} />
        </li>
      ))}
    </ul>
  );
}

function Layer({
  title,
  noArrow,
  children,
}: {
  title: string;
  /** Nothing flows on to the next layer. */
  noArrow?: boolean;
  children: ReactNode;
}) {
  return (
    <li className={noArrow ? "mb-4" : ""}>
      <div className="border border-(--border) bg-(--surface) rounded-2xl p-3 sm:p-4">
        <p className="text-xs font-semibold text-(--text-secondary) mb-3 text-center">
          {title}
        </p>
        {children}
      </div>
      {!noArrow && (
        <ArrowDown
          size={18}
          aria-hidden="true"
          className="mx-auto my-2 text-(--text-secondary)"
        />
      )}
    </li>
  );
}

/** One of the two ways to share data, as numbered steps. */
function Way({
  icon: Icon,
  title,
  steps,
}: {
  icon: LucideIcon;
  title: string;
  steps: { name: string; text: string }[];
}) {
  return (
    <li className="flex-1 min-w-0 border border-(--border) rounded-xl p-4">
      <Icon
        size={24}
        aria-hidden="true"
        className="mx-auto mb-1 text-indigo-700 dark:text-indigo-400"
      />
      <strong className="block text-sm text-center mb-3">{title}</strong>
      <ol className="space-y-2 list-decimal ml-5 text-xs text-(--text-secondary)">
        {steps.map(({ name, text }) => (
          <li key={name}>
            <strong className="text-(--text-primary)">{name}</strong>
            {": "}
            {text}
          </li>
        ))}
      </ol>
    </li>
  );
}

export function ArchitecturePicture() {
  const t = useT("docsDeveloper");
  const v = facts.stackVersions;

  const use: Card[] = [
    {
      icon: Globe,
      title: t("Browser"),
      text: t("Every role, in five languages"),
      href: "https://ehds.mabu.red",
    },
    {
      icon: Smartphone,
      title: t("iPhone app"),
      tag: t("Beta"),
      text: t(
        "Klarbefund, in Swift: reads lab reports and sends them to the hub",
      ),
      href: `${APPS}/ios`,
    },
    {
      icon: Smartphone,
      title: t("Android app"),
      tag: t("Beta"),
      text: t(
        "Klarbefund, in Kotlin: sends to your own computer, not to the hub",
      ),
      href: `${APPS}/android`,
    },
  ];

  const hub: Card[] = [
    {
      icon: LayoutDashboard,
      title: t("Frontend"),
      text: t("Next.js {next} and React {react}, in TypeScript", {
        next: v.next,
        react: v.react,
      }),
      href: `${REPO}/tree/main/ui/src/app`,
    },
    {
      icon: Server,
      title: t("Backend and API"),
      text: t(
        "{routes} API routes in Next.js, and an Express {express} service for FHIR, OMOP and questions",
        { routes: facts.apiRoutes.length, express: v.express },
      ),
      href: `${REPO}/tree/main/services/neo4j-proxy`,
    },
    {
      icon: KeyRound,
      title: t("Sign-in"),
      text: t(
        "Keycloak {keycloak} knows your role. Patients can also use an EUDI wallet; d-you works with its test app",
        { keycloak: v.keycloak },
      ),
      href: `${REPO}/blob/main/docs/ADRs/ADR-066-the-hub-runs-its-own-eudi-verifier-behind-a-wallet-only-gate.md`,
    },
  ];

  const data: Card[] = [
    {
      icon: Hospital,
      title: "openEHR",
      tag: t("Optional"),
      text: t("Records from a hospital's own system"),
      href: `${REPO}/blob/main/docs/ADRs/ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md`,
    },
    {
      icon: FileHeart,
      title: "HL7 FHIR R4",
      text: t("The patient's record, for care"),
      href: "https://hl7.org/fhir/R4/",
    },
    {
      icon: TableProperties,
      title: "OMOP CDM 5.4",
      text: t("The same data, for research"),
      href: "https://ohdsi.github.io/CommonDataModel/cdm54.html",
    },
  ];

  const tests: [string, string][] = [
    ["Vitest", t("the code")],
    ["Playwright, axe", t("the pages and their accessibility")],
    ["Bruno", t("the API, role by role")],
    ["Eclipse TCK", t("the connector's protocols, DSP and DCP")],
    ["k6", t("the load")],
    ["Swift Testing, XCUITest", t("the iPhone app")],
  ];

  return (
    <ol
      aria-label={t("The hub in one picture")}
      data-testid="system-picture"
      className="mb-6"
    >
      <Layer title={t("What you use")}>
        <Cards label={t("What you use")} cards={use} />
      </Layer>
      <Layer title={t("The hub")}>
        <Cards label={t("The hub")} cards={hub} />
      </Layer>
      <Layer title={t("Health data")}>
        <ol
          aria-label={t("Health data")}
          className="flex flex-col sm:flex-row sm:items-stretch gap-2"
        >
          {data.map((card, i) => (
            <li
              key={card.title}
              className="flex-1 min-w-0 flex flex-col sm:flex-row items-center gap-2"
            >
              {i > 0 && (
                <ArrowRight
                  size={18}
                  aria-hidden="true"
                  className="shrink-0 rotate-90 sm:rotate-0 text-(--text-secondary)"
                />
              )}
              <div className={`${CARD} w-full h-full`}>
                <CardBody {...card} />
              </div>
            </li>
          ))}
        </ol>
        <div className={`${CARD} mt-3`}>
          <CardBody
            icon={Waypoints}
            title={t("Knowledge graph: Neo4j {neo4j}", { neo4j: v.neo4j })}
            text={t(
              "Holds the records, datasets, permits and medical codes. APOC helps turn FHIR into OMOP. GDS prepares the search behind questions in plain language.",
            )}
            href={`${REPO}/blob/main/docs/ADRs/ADR-019-gds-apoc-azure-ai-foundry-graphrag.md`}
          />
        </div>
      </Layer>
      <Layer title={t("Two ways to share data")} noArrow>
        <ul
          aria-label={t("Two ways to share data")}
          className="flex flex-col sm:flex-row gap-3"
        >
          <Way
            icon={Unplug}
            title={t("Without a connector")}
            steps={[
              {
                name: t("Find"),
                text: t("a dataset in the catalogue"),
              },
              {
                name: t("Permit"),
                text: t("the health data access body decides"),
              },
              {
                name: t("Ask"),
                text: t(
                  "the question runs in a secure processing environment; only totals come out",
                ),
              },
            ]}
          />
          <Way
            icon={ArrowLeftRight}
            title={t("With the connector, Eclipse EDC {edc}", { edc: v.edc })}
            steps={[
              {
                name: t("Prove"),
                text: t("each organisation shows its credentials (DCP)"),
              },
              {
                name: t("Agree"),
                text: t(
                  "the organisations negotiate a contract (Dataspace Protocol)",
                ),
              },
              {
                name: t("Transfer"),
                text: t("the data moves, if there is a permit for it"),
              },
            ]}
          />
        </ul>
      </Layer>
      <Layer title={t("How it is tested")} noArrow>
        <ul
          aria-label={t("How it is tested")}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2 text-xs text-(--text-secondary)"
        >
          {tests.map(([name, text]) => (
            <li key={name}>
              <strong className="text-(--text-primary)">{name}</strong>
              {": "}
              {text}
            </li>
          ))}
        </ul>
      </Layer>
    </ol>
  );
}
