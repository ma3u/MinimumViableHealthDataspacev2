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

import { Sparkles } from "lucide-react";
import { useT } from "@/lib/i18n/translate";
import type { CatalogLanguage } from "@/lib/metadata-language";
import { BASE_PATH } from "@/lib/static-export";
import { useLanguage } from "@/lib/use-language";

const REPO = "https://github.com/ma3u/MinimumViableHealthDataspacev2";

interface Update {
  date: string;
  title: string;
  text: string;
  links: { label: string; href: string }[];
}

const pr = (n: number) => ({ label: `#${n}`, href: `${REPO}/pull/${n}` });

/** Newest first. Each entry names what changed for a visitor and links the
 *  pull requests or decisions behind it; similar changes share one entry,
 *  and the list covers the last three months. The
 *  title, the text and a link label that is not a number are English keys of
 *  the home dictionary, translated at display (#782); a unit test checks
 *  that every language has them. */
export const LATEST_UPDATES: Update[] = [
  {
    date: "2026-12-22",
    title: "After the NSA warning: our own TLS proxy with ML-KEM",
    text: "On 2 December the NSA and CISA warned that some cryptography in use today is weakened; Google and Microsoft back the warning, and the BSI followed. We checked where the hub signs and exchanges keys, and planned the move in four phases. A TLS proxy of our own with ML-KEM and P-384 is built and tested; the hub's public addresses move to it next.",
    links: [
      {
        label: "The handbook",
        href: `${BASE_PATH}/docs/developer/post-quantum-cryptography`,
      },
      { label: "#1465", href: `${REPO}/issues/1465` },
      {
        label: "ADR-115",
        href: `${REPO}/blob/main/docs/ADRs/ADR-115-the-public-names-end-at-our-own-tls-proxy.md`,
      },
    ],
  },
  {
    date: "2026-12-21",
    title: "Eclipse Dataspace Components 1.0.0, the final release, under load",
    text: "The live hub runs the final 1.0.0 release since 21 December. The whole load test ran against it the same day: the contract runs had no failed request, and the mixed run stayed under 1 % failed up to 200 users. What does not scale yet is negotiation, at 0.71 contracts a second and 0.96 with twice the CPU.",
    links: [
      {
        label: "The measurements",
        href: `${BASE_PATH}/docs/developer/edc-1-0-under-load`,
      },
      { label: "#930", href: `${REPO}/issues/930` },
      ...[1436, 1460].map(pr),
    ],
  },
  {
    date: "2026-12-21",
    title: "Five findings for HL7 from our FHIR to OMOP test",
    text: "The same FHIR data now runs through the hub's own mapping to OMOP and through the maps of the HL7 FHIR to OMOP guide, and both results are compared table by table. As received, the guide's maps carried over 20 of 183 sample resources. The causes are filed with HL7 as five tickets, FHIR-60394 to FHIR-60398.",
    links: [
      { label: "#1432", href: `${REPO}/issues/1432` },
      {
        label: "ADR-112",
        href: `${REPO}/blob/main/docs/ADRs/ADR-112-omop-keys-are-64-bit-in-the-cdm-export.md`,
      },
      ...[1433, 1453].map(pr),
    ],
  },
  {
    date: "2026-12-07",
    title: "Klarbefund on iPhone, Mac, Windows and Android",
    text: "Klarbefund has its own website and now runs on four systems: iPhone and Mac through TestFlight, Windows from the Microsoft Store, and Android as a beta. The iPhone shows the person's health graph in 3D, finds a lab value by name while you type, and exports to a Mac paired by QR code, where the graph stays on the person's own computer.",
    links: [
      { label: "Website", href: "https://klarbefund.mabu.red/" },
      {
        label: "TestFlight",
        href: "https://testflight.apple.com/join/ssADSXX6",
      },
      {
        label: "Microsoft Store",
        href: "https://apps.microsoft.com/detail/9n03bjv0prjq",
      },
      ...[1113, 1193, 1333, 1367].map(pr),
    ],
  },
  {
    date: "2026-12-06",
    title: "On the way to the Eclipse Foundation",
    text: "We are preparing to propose the hub and Klarbefund as an open-source project of the Eclipse Foundation: the Eclipse Health Integration Hub, which tests health data standards against each other on Eclipse Dataspace Components. The proposal is drafted, five committers have agreed, and the first questions are with the Foundation. It is not published or accepted yet. A talk for OCX 2027 in Brussels is submitted.",
    links: [
      { label: "#1389", href: `${REPO}/issues/1389` },
      { label: "#1388", href: `${REPO}/issues/1388` },
    ],
  },
  {
    date: "2026-11-29",
    title: "Confidential workspaces that answer only a known caller",
    text: "Each secure processing environment now has its own gateway. It answers only the hub's coordinator, which must show a certificate, applies the opt-out filter and the minimum group size inside the workspace, and records every query. A forced refusal was tested on Azure: the workspace that failed attestation got no key, and the audit trail shows it.",
    links: [
      { label: "#1236", href: `${REPO}/issues/1236` },
      {
        label: "ADR-106",
        href: `${REPO}/blob/main/docs/ADRs/ADR-106-bolt-requires-the-coordinators-client-certificate.md`,
      },
      ...[1330].map(pr),
    ],
  },
  {
    date: "2026-11-28",
    title: "The official DCP compatibility kit: 95 of 95",
    text: "The Eclipse test kit for the Decentralized Claims Protocol now runs against the hub's identity hub and issuer, and every one of its 95 tests passes: presenting credentials, requesting them and issuing them. The kit runs in the public compliance workflow.",
    links: [
      { label: "#971", href: `${REPO}/issues/971` },
      ...[1312, 1314].map(pr),
    ],
  },
  {
    date: "2026-11-26",
    title: "Every European EHR exchange profile has a checked example",
    text: "Each profile of the European EHR exchange format on the hub now has a resource that the HL7 validator has checked, from the patient summary to the discharge report. The same data is also checked against the core data set of the German Medical Informatics Initiative, and the page shows both side by side.",
    links: [
      { label: "The profiles", href: `${BASE_PATH}/eehrxf` },
      { label: "#1261", href: `${REPO}/issues/1261` },
      ...[1260, 1264].map(pr),
    ],
  },
  {
    date: "2026-11-09",
    title: "The TEHDAS2 results, checked against the hub",
    text: "Each of the 21 TEHDAS2 documents is mapped to the hub: its status, where the hub does it, what is missing and the issue that closes it. The Regulation comes first, and every deliberate deviation is stated. A demo along the sessions of the Joint Action's final conference on 16 November is prepared.",
    links: [
      {
        label: "The mapping",
        href: `${BASE_PATH}/docs/ehds/tehdas2-mapping`,
      },
      { label: "#990", href: `${REPO}/issues/990` },
      {
        label: "ADR-083",
        href: `${REPO}/blob/main/docs/ADRs/ADR-083-what-the-hub-takes-over-from-tehdas2.md`,
      },
      {
        label: "ADR-086",
        href: `${REPO}/blob/main/docs/ADRs/ADR-086-tehdas2-ratings-after-the-requirement-check.md`,
      },
      ...[1004, 1015, 1034].map(pr),
    ],
  },
  {
    date: "2026-11-09",
    title: "The roadmap to 2031, epic by epic",
    text: "Every open issue belongs to one of ten epics, from identity and wallets to the TEHDAS2 results. The roadmap draws them as an interactive timeline you can filter and search, and gives each epic its priority, its window, how much is done and its dated items. The plan is edited in a public GitHub Project.",
    links: [
      { label: "Roadmap", href: `${BASE_PATH}/docs/roadmap` },
      ...[956, 982, 1011, 1023].map(pr),
    ],
  },
  {
    date: "2026-11-09",
    title: "A challenge for the Simpl hackathon",
    text: "For the Simpl hackathon on 9 December in Brussels the hub proposes a challenge: an insurer's bonus programme across a Simpl-Open data space and an EHDS health data space, where the insurer receives only a yes or no and never the health data. Today the two do not connect yet: the DSP compatibility kit passes 65 of 65 tests against the hub and 1 of 65 against Simpl's connector.",
    links: [
      { label: "#960", href: `${REPO}/issues/960` },
      {
        label: "ADR-080",
        href: `${REPO}/blob/main/docs/ADRs/ADR-080-a-bonus-programme-receives-a-yes-or-no-never-the-data.md`,
      },
      {
        label: "Data flow",
        href: `${BASE_PATH}/docs/ehds/bonus-programme-data-flow`,
      },
      ...[955, 970, 1014, 1020].map(pr),
    ],
  },
  {
    date: "2026-11-06",
    title: "EDC 1.0 on the live hub",
    text: "Since 6 November the live hub on Azure runs Eclipse Dataspace Components 1.0 (release candidate 5), like the local stack and the nightly suites: the connector, the identity hub and the issuer, with siglet as the data plane. The participants were set up again with the same identifiers and new credentials, and a negotiation and a transfer run end to end. The 0.18 apps are gone, and the final 1.0 follows the same way once it is released.",
    links: [
      { label: "#881", href: `${REPO}/issues/881` },
      {
        label: "ADR-078",
        href: `${REPO}/blob/main/docs/ADRs/ADR-078-edc-1-on-container-apps-without-cfm.md`,
      },
      ...[920, 932].map(pr),
      { label: "#927", href: `${REPO}/issues/927` },
    ],
  },
  {
    date: "2026-11-06",
    title: "Open Solution Award at the HL7 AI Challenge",
    text: "HL7 has published the recording of its 2026 AI Challenge winners webinar of 14 October. Our part starts at 39:45 and shows why the platform's AI would rather say nothing than say it wrong; the slides are here too.",
    links: [
      {
        label: "Video from 39:45",
        href: "https://vimeo.com/1237616254/7fd639a118#t=39m45s",
      },
      {
        label: "Slides",
        href: `${BASE_PATH}/presentations/hl7-showcase-2026/`,
      },
      { label: "#66", href: `${REPO}/issues/66` },
    ],
  },
  {
    date: "2026-11-05",
    title: "My data: contracts, transfers and the SPE in one place",
    text: "A health data user sees their contracts and data in one list, each transfer with its dates, method and policy, imports a transfer into a secure processing environment and views it in 3D. The terms they agree to come from a minimal set of standard policies.",
    links: [
      {
        label: "ADR-077",
        href: `${REPO}/blob/main/docs/ADRs/ADR-077-a-minimal-set-of-standard-data-sharing-policies.md`,
      },
      ...[883, 885, 893, 896, 897, 898, 901].map(pr),
    ],
  },
  {
    date: "2026-11-03",
    title: "Confidential secure processing environments",
    text: "Two SPE workspaces run as Azure confidential containers and get their data key from the access body's Trustee only after AMD SEV-SNP hardware attestation. They start on demand, stop themselves when idle, and the administration shows where each runs.",
    links: [
      { label: "#774", href: `${REPO}/issues/774` },
      {
        label: "ADR-068",
        href: `${REPO}/blob/main/docs/ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md`,
      },
      {
        label: "ADR-072",
        href: `${REPO}/blob/main/docs/ADRs/ADR-072-spe-workspaces-start-on-demand.md`,
      },
      ...[775, 801, 835, 836].map(pr),
    ],
  },
  {
    date: "2026-11-02",
    title: "The hub and its documentation in five languages",
    text: "Pick English, German, French, Dutch or Spanish in the menu bar: every page, the published documents, their screenshots and diagrams follow, legal terms are the Regulation's own, and every dataset is described in German and Spanish.",
    links: [
      { label: "#782", href: `${REPO}/issues/782` },
      {
        label: "ADR-070",
        href: `${REPO}/blob/main/docs/ADRs/ADR-070-the-interface-follows-the-language-picker-without-locale-urls.md`,
      },
      {
        label: "ADR-071",
        href: `${REPO}/blob/main/docs/ADRs/ADR-071-the-documentation-follows-the-language-picker.md`,
      },
      ...[787, 807, 818, 826].map(pr),
    ],
  },
  {
    date: "2026-11-02",
    title: "Trust in every access",
    text: "Every ODRL policy is explained in plain language and checked against ODRL 2.2 and the EHDS rules, the access log rates each access by criticality, every API route needs a sign-in, and questions in natural language run read-only, leave a hash-chained FHIR AuditEvent and respect k-anonymity.",
    links: [
      {
        label: "ADR-044",
        href: `${REPO}/blob/main/docs/ADRs/ADR-044-every-api-route-needs-a-session.md`,
      },
      ...[819, 817, 498, 781, 772].map(pr),
    ],
  },
  {
    date: "2026-11-01",
    title: "HealthDCAT-AP Release 8, validated",
    text: "Every dataset description passes the official Release 8 SHACL the way the HealthData@EU validator checks it, the Art. 71 opt-out filters every secondary-use query, and the national EHDS rules of Germany, Austria, Belgium, France, the Netherlands and Spain are documented with their official sources.",
    links: [
      {
        label: "ADR-063",
        href: `${REPO}/blob/main/docs/ADRs/ADR-063-healthdcat-ap-release-8-and-its-namespace.md`,
      },
      {
        label: "ADR-062",
        href: `${REPO}/blob/main/docs/ADRs/ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md`,
      },
      ...[699, 702, 704, 783].map(pr),
    ],
  },
  {
    date: "2026-10-29",
    title: "Klarbefund, the iPhone app",
    text: 'The app reads paper lab reports into trends, creates its own sandbox account gated by App Attest and sends the reports into the person\'s own EHDS record. "Delete all my data" deletes on the hub too, and the beta is open by a public TestFlight link.',
    links: [
      { label: "The app", href: "#klarbefund-title" },
      {
        label: "ADR-054",
        href: `${REPO}/blob/main/docs/ADRs/ADR-054-klarbefund-creates-a-sandbox-account-with-app-attest.md`,
      },
      ...[476, 555, 769].map(pr),
    ],
  },
  {
    date: "2026-10-28",
    title: "Sign in with an EUDI wallet",
    text: "The hub runs its own verifier for d-you, the German EUDI wallet. A PID signs in to, links to or creates a sandbox account by a secure hash, never by the person's name.",
    links: [
      {
        label: "ADR-067",
        href: `${REPO}/blob/main/docs/ADRs/ADR-067-a-pid-links-to-an-account-by-a-keyed-fingerprint.md`,
      },
      { label: "#756", href: `${REPO}/pull/756` },
      { label: "#764", href: `${REPO}/pull/764` },
    ],
  },
  {
    date: "2026-10-28",
    title: "Trusted issuers and protocol checks that can fail",
    text: "Each issuer is trusted only for its own credential types, with a Simpl Governance Authority for membership, and a credential from a rogue issuer is refused. The DSP and DCP suites fail the build below their floors, and a daily check negotiates against the live hub.",
    links: [
      {
        label: "ADR-031",
        href: `${REPO}/blob/main/docs/ADRs/ADR-031-checks-must-assert.md`,
      },
      ...[344, 739, 744, 878].map(pr),
    ],
  },
  {
    date: "2026-10-16",
    title: "Security and operations, published",
    text: "The threat model, the security test report, the production readiness assessment and the load test results with their Grafana dashboards are under Docs. The audit trail and the connectors report to Grafana, and the hub stops off hours and starts again by itself.",
    links: [
      {
        label: "ADR-053",
        href: `${REPO}/blob/main/docs/ADRs/ADR-053-everything-stops-off-hours.md`,
      },
      {
        label: "ADR-058",
        href: `${REPO}/blob/main/docs/ADRs/ADR-058-azure-triggers-the-off-hours-schedule.md`,
      },
      ...[659, 671, 672, 510, 546].map(pr),
    ],
  },
  {
    date: "2026-09-25",
    title: "The access body decides, and the permit gates the data",
    text: "The health data access body decides on applications, publishes the register of data permits, revokes a permit, answers health data requests in anonymised statistical form (Art. 69) and generates its activity report (Art. 59). Without a permit there is no transfer and no secure processing environment.",
    links: [
      { label: "#206", href: `${REPO}/issues/206` },
      ...[207, 208, 210, 211, 212, 298].map(pr),
    ],
  },
  {
    date: "2026-09-24",
    title: "An overview for every persona",
    text: "Every sign-in lands on a 3D overview for the patient, the access body, the holder or the researcher, with time series, trends and the data behind each view, and the start page opens on a living body.",
    links: [
      { label: "#271", href: `${REPO}/issues/271` },
      ...[274, 277, 279, 281, 461].map(pr),
    ],
  },
];

