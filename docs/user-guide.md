# User Guide

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-29 · [All documents](README.md) · Next: [The full journey](FULL_USER_JOURNEY.md)

<details open>
<summary>Contents</summary>

- [Purpose](#purpose)
- [Static Demo vs Full Stack](#static-demo-vs-full-stack)
- [Personas & Roles](#personas--roles)
  - [Why These Roles? (EHDS Regulation)](#why-these-roles-ehds-regulation)
  - [Patients: opting out of secondary use (Art. 71)](#patients-opting-out-of-secondary-use-art-71)
  - [Persona Overview: one view per role](#persona-overview-one-view-per-role)
- [Getting Started](#getting-started)
  - [Features](#features)
  - [Two secure processing environments](#two-secure-processing-environments)
  - [An openEHR record system as a source (optional)](#an-openehr-record-system-as-a-source-optional)
  - [EUDI Wallet and Klarbefund](#eudi-wallet-and-klarbefund)

</details>

<!-- docs-index:end -->

A practical guide for business users, researchers, and data stewards working with the Health Dataspace platform.

> **Rendered version:** [/docs/user-guide](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/user-guide) > **Full user journey:** [FULL_USER_JOURNEY.md](./FULL_USER_JOURNEY.md)

## Purpose

The Health Dataspace v2 is an **EHDS regulation reference implementation** demonstrating sovereign health data exchange. It combines:

- **DSP** (Dataspace Protocol) for contract negotiation and transfer
- **FHIR R4** for clinical data exchange
- **OMOP CDM** for research analytics
- **Neo4j** knowledge graph (5 layers, 91 node labels, 5,300+ nodes)
- **127 synthetic patients** across 5 fictional organisations

The platform demonstrates how European Health Data Space regulations translate into working software.

## Static Demo vs Full Stack

The [GitHub Pages demo](https://ma3u.github.io/MinimumViableHealthDataspacev2) runs as a static export with mock data. Features requiring the full JAD stack (15 services):

- **Keycloak SSO login** — static demo uses persona switcher
- **Live Neo4j graph queries** — graph explorer uses pre-loaded mock data
- **Contract negotiation & transfers** — require EDC connectors
- **Natural language / federated queries** — require neo4j-proxy
- **ODRL policy enforcement** — requires live dataspace middleware

## Personas & Roles

The platform adapts navigation, graph views, and actions to the signed-in user's EHDS role.

| Username   | Organisation           | Role           | Graph View | EHDS Basis                         |
| ---------- | ---------------------- | -------------- | ---------- | ---------------------------------- |
| edcadmin   | Dataspace Operator     | EDC Admin      | edc-admin  | Art. 75 — infrastructure operation |
| clinicuser | AlphaKlinik Berlin     | Data Holder    | hospital   | Art. 51, 60 — data provision       |
| lmcuser    | Limburg Medical Centre | Data Holder    | hospital   | Art. 51, 60 — data provision       |
| researcher | PharmaCo Research AG   | Researcher     | researcher | Art. 53, 67-68 — secondary use     |
| regulator  | MedReg DE              | HDAB Authority | hdab       | Art. 55, 57 — approval body        |

### Why These Roles? (EHDS Regulation)

- **Data Holder** (Art. 51, 60): Hospitals and clinics that generate and hold health data. Required to make data available for secondary use.
- **Researcher / Data User** (Art. 53, 61, 67-68): Research organisations requesting access to health data for studies.
- **HDAB Authority** (Art. 55, 57): Health Data Access Body — national authority approving data access applications.
- **EDC Admin** (Art. 75, HealthData@EU): Dataspace operator managing infrastructure, participants, and credentials.
- **Trust Center** (Art. 66, 73): Manages pseudonymisation and re-identification protection.

Article numbers follow the adopted Regulation (EU) 2025/327; the mapping from
the 2022 proposal is in [ehds-article-numbering.md](ehds-article-numbering.md),
and what the hub implements of each article is in
[the EHDS implementation page](ehds/regulation-implementation.md).

### Patients: opting out of secondary use (Art. 71)

Under the EHDS, a person's health data may be used for research, innovation,
policy and statistics, but only under a permit from a health data access body,
pseudonymised, inside a secure processing environment. A patient can opt out
of that at any time, without giving a reason, and opt back in: on
**/patient/research**, the panel _Secondary use of your health data_. From that
moment every new research query leaves the person out (the researcher's
counts drop by one); the opt-out and its reversal are kept with their dates.
Joining a single study below that panel is a separate choice, a consent under
GDPR Art. 9(2)(a) that can be withdrawn at any time. How it works:
[ADR-062](ADRs/ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md).

### Persona Overview: one view per role

After sign-in every persona lands on `/overview`, opened at the tab for its role. The graph
explorer at `/graph` is no longer in the menu; some pages still link to it.

| Tab         | Route                        | Primary question                                                                            | Regulation (EU) 2025/327    |
| ----------- | ---------------------------- | ------------------------------------------------------------------------------------------- | --------------------------- |
| Patient     | /overview?persona=patient    | Which parameters put me at risk, what should I do about them, and who is using my data?     | Art. 3, 8, 14, 71, 73       |
| Researcher  | /overview?persona=researcher | What am I allowed to use today, what is pending or blocked, and what am I missing?          | Art. 53, 61, 67–69, 73      |
| Access body | /overview?persona=hdab       | Which operations are non-compliant right now, and are my own decisions on time?             | Art. 57, 61, 63, 68, 73, 78 |
| Data holder | /overview?persona=hospital   | Which consumers are trusted, what is flowing without cover, and are my own duties in order? | Art. 60, 61, 73, 77, 78     |

The operator and the trust centre open on the access body's tab.

## Getting Started

After authenticating through Keycloak SSO, you land on the persona overview for your role.
The [user guide on the demo site](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/user-guide)
describes every page below and shows a screenshot of each on mouse-over.

### Features

| Feature                   | Route               | Description                                                     | JAD Required? |
| ------------------------- | ------------------- | --------------------------------------------------------------- | ------------- |
| Home Dashboard            | /                   | Participant overview, statistics, quick actions                 | No            |
| Persona Overview          | /overview           | One view per role: what needs attention, with its article       | No            |
| Dataset Catalog           | /catalog            | HealthDCAT-AP metadata browser (EHDS Art. 77)                   | No            |
| HealthDCAT-AP Editor      | /catalog/editor     | Data holders write their dataset descriptions (Release 9)       | No            |
| Patient Journey           | /patient            | FHIR R4 clinical timeline with OMOP mapping                     | No            |
| OMOP Analytics            | /analytics          | Cohort analytics dashboards                                     | No            |
| EEHRxF Profiles           | /eehrxf             | European EHR Exchange Format alignment                          | No            |
| NL / Federated Query      | /query              | Plain-language questions inside the SPEs; k = 5 on every answer | Yes           |
| Personal Research         | /patient/query      | A patient asks questions about their own record (Art. 3)        | No            |
| Health Profile & Risks    | /patient/profile    | Own health profile, risk scores, connected phones               | No            |
| Research Programs         | /patient/research   | Art. 71 opt-out and consent to single studies                   | No            |
| Research Insights         | /patient/insights   | Aggregate findings from studies the patient's data joined       | No            |
| Klarbefund (iPhone app)   | /docs/klarbefund    | Lab reports to checkable values; connects to the own record     | Yes           |
| EHDS Approval             | /compliance         | HDAB permit workflow (Art. 67-69)                               | Yes           |
| Protocol TCK              | /compliance/tck     | DSP 2025-1 validation suite                                     | Yes           |
| Verifiable Credentials    | /credentials        | DCP v1.0 credential management                                  | No            |
| Apply for a Permit        | /applications       | The eleven items of Art. 67(2), then the decision and its clock | No            |
| Statistical Requests      | /requests           | Art. 69 health data requests answered with a statistic          | No            |
| Supervision               | /supervision        | Findings, measures and requests for information (Art. 63)       | No            |
| Permits Register          | /permits            | The access body's public register of decisions (Art. 57, 58)    | No            |
| Activity Report           | /activity-report    | The access body's biennial report (Art. 59)                     | No            |
| Secondary Use Information | /information        | What a person should know about secondary use (Art. 58)         | No            |
| Share Data                | /data/share         | Publish datasets with ODRL policies (Art. 51, 60)               | Yes           |
| Discover                  | /data/discover      | Federated catalog search                                        | Yes           |
| Negotiate                 | /negotiate          | Ask a provider for a contract, follow it to FINALIZED           | Yes           |
| Tasks                     | /tasks              | Transfer task queue                                             | Yes           |
| Transfer                  | /data/transfer      | Start a transfer, open the data, import it into an SPE          | Yes           |
| Admin Dashboard           | /admin              | Operator overview                                               | Yes           |
| EDC Components            | /admin/components   | EDC-V runtime component status                                  | Yes           |
| SPE attestation           | /admin/attestation  | The evidence behind each SPE's label, for the operator          | No            |
| Tenant Management         | /admin/tenants      | Organisations, their roles and access levels                    | No            |
| Participant Directory     | /admin/participants | Wallets and catalogs the crawler discovers datasets from        | No            |
| Policy Definitions        | /admin/policies     | ODRL policies per participant, from Art. 53 purpose templates   | No            |
| Audit & Provenance        | /admin/audit        | Audit log and provenance trail, shared with the access body     | No            |
| Participant Onboarding    | /onboarding         | DID registration wizard                                         | Yes           |
| Participant Settings      | /settings           | Profile and credential management                               | Yes           |
| EUDI Wallet sign-in       | /auth/eudi-qr       | Patient sign-in with the PID over OpenID4VP (Art. 16, eIDAS)    | Yes           |

### Two secure processing environments

Row-level data is processed only inside a secure processing environment
(Art. 73); only answers leave it. SPE-1 holds AlphaKlinik Berlin's patients,
SPE-2 Limburg Medical Centre's, each a Neo4j workspace loaded for the permit
from an encrypted extract, so a federated question on `/query` has two
contributors. Both apply the data permit, the ODRL policy, the Art. 71 opt-out
and k = 5 before anything leaves: a count below 5 is shown as `<5`, and a
contributor with fewer than 5 records withholds the whole answer. Ask "How many
SPEs can I access?" to see them.

- **Locally** both run with the access body's Trustee and its sample attester
  (`docker-compose.trustee.yml` with the `federated` profile), labelled
  "Simulated attestation". The static demo shows the same.
- **On Azure** both run as ACI confidential container groups, `mvhd-spe-1` and
  `mvhd-spe-2`, once `scripts/azure/21-aci-confidential-spe.sh` has run. Each
  proves its own container group on AMD SEV-SNP hardware, labelled "Attested:
  confidential workload", and the permit's policy hash is checked by hardware.
- The operator sees each workspace's attestation on `/admin/attestation`
  (SPE attestation) as a traffic light: green when the hardware proved that
  the workspace runs what the permit allows and the key was released, amber
  when it works but is not fully proven, red when it is blocked. Five plain
  checks explain the light, including where the key is kept; the raw
  evidence is folded away for auditors.

The design is
[ADR-068](ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md);
where it runs on Azure is
[ADR-069](ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)
(#774).

### An openEHR record system as a source (optional)

A hospital that keeps its records in an openEHR clinical data repository can
be a source without changing it: the hub reads the repository through its
own API, and openFHIR turns each record into the European formats
([ADR-116](ADRs/ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md)).
The demo runs EHRbase for AlphaKlinik Berlin in an overlay that is off by
default (`docker-compose.openehr.yml`).

- **Patient.** In your overview, a diagnosis that came from the repository
  says so: its details name the source, the template it was recorded with
  and the record (composition) it came from.
- **Data holder.** The repository's records are one dataset in the catalogue
  (`dataset:alphaklinik-openehr-cdr`); every read of a record is written to
  the patient's access log (Art. 9).
- **Everyone.** `/eehrxf` shows how the repository's records fare against
  the HL7 Europe profiles, as a source of its own that does not count
  towards coverage.

A patient who opted out (Art. 71) is left out before anything is converted
for research, and their records reach a secure processing environment only
with the opt-out label. To see it with screenshots and run it yourself:
[the openEHR demo](developer/openehr-demo.md). What each step found:
[services/openehr/README.md](../services/openehr/README.md); the data model:
[openehr-source](knowledge/datamodels/openehr-source.md).

### EUDI Wallet and Klarbefund

A patient can sign in with the PID in an EUDI Wallet such as d-you: the sign-in
page shows a QR code, the wallet presents the PID over OpenID4VP, and the hub's
own verifier checks it (ADR-065, ADR-066). An account the Klarbefund app
created can be linked to a PID once, under Health Profile, Connect your EUDI
wallet; the hub keeps a keyed fingerprint, never the name or birth date
(ADR-067).

The Klarbefund iPhone app reads lab reports into checkable values. It creates
its own sandbox account on the hub, gated by App Attest (ADR-054), or connects
to an existing record by the QR code on Health Profile (ADR-049), and sends the
reports, vaccinations and medication plan the person chooses, plus weekly
device means behind their own switch (ADR-057, ADR-059). Delete all my data in
the app also deletes the account it created on the hub. Guides:
[Klarbefund](klarbefund/README.md).
