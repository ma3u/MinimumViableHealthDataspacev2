# Documentation

Every document of the EHDS Integration Hub, in reading order. The guides are easier to read on the [documentation site](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs), which follows your language.

**New here?** Read the [user guide](user-guide.md) to use the hub, or the [onboarding guide](onboarding-guide.md) to work on it.

## Contents

- [Start here](#start-here): The hub from the outside, and the first day as a developer.
- [EHDS Regulation](#ehds-regulation): What Regulation (EU) 2025/327 asks for and what the hub does.
- [Architecture and data](#architecture-and-data): How the parts fit together and what the graph holds.
- [Knowledge bundle](#knowledge-bundle): One short page per service, data model and interface.
- [Development and quality](#development-and-quality): How a change is made, tested and released.
- [Operations](#operations): Running the hub on a laptop and on Azure.
- [Load and readiness](#load-and-readiness): How the hub behaves under load, measured.
- [Security and data protection](#security-and-data-protection): Threats, evidence and who is responsible.
- [Klarbefund](#klarbefund): The app that reads lab reports on the phone.
- [Planning](#planning): What is being worked on, what comes next, what is done.
- [Demos and submissions](#demos-and-submissions): Scripts for talks, and texts as they were sent.
- [Archive](#archive): Kept as they were. They describe an earlier state.

## Start here

- [User guide](user-guide.md): using the hub, page by page
- [The full journey](FULL_USER_JOURNEY.md): from joining to results, with every request and its article
- [Persona journeys](persona-journeys.md): what each role does in the hub
- [Registration, identification, exchange](persona-journeys/registration-identification-exchange.md): the seven actors, for care and for research
- [A researcher finds data elsewhere](persona-journeys/data-user-federated-discovery.md): from the federated catalogue to a transfer
- [Graph explorer](graph-explorer.md): what the graph page shows and how it is built
- [Onboarding guide](onboarding-guide.md): the first day as a developer
- [Developer guide](developer-guide.md): building, running and changing the hub
- [Stack and environment](developer/stack-and-environment.md): every service and abbreviation, ports and variables
- [Gotchas](gotchas.md): what went wrong before, by date, and how it was solved

## EHDS Regulation

- [What the hub implements](ehds/regulation-implementation.md): article by article, with the gaps
- [Article numbers](ehds-article-numbering.md): the 2022 proposal against the adopted text
- [The person's journey](ehds/person-journey.md): from a paper result to the EHDS record
- [The researcher's journey](ehds/researcher-journey.md): from registration to an audited result
- [Bonus programme](ehds/bonus-programme-data-flow.md): which data goes where, and what never does
- [TEHDAS2](ehds/tehdas2-mapping.md): the 21 guidelines against the hub
- [Data planes](ehds-data-planes.md): how FHIR and OMOP data moves
- [Simpl-Open and the EHDS](simpl-ehds-gap-analysis.md): what fits, what is missing
- [An operating company](ehds-operating-company.md): who could run such a hub

## Architecture and data

- [Architecture diagrams](architecture-diagrams.md): the pictures, and where their sources are
- [Federated catalogue](architecture/federation.md): how datasets of other participants arrive
- [Graph schema](health-dataspace-graph-schema.md): all five layers: labels, properties, relations
- [Graph or relational](graph-vs-relational-rag.md): when a graph helps with questions in plain language
- [Secure processing environment](developer/secure-processing-environment.md): confidential containers and who holds the keys
- [SPE tools and standards](developer/spe-tools-and-standards.md): what a workspace offers
- [Moving the SPE to Contrast](spe-contrast-migration.md): the plan
- [openEHR demo](developer/openehr-demo.md): a hospital's openEHR records in the hub
- [openEHR to FHIR and OMOP](developer/openehr-results.md): what arrives when openEHR records are converted, measured
- [Post-quantum cryptography](developer/post-quantum-cryptography.md): what new code may use
- [Diagram sources](diagrams/README.md): the scripts that draw the pictures
- [Architecture decisions](ADRs/README.md): every decision with its status and date
- [Template for a decision](adr/0000-template.md): copy it for a new one
- [Why decisions are recorded](adr/0001-record-architecture-decisions.md): the first record in that format

## Knowledge bundle

- [Index of the bundle](knowledge/index.md): what it is and how it is kept
- [UI](knowledge/services/ui.md): the Next.js frontend
- [neo4j-proxy](knowledge/services/neo4j-proxy.md): FHIR, OMOP and questions over the graph
- [Neo4j](knowledge/services/neo4j.md): the knowledge graph
- [Keycloak](knowledge/services/keycloak.md): sign-in and roles
- [PostgreSQL](knowledge/services/postgres.md): the services' own state
- [Vault](knowledge/services/vault.md): keys and secrets
- [Data plane](knowledge/services/dataplane.md): push and streaming into a workspace
- [NATS](knowledge/services/nats.md): events and crawled catalogues
- [catalog-crawler](knowledge/services/catalog-crawler.md): fetches the participants' catalogues
- [catalog-enricher](knowledge/services/catalog-enricher.md): writes them into the graph
- [The five layers](knowledge/datamodels/graph-5layer.md): the model that joins them
- [Contract chain](knowledge/datamodels/dsp-contract-chain.md): layer 1, from offer to transfer
- [HealthDCAT-AP](knowledge/datamodels/healthdcat-ap.md): layer 2, the catalogue
- [FHIR R4](knowledge/datamodels/fhir-r4-nodes.md): layer 3, the patient record
- [OMOP CDM](knowledge/datamodels/omop-cdm-nodes.md): layer 4, for research
- [openEHR](knowledge/datamodels/openehr-source.md): an optional source for layers 2 to 4
- [Participant directory](knowledge/datamodels/participant-directory.md): the fields discovery needs
- [Opt-out](knowledge/datamodels/secondary-use-opt-out.md): how Art. 71 is kept in every query
- [Bonus programme consent](knowledge/datamodels/bonus-programme-consent.md): consent and withdrawal
- [API routes](knowledge/apis/nextjs-api-routes.md): the rules every route follows
- [Proxy endpoints](knowledge/apis/neo4j-proxy-endpoints.md): what the bridge offers
- [Persona overview](knowledge/apis/persona-overview.md): how each role's start view is worked out
- [HDAB tasks](knowledge/apis/hdab-tasks.md): the access body's routes and pages
- [Mock files](knowledge/apis/mock-fixtures.md): the data of the static site
- [Decisions](knowledge/decisions/index.md): the pointer to the ADRs
- [Change log](knowledge/log.md): what changed in the bundle

## Development and quality

- [How we build this, in plain language](SDLC-explained.md): the short version
- [Software development life cycle](SDLC.md): branches, hooks, checks, releases
- [Quality gates](quality-gates.md): every check and what it stops
- [AI in this project, in plain language](AGENTIC-AI-explained.md): the short version
- [Development with Claude Code](AGENTIC-DEVELOPMENT-WITH-CLAUDE-CODE.md): how it stays reviewable
- [Writing documentation](developer/writing-documentation.md): how to add or change a page
- [API and integration tests](developer/api-integration-tests.md): what each suite covers
- [Test report](test-report.md): results of March 2026
- [Test coverage](test-coverage-report.md): the numbers per module
- [Browser test report](e2e-test-report.md): the run of April 2026
- [Software bills of materials](sbom/README.md): what each part is built from

## Operations

- [Start the small stack](knowledge/runbooks/local-minimal-stack.md): Neo4j and the UI
- [Start the full stack](knowledge/runbooks/jad-stack-seeding.md): all services, seeded in order
- [Azure deployment guide](azure-deployment-guide.md): building the estate from nothing
- [Deploy to Azure](knowledge/runbooks/azure-deploy.md): how code reaches the live hub
- [The live demo off hours](knowledge/runbooks/live-demo-off-hours.md): when it sleeps and how to wake it
- [Dashboards](operations/dashboards.md): the Grafana boards and how to read them
- [Logging and its cost](knowledge/runbooks/cost-efficient-logging.md): what is logged and for how long
- [Backup of the graph](knowledge/runbooks/neo4j-backup.md): and how to restore it
- [Keycloak realm drift](knowledge/runbooks/keycloak-realm-drift.md): when sign-in fails
- [Attacks on the hub](knowledge/runbooks/attacks-on-the-hub.md): what an alert means and what to do
- [Database certificate check](knowledge/runbooks/postgres-certificate-check.md): turning it on, service by service
- [TLS proxy](knowledge/runbooks/tls-proxy.md): deploy it, move the names, go back
- [Query audit chain](knowledge/runbooks/query-audit-chain.md): checking that no entry was changed
- [SPE attestation on Azure](knowledge/runbooks/spe-attestation-azure.md): set up, pin and check a workspace
- [EDC 1.0 on Azure](knowledge/runbooks/edc-1-on-azure.md): the move and the way back
- [Data plane on Azure](knowledge/runbooks/dataplane-on-azure.md): the push data plane
- [Fewer hops per negotiation](knowledge/runbooks/fewer-hops-rollout.md): rollout and measurement
- [The CFM fork](knowledge/runbooks/cfm-fork.md): keeping it in step with eclipse-cfm
- [Federated discovery](knowledge/runbooks/federated-discovery.md): check the pipeline, add a participant
- [HealthData@EU starter kit](knowledge/runbooks/healthdata-eu-starter-kit-local.md): run on one machine
- [Connect to EHDS](knowledge/runbooks/klarbefund-connect.md): pairing the Klarbefund app
- [EUDI verifier](knowledge/runbooks/eudi-verifier-self-hosted.md): run it with our own certificate
- [German wallet backend](knowledge/runbooks/eudi-wallet-backend-local.md): build and start it locally
- [German wallet for iPhone](knowledge/runbooks/eudi-wallet-ios-local.md): build it for the simulator
- [OIDC for GitHub and Azure](knowledge/runbooks/claude-oidc-setup.md): setting up both sides

## Load and readiness

- [Load tests](loadtest/README.md): every run, with its dashboard and result
- [Running a load test](knowledge/runbooks/load-and-stress-test.md): step by step
- [EDC 1.0 under load](developer/edc-1-0-under-load.md): bottlenecks and fixes on one page
- [EDC 1.0 measurements](loadtest/2026-12-edc-1-0-measurements.md): every run of December 2026
- [EDC sizing](developer/edc-sizing-under-load.md): the contracts run of November 2026
- [Production readiness, October 2026](loadtest/2026-10-production-readiness.md): what is in place and what is open
- [Baseline on Azure](loadtest/2026-10-baseline.md): 5 October 2026
- [Baseline on a laptop](loadtest/2026-10-05-local.md): 5 October 2026

## Security and data protection

- [Operational guideline](security/operational-guideline.md): hosting for real, by role
- [Threat model of the hub](security/threat-model.md): STRIDE, with code or test for each measure
- [Threat model of Klarbefund](security/threat-model-klarbefund.md): the same for the app
- [Security test report](security/security-test-report-2026-10-15.md): findings and their status
- [BSI C5](security/bsi-c5-gap-analysis.md): the hub against the catalogue
- [Audit log retention](audit-retention-policy.md): what is kept and for how long
- [Federation agreement](governance/federation-agreement.md): between the processing environments

## Klarbefund

- [Overview](klarbefund/README.md): which document answers what
- [User guide](klarbefund/user-guide.md): every screen
- [Developer guide](klarbefund/developer-guide.md): from camera to sealed store
- [Evidence](klarbefund/evidence.md): how accurate it is, measured
- [Repeat the evidence](klarbefund/run-on-mac.md): on a Mac with Xcode
- [Self-assessment](klarbefund/self-assessment.md): GDPR, BSI TR-03161, AI Act, MDR
- [Report for health insurers](klarbefund/report-for-health-insurers.md): three questions, answered
- [Deutsche Leitlinien](klarbefund/leitlinien-zusammenfassung.md): what matters for the Mac app, in German

## Planning

- [Roadmap and issue table](planning-health-dataspace-v2.md): the plan up to 2035
- [Planning index](planning/index.md): every work item
- [Issue triage](planning/current/issue-triage-2026-11-24.md): the state of 24 November 2026
- [openEHR as a source](planning/current/issue-1386-openehr-source.md): #1386
- [EEHRxF epics](planning/current/eehrxf-epics-2026-11.md): seven, from the xShare guidance
- [Onboarding through CFM](planning/current/issue-973-cfm-0-0-7-spike.md): #973
- [After the load tests](planning/current/issue-571-after-the-load-tests.md): #571
- [German EUDI wallet](planning/current/issue-182-german-national-wallet-integration.md): #182 and #72
- [Clinical guidelines in the graph](planning/current/issue-20-leitlinien-ingestion.md): #20
- [Penetration test checklist](planning/current/issue-5-pentest-completion.md): #5
- [SBOM and updates](planning/current/sbom-and-component-updates.md): the update queue
- [NeDRex and REPO4EU](planning/future/nedrex-repo4eu-call-2027-01-19.md): the call of 19 January 2027
- [MII working group](planning/future/mii-ag-interoperabilitaet-2026-11.md): what the hub can take from it
- [Simpl-Live and EHDS programmes](planning/future/simpl-live-and-ehds-partners-2026-11.md): calls and partners
- [BSI C5 for production](planning/future/issue-4-bsi-c5-production.md): #4
- [Showing the operating model](planning/future/ehds-operating-company.md): for the demo
- [Longevity communities](planning/future/longevity-community-data-sharing.md): an idea for data sharing
- [Federation observability](planning/future/phase-26g-deferred.md): what was put off

## Demos and submissions

- [Demo material](demos/README.md): which script fits which audience
- [NeDRex, 19 January 2027](demos/nedrex-repo4eu-2027-01-19.md): the next demo
- [Spanish access body, 30 minutes](demos/hdab-spain-30min-guide.md): the demo guide
- [Secondary use, step by step](demos/hdab-spain-secondary-use-journey.md): the same demo in detail
- [TEHDAS2 conference](demos/tehdas2-final-conference-2026-11-16.md): 16 November 2026
- [Feedback on SPE rules](submissions/spe-feedback-2026-12/feedback-text.md): the text, December 2026
- [Feedback on SPE rules, attachment](submissions/spe-feedback-2026-12/feedback-attachment.md): the reasons
- [Comments on TEHDAS2 D7.4](submissions/spe-feedback-2026-12/tehdas2-d74-comments.md): December 2026
- [Feedback on the EEHRxF](submissions/eehrxf-feedback-2026-11/feedback-text.md): the text, November 2026
- [Feedback on the EEHRxF, attachment](submissions/eehrxf-feedback-2026-11/feedback-attachment.md): the reasons
- [EEHRxF gap table](submissions/eehrxf-feedback-2026-11/annex-gap-table.md): the hub against the draft annexes
- [HL7 AI Challenge 2026](submissions/hl7-ai-challenge-2026/README.md): what was submitted
- [From a paper report to a graph](submissions/hl7-ai-challenge-2026/blog-article.md): the article for it
- [EUDI Wallet Hackathon 2026](submissions/eudi-wallet-hackathon-2026/README.md): the pitch
- [Hackathon speaker notes](submissions/eudi-wallet-hackathon-2026/speaker-notes.md): three minutes

## Archive

- [Trust centre](planning/done/issue-1-trust-center.md): #1
- [Federated discovery](planning/done/issue-8-federated-discovery.md): #8
- [First Azure deployment](planning/done/issue-10-azure-deployment.md): #10
- [Weekly demo reset](planning/done/issue-11-weekly-demo-reset.md): #11
- [Questions in plain language](planning/done/issue-19-nlq-researcher.md): #19
- [HealthDCAT-AP validation](planning/done/issue-26-healthdcat-ap-validation.md): #26
- [EDC 0.18](planning/done/issue-97-edc-upgrade.md): #97
- [EDC 0.16 to 0.18](planning/done/issue-97-phase-b-analysis.md): the analysis for #97
- [HDAB tasks](planning/done/issue-206-hdab-tasks.md): #206
- [Fewer CI minutes](planning/done/issue-847-ci-minutes.md): #847
- [Browser tests fail visibly](planning/done/issue-951-e2e-visible.md): #951
- [EUDI wallet](planning/done/eudi-wallet-cluster.md): #22, #24 and #80
- [EUDI wallet flows](planning/eudi-wallet-flows-2026.md): June 2026
- [EUDI hackathon plan](planning/eudi-wallet-hackathon-2026.md): June 2026
- [Roadmap, phases 1 to 10](planning/roadmap-phases-01-10.md): done
- [Roadmap, phases 11 to 20](planning/roadmap-phases-11-20.md): done
- [Roadmap, phases 21 to 24](planning/roadmap-phases-21-24.md): done
- [Cross-cutting concerns](planning/cross-cutting-and-architecture.md): the early architecture notes
- [EDC component architecture](planning/background-edc-architecture.md): background from the early plan
- [Azure deployment plan](azure-deployment-plan.md): April 2026
- [Production readiness, March 2026](loadtest/2026-03-production-readiness.md): replaced in October
- [EDC 0.18 on Azure](knowledge/runbooks/edc-v018-on-azure.md): replaced by EDC 1.0
- [Postgres recovery](knowledge/runbooks/aca-postgres-ephemeral-recovery.md): for the old container
- [Postgres 16 to 17](knowledge/runbooks/postgres-16-to-17-azure.md): for the old container
- [Design study, light](design/stitch-ui-redesign/vitalis_blue/DESIGN.md): not used by the hub
- [Design study, dark](design/stitch-ui-redesign/vitalis_blue_nocturne/DESIGN.md): not used by the hub
- [Persona graph prototypes](poc/persona-3d/README.md): the 3D trials
