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
 * The roadmap to 2031 as data: what /docs/roadmap draws as a timeline.
 *
 * The source of truth is the plan issue #725 and the section "Roadmap to 2035:
 * EHDS, wallets and Simpl" of docs/planning-health-dataspace-v2.md. Milestones
 * are dates set by law or by the programmes. A bar is the work: it starts with
 * the first merged change, ends when the issue closed or when the next steps
 * are planned to be done, and is filled by the share of tasks found done in
 * the code (ISSUE_PROGRESS). Change both places together.
 */

export const REPO = "https://github.com/ma3u/MinimumViableHealthDataspacev2";
const issue = (n: number) => `${REPO}/issues/${n}`;

/** The sources the roadmap cites, as deep links: an article, a section, a
 *  release tag or a file and its lines. */
export const SRC = {
  /** Regulation (EU) 2025/327, the EHDS, on EUR-Lex (ELI). */
  ehds: "https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng",
  /** Implementing Regulation (EU) 2026/2098, dataset descriptions. */
  a2098: "https://eur-lex.europa.eu/eli/reg_impl/2026/2098/oj/eng",
  /** Implementing Regulation (EU) 2026/2099, cross-border identification. */
  a2099: "https://eur-lex.europa.eu/eli/reg_impl/2026/2099/oj/eng",
  /** Implementing Regulation (EU) 2026/2083, MyHealth@EU. */
  a2083: "https://eur-lex.europa.eu/eli/reg_impl/2026/2083/oj/eng",
  /** Regulation (EU) 2024/1183, eIDAS 2.0. */
  eidas: "https://eur-lex.europa.eu/eli/reg/2024/1183/oj/eng",
  /** The Commission's proposal for the European Business Wallet. */
  businessWallet:
    "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:52025PC0838",
  /** Its procedure in the Parliament's Legislative Observatory. */
  businessWalletProcedure:
    "https://oeil.secure.europarl.europa.eu/oeil/en/procedure-file?reference=2025/0358(COD)",
  dyou: "https://eudi-wallet.gov.de/",
  dsp: "https://eclipse-dataspace-protocol-base.github.io/DataspaceProtocol/2025-1/",
  dcp: "https://eclipse-dataspace-dcp.github.io/decentralized-claims-protocol/v1.0/",
  dps: "https://eclipse-dataplane-signaling.github.io/dataplane-signaling/",
  edc: "https://github.com/eclipse-edc/Connector/releases/tag/v1.0.0",
  dspTck: "https://github.com/eclipse-dataspacetck/dsp-tck/releases/tag/v1.0.2",
  fhir: "https://hl7.org/fhir/R4/",
  omop: "https://ohdsi.github.io/CommonDataModel/cdm54.html",
  healthDcatR8:
    "https://data.health.europa.eu/healthdcat-ap/releases/release-8/",
  healthDcatR9:
    "https://data.health.europa.eu/healthdcat-ap/releases/release-9/",
  eDelivery:
    "https://ec.europa.eu/digital-building-blocks/sites/display/DIGITAL/eDelivery",
  simplStatus:
    "https://simpl-programme.ec.europa.eu/development/development-status",
  simplWave1:
    "https://simpl-programme.ec.europa.eu/programme/simpl-live/wave-1",
  /** Simpl-Open's architecture specification, which names its EDC connector. */
  simplArchitecture:
    "https://ssg-website-ad5a79.pages.code.europa.eu/resources/architecture",
  /** Simpl's published connector: release 1.0.26 builds on EDC 0.10.1. */
  simplEdcPom:
    "https://code.europa.eu/simpl/simpl-open/development/gaia-x-edc/simpl-edc/-/blob/v1.0.26/pom.xml#L16",
  /** Simpl's own issuer: JSON-LD credentials with Ed25519 proofs, not DCP. */
  simplIssuer:
    "https://code.europa.eu/simpl/simpl-open/security/credential-management/vc-issuance-verification/issuer-service/issuer-service-be/-/blob/v1.6.0/README.md#L29-32",
  hamburg:
    "https://code.europa.eu/simpl/simpl-open/cross-cutting/agents/consumer-agent-chart/-/tags/v4.1.0",
  innsbruck:
    "https://simpl-programme.ec.europa.eu/development/development-status/simpl-open-roadmap-items-innsbruck-5.0",
  communityPreview:
    "https://simpl-programme.ec.europa.eu/event/simpl-open-community-preview",
  bp02e:
    "https://simpl-programme.ec.europa.eu/book-page/bp02e-governance-authority-monetisation-model-configuration",
  /** BP14 has no page of its own; the requirements changelog lists it. */
  bp14: "https://simpl-programme.ec.europa.eu/page/requirements-changelog",
  bp02f:
    "https://simpl-programme.ec.europa.eu/book-page/bp02f-governance-authority-onboards-data-space-dome-marketplace",
  bp02g:
    "https://simpl-programme.ec.europa.eu/book-page/bp02g-governance-authority-allows-dome-marketplace-discovery-its-data-space",
  sa12: "https://simpl-programme.ec.europa.eu/book-page/sa12-governance-authority-publishes-data-space-ai-services-dome-marketplace",
  adr063: `${REPO}/blob/main/docs/ADRs/ADR-063-healthdcat-ap-release-8-and-its-namespace.md`,
  adr117: `${REPO}/blob/main/docs/ADRs/ADR-117-healthdcat-ap-release-9-and-its-official-namespace.md`,
  adr064: `${REPO}/blob/main/docs/ADRs/ADR-064-simpl-open-through-the-outside-agent-dcp-path.md`,
  adr065: `${REPO}/blob/main/docs/ADRs/ADR-065-the-eudi-wallet-sign-in-identifies-the-person.md`,
  /** The checks that a Governance Authority is trusted for its own types only. */
  trustChecks: `${REPO}/blob/main/scripts/run-ehds-identity-checks.sh#L671-L715`,
  /** The hub's fictional health insurer. */
  alphaKasse: `${REPO}/blob/main/ui/src/lib/journey-config.ts#L36-L41`,
} as const;

/** An article of the EHDS (73), or one of its paragraphs ("073.001" is Art. 73(1)). */
export const ehdsArt = (n: number | string) =>
  typeof n === "number" ? `${SRC.ehds}#art_${n}` : `${SRC.ehds}#${n}`;

/** A text with its link tags taken out: what a chart tooltip shows. */
const untagged = (text: string) =>
  text.replace(/<(\w+)>([\s\S]*?)<\/\1>/g, "$2");

export const ROADMAP_PLANNED_ON = "2026-12-30";

/** The GitHub Project where the plan is edited: its Roadmap view draws the
 *  same bars. scripts/sync-roadmap-project.mjs carries edits between the two. */
export const ROADMAP_PROJECT = "https://github.com/users/ma3u/projects/1";

export type LaneId =
  | "regulation"
  | "identity"
  | "simpl"
  | "protocols"
  | "standards"
  | "processing"
  | "klarbefund"
  | "operations"
  | "quality"
  | "demos";

export interface Lane {
  id: LaneId;
  label: string;
  /** The driver that sets this lane's work, in a few words. A part in
   *  <tag>...</tag> links to links[tag]. */
  driver: string;
  links?: Readonly<Record<string, string>>;
}

export const LANES: readonly Lane[] = [
  {
    id: "regulation",
    label: "EHDS regulation",
    driver: "<e>Regulation (EU) 2025/327</e> and its implementing acts",
    links: { e: SRC.ehds },
  },
  {
    id: "identity",
    label: "Identity and wallets",
    driver:
      "<eidas>eIDAS 2.0</eidas>: EUDI Wallet, <ebw>European Business Wallet</ebw>",
    links: { eidas: SRC.eidas, ebw: SRC.businessWallet },
  },
  {
    id: "simpl",
    label: "Simpl-Open",
    driver: "The EU's data space middleware",
  },
  {
    id: "protocols",
    label: "Dataspace protocols",
    driver: "Eclipse Dataspace: <dsp>DSP</dsp>, <dcp>DCP</dcp>, <dps>DPS</dps>",
    links: { dsp: SRC.dsp, dcp: SRC.dcp, dps: SRC.dps },
  },
  {
    id: "standards",
    label: "Health standards",
    driver:
      "<fhir>HL7 FHIR</fhir>, <omop>OMOP</omop>, <hdcat>HealthDCAT-AP</hdcat>",
    links: { fhir: SRC.fhir, omop: SRC.omop, hdcat: SRC.healthDcatR9 },
  },
  {
    id: "processing",
    label: "Permits and processing",
    driver: "<a68>Art. 68</a68> to <a73>73</a73>; Apache Iceberg",
    links: { a68: ehdsArt(68), a73: ehdsArt(73) },
  },
  // The lanes of the epics outside the six drivers (#964 to #967): no law or
  // programme sets their dates, their priority does.
  {
    id: "klarbefund",
    label: "Klarbefund and patient record",
    driver: "A person's own data: <a3>Art. 3</a3>, the right of access",
    links: { a3: ehdsArt(3) },
  },
  {
    id: "operations",
    label: "Security and operations",
    driver: "Running the hub on Azure: secrets, logs, alerts and cost",
  },
  {
    id: "quality",
    label: "Quality and CI",
    driver: "Checks that can fail and say why",
  },
  {
    id: "demos",
    label: "Demos and partners",
    driver: "Access bodies and national programmes",
  },
];

