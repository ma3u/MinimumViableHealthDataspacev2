#!/usr/bin/env python3
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Keep the documents under docs/ findable and in order on GitHub.

SECTIONS below is the reading order. From it this script writes:

  docs/README.md        the start page: every document, in order, with one line
  docs/ADRs/README.md   every decision, with its status and date
  a block in each page  when it was last updated, the way back to the start
                        page, the previous and next page, and the contents

A document missing from SECTIONS fails the check, so none can be written and
then be found by nobody.

    python3 scripts/gen-docs-index.py                      # write
    python3 scripts/gen-docs-index.py --check              # exit 1 when stale
    python3 scripts/gen-docs-index.py --check --base origin/main
                                                           # also: no page changed
                                                           # and kept its old date

A page's date moves to today when its own text differs from HEAD, never when
only the block does. A new page starts with today; the first dates came from
the git history. The block sits between two comments. gen-docs-content.py
takes it out of the pages it publishes, because the hub draws its own index
and date, so a changed block never makes a translation stale.

Accepted ADRs, texts as they were submitted and a few templates get no block
(NO_BLOCK): they are records or inputs, and stay as they are.
"""
import argparse
import datetime
import glob
import os
import posixpath
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # --root overrides it (tests)
START = "<!-- docs-index:start, written by scripts/gen-docs-index.py -->"
END = "<!-- docs-index:end -->"
_BLOCK = re.escape(START) + r"\n.*?\n" + re.escape(END)
# First alternative: a page that starts with neither a title nor frontmatter.
BLOCK = re.compile(r"\A" + _BLOCK + r"\n\n|\n" + _BLOCK + r"\n", re.S)
DATE = re.compile(r"\*\*Last updated:\*\* (\d{4}-\d{2}-\d{2})")
README = "docs/README.md"
ADR_README = "docs/ADRs/README.md"
OPEN_UP_TO = 12  # contents with more entries start folded
H3_UP_TO = 25  # with more headings than this, only the h2 are listed

# (section, what it is for, [(path below docs/, name, one line)]). The order is
# the reading order: "next" on a page is the line below it here.
SECTIONS = [
    ("Start here", "The hub from the outside, and the first day as a developer.", [
        ("user-guide.md", "User guide", "using the hub, page by page"),
        ("FULL_USER_JOURNEY.md", "The full journey", "from joining to results, with every request and its article"),
        ("persona-journeys.md", "Persona journeys", "what each role does in the hub"),
        ("persona-journeys/registration-identification-exchange.md", "Registration, identification, exchange", "the seven actors, for care and for research"),
        ("persona-journeys/data-user-federated-discovery.md", "A researcher finds data elsewhere", "from the federated catalogue to a transfer"),
        ("graph-explorer.md", "Graph explorer", "what the graph page shows and how it is built"),
        ("onboarding-guide.md", "Onboarding guide", "the first day as a developer"),
        ("developer-guide.md", "Developer guide", "building, running and changing the hub"),
        ("developer/stack-and-environment.md", "Stack and environment", "every service and abbreviation, ports and variables"),
        ("gotchas.md", "Gotchas", "what went wrong before, by date, and how it was solved"),
    ]),
    ("EHDS Regulation", "What Regulation (EU) 2025/327 asks for and what the hub does.", [
        ("ehds/regulation-implementation.md", "What the hub implements", "article by article, with the gaps"),
        ("ehds-article-numbering.md", "Article numbers", "the 2022 proposal against the adopted text"),
        ("ehds/person-journey.md", "The person's journey", "from a paper result to the EHDS record"),
        ("ehds/researcher-journey.md", "The researcher's journey", "from registration to an audited result"),
        ("ehds/bonus-programme-data-flow.md", "Bonus programme", "which data goes where, and what never does"),
        ("ehds/tehdas2-mapping.md", "TEHDAS2", "the 21 guidelines against the hub"),
        ("ehds-data-planes.md", "Data planes", "how FHIR and OMOP data moves"),
        ("simpl-ehds-gap-analysis.md", "Simpl-Open and the EHDS", "what fits, what is missing"),
        ("ehds-operating-company.md", "An operating company", "who could run such a hub"),
    ]),
    ("Architecture and data", "How the parts fit together and what the graph holds.", [
        ("architecture-diagrams.md", "Architecture diagrams", "the pictures, and where their sources are"),
        ("architecture/federation.md", "Federated catalogue", "how datasets of other participants arrive"),
        ("health-dataspace-graph-schema.md", "Graph schema", "all five layers: labels, properties, relations"),
        ("graph-vs-relational-rag.md", "Graph or relational", "when a graph helps with questions in plain language"),
        ("developer/secure-processing-environment.md", "Secure processing environment", "confidential containers and who holds the keys"),
        ("developer/spe-tools-and-standards.md", "SPE tools and standards", "what a workspace offers"),
        ("spe-contrast-migration.md", "Moving the SPE to Contrast", "the plan"),
        ("developer/openehr-demo.md", "openEHR demo", "a hospital's openEHR records in the hub"),
        ("developer/openehr-results.md", "openEHR to FHIR and OMOP", "what arrives when openEHR records are converted, measured"),
        ("developer/post-quantum-cryptography.md", "Post-quantum cryptography", "what new code may use"),
        ("diagrams/README.md", "Diagram sources", "the scripts that draw the pictures"),
        ("ADRs/README.md", "Architecture decisions", "every decision with its status and date"),
        ("adr/0000-template.md", "Template for a decision", "copy it for a new one"),
        ("adr/0001-record-architecture-decisions.md", "Why decisions are recorded", "the first record in that format"),
    ]),
    ("Knowledge bundle", "One short page per service, data model and interface.", [
        ("knowledge/index.md", "Index of the bundle", "what it is and how it is kept"),
        ("knowledge/services/ui.md", "UI", "the Next.js frontend"),
        ("knowledge/services/neo4j-proxy.md", "neo4j-proxy", "FHIR, OMOP and questions over the graph"),
        ("knowledge/services/neo4j.md", "Neo4j", "the knowledge graph"),
        ("knowledge/services/keycloak.md", "Keycloak", "sign-in and roles"),
        ("knowledge/services/postgres.md", "PostgreSQL", "the services' own state"),
        ("knowledge/services/vault.md", "Vault", "keys and secrets"),
        ("knowledge/services/dataplane.md", "Data plane", "push and streaming into a workspace"),
        ("knowledge/services/nats.md", "NATS", "events and crawled catalogues"),
        ("knowledge/services/catalog-crawler.md", "catalog-crawler", "fetches the participants' catalogues"),
        ("knowledge/services/catalog-enricher.md", "catalog-enricher", "writes them into the graph"),
        ("knowledge/datamodels/graph-5layer.md", "The five layers", "the model that joins them"),
        ("knowledge/datamodels/dsp-contract-chain.md", "Contract chain", "layer 1, from offer to transfer"),
        ("knowledge/datamodels/healthdcat-ap.md", "HealthDCAT-AP", "layer 2, the catalogue"),
        ("knowledge/datamodels/fhir-r4-nodes.md", "FHIR R4", "layer 3, the patient record"),
        ("knowledge/datamodels/omop-cdm-nodes.md", "OMOP CDM", "layer 4, for research"),
        ("knowledge/datamodels/openehr-source.md", "openEHR", "an optional source for layers 2 to 4"),
        ("knowledge/datamodels/participant-directory.md", "Participant directory", "the fields discovery needs"),
        ("knowledge/datamodels/secondary-use-opt-out.md", "Opt-out", "how Art. 71 is kept in every query"),
        ("knowledge/datamodels/bonus-programme-consent.md", "Bonus programme consent", "consent and withdrawal"),
        ("knowledge/apis/nextjs-api-routes.md", "API routes", "the rules every route follows"),
        ("knowledge/apis/neo4j-proxy-endpoints.md", "Proxy endpoints", "what the bridge offers"),
        ("knowledge/apis/persona-overview.md", "Persona overview", "how each role's start view is worked out"),
        ("knowledge/apis/hdab-tasks.md", "HDAB tasks", "the access body's routes and pages"),
        ("knowledge/apis/mock-fixtures.md", "Mock files", "the data of the static site"),
        ("knowledge/decisions/index.md", "Decisions", "the pointer to the ADRs"),
        ("knowledge/log.md", "Change log", "what changed in the bundle"),
    ]),
    ("Development and quality", "How a change is made, tested and released.", [
        ("SDLC-explained.md", "How we build this, in plain language", "the short version"),
        ("SDLC.md", "Software development life cycle", "branches, hooks, checks, releases"),
        ("quality-gates.md", "Quality gates", "every check and what it stops"),
        ("AGENTIC-AI-explained.md", "AI in this project, in plain language", "the short version"),
        ("AGENTIC-DEVELOPMENT-WITH-CLAUDE-CODE.md", "Development with Claude Code", "how it stays reviewable"),
        ("developer/writing-documentation.md", "Writing documentation", "how to add or change a page"),
        ("developer/api-integration-tests.md", "API and integration tests", "what each suite covers"),
        ("test-report.md", "Test report", "results of March 2026"),
        ("test-coverage-report.md", "Test coverage", "the numbers per module"),
        ("e2e-test-report.md", "Browser test report", "the run of April 2026"),
        ("sbom/README.md", "Software bills of materials", "what each part is built from"),
    ]),
    ("Operations", "Running the hub on a laptop and on Azure.", [
        ("knowledge/runbooks/local-minimal-stack.md", "Start the small stack", "Neo4j and the UI"),
        ("knowledge/runbooks/jad-stack-seeding.md", "Start the full stack", "all services, seeded in order"),
        ("azure-deployment-guide.md", "Azure deployment guide", "building the estate from nothing"),
        ("knowledge/runbooks/azure-deploy.md", "Deploy to Azure", "how code reaches the live hub"),
        ("knowledge/runbooks/live-demo-off-hours.md", "The live demo off hours", "when it sleeps and how to wake it"),
        ("operations/dashboards.md", "Dashboards", "the Grafana boards and how to read them"),
        ("knowledge/runbooks/cost-efficient-logging.md", "Logging and its cost", "what is logged and for how long"),
        ("knowledge/runbooks/neo4j-backup.md", "Backup of the graph", "and how to restore it"),
        ("knowledge/runbooks/keycloak-realm-drift.md", "Keycloak realm drift", "when sign-in fails"),
        ("knowledge/runbooks/postgres-certificate-check.md", "Database certificate check", "turning it on, service by service"),
        ("knowledge/runbooks/tls-proxy.md", "TLS proxy", "deploy it, move the names, go back"),
        ("knowledge/runbooks/query-audit-chain.md", "Query audit chain", "checking that no entry was changed"),
        ("knowledge/runbooks/spe-attestation-azure.md", "SPE attestation on Azure", "set up, pin and check a workspace"),
        ("knowledge/runbooks/edc-1-on-azure.md", "EDC 1.0 on Azure", "the move and the way back"),
        ("knowledge/runbooks/dataplane-on-azure.md", "Data plane on Azure", "the push data plane"),
        ("knowledge/runbooks/fewer-hops-rollout.md", "Fewer hops per negotiation", "rollout and measurement"),
        ("knowledge/runbooks/cfm-fork.md", "The CFM fork", "keeping it in step with eclipse-cfm"),
        ("knowledge/runbooks/federated-discovery.md", "Federated discovery", "check the pipeline, add a participant"),
        ("knowledge/runbooks/healthdata-eu-starter-kit-local.md", "HealthData@EU starter kit", "run on one machine"),
        ("knowledge/runbooks/klarbefund-connect.md", "Connect to EHDS", "pairing the Klarbefund app"),
        ("knowledge/runbooks/eudi-verifier-self-hosted.md", "EUDI verifier", "run it with our own certificate"),
        ("knowledge/runbooks/eudi-wallet-backend-local.md", "German wallet backend", "build and start it locally"),
        ("knowledge/runbooks/eudi-wallet-ios-local.md", "German wallet for iPhone", "build it for the simulator"),
        ("knowledge/runbooks/claude-oidc-setup.md", "OIDC for GitHub and Azure", "setting up both sides"),
    ]),
    ("Load and readiness", "How the hub behaves under load, measured.", [
        ("loadtest/README.md", "Load tests", "every run, with its dashboard and result"),
        ("knowledge/runbooks/load-and-stress-test.md", "Running a load test", "step by step"),
        ("developer/edc-1-0-under-load.md", "EDC 1.0 under load", "bottlenecks and fixes on one page"),
        ("loadtest/2026-12-edc-1-0-measurements.md", "EDC 1.0 measurements", "every run of December 2026"),
        ("developer/edc-sizing-under-load.md", "EDC sizing", "the contracts run of November 2026"),
        ("loadtest/2026-10-production-readiness.md", "Production readiness, October 2026", "what is in place and what is open"),
        ("loadtest/2026-10-baseline.md", "Baseline on Azure", "5 October 2026"),
        ("loadtest/2026-10-05-local.md", "Baseline on a laptop", "5 October 2026"),
    ]),
    ("Security and data protection", "Threats, evidence and who is responsible.", [
        ("security/operational-guideline.md", "Operational guideline", "hosting for real, by role"),
        ("security/threat-model.md", "Threat model of the hub", "STRIDE, with code or test for each measure"),
        ("security/threat-model-klarbefund.md", "Threat model of Klarbefund", "the same for the app"),
        ("security/security-test-report-2026-10-15.md", "Security test report", "findings and their status"),
        ("security/bsi-c5-gap-analysis.md", "BSI C5", "the hub against the catalogue"),
        ("audit-retention-policy.md", "Audit log retention", "what is kept and for how long"),
        ("governance/federation-agreement.md", "Federation agreement", "between the processing environments"),
    ]),
    ("Klarbefund", "The app that reads lab reports on the phone.", [
        ("klarbefund/README.md", "Overview", "which document answers what"),
        ("klarbefund/user-guide.md", "User guide", "every screen"),
        ("klarbefund/developer-guide.md", "Developer guide", "from camera to sealed store"),
        ("klarbefund/evidence.md", "Evidence", "how accurate it is, measured"),
        ("klarbefund/run-on-mac.md", "Repeat the evidence", "on a Mac with Xcode"),
        ("klarbefund/self-assessment.md", "Self-assessment", "GDPR, BSI TR-03161, AI Act, MDR"),
        ("klarbefund/report-for-health-insurers.md", "Report for health insurers", "three questions, answered"),
        ("klarbefund/leitlinien-zusammenfassung.md", "Deutsche Leitlinien", "what matters for the Mac app, in German"),
    ]),
    ("Planning", "What is being worked on, what comes next, what is done.", [
        ("planning-health-dataspace-v2.md", "Roadmap and issue table", "the plan up to 2035"),
        ("planning/index.md", "Planning index", "every work item"),
        ("planning/current/issue-triage-2026-11-24.md", "Issue triage", "the state of 24 November 2026"),
        ("planning/current/issue-1386-openehr-source.md", "openEHR as a source", "#1386"),
        ("planning/current/eehrxf-epics-2026-11.md", "EEHRxF epics", "seven, from the xShare guidance"),
        ("planning/current/issue-973-cfm-0-0-7-spike.md", "Onboarding through CFM", "#973"),
        ("planning/current/issue-571-after-the-load-tests.md", "After the load tests", "#571"),
        ("planning/current/issue-182-german-national-wallet-integration.md", "German EUDI wallet", "#182 and #72"),
        ("planning/current/issue-20-leitlinien-ingestion.md", "Clinical guidelines in the graph", "#20"),
        ("planning/current/issue-5-pentest-completion.md", "Penetration test checklist", "#5"),
        ("planning/current/sbom-and-component-updates.md", "SBOM and updates", "the update queue"),
        ("planning/future/nedrex-repo4eu-call-2027-01-19.md", "NeDRex and REPO4EU", "the call of 19 January 2027"),
        ("planning/future/mii-ag-interoperabilitaet-2026-11.md", "MII working group", "what the hub can take from it"),
        ("planning/future/simpl-live-and-ehds-partners-2026-11.md", "Simpl-Live and EHDS programmes", "calls and partners"),
        ("planning/future/issue-4-bsi-c5-production.md", "BSI C5 for production", "#4"),
        ("planning/future/ehds-operating-company.md", "Showing the operating model", "for the demo"),
        ("planning/future/longevity-community-data-sharing.md", "Longevity communities", "an idea for data sharing"),
        ("planning/future/phase-26g-deferred.md", "Federation observability", "what was put off"),
    ]),
    ("Demos and submissions", "Scripts for talks, and texts as they were sent.", [
        ("demos/README.md", "Demo material", "which script fits which audience"),
        ("demos/nedrex-repo4eu-2027-01-19.md", "NeDRex, 19 January 2027", "the next demo"),
        ("demos/hdab-spain-30min-guide.md", "Spanish access body, 30 minutes", "the demo guide"),
        ("demos/hdab-spain-secondary-use-journey.md", "Secondary use, step by step", "the same demo in detail"),
        ("demos/tehdas2-final-conference-2026-11-16.md", "TEHDAS2 conference", "16 November 2026"),
        ("submissions/spe-feedback-2026-12/feedback-text.md", "Feedback on SPE rules", "the text, December 2026"),
        ("submissions/spe-feedback-2026-12/feedback-attachment.md", "Feedback on SPE rules, attachment", "the reasons"),
        ("submissions/spe-feedback-2026-12/tehdas2-d74-comments.md", "Comments on TEHDAS2 D7.4", "December 2026"),
        ("submissions/eehrxf-feedback-2026-11/feedback-text.md", "Feedback on the EEHRxF", "the text, November 2026"),
        ("submissions/eehrxf-feedback-2026-11/feedback-attachment.md", "Feedback on the EEHRxF, attachment", "the reasons"),
        ("submissions/eehrxf-feedback-2026-11/annex-gap-table.md", "EEHRxF gap table", "the hub against the draft annexes"),
        ("submissions/hl7-ai-challenge-2026/README.md", "HL7 AI Challenge 2026", "what was submitted"),
        ("submissions/hl7-ai-challenge-2026/blog-article.md", "From a paper report to a graph", "the article for it"),
        ("submissions/eudi-wallet-hackathon-2026/README.md", "EUDI Wallet Hackathon 2026", "the pitch"),
        ("submissions/eudi-wallet-hackathon-2026/speaker-notes.md", "Hackathon speaker notes", "three minutes"),
    ]),
    ("Archive", "Kept as they were. They describe an earlier state.", [
        ("planning/done/issue-1-trust-center.md", "Trust centre", "#1"),
        ("planning/done/issue-8-federated-discovery.md", "Federated discovery", "#8"),
        ("planning/done/issue-10-azure-deployment.md", "First Azure deployment", "#10"),
        ("planning/done/issue-11-weekly-demo-reset.md", "Weekly demo reset", "#11"),
        ("planning/done/issue-19-nlq-researcher.md", "Questions in plain language", "#19"),
        ("planning/done/issue-26-healthdcat-ap-validation.md", "HealthDCAT-AP validation", "#26"),
        ("planning/done/issue-97-edc-upgrade.md", "EDC 0.18", "#97"),
        ("planning/done/issue-97-phase-b-analysis.md", "EDC 0.16 to 0.18", "the analysis for #97"),
        ("planning/done/issue-206-hdab-tasks.md", "HDAB tasks", "#206"),
        ("planning/done/issue-847-ci-minutes.md", "Fewer CI minutes", "#847"),
        ("planning/done/issue-951-e2e-visible.md", "Browser tests fail visibly", "#951"),
        ("planning/done/eudi-wallet-cluster.md", "EUDI wallet", "#22, #24 and #80"),
        ("planning/eudi-wallet-flows-2026.md", "EUDI wallet flows", "June 2026"),
        ("planning/eudi-wallet-hackathon-2026.md", "EUDI hackathon plan", "June 2026"),
        ("planning/roadmap-phases-01-10.md", "Roadmap, phases 1 to 10", "done"),
        ("planning/roadmap-phases-11-20.md", "Roadmap, phases 11 to 20", "done"),
        ("planning/roadmap-phases-21-24.md", "Roadmap, phases 21 to 24", "done"),
        ("planning/cross-cutting-and-architecture.md", "Cross-cutting concerns", "the early architecture notes"),
        ("planning/background-edc-architecture.md", "EDC component architecture", "background from the early plan"),
        ("azure-deployment-plan.md", "Azure deployment plan", "April 2026"),
        ("loadtest/2026-03-production-readiness.md", "Production readiness, March 2026", "replaced in October"),
        ("knowledge/runbooks/edc-v018-on-azure.md", "EDC 0.18 on Azure", "replaced by EDC 1.0"),
        ("knowledge/runbooks/aca-postgres-ephemeral-recovery.md", "Postgres recovery", "for the old container"),
        ("knowledge/runbooks/postgres-16-to-17-azure.md", "Postgres 16 to 17", "for the old container"),
        ("design/stitch-ui-redesign/vitalis_blue/DESIGN.md", "Design study, light", "not used by the hub"),
        ("design/stitch-ui-redesign/vitalis_blue_nocturne/DESIGN.md", "Design study, dark", "not used by the hub"),
        ("poc/persona-3d/README.md", "Persona graph prototypes", "the 3D trials"),
    ]),
]

# Listed on the start page, but left as they are.
NO_BLOCK = re.compile(r"^docs/(submissions/|adr/|design/|poc/)")

# Not listed anywhere, because the page itself says no page links to it.
UNLISTED = {"docs/submissions/simpl-live-partners-2026/internal-notes.md"}


def git(*args):
    r = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    return r.stdout if r.returncode == 0 else None


def read(rel):
    try:
        with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
            return f.read()
    except OSError:
        return None


def strip_block(text):
    """The page as its author wrote it, byte for byte."""
    return BLOCK.sub("", text, count=1)


def all_documents():
    """Tracked files only: a private draft lying in docs/ is nobody's business."""
    listed = git("ls-files", "docs")
    if listed is None:  # not a repository (tests)
        listed = "\n".join(os.path.relpath(p, ROOT).replace(os.sep, "/")
                           for p in glob.glob(os.path.join(ROOT, "docs/**/*.md"), recursive=True))
    return {f for f in listed.splitlines()
            if f.endswith(".md") and not f.startswith("docs/i18n/") and f not in (README, ADR_README)
            and not re.match(r"docs/ADRs/ADR-", f) and os.path.exists(os.path.join(ROOT, f))}