const LOCALE: Record<CatalogLanguage, string> = {
  en: "en-GB",
  de: "de-DE",
  fr: "fr-FR",
  nl: "nl-NL",
  es: "es-ES",
};

/** A link label to translate: not a pull request, issue or ADR number. */
export const isWordLabel = (label: string) => !/^(#\d+|ADR-\d+)$/.test(label);

function formatDate(iso: string, lang: CatalogLanguage): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString(LOCALE[lang], {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function LatestUpdates() {
  const t = useT("home");
  const lang = useLanguage();
  return (
    <section
      className="mt-12 sm:mt-16 animate-fade-in-up"
      style={{ animationDelay: "1900ms" }}
      aria-labelledby="updates-title"
    >
      <div className="flex items-center gap-2 mb-4">
        <Sparkles
          size={18}
          className="text-amber-700 dark:text-amber-300"
          aria-hidden="true"
        />
        <h2 id="updates-title" className="text-lg sm:text-xl font-bold">
          {t("Latest updates")}
        </h2>
      </div>
      <ol className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {LATEST_UPDATES.map((u) => (
          <li
            key={u.title}
            className="rounded-xl border border-(--border) bg-(--surface)/60 p-4"
          >
            <div className="flex items-baseline justify-between gap-3 mb-1">
              <h3 className="text-sm font-semibold text-(--text-primary)">
                {t(u.title)}
              </h3>
              <time
                dateTime={u.date}
                className="shrink-0 text-xs text-(--text-secondary)"
              >
                {formatDate(u.date, lang)}
              </time>
            </div>
            <p className="text-sm text-(--text-secondary) leading-relaxed mb-2">
              {t(u.text)}
            </p>
            <div className="flex flex-wrap gap-2 text-xs">
              {u.links.map((l) => {
                const external = l.href.startsWith("http");
                return (
                  <a
                    key={l.href}
                    href={l.href}
                    {...(external
                      ? { target: "_blank", rel: "noopener noreferrer" }
                      : {})}
                    className="text-(--accent) underline underline-offset-2 hover:text-(--text-primary) transition-colors"
                  >
                    {isWordLabel(l.label) ? t(l.label) : l.label}
                  </a>
                );
              })}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