export type Priority = "P1" | "P2" | "P3";
export type Status = "done" | "in-progress" | "planned" | "blocked";

/** How the page and the chart's tooltips name a status. */
export const STATUS_LABEL: Record<Status, string> = {
  done: "Done",
  "in-progress": "In progress",
  planned: "Planned",
  blocked: "Blocked",
};

/** The labels in the picked language (ADR-071): the page hands in the
 *  docsCommon translator, so this file stays free of the client-side hook.
 *  Without one the labels are English. */
export type Translate = (
  text: string,
  vars?: Record<string, string | number>,
) => string;

const english: Translate = (text, vars) =>
  vars
    ? text.replace(/\{(\w+)\}/g, (m, k: string) =>
        k in vars ? String(vars[k]) : m,
      )
    : text;

export interface RoadmapItem {
  /** The GitHub issue number; also the item's id. */
  issue: number;
  lane: LaneId;
  /** The bar's label in the chart: a few words, no colon, semicolon or hash. */
  short: string;
  title: string;
  priority: Priority;
  status: Status;
  start: string;
  end: string;
  /** One sentence: where it stands or what it waits on. */
  note: string;
  /** Where a part of the title or the note in <tag>...</tag> links to. */
  links?: Readonly<Record<string, string>>;
  /** The item this one is a sub-issue of on GitHub, when it is not an
   *  epic's own sub-issue: it sits with that item's epic. */
  parent?: number;
}