def headings(text):
    """(level, text) of every ATX heading outside code fences and frontmatter."""
    text = re.sub(r"\A---\n.*?\n---\n", "", text, flags=re.S)
    fence = None
    for line in text.splitlines():
        m = re.match(r"\s*(`{3,}|~{3,})", line)
        if m:
            mark = m.group(1)
            if fence is None:
                fence = mark
            elif mark[0] == fence[0] and len(mark) >= len(fence) and line.strip() == mark:
                fence = None
            continue
        if fence is None:
            h = re.match(r"(#{1,6})\s+(.+?)\s*#*\s*$", line)
            if h:
                yield len(h.group(1)), h.group(2)


def plain(heading):
    """The heading as a reader sees it, without Markdown."""
    s = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", heading)
    s = re.sub(r"(\*\*|__|~~)(.+?)\1", r"\2", s)
    s = re.sub(r"(?<![\w*])[*_](.+?)[*_](?![\w*])", r"\1", s)
    return re.sub(r"\\([\\`*_{}\[\]()#+.!|<>~-])", r"\1", s)


def anchors(text):
    """(level, heading, id) with the ids GitHub gives."""
    seen = {}
    for level, raw in headings(text):
        slug = re.sub(r"[^\w\- ]", "", plain(raw).replace("`", "").lower()).replace(" ", "-")
        n = seen.get(slug, -1) + 1
        seen[slug] = n
        yield level, raw, f"{slug}-{n}" if n else slug


