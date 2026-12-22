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
 * The draft implementing regulation on secure processing environments
 * (Regulation (EU) 2025/327, Art. 73(5); draft Ares(2026)10903532, published
 * for feedback on 23 November 2026, applies from 26 March 2029), article by
 * article, with what this demo does about each requirement (#1225, #1236).
 *
 * English is the key; translations live in ui/src/messages/<lang>/compliance.json.
 * The hub is a demonstrator with synthetic data, so "met" means the mechanism
 * works in the demo, not that an operator is compliant.
 */

export type SpeActStatus = "met" | "partial" | "gap" | "na";

export interface SpeActEvidence {
  label: string;
  href: string;
}

export interface SpeActRequirement {
  id: string;
  chapter: "lifecycle" | "operations" | "federation";
  article: string;
  requirement: string;
  demo: string;
  status: SpeActStatus;
  evidence: SpeActEvidence[];
}

const REPO = "https://github.com/ma3u/MinimumViableHealthDataspacev2";
const adr = (n: string, file: string): SpeActEvidence => ({
  label: `ADR-${n}`,
  href: `${REPO}/blob/main/docs/ADRs/${file}`,
});
const issue = (n: number): SpeActEvidence => ({
  label: `#${n}`,
  href: `${REPO}/issues/${n}`,
});
const page = (label: string, href: string): SpeActEvidence => ({
  label,
  href,
});

const ADR_045 = adr(
  "045",
  "ADR-045-observability-and-regulatory-audit-trail.md",
);
const ADR_068 = adr(
  "068",
  "ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md",
);
const ADR_069 = adr(
  "069",
  "ADR-069-two-spe-workspaces-as-aci-confidential-containers.md",
);
const ADR_072 = adr("072", "ADR-072-spe-workspaces-start-on-demand.md");
const ADR_100 = adr(
  "100",
  "ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md",
);
const ADR_105 = adr(
  "105",
  "ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md",
);
const ADR_106 = adr(
  "106",
  "ADR-106-bolt-requires-the-coordinators-client-certificate.md",
);
const ATTESTATION = page("SPE attestation", "/admin/attestation");
const AUDIT = page("Audit & Provenance", "/admin/audit");
const QUERY = page("Federated query", "/query");
const SPE_GUIDE = page(
  "SPE developer guide",
  "/docs/developer/secure-processing-environment",
);
const TOOLS_AND_STANDARDS = page(
  "Tools and standards",
  `${REPO}/blob/main/docs/developer/spe-tools-and-standards.md`,
);

export const DRAFT_ACT_URL =
  "https://ec.europa.eu/info/law/better-regulation/have-your-say/initiatives/17192-European-Health-Data-Space-requirements-for-secure-processing-environments_en";
export const OUR_FEEDBACK_URL =
  "https://ec.europa.eu/info/law/better-regulation/have-your-say/initiatives/17192-European-Health-Data-Space-requirements-for-secure-processing-environments/F33583920_en";

export const SPE_ACT_REQUIREMENTS: SpeActRequirement[] = [
  {
    id: "instance",
    chapter: "lifecycle",
    article: "Art. 3",
    requirement:
      "A separate instance for each data permit, cut off from other instances and networks, set up as the permit says.",
    demo: "One confidential workspace per data holder, not yet one per permit; the workspaces are reached over TLS on public addresses, not inside a private network.",
    status: "partial",
    evidence: [ATTESTATION, ADR_069, issue(1132)],
  },
  {
    id: "staging",
    chapter: "lifecycle",
    article: "Art. 4",
    requirement:
      "A separate staging area where holders and users import data and code, checked and prepared by the access body first.",
    demo: "A user's import waits in the workspace's staging area, outside its data, until the access body approves it on the EHDS Approval page; a refusal removes it. Holders' data arrives encrypted and its fingerprint is part of the permit.",
    status: "met",
    evidence: [page("EHDS Approval", "/compliance"), ADR_068, issue(1236)],
  },
  {
    id: "verify-instance",
    chapter: "lifecycle",
    article: "Art. 5(1), (2)",
    requirement:
      "Before access and throughout the permit, verify that the instance and its tools match the permit.",
    demo: "The processor's signed report must match the permit's policy hash before the key is released, again at every start.",
    status: "met",
    evidence: [ATTESTATION, ADR_069],
  },
  {
    id: "named-persons",
    chapter: "lifecycle",
    article: "Art. 5(3), (4)",
    requirement:
      "Only the persons named in the permit get in, through a secure interface, kept apart when one person holds several permits.",
    demo: "Only the persons the permit's application names may query or analyse under it; one key per workspace still serves several permits.",
    status: "partial",
    evidence: [page("EHDS Approval", "/compliance"), issue(1132)],
  },
  {
    id: "tools",
    chapter: "lifecycle",
    article: "Art. 6",
    requirement:
      "Data-science and statistics tools, and tools to work together, inside each instance.",
    demo: "Statistical requests (Art. 69), OMOP analytics and plain-language queries, all with small counts hidden; they run on the hub's graph, not inside a workspace, and there is no notebook or shared workspace.",
    status: "partial",
    evidence: [
      page("Statistical requests", "/requests"),
      page("OMOP analytics", "/analytics"),
      QUERY,
      issue(1132),
    ],
  },
  {
    id: "export",
    chapter: "lifecycle",
    article: "Art. 7",
    requirement:
      "Nothing leaves without the access body's approval, with automatic and manual checks that only non-personal data goes out.",
    demo: "Counts below 5 are hidden automatically; there is no export request and review yet.",
    status: "partial",
    evidence: [QUERY, issue(1133)],
  },
  {
    id: "deletion",
    chapter: "lifecycle",
    article: "Art. 8",
    requirement:
      "When the permit ends, access stops at once and the instance is deleted within six months, verifiably.",
    demo: "A revoked or expired permit stops a data user's access at once; the workspace and its data are not yet stopped or deleted with it, and a deletion is inferred, not verified.",
    status: "partial",
    evidence: [ADR_072, issue(833)],
  },
  {
    id: "documentation",
    chapter: "operations",
    article: "Art. 9(1), (2)",
    requirement:
      "Public documentation of how the requirements are met, and a public list of the tools offered.",
    demo: "Design, decisions and the operator's runbook are public, with a list of the hardware, software and tools a workspace offers.",
    status: "met",
    evidence: [SPE_GUIDE, TOOLS_AND_STANDARDS, ADR_068],
  },
  {
    id: "outages",
    chapter: "operations",
    article: "Art. 9(3)",
    requirement: "Tell users about outages and planned maintenance.",
    demo: "The query page says when workspaces are starting and how long it takes.",
    status: "partial",
    evidence: [QUERY, ADR_072],
  },
  {
    id: "access-management",
    chapter: "operations",
    article: "Art. 10",
    requirement:
      "Role-based access derived from the permit, unique identities and strong authentication for every user.",
    demo: "Roles from the identity provider and EUDI Wallet sign-in; the demo's passwords are public on purpose.",
    status: "partial",
    evidence: [page("Sign in", "/auth/signin")],
  },
  {
    id: "security",
    chapter: "operations",
    article: "Art. 11",
    requirement:
      "Security management, incident reporting, records of where data is hosted, and the power to stop processing at once.",
    demo: "Hosting region on record (West Europe) and a stop button per workspace; no security management system, as befits a demo.",
    status: "partial",
    evidence: [ATTESTATION],
  },
  {
    id: "operator-no-access",
    chapter: "operations",
    article: "Art. 12",
    requirement:
      "A third-party operator does not access the personal data it hosts.",
    demo: "Confidential computing keeps the cloud operator out of the workspace's memory; the key broker is run for the access body, still in the hub's own subscription.",
    status: "met",
    evidence: [ATTESTATION, ADR_068],
  },
  {
    id: "encryption",
    chapter: "operations",
    article: "Art. 13",
    requirement:
      "Instances isolated from each other, data encrypted at rest and in transit.",
    demo: "Each workspace is its own confidential container group; the extract is encrypted and every connection uses TLS.",
    status: "met",
    evidence: [ADR_069, SPE_GUIDE],
  },
  {
    id: "api",
    chapter: "operations",
    article: "Art. 14(1)",
    requirement:
      "An API with standard file types, documentation, input validation, logging and versioning.",
    demo: "Documented, validated query API; no import or export of files.",
    status: "partial",
    evidence: [page("API reference", "/docs/developer/api")],
  },
  {
    id: "batch",
    chapter: "operations",
    article: "Art. 14(3)",
    requirement:
      "Batch jobs with the same output checks as interactive work, and a way to follow their status.",
    demo: "A statistical request is submitted, approved by the access body and then answered, with its status shown at every step and the same small-count checks as an interactive query.",
    status: "met",
    evidence: [page("Statistical requests", "/requests"), QUERY],
  },
  {
    id: "supervision",
    chapter: "operations",
    article: "Art. 15",
    requirement:
      "The access body can look into the environment to supervise it and step in.",
    demo: "The access body sees attestation, policies and the audit chain.",
    status: "met",
    evidence: [ATTESTATION, AUDIT],
  },
  {
    id: "logs",
    chapter: "operations",
    article: "Art. 16(1) to (3)",
    requirement:
      "Tamper-evident, write-once logs of sign-in, access, imports, processing, exports and administration.",
    demo: "A hash-chained audit log of queries, attestation, key release, loading, deletion, imports and administrative actions (start, stop, revocation, decisions, reviews); sign-in is not yet on it, and it is not in write-once storage.",
    status: "partial",
    evidence: [AUDIT, ADR_045],
  },
  {
    id: "log-retention",
    chapter: "operations",
    article: "Art. 16(4)",
    requirement:
      "Keep logs five years, or one year after the permit ends if that is shorter.",
    demo: "Under a data permit, entries are kept until one year after it ends, at most five years and never less than one; without a permit, one year.",
    status: "met",
    evidence: [
      AUDIT,
      page(
        "Retention policy",
        `${REPO}/blob/main/docs/audit-retention-policy.md`,
      ),
      issue(1236),
    ],
  },
  {
    id: "audits",
    chapter: "operations",
    article: "Art. 17",
    requirement:
      "Records of each instance's life, and internal and external audits.",
    demo: "Start, load and deletion of each workspace are on the audit chain; there is no audit programme.",
    status: "partial",
    evidence: [AUDIT],
  },
  {
    id: "federation-members",
    chapter: "federation",
    article: "Art. 18(1)",
    requirement: "Publish which environments belong to the federation.",
    demo: "Both workspaces are published as HealthDCAT-AP data services in one register, with their membership status, public as JSON-LD and shown on the catalogue (ADR-100).",
    status: "met",
    evidence: [
      page("Catalog", "/catalog"),
      page(
        "Register (JSON-LD)",
        "https://ma3u.github.io/MinimumViableHealthDataspacev2/federation/members.jsonld",
      ),
      ADR_100,
    ],
  },
  {
    id: "common-models",
    chapter: "federation",
    article: "Art. 18(2)(a), (b)",
    requirement:
      "Common data models, terminologies, units and metadata, documented with their versions.",
    demo: "OMOP CDM 5.4, FHIR R4 (4.0.1) and HealthDCAT-AP Release 9 are listed with their versions in one place; the LOINC and SNOMED CT releases and the versions of code mappings are not yet pinned.",
    status: "partial",
    evidence: [TOOLS_AND_STANDARDS, issue(1219)],
  },
  {
    id: "federation-identity",
    chapter: "federation",
    article: "Art. 18(2)(c), (d)",
    requirement:
      "User management that works across the federation, and encrypted, authenticated traffic between instances.",
    demo: "Mutual TLS between the coordinator and each workspace, live since 2026-11-29: a workspace's server key comes from Trustee, released only to its attested workload (ADR-105), and its gateway and Bolt accept only the coordinator's client certificate, signed by the SPE CA (ADR-106). Not yet: the CA is still the operator's, not the access body's, the workspaces do not authenticate each other, and there is no user management across the federation.",
    status: "partial",
    evidence: [ADR_100, ADR_105, ADR_106, issue(1236)],
  },
  {
    id: "local-only",
    chapter: "federation",
    article: "Art. 18(2)(e), (g)",
    requirement:
      "Run the analysis where the data is, and never move source data between instances.",
    demo: "Each workspace runs the query itself; a list of records about persons is never asked of a workspace, and only counts, masked per workspace, reach the coordinator.",
    status: "met",
    evidence: [
      QUERY,
      page(
        "Federation rules",
        `${REPO}/blob/main/docs/architecture/federation.md#privacy-rules-on-the-federated-query-path`,
      ),
      issue(1236),
    ],
  },
  {
    id: "federation-logs",
    chapter: "federation",
    article: "Art. 18(2)(f)",
    requirement: "Logging across the federation, joining each instance's logs.",
    demo: "The coordinator collects every workspace's events into one audit chain, and every federated query carries one id into its audit record and into each workspace's transaction (ADR-100).",
    status: "met",
    evidence: [AUDIT, ADR_100],
  },
  {
    id: "federated-learning",
    chapter: "federation",
    article: "Art. 19",
    requirement:
      "For federated learning, train locally and exchange only model updates.",
    demo: "Not offered.",
    status: "na",
    evidence: [],
  },
  {
    id: "governance",
    chapter: "federation",
    article: "Art. 20",
    requirement:
      "A written agreement on roles, admission, exclusion and incidents in the federation.",
    demo: "A versioned agreement between the fictional parties covers roles, admission, technical rules, suspension, incidents, change and exit; the mutual TLS and the workspace gateway it names are still to come (ADR-100 steps 3 and 4).",
    status: "partial",
    evidence: [
      page(
        "Federation agreement",
        `${REPO}/blob/main/docs/governance/federation-agreement.md`,
      ),
      ADR_100,
    ],
  },
];

export const CHAPTER_TITLE: Record<SpeActRequirement["chapter"], string> = {
  lifecycle: "Chapter II: the instance from start to deletion",
  operations: "Chapter III: operations, security and logs",
  federation: "Chapter IV: federations of environments",
};

export const STATUS_LABEL: Record<SpeActStatus, string> = {
  met: "Met in the demo",
  partial: "Partly met",
  gap: "Not yet",
  na: "Not offered",
};

/** How many requirements have each status. */
export function countByStatus(
  rows: SpeActRequirement[] = SPE_ACT_REQUIREMENTS,
): Record<SpeActStatus, number> {
  const out: Record<SpeActStatus, number> = {
    met: 0,
    partial: 0,
    gap: 0,
    na: 0,
  };
  for (const r of rows) out[r.status] += 1;
  return out;
}

/** The interface texts of the page, for the translation test. */
const SPE_ACT_UI_TEXTS = [
  "SPE requirements",
  "The draft implementing act on secure processing environments, article by article, against this demo",
  "In November 2026 the Commission published the draft rules that every secure processing environment must follow from 26 March 2029 (EHDS Art. 73(5)). This page lists them in plain words and shows what this demo does about each one. The demo holds synthetic data only: green means the mechanism works here, not that a real operator is compliant.",
  "Read the draft act",
  "Our feedback",
  "Requirement",
  "In the demo",
  "Evidence",
  "Show",
  "All",
  "{n} requirements",
  "Protocol TCK",
  "SPE attestation",
  "Audit & Provenance",
];

/** Every text the page shows, for the translation test. */
export function allSpeActTexts(): string[] {
  const set = new Set<string>(SPE_ACT_UI_TEXTS);
  for (const r of SPE_ACT_REQUIREMENTS) {
    set.add(r.requirement);
    set.add(r.demo);
    for (const e of r.evidence) {
      if (!e.label.startsWith("#") && !e.label.startsWith("ADR-")) {
        set.add(e.label);
      }
    }
  }
  for (const v of Object.values(CHAPTER_TITLE)) set.add(v);
  for (const v of Object.values(STATUS_LABEL)) set.add(v);
  return [...set];
}