export const ITEMS: readonly RoadmapItem[] = [
  // Identity and wallets
  {
    issue: 708,
    lane: "identity",
    short: "EUDI Wallet sign-in",
    title: "EUDI Wallet sign-in to <a99>2026/2099</a99>",
    priority: "P1",
    status: "in-progress",
    start: "2026-10-27",
    end: "2027-01-31",
    note: "Wallet sign-in works with encrypted answers, one account per person and our own certificate (<adr>ADR-065</adr>). Left: place of birth, and <dyou>d-you</dyou>, which starts on 2 January 2027.",
    links: { a99: SRC.a2099, adr: SRC.adr065, dyou: SRC.dyou },
  },
  {
    issue: 709,
    lane: "identity",
    short: "Business Wallet mandate",
    title:
      "<ebw>European Business Wallet</ebw>: apply for a permit on behalf of an organisation",
    priority: "P1",
    status: "planned",
    start: "2027-02-01",
    end: "2027-03-26",
    note: "The decision and a test mandate come first; the final format waits for the regulation's adoption.",
    links: { ebw: SRC.businessWallet },
  },
  {
    issue: 712,
    lane: "identity",
    short: "Healthcare attestations",
    title: "Healthcare attestations and health professionals in the wallet",
    priority: "P2",
    status: "planned",
    start: "2027-02-15",
    end: "2027-04-30",
    note: "After <i708>#708</i708>.",
    links: { i708: issue(708) },
  },
  // Simpl-Open
  {
    issue: 710,
    lane: "simpl",
    short: "Simpl issuer trust",
    title: "Trust a Simpl Governance Authority as a credential issuer",
    priority: "P1",
    status: "done",
    start: "2026-10-27",
    end: "2026-10-28",
    note: "Closed 2026-10-28: a fictional Governance Authority, trusted for its own credential types only (<adr>ADR-064, decision 2</adr>, <checks>TRUST-6.1 to 6.5</checks>).",
    links: {
      adr: `${SRC.adr064}?plain=1#L48-L51`,
      checks: SRC.trustChecks,
    },
  },
  {
    issue: 934,
    lane: "simpl",
    short: "AlphaKasse bonus on Simpl",
    title:
      "One use case across two data spaces: <ak>AlphaKasse DE</ak> rewards an active year",
    priority: "P1",
    status: "in-progress",
    start: "2026-11-08",
    end: "2027-03-12",
    note: "Members join, see their result and withdraw; a stand-in insurer receives a yes or no, never the data (<a54>Art. 54</a54>). Left: <iss>Simpl's own issuer</iss>, the wallet proof and Simpl's connector.",
    links: { ak: SRC.alphaKasse, iss: SRC.simplIssuer, a54: ehdsArt(54) },
  },
  {
    issue: 719,
    lane: "simpl",
    short: "HealthDCAT-AP on Simpl DCAT-AP",
    title: "HealthDCAT-AP as a profile of Simpl's DCAT-AP",
    priority: "P2",
    status: "planned",
    start: "2027-03-01",
    end: "2027-04-15",
    note: "Waits for <inn>Innsbruck</inn>, which makes DCAT-AP Simpl's metadata model; the recommendation is written.",
    links: { inn: SRC.innsbruck },
  },
  {
    issue: 722,
    lane: "simpl",
    short: "Several access bodies",
    title: "Several access bodies as several Governance Authorities",
    priority: "P2",
    status: "planned",
    start: "2027-02-15",
    end: "2027-03-31",
    note: "After <i710>#710</i710>; the second data space of <i934>#934</i934> is the first step.",
    links: { i710: issue(710), i934: issue(934) },
  },
  {
    issue: 723,
    lane: "simpl",
    short: "Fees vs BP02E (comment)",
    title: "<a62>Art. 62</a62> fees against Simpl's monetisation model",
    priority: "P3",
    status: "planned",
    start: "2027-01-11",
    end: "2027-01-22",
    note: "Comment on <bp02e>BP02E</bp02e> and <bp14>BP14</bp14>; don't build.",
    links: { a62: ehdsArt(62), bp02e: SRC.bp02e, bp14: SRC.bp14 },
  },
  {
    issue: 724,
    lane: "simpl",
    short: "DOME and SPE (comment)",
    title: "DOME: health services findable, usable only inside an SPE",
    priority: "P3",
    status: "planned",
    start: "2027-01-11",
    end: "2027-01-22",
    note: "Comment on <bp02f>BP02F</bp02f>, <bp02g>BP02G</bp02g> and <sa12>SA12</sa12>; don't build.",
    links: { bp02f: SRC.bp02f, bp02g: SRC.bp02g, sa12: SRC.sa12 },
  },
  // Dataspace protocols
  {
    issue: 711,
    lane: "protocols",
    short: "DSP kit vs Simpl",
    title: "<tck>DSP compatibility kit</tck> against a Simpl-Open connector",
    priority: "P1",
    status: "in-progress",
    start: "2026-11-08",
    end: "2027-02-26",
    note: "The kit ran against Simpl's connector: 1 of 65 tests passed, because <pom>release 1.0.26 builds on EDC 0.10.1</pom>, older than <dsp>DSP 2025-1</dsp>. Left: a CI job and exchange both ways, for <i934>#934</i934>.",
    links: {
      tck: SRC.dspTck,
      pom: SRC.simplEdcPom,
      dsp: SRC.dsp,
      i934: issue(934),
    },
  },
  {
    issue: 720,
    lane: "protocols",
    short: "Permit as DSP agreements",
    title:
      "One <a68>Art. 68</a68> permit, one <dsp>DSP</dsp> agreement per holder",
    priority: "P2",
    status: "planned",
    start: "2027-01-18",
    end: "2027-02-26",
    note: "A permit the access body issues, carried out as bilateral contracts.",
    links: { a68: ehdsArt(68), dsp: SRC.dsp },
  },
  {
    issue: 721,
    lane: "protocols",
    short: "Opt-out at the holder",
    title: "The <a71>Art. 71</a71> opt-out at the holder's connector",
    priority: "P2",
    status: "planned",
    start: "2027-01-18",
    end: "2027-02-26",
    note: "A person filter when data is handed over.",
    links: { a71: ehdsArt(71) },
  },
  {
    issue: 204,
    lane: "protocols",
    short: "Sealed permits",
    title: "Sealed data permits as credentials",
    priority: "P2",
    status: "in-progress",
    start: "2026-11-05",
    end: "2027-03-19",
    note: "Offers carry a permit term and permits are linked to datasets; the sealed credential is left. Used by <i709>#709</i709> and <i720>#720</i720>.",
    links: { i709: issue(709), i720: issue(720) },
  },
  // Health standards
  {
    issue: 694,
    lane: "standards",
    short: "Adopted articles",
    title:
      "The <num>adopted article numbers</num> and the 2026 implementing acts",
    priority: "P1",
    status: "done",
    start: "2026-10-01",
    end: "2026-10-27",
    note: "Closed 2026-10-27.",
    links: { num: "/docs/ehds/article-numbering" },
  },
  {
    issue: 700,
    lane: "standards",
    short: "HealthDCAT-AP R8",
    title:
      "<r8>HealthDCAT-AP Release 8</r8>, valid against the official shapes",
    priority: "P1",
    status: "done",
    start: "2026-10-13",
    end: "2026-10-28",
    note: "On Azure since 2026-10-28 (<adr>ADR-063</adr>).",
    links: { r8: SRC.healthDcatR8, adr: SRC.adr063 },
  },
  {
    issue: 714,
    lane: "standards",
    short: "Art. 79 harvesting",
    title: "<a79>Art. 79</a79>: publish the catalogue for harvesting",
    priority: "P2",
    status: "in-progress",
    start: "2026-12-22",
    end: "2027-02-12",
    note: "Four hub datasets passed the EU's own validator in a local run; the public endpoint for harvesting is left.",
    links: { a79: ehdsArt(79) },
  },
  {
    issue: 715,
    lane: "standards",
    short: "Art. 78 quality label",
    title: "<a78>Art. 78</a78>: the quality and utility label in the metadata",
    priority: "P2",
    status: "planned",
    start: "2027-02-01",
    end: "2027-02-19",
    note: "In the dataset description.",
    links: { a78: ehdsArt(78) },
  },
  {
    issue: 713,
    lane: "standards",
    short: "Art. 75 NCP adapter",
    title:
      "<a75>Art. 75</a75>: a national contact point adapter over <ed>eDelivery</ed>",
    priority: "P2",
    status: "in-progress",
    start: "2026-12-22",
    end: "2027-03-26",
    note: "The Commission's starter kit runs locally and takes our datasets; the adapter follows the HealthData@EU implementing act.",
    links: { a75: ehdsArt(75), ed: SRC.eDelivery },
  },
  {
    issue: 718,
    lane: "standards",
    short: "Art. 7 portability",
    title: "<a7>Art. 7</a7> portability on the HL7 Europe guides",
    priority: "P2",
    status: "in-progress",
    start: "2026-11-18",
    end: "2027-01-29",
    note: "Patient Summary and lab report exist as validated <fhir>FHIR</fhir> documents; the download button and the extra sections are left.",
    links: { a7: ehdsArt(7), fhir: SRC.fhir },
  },
  // Permits and processing
  {
    issue: 649,
    lane: "processing",
    parent: 716,
    short: "Iceberg spike",
    title: "Spike: Apache Iceberg tables with a REST catalog inside the SPE",
    priority: "P2",
    status: "planned",
    start: "2027-02-01",
    end: "2027-02-26",
    note: "Gravitino or Polaris; credentials vended only under a valid agreement. Sub-issue of <i716>#716</i716>.",
    links: { i716: issue(716) },
  },
  {
    issue: 716,
    lane: "processing",
    short: "Art. 73 SPE workspace",
    title:
      "<a73>Art. 73</a73> secure processing environment: a workspace per permit",
    priority: "P2",
    status: "in-progress",
    start: "2026-10-31",
    end: "2027-03-26",
    note: "Two attested confidential workspaces run on Azure and answer with aggregates only (<adr>ADR-069</adr>, <adr2>ADR-101</adr2>); analysis tools and the reviewed export are left.",
    links: {
      a73: ehdsArt(73),
      adr: `${REPO}/blob/main/docs/ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md`,
      adr2: `${REPO}/blob/main/docs/ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md`,
    },
  },
  {
    issue: 717,
    lane: "processing",
    short: "Chapter IV applications",
    title:
      "Applications: <a53>Art. 53</a53> purposes, <a81>Art. 81</a81> complaints, <a70>Art. 70</a70> templates",
    priority: "P2",
    status: "planned",
    start: "2027-02-15",
    end: "2027-04-16",
    note: "Templates after their implementing act.",
    links: { a53: ehdsArt(53), a81: ehdsArt(81), a70: ehdsArt(70) },
  },
  // TEHDAS2 results (#990): the Joint Action's guidelines against the hub,
  // and the demo at its final conference.
  {
    issue: 991,
    lane: "regulation",
    short: "TEHDAS2 requirement check",
    title:
      "TEHDAS2: the high-relevance results checked requirement by requirement",
    priority: "P1",
    status: "done",
    start: "2026-11-09",
    end: "2026-11-13",
    note: "Done 2026-11-09: three of six ratings corrected (ADR-086), the gaps filed as #1029 to #1033.",
  },
  {
    issue: 992,
    lane: "processing",
    short: "DAAMS against D6.4",
    title:
      "<d64>D6.4 DAAMS</d64>: the application and permit model against the specification",
    priority: "P1",
    status: "done",
    start: "2026-11-09",
    end: "2026-11-13",
    note: "Done 2026-11-09: 31 of 94 elements the same, 33 different, 30 missing; the permit lifecycle is #1031.",
    links: {
      d64: "https://tehdas.eu/wp-content/uploads/2026/06/d6.4-data-access-application-management-system-daams-technical-specification-for-health-data-access-bodies.pdf",
    },
  },
  {
    issue: 993,
    lane: "regulation",
    short: "TEHDAS2 mapping page",
    title: "The TEHDAS2 mapping as a page under /docs",
    priority: "P1",
    status: "done",
    start: "2026-11-11",
    end: "2026-11-15",
    note: "Done 2026-11-09: /docs/ehds/tehdas2-mapping, the one link the demo hands out.",
  },
  {
    issue: 994,
    lane: "demos",
    short: "TEHDAS2 conference demo",
    title: "<c>TEHDAS2 final conference</c>: the demo along its four sessions",
    priority: "P1",
    status: "done",
    start: "2026-11-10",
    end: "2026-11-24",
    note: "Closed 2026-11-24.",
    links: { c: "https://tehdas.eu/event/tehdas2-final-conference/" },
  },
  {
    issue: 995,
    lane: "regulation",
    short: "Information page public",
    title: "Citizen Information Point without sign-in",
    priority: "P2",
    status: "planned",
    start: "2027-01-18",
    end: "2027-01-29",
    note: "Needs an ADR that supersedes <adr>ADR-044</adr> for the information page.",
    links: {
      adr: `${REPO}/blob/main/docs/ADRs/ADR-044-every-api-route-needs-a-session.md`,
    },
  },
  {
    issue: 996,
    lane: "processing",
    short: "Significant findings",
    title:
      "<d82>D8.2</d82> significant findings: assessed by the access body, told to the person",
    priority: "P2",
    status: "planned",
    start: "2027-02-01",
    end: "2027-02-26",
    note: "Not covered yet: only the policy duty to report an incident exists.",
    links: {
      d82: "https://tehdas.eu/wp-content/uploads/2026/06/d8.2-guideline-for-health-data-access-bodies-on-implementing-the-obligation-of-notifying-the-natural-person-on-a-significant-finding-from-the-secondary-use-of-health-data.pdf",
    },
  },
  {
    issue: 997,
    lane: "regulation",
    short: "TEHDAS2 wave 3 re-rated",
    title:
      "TEHDAS2 wave 3: the seven guidelines re-rated on their final versions",
    priority: "P2",
    status: "in-progress",
    start: "2026-11-18",
    end: "2027-02-26",
    note: "Three final guidelines are published and can be rated now; the other four are awaited.",
  },
  // Added on 2026-12-29: the work that started since the first plan.
  {
    issue: 930,
    lane: "protocols",
    short: "EDC 1.0.0",
    title: "The connector on EDC 1.0.0, the final release",
    priority: "P2",
    status: "done",
    start: "2026-11-06",
    end: "2026-12-26",
    note: "Locally and on Azure since 2026-12-21; closed 2026-12-26.",
  },
  {
    issue: 1285,
    lane: "protocols",
    short: "CFM on EDC 1.0",
    title: "CFM, which onboards participants, on EDC 1.0",
    priority: "P1",
    status: "in-progress",
    start: "2026-11-28",
    end: "2027-01-29",
    note: "Runs locally and on Azure; offering our fixes to the upstream project is left.",
  },
  {
    issue: 1386,
    lane: "standards",
    short: "openEHR as a source",
    title: "openEHR records as an EHDS source",
    priority: "P1",
    status: "in-progress",
    start: "2026-12-22",
    end: "2027-02-26",
    note: "openEHR records reach the graph, the catalogue and the live hub, with opt-out and permit checks (<a1>ADR-116</a1>, <a2>ADR-127</a2>, <a3>ADR-128</a3>). Left: the offer on Azure and the discharge report.",
    links: {
      a1: `${REPO}/blob/main/docs/ADRs/ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md`,
      a2: `${REPO}/blob/main/docs/ADRs/ADR-127-the-live-hub-gets-its-openehr-records-as-a-seed.md`,
      a3: `${REPO}/blob/main/docs/ADRs/ADR-128-the-openehr-offer-checks-its-permit-at-every-read.md`,
    },
  },
  {
    issue: 1144,
    lane: "standards",
    short: "EEHRxF validation",
    title: "The European exchange format, validated",
    priority: "P2",
    status: "in-progress",
    start: "2026-11-18",
    end: "2027-01-29",
    note: "The exchange format page shows real validation results; the app's record and the terminology checks are left.",
  },
  {
    issue: 1174,
    lane: "standards",
    parent: 1144,
    short: "FHIR interface",
    title: "A FHIR interface that names only what it can do",
    priority: "P2",
    status: "done",
    start: "2026-11-20",
    end: "2026-11-20",
    note: "Closed 2026-11-20.",
  },
  {
    issue: 697,
    lane: "standards",
    short: "HealthDCAT-AP Release 9",
    title:
      "Dataset descriptions to <a98>2026/2098</a98>, on HealthDCAT-AP Release 9",
    priority: "P2",
    status: "in-progress",
    start: "2026-10-27",
    end: "2027-02-12",
    note: "The catalogue passes the official Release 9 check (<adr>ADR-117</adr>); withdrawn datasets and trusted holders are left.",
    links: { a98: SRC.a2098, adr: SRC.adr117 },
  },
  {
    issue: 1432,
    lane: "standards",
    short: "FHIR to OMOP compared",
    title: "Our FHIR to OMOP step against the HL7 guide",
    priority: "P2",
    status: "in-progress",
    start: "2026-12-19",
    end: "2027-01-29",
    note: "Compared, and the findings are filed with HL7; the report page and the decision on the method are left.",
  },
  {
    issue: 1581,
    lane: "standards",
    short: "Data fit for the AI assistant",
    title: "The hub's data made fit for the AI assistant",
    priority: "P1",
    status: "in-progress",
    start: "2026-12-29",
    end: "2027-01-22",
    note: "Counts are per patient and small groups stay hidden; the basis and the origin of each answer are left.",
  },
  {
    issue: 1384,
    lane: "standards",
    short: "Ontology backbone",
    title:
      "The ontology layer: a real SNOMED CT hierarchy and correct ICD-10 mappings",
    priority: "P2",
    status: "planned",
    start: "2027-01-11",
    end: "2027-03-12",
    note: "The disease hierarchy is still flat; the eight work packages are written.",
  },
  {
    issue: 833,
    lane: "processing",
    short: "Workspaces on demand",
    title: "Secure workspaces that start on demand and stop when idle",
    priority: "P2",
    status: "in-progress",
    start: "2026-11-02",
    end: "2027-01-15",
    note: "Works on Azure; only the recorded check of the evening stop is left.",
  },
  {
    issue: 1236,
    lane: "processing",
    short: "Federated secure analysis",
    title:
      "One question to several secure environments, answered with aggregates only",
    priority: "P2",
    status: "in-progress",
    start: "2026-11-24",
    end: "2027-02-12",
    note: "Answers are logged per query and protected by mutual TLS; the certificate authority's move is left, the last mapping waits for the <a73>Art. 73</a73> act.",
    links: { a73: ehdsArt(73) },
  },
  {
    issue: 473,
    lane: "klarbefund",
    short: "Phone connects by QR code",
    title: "Klarbefund connects to the hub from the patient screen",
    priority: "P2",
    status: "in-progress",
    start: "2026-10-03",
    end: "2027-01-29",
    note: "The phone connects by QR code, reads the record and sends its values; consent sync and the cleanup of unused accounts are left.",
  },
  {
    issue: 760,
    lane: "klarbefund",
    short: "My own values in my record",
    title: "A person's own lab values and Apple Health trends in their record",
    priority: "P2",
    status: "in-progress",
    start: "2026-10-28",
    end: "2027-02-12",
    note: "Lab values and weekly trends are visible; unit conversion, sleep data and corrections are left.",
  },
  {
    issue: 1451,
    lane: "operations",
    short: "Load test of EDC 1.0.0",
    title: "Load, stress and scalability of EDC 1.0.0 on Azure",
    priority: "P1",
    status: "in-progress",
    start: "2026-12-21",
    end: "2027-01-15",
    note: "Measured and published (<adr>ADR-120</adr>); a second copy of the control plane is the one variant still to test.",
    links: {
      adr: `${REPO}/blob/main/docs/ADRs/ADR-120-the-control-plane-gets-a-whole-core-and-two-workers.md`,
    },
  },
  {
    issue: 1465,
    lane: "operations",
    short: "Post-quantum encryption",
    title: "Encryption that withstands quantum computers",
    priority: "P1",
    status: "in-progress",
    start: "2026-12-22",
    end: "2027-03-26",
    note: "All four public addresses use post-quantum key exchange, checked weekly (<adr>ADR-115</adr>); longer keys for signing come next.",
    links: {
      adr: `${REPO}/blob/main/docs/ADRs/ADR-115-the-public-names-end-at-our-own-tls-proxy.md`,
    },
  },
  {
    issue: 1342,
    lane: "operations",
    short: "Operator's view",
    title: "What an operator of the hub needs to see",
    priority: "P2",
    status: "in-progress",
    start: "2026-11-29",
    end: "2027-01-29",
    note: "Real status, versions, certificates and jobs are shown; alerts and a confirmed graph backup are left.",
  },
  {
    issue: 338,
    lane: "quality",
    short: "Specifications that can fail",
    title: "Specifications that can fail a build",
    priority: "P3",
    status: "in-progress",
    start: "2026-09-26",
    end: "2027-02-26",
    note: "The official Eclipse test kits and the API check run in CI; request validation and stronger browser tests are left.",
  },
  {
    issue: 1578,
    lane: "quality",
    short: "Faster checks",
    title: "Checks that finish in minutes, with no test run twice",
    priority: "P2",
    status: "in-progress",
    start: "2026-12-29",
    end: "2027-01-22",
    note: "Tests no longer run twice and deploys start only for shipped changes; faster local checks are left.",
  },
  {
    issue: 1389,
    lane: "demos",
    short: "Eclipse Sanagora",
    title: "The hub as an Eclipse project: Eclipse Sanagora",
    priority: "P2",
    status: "in-progress",
    start: "2026-12-06",
    end: "2027-03-26",
    note: "The proposal is in community review; the creation review follows.",
  },
  {
    issue: 442,
    lane: "operations",
    short: "Database certificates",
    title: "The hub's services check the database's certificate",
    priority: "P1",
    status: "in-progress",
    start: "2026-12-29",
    end: "2027-01-15",
    note: "Prepared per service; switching them over and a database role for each service are left.",
  },
  {
    issue: 928,
    lane: "processing",
    short: "Permit checked by the connector",
    title: "The connector checks purpose and permit itself",
    priority: "P1",
    status: "planned",
    start: "2027-01-18",
    end: "2027-02-26",
    note: "Purpose first, then the data permit; the permits as agreements (#720) build on it.",
  },
  {
    issue: 1167,
    lane: "demos",
    short: "NeDRex call",
    title: "Disease and gene data from NeDRex, and the call with its team",
    priority: "P1",
    status: "in-progress",
    start: "2026-11-30",
    end: "2027-01-19",
    note: "The test data is on the live hub; the demo and the agenda for the call are left.",
  },
];