def contents(text):
    found = [a for a in anchors(text) if a[0] in (2, 3)]
    if len(found) > H3_UP_TO or not any(level == 2 for level, _, _ in found):
        top = min((level for level, _, _ in found), default=2)
        found = [a for a in found if a[0] == top]
    if len(found) < 2:
        return []
    top = min(level for level, _, _ in found)
    lines = []
    for level, raw, slug in found:
        label = re.sub(r"([\[\]])", r"\\\1", plain(raw))
        lines.append("  " * (level - top) + f"- [{label}](#{slug})")
    if found[0][0] != top:  # a list cannot start indented
        lines[0] = lines[0].lstrip()
    head = "<details open>" if len(found) <= OPEN_UP_TO else "<details>"
    return [head, "<summary>Contents</summary>", "", *lines, "", "</details>"]


def relative(target, page):
    return posixpath.relpath(target, posixpath.dirname(page))


def block(page, date, text, before, after):
    way = [f"**Last updated:** {date}", f"[All documents]({relative(README, page)})"]
    if before:
        way.append(f"Previous: [{before[1]}]({relative(before[0], page)})")
    if after:
        way.append(f"Next: [{after[1]}]({relative(after[0], page)})")
    toc = contents(text)
    return "\n".join([START, "", " · ".join(way), "", *(toc + [""] if toc else []), END])