/** The next issues in the order to work on them, each with its reason. Kept
 *  short: what follows is in each item's window. */
export const NEXT: readonly { issue: number; why: string }[] = [
  {
    issue: 1451,
    why: "The two-hour test with 50 users completes the measurements.",
  },
  {
    issue: 708,
    why: "The German wallet starts on 2 January 2027. A new registration certificate has to name the place of birth first.",
  },
  {
    issue: 1581,
    why: "Every answer of the assistant says how recent its data is and what was left out.",
  },
  {
    issue: 1167,
    why: "The call is on 19 January 2027; the agenda goes out a week before.",
  },
  {
    issue: 442,
    why: "Everything is prepared; the services switch over one by one.",
  },
  {
    issue: 928,
    why: "A permit then counts in the connector too, not only on the hub's pages.",
  },
  { issue: 1386, why: "The offer on Azure needs new images of the connector." },
  {
    issue: 709,
    why: "A person applies for an organisation, first with a test mandate; it builds on the wallet sign-in.",
  },
  {
    issue: 995,
    why: "People can read what happens with health data without signing in.",
  },
  {
    issue: 1465,
    why: "Longer keys for signing, service by service, by 26 March 2027.",
  },
];

/** Started or ready, but waiting for something outside the hub. */
export const WAITING: readonly { issue: number; why: string }[] = [
  {
    issue: 1285,
    why: "Our fixes are ready to be offered to the original project.",
  },
  {
    issue: 711,
    why: "Needs a Simpl connector that passes the protocol tests.",
  },
  { issue: 934, why: "Its last steps need the same Simpl connector." },
  { issue: 713, why: "Needs access to the Commission's test environment." },
];

export interface Milestone {
  id: string;
  lane: LaneId;
  date: string;
  /** Short, shown next to the marker; no colon, semicolon or hash. */
  label: string;
  detail: string;
  href: string;
}