def insert(text, new):
    """After the title, or after the frontmatter when a page has no title."""
    at = 0
    front = re.match(r"---\n.*?\n---\n", text, re.S)
    if front:
        at = front.end()
    # Only blank lines and comments may stand before the title.
    pos = at
    while True:
        pos += len(text[pos:]) - len(text[pos:].lstrip())
        if not text.startswith("<!--", pos) or "-->" not in text[pos:]:
            break
        pos = text.index("-->", pos) + 3
    if text.startswith("# ", pos) and "\n" in text[pos:]:
        at = text.index("\n", pos) + 1
    if at == 0:
        return new + "\n\n" + text
    return text[:at] + "\n" + new + "\n" + text[at:]


# A chore or a reformat moves no date, neither when it is written nor when it
# is checked.
HOUSEKEEPING = re.compile(r"(chore|style)(\(|:|!)")


def date_from_git(rel, ref="HEAD"):
    """The day of the newest commit that changed the text; chores do not count."""
    log = git("log", "--format=%ad\t%s", "--date=short", ref, "--", rel) or ""
    days = [line.partition("\t") for line in log.splitlines()]
    for day, _, subject in days:
        if not HOUSEKEEPING.match(subject):
            return day
    return days[0][0] if days else ""


def same_text_in(rel, body):
    """The side whose text this is: HEAD, in a merge also MERGE_HEAD, or none."""
    for ref in ("HEAD", "MERGE_HEAD"):
        old = git("show", f"{ref}:{rel}")
        if old is not None and strip_block(old) == body:
            return ref
    return ""