export const MILESTONES: readonly Milestone[] = [
  {
    id: "ehds-2027",
    lane: "regulation",
    date: "2027-03-26",
    label: "EHDS applies",
    detail:
      "The Regulation applies generally; access bodies and national contact points are designated. For an online request through MyHealth@EU, persons identify with electronic identification means under eIDAS at assurance level substantial (2026/2099, Art. 4(2)).",
    href: ehdsArt(105),
  },
  {
    id: "tehdas2-final",
    lane: "regulation",
    date: "2026-11-16",
    label: "TEHDAS2 final conference",
    detail:
      "The Joint Action that prepares the EHDS presents its 21 guidelines and technical specifications, in Brussels and online.",
    href: "https://tehdas.eu/event/tehdas2-final-conference/",
  },
  {
    id: "healthdata-eu-act",
    lane: "regulation",
    date: "2027-03-26",
    label: "HealthData@EU act due",
    detail:
      "The Art. 75 implementing act on HealthData@EU. No adoption was found by 29 December 2026; the marker stands at the deadline Art. 75(12) sets.",
    href: ehdsArt("075.012"),
  },
  {
    id: "ehds-2029",
    lane: "regulation",
    date: "2029-03-26",
    label: "Secondary use in full",
    detail:
      "Chapter IV in full and Chapter II for the first priority categories; dataset descriptions under 2026/2098.",
    href: `${SRC.a2098}#art_4`,
  },
  {
    id: "assurance-high",
    lane: "regulation",
    date: "2030-03-26",
    label: "Assurance high",
    detail:
      "2026/2099, Art. 4(2): from 26 March 2030 the electronic identification means for an online request through MyHealth@EU provide assurance level high.",
    href: `${SRC.a2099}#004.002`,
  },
  {
    id: "ehds-2031",
    lane: "regulation",
    date: "2031-03-26",
    label: "More categories",
    detail:
      "Further data categories of Art. 51(1); Chapter III for EHR systems in service. Third countries follow in 2035.",
    href: ehdsArt(105),
  },
  {
    id: "business-wallet",
    lane: "identity",
    date: "2026-12-11",
    label: "Business Wallet agreed",
    detail:
      "COM(2025) 838, procedure 2025/0358(COD): Council and Parliament reached a provisional agreement on 11 December 2026. Formal adoption by both is still to come.",
    href: "https://agenceurope.eu/en/bulletin/article/14002/11/european-business-wallet-eu-council-and-european-parliament-reach-provisional-agreement",
  },
  {
    id: "d-you",
    lane: "identity",
    date: "2027-01-02",
    label: "d-you starts",
    detail:
      "The German EUDI Wallet starts on 2 January 2027, with around 40 partners offering uses for it.",
    href: "https://bmds.bund.de/themen/digitaler-staat/digitale-identitaeten/eudi-wallet",
  },
  {
    id: "hamburg",
    lane: "simpl",
    date: "2026-11-05",
    label: "Hamburg 4.1",
    detail:
      "Simpl-Open 4.1.0: the agent charts were tagged on 5 November 2026.",
    href: SRC.hamburg,
  },
  {
    id: "community-preview",
    lane: "simpl",
    date: "2026-10-28",
    label: "Community Preview",
    detail:
      "Held online on 28 October 2026: the proposed DOME integration and monetisation requirements (BP02E, BP02F, BP02G, SA12). The hub's comments are #723 and #724.",
    href: SRC.communityPreview,
  },
  {
    id: "innsbruck",
    lane: "simpl",
    date: "2027-03-01",
    label: "Innsbruck 5.0, no date yet",
    detail:
      "Simpl-Open release Innsbruck 5.0, with SSI Tier 2 (verifiable credentials and decentralised identifiers) and DCAT-AP as the metadata model. It was targeted for Q4 2026; no version 5 was tagged by 29 December 2026 and no new date is published. The marker is this plan's assumption.",
    href: SRC.innsbruck,
  },
];

/** The deadline a priority sets (the page's intro); P3 sets none. */
const DEADLINE: Readonly<Record<Priority, string | null>> = {
  P1: "2027-03-26",
  P2: "2029-03-26",
  P3: null,
};

export interface RoadmapEpic {
  /** The epic's GitHub issue: a parent issue labelled "epic"; also its id. */
  issue: number;
  lane: LaneId;
  /** The bar's label in the chart: a few words, no colon, semicolon or hash. */
  short: string;
  title: string;
  priority: Priority;
  /** One sentence: what it collects. */
  note: string;
  links?: Readonly<Record<string, string>>;
  /** Its open sub-issues by their priority in the Project, and its closed
   *  ones. scripts/sync-roadmap-project.mjs check compares them with GitHub
   *  and pull writes them here. */
  open: Readonly<Record<Priority, readonly number[]>>;
  done: readonly number[];
  /** Open issues that are sub-issues of one of its issues, by that issue. */
  nested?: Readonly<Record<number, readonly number[]>>;
}

/** The epics: every open issue is a sub-issue of one, edited in the GitHub
 *  Project (view "Epics"). An epic is not dated by hand; epicWindow() derives
 *  its bar from its issues. #725 is the plan above the first four; #990 collects the
 *  TEHDAS2 results. */
export const EPICS: readonly RoadmapEpic[] = [
  {
    issue: 959,
    lane: "identity",
    short: "Identity and wallets",
    title: "Identity and wallets: EUDI Wallet, Business Wallet, Keycloak",
    priority: "P1",
    note: "Sign-in and attestations for citizens, health professionals and organisations: the EUDI Wallet under <a99>2026/2099</a99>, the European Business Wallet, and the Keycloak upgrade that carries both.",
    links: { a99: SRC.a2099 },
    open: { P1: [708, 709], P2: [182, 557, 712], P3: [] },
    done: [],
  },
  {
    issue: 960,
    lane: "simpl",
    short: "Simpl-Open interoperability",
    title: "Simpl-Open interoperability",
    priority: "P1",
    note: "The hub working with Simpl-Open: one use case end to end, the DSP compatibility kit both ways, HealthDCAT-AP as a Simpl profile, permits as bilateral contracts, and the comments on Simpl's proposals.",
    open: { P1: [711, 934], P2: [719, 720, 721, 722], P3: [723, 724] },
    done: [],
  },
  {
    issue: 961,
    lane: "processing",
    short: "Secondary use",
    title: "Secondary use: permits, secure processing, opt-out and audit",
    priority: "P1",
    note: "Secondary use as it runs: applications and <a68>permits</a68>, the <a73>secure processing environment</a73>, the <a71>Art. 71</a71> opt-out, the policies the connector enforces, and the audit trail that proves it.",
    links: { a68: ehdsArt(68), a73: ehdsArt(73), a71: ehdsArt(71) },
    open: {
      P1: [928],
      P2: [204, 475, 587, 696, 716, 717, 833, 889, 915, 1236, 1275],
      P3: [894],
    },
    done: [],
    nested: { 716: [649, 1132, 1133] },
  },
  {
    issue: 962,
    lane: "standards",
    short: "Standards and catalogue",
    title: "Health standards and the dataset catalogue",
    priority: "P1",
    note: "FHIR, OMOP, openEHR and HealthDCAT-AP: dataset descriptions to <a98>2026/2098</a98>, the EU catalogue and HealthData@EU, the exchange format, lab reports, the ontologies and the federated catalogue.",
    links: { a98: SRC.a2098 },
    open: {
      P1: [1386, 1581],
      P2: [413, 697, 713, 714, 715, 718, 929, 1144, 1220, 1221, 1384, 1432],
      P3: [16, 20, 884, 1145, 1216, 1223, 1284, 1449],
    },
    done: [26, 514, 698, 1214, 1215, 1217, 1218, 1219, 1231],
  },
  {
    issue: 963,
    lane: "protocols",
    short: "Connector platform",
    title: "Connector platform: EDC 1.0 and the data planes",
    priority: "P1",
    note: "The connector the dataspace runs on: the move to <edc>EDC 1.0</edc>, the data planes, the TCKs and the protocol versions, retiring EDC 0.18, and CFM as eclipse-cfm releases.",
    links: { edc: SRC.edc },
    open: { P1: [1285], P2: [888, 890, 972, 1430, 1452, 1568], P3: [891] },
    done: [97, 542, 755, 881, 927, 930, 971, 973],
    nested: { 973: [1043, 1044, 1045, 1046, 1047, 1105] },
  },
  {
    issue: 964,
    lane: "klarbefund",
    short: "Klarbefund",
    title: "Klarbefund and the patient's own record",
    priority: "P2",
    note: "The Klarbefund app and what a person brings into their record: sign-in from the patient screen, scanned lab values, Apple Health trends, and the evidence for a pilot.",
    open: { P1: [], P2: [473, 513, 655, 760, 1120], P3: [478] },
    done: [],
  },
  {
    issue: 965,
    lane: "operations",
    short: "Security and operations",
    title: "Security, operations and cost on Azure",
    priority: "P1",
    note: "Running the hub safely and affordably: secrets and the database firewall, the NLQ's read-only session, Keycloak load, logs, traces and alerts, and the load tests.",
    open: { P1: [442, 1451, 1465], P2: [585, 586, 1342], P3: [571] },
    done: [359, 435, 519, 577, 779, 1029, 1140],
  },
  {
    issue: 966,
    lane: "quality",
    short: "Quality and CI",
    title: "Quality: tests, CI and documentation",
    priority: "P1",
    note: "Checks that can fail and say why: the end-to-end tests, API checks that pass on an empty answer, CI minutes and CodeQL, and the developer manual.",
    open: { P1: [], P2: [1578], P3: [338, 839, 1074] },
    done: [375, 765, 847, 951, 1222],
  },
  {
    issue: 967,
    lane: "demos",
    short: "Demos and profiles",
    title: "Demos and national profiles",
    priority: "P2",
    note: "Showing the hub to access bodies and national programmes, and what a multilingual demonstrator with national implementation profiles would take.",
    open: { P1: [1167], P2: [1389], P3: [782, 1123] },
    done: [27],
  },
  {
    issue: 990,
    lane: "regulation",
    short: "TEHDAS2 results",
    title:
      "TEHDAS2 results: what the hub implements, and the final conference demo",
    priority: "P1",
    note: "The Joint Action's guidelines checked against the hub requirement by requirement, published under /docs, and shown at its <c>final conference</c> on 16 November 2026.",
    links: { c: "https://tehdas.eu/event/tehdas2-final-conference/" },
    open: { P1: [], P2: [995, 996, 997, 1030, 1031, 1033], P3: [998, 999] },
    done: [991, 992, 993, 994, 1032],
  },
];

const PRIORITIES = ["P1", "P2", "P3"] as const;

/** An epic's bar covers the work, not the law: from its first dated issue to
 *  the end of its last. The deadlines are the diamonds. An epic without a
 *  dated issue runs from the planning date to its priority's deadline. */
export function epicWindow(e: RoadmapEpic): { start: string; end: string } {
  const dated = ITEMS.filter(
    (i) =>
      e.done.includes(i.issue) ||
      PRIORITIES.some((p) => e.open[p].includes(i.issue)),
  );
  if (!dated.length) {
    return {
      start: ROADMAP_PLANNED_ON,
      end: DEADLINE[e.priority] ?? "2031-03-26",
    };
  }
  return {
    start: dated.map((i) => i.start).sort()[0],
    end: dated
      .map((i) => i.end)
      .sort()
      .at(-1)!,
  };
}

/** How much of an issue is done, 0 to 100: its tasks found done in the code
 *  (ISSUE_PROGRESS); a closed issue is done. */
export function issuePercent(n: number): number {
  const p = ISSUE_PROGRESS[n];
  if (!p) return ITEMS.find((i) => i.issue === n)?.status === "done" ? 100 : 0;
  return p.total ? Math.round((100 * p.done) / p.total) : 0;
}

/** How much of an epic is done, 0 to 100: every issue counts the same, a
 *  closed one in full and an open one by its share of finished tasks. */
export function epicPercent(e: RoadmapEpic): number {
  const open = PRIORITIES.flatMap((p) => e.open[p]);
  const all = open.length + e.done.length;
  if (!all) return 0;
  const sum = open.reduce((s, n) => s + issuePercent(n), 100 * e.done.length);
  return Math.round(sum / all);
}

/** An epic's status from its issues: done when none is open, in progress
 *  when one is done or under way, planned otherwise. */
export function epicStatus(e: RoadmapEpic): Status {
  const open = PRIORITIES.flatMap((p) => e.open[p]);
  if (!open.length) return "done";
  const moving = open.some((n) => ISSUE_PROGRESS[n]?.status === "in-progress");
  return moving || e.done.length ? "in-progress" : "planned";
}

/** The epic an issue belongs to, if any. */
export const epicOf = (n: number) =>
  EPICS.find(
    (e) => e.done.includes(n) || PRIORITIES.some((p) => e.open[p].includes(n)),
  );

/** The epic an item sits under on the page: its own, or its parent's. */
export const itemEpic = (i: RoadmapItem) =>
  epicOf(i.issue) ?? (i.parent ? epicOf(i.parent) : undefined);

export const issueUrl = issue;

/** The chart's id for an item or a milestone, also its anchor: #i934, #m_hamburg. */
export const itemTaskId = (n: number) => `i${n}`;
export const milestoneTaskId = (id: string) =>
  `m_${id.replace(/[^a-z0-9]/gi, "_")}`;
export const epicTaskId = (n: number) => `e${n}`;

/** Every bar and marker: its task id, where a click goes, and what it says. */
export function roadmapTargets(tr?: Translate): {
  taskId: string;
  href: string;
  label: string;
}[] {
  // English keeps the status ids ("in-progress") the tooltips always had.
  const t = tr ?? english;
  const status = (s: Status) => (tr ? tr(STATUS_LABEL[s]) : s);
  return [
    ...ITEMS.map((i) => ({
      taskId: itemTaskId(i.issue),
      href: issueUrl(i.issue),
      label: `#${i.issue} ${untagged(t(i.title))} (${i.priority}, ${status(
        i.status,
      )}, ${issuePercent(i.issue)}%, ${t("{start} to {end}", {
        start: i.start,
        end: i.end,
      })}). ${untagged(t(i.note))}`,
    })),
    ...EPICS.map((e) => {
      const w = epicWindow(e);
      const open = PRIORITIES.flatMap((p) => e.open[p]).length;
      return {
        taskId: epicTaskId(e.issue),
        href: issueUrl(e.issue),
        label: `${t("Epic")} #${e.issue} ${t(e.title)} (${e.priority}, ${status(
          epicStatus(e),
        )}, ${epicPercent(e)}%, ${t("{start} to {end}", {
          start: w.start,
          end: w.end,
        })}). ${t("{done} of {total} done", {
          done: e.done.length,
          total: open + e.done.length,
        })}. ${untagged(t(e.note))}`,
      };
    }),
    ...MILESTONES.map((m) => ({
      taskId: milestoneTaskId(m.id),
      href: m.href,
      label: `${m.date}: ${t(m.label)}. ${t(m.detail)}`,
    })),
  ];
}

/**
 * Every open issue and how far it is, for /docs/roadmap: how many of its tasks
 * were found done in the code on ROADMAP_PLANNED_ON, not how many boxes are
 * ticked. The titles are the issues' own, as on GitHub. #725 (the plan) and
 * the epics are not in it.
 */
export const ISSUE_PROGRESS: Readonly<
  Record<number, { title: string; status: Status; done: number; total: number }>