def status_of(text):
    """(status, date) of an ADR, whichever of its two layouts it uses."""
    m = re.search(r"^\*\*Status:\*\*\s*(.+)$", text, re.M) or re.search(r"^## Status\s+(.+)$", text, re.M)
    status = re.sub(r"\*\*", "", m.group(1)).strip() if m else "Unknown"
    by = re.match(r"Superseded by (\[ADR-\d+\]\([^)]+\))", status)
    word = f"Superseded by {by.group(1)}" if by else re.match(r"[A-Za-z]+", status).group(0)
    d = re.search(r"^(?:\*\*)?Date:(?:\*\*)?\s*(\d{4}-\d{2}-\d{2})", text, re.M)
    return word, d.group(1) if d else ""


def table(head, rows):
    """As Prettier aligns it, so the hooks do not fight over the file."""
    widths = [max(len(r[i]) for r in [head, *rows]) for i in range(len(head))]
    line = lambda r: "| " + " | ".join(c.ljust(w) for c, w in zip(r, widths)) + " |"
    return [line(head), "| " + " | ".join("-" * w for w in widths) + " |", *map(line, rows)]


def adr_readme():
    rows = []
    for path in sorted(glob.glob(os.path.join(ROOT, "docs/ADRs/ADR-[0-9]*.md"))):
        name = os.path.basename(path)
        text = read(f"docs/ADRs/{name}")
        title = re.search(r"^# (.+)$", text, re.M).group(1)
        number, _, rest = title.partition(":")
        status, date = status_of(text)
        rows.append([f"[{number.strip()}]({name})", (rest.strip() or title).replace("|", "\\|"), status, date])
    rows.reverse()
    return "\n".join([
        "# Architecture decisions",
        "",
        "Every decision of the project, newest first. An accepted decision is not edited: a new one replaces it and "
        "says so.",
        "",
        "[All documents](../README.md) · [Template for a new decision](../adr/0000-template.md)",
        "",
        *table(["Decision", "Title", "Status", "Date"], rows),
        "",
    ])