> = {
  16: {
    title: "CDISC SDTM export for regulatory submissions (FDA / PMDA / EMA)",
    status: "planned",
    done: 0,
    total: 4,
  },
  20: {
    title:
      "Ingest clinical guidelines (AWMF Leitlinien) as Layer 6 via Docling + Neo4j GraphRAG",
    status: "in-progress",
    done: 0,
    total: 8,
  },
  182: {
    title:
      "German National EUDI Wallet + update #72 citizen consent demo, EHDS Integration Platform",
    status: "in-progress",
    done: 13,
    total: 33,
  },
  204: {
    title:
      "Non-repudiable contract agreements: eIDAS-sealed data permits + detached agreement evidence for DSP 2025-1",
    status: "in-progress",
    done: 2,
    total: 16,
  },
  338: {
    title:
      "Specifications are documents, not oracles: 1 of 8 can fail a build, and API drift has doubled since August",
    status: "in-progress",
    done: 13,
    total: 28,
  },
  413: {
    title:
      "Lab reports: specimen type end to end and ISO 15189:2022 report content (7.4.1.6 to 7.4.1.8)",
    status: "planned",
    done: 0,
    total: 12,
  },
  442: {
    title:
      "Flexible Server: narrow the firewall to the ACA egress IP, verify TLS certificates, and move the CFM agents' DSN (#412 follow-up)",
    status: "in-progress",
    done: 7,
    total: 10,
  },
  473: {
    title:
      "Klarbefund: Connect to EHDS, sign in with a QR code from the patient screen",
    status: "in-progress",
    done: 10,
    total: 15,
  },
  475: {
    title:
      "A research identity per patient: researchers see a pseudonym, never a name or a birth date",
    status: "in-progress",
    done: 3,
    total: 10,
  },
  478: {
    title:
      "Klarbefund into the real ePA: find a statutory health insurer to partner with",
    status: "in-progress",
    done: 2,
    total: 7,
  },
  513: {
    title: "Klarbefund: scan rows still unread after the 2026-10-04 audit",
    status: "in-progress",
    done: 2,
    total: 10,
  },
  557: {
    title:
      "Keycloak 27: major upgrade and wallet support (OID4VCI issuance, OID4VP verification) for the citizen side",
    status: "planned",
    done: 0,
    total: 16,
  },
  571: {
    title:
      "After the load and stress tests: Neo4j and /api/graph first, then the UI, the faults found, and the remaining runs",
    status: "in-progress",
    done: 17,
    total: 21,
  },
  585: {
    title:
      "Log volume and cost: EDC retry backoff, a clean week under 200 MB/day, volume alert, first bill (#418 Phase A)",
    status: "planned",
    done: 0,
    total: 4,
  },
  586: {
    title:
      "Operations: traces and structured logs in the UI, EDC and Keycloak; alert rules; console logs to the collector (#418 Plane 1)",
    status: "in-progress",
    done: 2,
    total: 9,
  },
  587: {
    title:
      "Audit trail: every data access on the chain, write-once evidence copy, signed digest, export, Trust Center status (#418 Plane 2)",
    status: "in-progress",
    done: 0,
    total: 5,
  },
  649: {
    title:
      "An Iceberg table catalog (Gravitino or Polaris) behind the OMOP data plane; HealthDCAT-AP stays the dataspace catalogue",
    status: "planned",
    done: 0,
    total: 6,
  },
  655: {
    title:
      "Klarbefund evidence: open items after the 2026-10-15 run (independent pentest, pilot, MDR opinion, operator documents, next result types)",
    status: "in-progress",
    done: 5,
    total: 13,
  },
  696: {
    title:
      "Art. 71 opt-out, after #694: the permit date, other holders, the data plane exception, and the last proposal-era labels",
    status: "planned",
    done: 0,
    total: 4,
  },
  697: {
    title:
      "EHDS implementing acts 2026: dataset descriptions to 2026/2098 and HealthDCAT-AP Release 8, Art. 78 label, Art. 75 HealthData@EU, new Chapter IV duties",
    status: "in-progress",
    done: 3,
    total: 8,
  },
  708: {
    title:
      "EUDI Wallet sign-in to Implementing Regulation (EU) 2026/2099: SD-JWT VC, encrypted responses, the PID bound to one record",
    status: "in-progress",
    done: 5,
    total: 7,
  },
  709: {
    title:
      "European Business Wallet: a person applies for a data permit on behalf of an organisation, and the access body verifies the mandate",
    status: "planned",
    done: 0,
    total: 7,
  },
  711: {
    title:
      "Run the DSP compatibility kit against a Simpl-Open connector, both directions",
    status: "in-progress",
    done: 1,
    total: 5,
  },
  712: {
    title:
      "Healthcare attribute attestations (2026/2099) and health professionals signing in with a wallet",
    status: "planned",
    done: 0,
    total: 3,
  },
  713: {
    title:
      "Art. 75 HealthData@EU: a national contact point adapter over eDelivery",
    status: "in-progress",
    done: 0,
    total: 9,
  },
  714: {
    title:
      "Art. 79 EU dataset catalogue: publish the HealthDCAT-AP catalogue for harvesting",
    status: "in-progress",
    done: 0,
    total: 6,
  },
  715: {
    title: "Art. 78 quality and utility label in the dataset metadata",
    status: "planned",
    done: 0,
    total: 3,
  },
  716: {
    title:
      "Art. 73 secure processing environment: an isolated workspace per permit, results released after review",
    status: "in-progress",
    done: 2,
    total: 7,
  },
  717: {
    title:
      "Applications under Chapter IV: Art. 54 prohibited purposes, Art. 81 complaints, Art. 70 templates",
    status: "planned",
    done: 0,
    total: 4,
  },
  718: {
    title:
      "Art. 7 portability in the European exchange format, on the current HL7 Europe guides",
    status: "in-progress",
    done: 3,
    total: 6,
  },
  719: {
    title:
      "HealthDCAT-AP Release 8 as a profile of Simpl's DCAT-AP model and resource descriptions",
    status: "planned",
    done: 0,
    total: 3,
  },
  720: {
    title:
      "A data permit carried out as bilateral contracts: one Art. 68 permit, one DSP agreement per holder",
    status: "planned",
    done: 0,
    total: 4,
  },
  721: {
    title:
      "The Art. 71 opt-out at the holder's connector: a person filter at handover, and other holders",
    status: "planned",
    done: 0,
    total: 4,
  },
  722: {
    title:
      "Several access bodies, several Governance Authorities: two federated data spaces",
    status: "planned",
    done: 0,
    total: 3,
  },
  723: {
    title:
      "Art. 62 fees against Simpl's monetisation model (BP02E, BP14): map and comment",
    status: "planned",
    done: 0,
    total: 2,
  },
  724: {
    title:
      "DOME marketplace: health analytics services findable, usable only inside an SPE (BP02F, BP02G, SA12)",
    status: "planned",
    done: 0,
    total: 3,
  },
  760: {
    title:
      "My own data in my EHDS record: Klarbefund lab values and Apple Health trends in the Patient Journey",
    status: "in-progress",
    done: 5,
    total: 11,
  },
  782: {
    title:
      "Multilingual demonstrator and national EHDS implementation profiles: effort analysis and phasing",
    status: "in-progress",
    done: 9,
    total: 10,
  },
  833: {
    title:
      "SPE follow-ups after phase 21: start on demand, off-hours test, ingest restarts, permit hashes on /admin/policies",
    status: "in-progress",
    done: 7,
    total: 8,
  },
  839: {
    title:
      "Developer manual: gaps found while documenting the SDLC and API tests",
    status: "in-progress",
    done: 12,
    total: 14,
  },
  884: {
    title:
      "HealthDCAT-AP validator applies Dataset shapes to the catalogue (dcat:Catalog subClassOf dcat:Dataset), still in Release 9 (upstream healthdcat-ap#71)",
    status: "in-progress",
    done: 3,
    total: 6,
  },
  888: {
    title:
      "Azure: a data plane that serves HttpData assets, and siglet token renewal",
    status: "done",
    done: 4,
    total: 4,
  },
  889: {
    title:
      "Standard policies on the connector: SPE routing for the permit policy, then the seed (ADR-077)",
    status: "in-progress",
    done: 3,
    total: 5,
  },
  890: {
    title:
      "Negotiate and transfer pages: own rows first, finish a transfer, translate the demo note",
    status: "in-progress",
    done: 0,
    total: 3,
  },
  891: {
    title: "Azure participant contexts stay CREATED after activation",
    status: "in-progress",
    done: 2,
    total: 3,
  },
  894: {
    title:
      "One data journey dashboard: offer, contract, transfer, SPE import and policy enforcement in one list",
    status: "in-progress",
    done: 4,
    total: 7,
  },
  915: {
    title:
      "SPE import on Azure: load a transfer as a sealed extract through the Trustee",
    status: "in-progress",
    done: 0,
    total: 6,
  },
  928: {
    title:
      "Enforce the EHDS policy constraints in the connector, not only in the hub",
    status: "planned",
    done: 0,
    total: 4,
  },
  929: {
    title: "Federated catalogue: crawl the connectors' live offers on EDC 1.0",
    status: "planned",
    done: 0,
    total: 3,
  },
  934: {
    title:
      "Simpl interoperability on one use case: AlphaKasse rewards an active year",
    status: "in-progress",
    done: 7,
    total: 13,
  },
  972: {
    title:
      "Protocol versions: DSP 2025-1 errata, DCP 1.0.1 and Data Plane Signaling 1.0 against the hub",
    status: "in-progress",
    done: 1,
    total: 5,
  },
  995: {
    title:
      "Citizen Information Point without sign-in: an ADR that supersedes ADR-044 for /information",
    status: "planned",
    done: 0,
    total: 5,
  },
  996: {
    title:
      "TEHDAS2 D8.2 significant findings: the access body assesses, the person is told",
    status: "planned",
    done: 0,
    total: 6,
  },
  997: {
    title:
      "TEHDAS2 wave 3: re-rate the seven guidelines on their final versions",
    status: "in-progress",
    done: 0,
    total: 4,
  },
  998: {
    title:
      "TEHDAS2 data enrichment (M5.4): return enriched datasets to the access body",
    status: "blocked",
    done: 0,
    total: 3,
  },
  999: {
    title:
      "TEHDAS2 D7.2: anonymisation beyond k ≥ 5 suppression: generalisation and synthetic data",
    status: "planned",
    done: 0,
    total: 4,
  },
  1030: {
    title:
      "Data users: the signed-in person must be named in the permit, and sign in with a second factor (TEHDAS2 D7.1, D7.4)",
    status: "in-progress",
    done: 2,
    total: 3,
  },
  1031: {
    title:
      "Permit lifecycle to D6.4: statuses, a decision card, versions and amendments, a decision per dataset",
    status: "planned",
    done: 0,
    total: 5,
  },
  1033: {
    title:
      "HealthDCAT-AP: serve geographical coverage, collection purpose, data language and publisher type (TEHDAS2 D5.1)",
    status: "in-progress",
    done: 2,
    total: 5,
  },
  1043: {
    title:
      "CFM fork, patch a: the agents' token exchange runs against Keycloak, not only jwtlet",
    status: "in-progress",
    done: 2,
    total: 4,
  },
  1044: {
    title:
      "CFM fork, patch b/c: the IdentityHub and EDC-V agents provision for IdentityHub's STS",
    status: "in-progress",
    done: 2,
    total: 4,
  },
  1045: {
    title:
      "CFM fork, patch d: dispose carries the participant context id to the agents",
    status: "in-progress",
    done: 2,
    total: 4,
  },
  1046: {
    title:
      "CFM fork, patch e: the EDC-V agent accepts 204 when a participant context is deleted",
    status: "blocked",
    done: 3,
    total: 4,
  },
  1047: {
    title:
      "CFM fork, patch f: the issuer holder is keyed by the participant context id",
    status: "in-progress",
    done: 2,
    total: 4,
  },
  1074: {
    title:
      "API docs follow-up: what the check of 2026-11-11 found in the hub and left open",
    status: "in-progress",
    done: 14,
    total: 15,
  },
  1105: {
    title:
      "CFM fork, patch g: the onboarding agent accepts 204 when a credential is revoked",
    status: "blocked",
    done: 3,
    total: 4,
  },
  1120: {
    title:
      "Care between providers: the hospital's discharge report and lab results reach the GP, the person sees and restricts who reads them (Art. 8, 9, 11 to 15)",
    status: "in-progress",
    done: 1,
    total: 15,
  },
  1123: {
    title:
      "National health data with a research partner: it stays at the source; the hub takes descriptions, aggregates and counts",
    status: "in-progress",
    done: 5,
    total: 8,
  },
  1132: {
    title:
      "SPE workspace per permit: a notebook with pre-approved tools, the permit's data and storage, inside the confidential container (TEHDAS2 D7.1, D7.4)",
    status: "planned",
    done: 0,
    total: 12,
  },
  1133: {
    title:
      "SPE airlock: exports and imports reviewed by the access body, with automatic disclosure checks and file hashes on the audit chain (TEHDAS2 D7.1, D7.4)",
    status: "planned",
    done: 0,
    total: 10,
  },
  1144: {
    title:
      "EEHRxF: validate what /eehrxf claims, on the current HL7 Europe guides (E1 of #1143)",
    status: "in-progress",
    done: 8,
    total: 11,
  },
  1145: {
    title:
      "A cancer journey on the HL7 Europe Common Cancer Model, in FHIR and OMOP (E7 of #1143)",
    status: "planned",
    done: 0,
    total: 10,
  },
  1167: {
    title: "NeDRex (REPO4EU) mapping test and call on 19 January 2027",
    status: "in-progress",
    done: 6,
    total: 10,
  },
  1216: {
    title: "PDF/A presentedForm for the FHIR documents",
    status: "planned",
    done: 0,
    total: 2,
  },
  1220: {
    title:
      "Primary-use FHIR REST API for the person's own record (Annex II), outside the secondary-use facade",
    status: "planned",
    done: 0,
    total: 3,
  },
  1221: {
    title: "EPrescription and eDispensation documents (Annexes V and VI)",
    status: "planned",
    done: 0,
    total: 9,
  },
  1223: {
    title: "Imaging: ImagingStudy, imaging report and DICOMweb (Annex VII)",
    status: "planned",
    done: 0,
    total: 2,
  },
  1236: {
    title:
      "Federated SPEs to the draft Art. 73 implementing act: aggregates only, suppression per SPE, log retention, federation ADR",
    status: "in-progress",
    done: 10,
    total: 13,
  },
  1275: {
    title:
      "SPE: the access body checks the extract before it is loaded, and stays in charge before and after (ADR-101)",
    status: "planned",
    done: 0,
    total: 10,
  },
  1284: {
    title:
      "Guidelines: extract recommendations, not chunks, verbatim wording, explicit polarity, a zero gate, and no register scraping",
    status: "in-progress",
    done: 1,
    total: 31,
  },
  1285: {
    title: "Upgrade CFM to v0.1.0: two forks, cfm and cfm-dataspace",
    status: "in-progress",
    done: 9,
    total: 10,
  },
  1342: {
    title:
      "Admin: what an operator of the hub needs to see (the nine gaps from #1336)",
    status: "in-progress",
    done: 9,
    total: 13,
  },
  1384: {
    title:
      "L5 ontology backbone: real SNOMED CT hierarchy, correct ICD-10 mappings, German code systems, LinkML schema",
    status: "planned",
    done: 0,
    total: 27,
  },
  1386: {
    title:
      "OpenEHR as an EHDS source: integration plan for the Integration Hub and open-source contribution plan (#1385)",
    status: "in-progress",
    done: 46,
    total: 58,
  },
  1389: {
    title: "Eclipse incubation proposal: Eclipse Health Integration Hub",
    status: "in-progress",
    done: 6,
    total: 8,
  },
  1430: {
    title:
      "Fewer hops per negotiation on Azure: measure, cache, warm up, push the agreement",
    status: "in-progress",
    done: 1,
    total: 6,
  },
  1432: {
    title:
      "FHIR to OMOP IG 2.0.0: differential test of its StructureMaps against our FHIR to OMOP Cypher, results as HealthDCAT-AP datasets",
    status: "in-progress",
    done: 4,
    total: 14,
  },
  1449: {
    title:
      "HL7 feedback on the FHIR to OMOP IG 2.0.0: five Jira tickets, where and how to file them",
    status: "blocked",
    done: 8,
    total: 9,
  },
  1451: {
    title:
      "Load, stress and scalability test of EDC 1.0.0 on Azure, from inside the cluster",
    status: "in-progress",
    done: 6,
    total: 7,
  },
  1452: {
    title: "Upstream release: eclipse-dataspacetck/dcp-tck v1.3.1",
    status: "planned",
    done: 0,
    total: 3,
  },
  1465: {
    title:
      "Move the hub off 256-bit curves and RSA-2048 after the NSA and BSI warnings: own TLS proxy, keys, credentials",
    status: "in-progress",
    done: 10,
    total: 23,
  },
  1568: {
    title: "Upstream release: eclipse-dataspacetck/dps-tck v1.4.0",
    status: "planned",
    done: 0,
    total: 3,
  },
  1578: {
    title:
      "CI after #847: green in under 8 minutes, no test run twice, no deploy without a change",
    status: "in-progress",
    done: 12,
    total: 18,
  },
  1581: {
    title:
      "Make the hub's data fit for the AI assistant: record status, basis of the answer, provenance, data checks",
    status: "in-progress",
    done: 4,
    total: 9,
  },
};

/** The open discussions on GitHub and the issues each led to; process marks
 *  the ones about how the project works, not what it builds. */
export const DISCUSSIONS: readonly {
  number: number;
  title: string;
  issues: readonly number[];
  process?: boolean;
}[] = [
  {
    number: 1450,
    title: "Open Health Stack Software Foundation (Linux Foundation)",
    issues: [],
  },
  {
    number: 1428,
    title:
      "FHIR to OMOP IG 2.0.0 (STU 1): test its StructureMaps against our FHIR→OMOP step and publish research results as HealthDCAT-AP + OMOP",
    issues: [1432],
  },
  {
    number: 1385,
    title: "openEHR clinical data repositories as EHDS participants",
    issues: [1386],
  },
  {
    number: 1383,
    title:
      "EHDS priority categories: reference EURIDICE for exchange, evaluate SYNDERAI for synthetic data",
    issues: [1144, 718, 1120],
  },
  {
    number: 1325,
    title:
      "Project draft: medical devices with an AAS beside the FHIR Device, joined by the UDI (HealthTrack-X and the EHDS)",
    issues: [],
  },
  {
    number: 1324,
    title:
      "Project draft: a medicine-shortage early warning from EHDS dispensation statistics and HealthTrack-X supply data",
    issues: [1221],
  },
  {
    number: 1323,
    title:
      "HealthTrack-X after its funding: is it Tractus-X, what is its status, and which of its use cases belong in the EHDS?",
    issues: [1221],
  },
  {
    number: 1319,
    title:
      "Early attestation is broken: what it means for the SPE's attestation and key release",
    issues: [],
  },
  {
    number: 1280,
    title:
      "The Gaia-X Data Transfer Agent and EN 18235: what does it implement, how does it relate to EDC 1.0 and siglet, where does it fit in the EHDS, and why another identity path?",
    issues: [888],
  },
  {
    number: 1195,
    title:
      "openEHR in the hub or in Klarbefund? Options, and whether openEHR is usable in Germany and the EU",
    issues: [1171, 1174, 1386],
  },
  {
    number: 1192,
    title:
      'Is there a "SQL on FHIR" for graphs? FHIR and OMOP tools for graph databases in an EHDS hub',
    issues: [],
  },
  {
    number: 1163,
    title:
      "Evaluating medical studies for the processing environment: which studies are well made, how far behind are guidelines, and can a model rate them?",
    issues: [20],
  },
  {
    number: 1148,
    title:
      "Ambulance to hospital in a health dataspace: Dataspace4Health (Gaia-X, Luxembourg), Gaia-X 4 AMS and Cologne",
    issues: [],
  },
  {
    number: 1143,
    title:
      "EHRxF for the Integration Hub roadmap: should we add epics for the European exchange format, and which ones?",
    issues: [1144, 1145],
  },
  {
    number: 1139,
    title: "IDTA AAS submodels in a health dataspace: devices only?",
    issues: [],
  },
  {
    number: 1138,
    title:
      "Apple's Health AI study with OpenEvidence vs. Klarbefund: what it means for us, and what Europe doesn't get",
    issues: [1132, 1133],
  },
  {
    number: 1092,
    title:
      "EDC 1.0 migration: what we learned, and whether to start now on an RC or wait for 1.0.0 final",
    issues: [881, 930],
  },
  {
    number: 1059,
    title: "Rust vs. Java for the EDC components: what it would save, measured",
    issues: [],
  },
  {
    number: 895,
    title:
      "Looking for partners: EHDS secondary use on DSP, DCP and Simpl, who wants to test, build or bid together?",
    issues: [],
    process: true,
  },
  {
    number: 780,
    title:
      "Agent safety: the 5-step model and the four cross-company functions, applied to EHDS",
    issues: [],
  },
  {
    number: 776,
    title:
      "FHIR and OMOP tooling: which free tools should this demo use, where, and why? (Microsoft's five FHIR projects and alternatives)",
    issues: [],
  },
  {
    number: 701,
    title:
      "Simpl-Open vs. this EHDS hub: DOME Marketplace, Monetisation, identity and where EHDS does not fit (28 Oct Community Preview)",
    issues: [934, 711],
  },
  {
    number: 650,
    title: "How EHDS address the Data Catalog Wars?",
    issues: [649],
  },
  {
    number: 265,
    title:
      "Persona graph views do not answer the persona's question: problem statement, requirements, and a path to one view per role",
    issues: [271],
  },
  {
    number: 110,
    title: "Making EHDS Demo/Integration specifications enforceable",
    issues: [338],
  },
  {
    number: 56,
    title:
      "A practical token-saving playbook for agentic Claude Code workflows",
    issues: [],
    process: true,
  },
  { number: 55, title: "Docs refactoring", issues: [], process: true },
  {
    number: 51,
    title:
      "Methodology comparison: current ADR-driven workflow vs. GitHub Spec-Kit (SDD) vs. BMAD Method",
    issues: [],
    process: true,
  },
  {
    number: 7,
    title: "Welcome to EHDS Demo Discussions!",
    issues: [],
    process: true,
  },
];