def start_page():
    out = [
        "# Documentation",
        "",
        "Every document of the EHDS Integration Hub, in reading order. The guides are easier to read on the "
        "[documentation site](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs), which follows your "
        "language.",
        "",
        "**New here?** Read the [user guide](user-guide.md) to use the hub, or the "
        "[onboarding guide](onboarding-guide.md) to work on it.",
        "",
        "## Contents",
        "",
    ]
    slug = lambda s: re.sub(r"[^\w\- ]", "", s.lower()).replace(" ", "-")
    out += [f"- [{name}](#{slug(name)}): {why}" for name, why, _ in SECTIONS]
    for name, _, docs in SECTIONS:
        out += ["", f"## {name}", ""]
        out += [f"- [{label}]({path}){': ' + line if line else ''}" for path, label, line in docs]
    return "\n".join(out) + "\n"


def main():
    global ROOT
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--base", default="", help="a page changed since this ref needs a new date: --check says so, a run writes it")
    ap.add_argument("--root", help=argparse.SUPPRESS)
    args = ap.parse_args()
    if args.root:
        ROOT = os.path.abspath(args.root)

    listed = [("docs/" + p, label) for _, _, docs in SECTIONS for p, label, _ in docs]
    known, there = {p for p, _ in listed}, all_documents()
    problems = [f"{p} is not in SECTIONS of scripts/gen-docs-index.py: give it a place and one line"
                for p in sorted(there - known - UNLISTED)]
    problems += [f"{p} is in SECTIONS of scripts/gen-docs-index.py but does not exist"
                 for p in sorted(known - there - {ADR_README})]
    problems += [f"{p} is in SECTIONS twice" for p in sorted(known) if [q for q, _ in listed].count(p) > 1]
    if problems:
        for p in problems:
            print(f"gen-docs-index: {p}", file=sys.stderr)
        return 1

    today = datetime.date.today().isoformat()
    want = {README: start_page(), ADR_README: adr_readme()}
    pages = [d for d in listed if not NO_BLOCK.match(d[0])]
    for i, (rel, _) in enumerate(pages):
        if rel == ADR_README:
            continue
        text = read(rel)
        body = strip_block(text)
        old = DATE.search(m.group(0)) if (m := BLOCK.search(text)) else None
        if old is None:
            date = (date_from_git(rel) if git("cat-file", "-e", f"HEAD:{rel}") is not None else "") or today
        elif args.check or (side := same_text_in(rel, body)) == "HEAD":
            date = old.group(1)
        else:
            # Text a merge brings in keeps the day it was changed on.
            date = max(old.group(1), date_from_git(rel, side)) if side else today
        if args.base:
            newest = newest_change(rel, args.base)
            if newest and date < newest and not args.check:
                date = newest
            elif newest and date < newest:
                problems.append(f"{rel} changed on {newest} but is dated {date}")
        want[rel] = insert(body, block(rel, date, body, pages[i - 1] if i else None,
                                       pages[i + 1] if i + 1 < len(pages) else None))

    stale = [rel for rel, text in want.items() if read(rel) != text]
    if args.check:
        problems += [f"{rel} is stale" for rel in stale]
        fix = f" --base {args.base}" if args.base else ""
        for p in problems:
            print(f"gen-docs-index: {p}: run python3 scripts/gen-docs-index.py{fix}", file=sys.stderr)
        return 1 if problems else 0
    for rel in stale:
        with open(os.path.join(ROOT, rel), "w", encoding="utf-8") as f:
            f.write(want[rel])
    if stale:
        print(f"gen-docs-index: wrote {len(stale)} file(s): stage them and commit again")
    return 0


def newest_change(rel, base):
    """The day of the newest commit since base that changed the page's text."""
    # CI fetches the base with one commit of history, and then base..HEAD holds
    # old commits of main as well. A page that reads as it does there is not ours.
    there, here = git("show", f"{base}:{rel}"), git("show", f"HEAD:{rel}")
    if there is not None and here is not None and strip_block(there) == strip_block(here):
        return ""
    for line in (git("log", "--no-merges", "--format=%H %ad %s", "--date=short", f"{base}..HEAD", "--", rel) or "").splitlines():
        commit, day, subject = line.split(" ", 2)
        if HOUSEKEEPING.match(subject):
            continue
        new, old = git("show", f"{commit}:{rel}"), git("show", f"{commit}^:{rel}")
        if new is not None and (old is None or strip_block(new) != strip_block(old)):
            return day
    return ""


if __name__ == "__main__":
    sys.exit(main())
