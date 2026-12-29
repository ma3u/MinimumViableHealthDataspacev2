# Architecture Diagrams

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-29 · [All documents](README.md) · Previous: [An operating company](ehds-operating-company.md) · Next: [Federated catalogue](architecture/federation.md)

<details open>
<summary>Contents</summary>

- [5-Layer Knowledge Graph](#5-layer-knowledge-graph)
- [Data Flow Pipeline](#data-flow-pipeline)
- [Deployment Topology — Full JAD Stack on EDC 1.0 (15 Services)](#deployment-topology--full-jad-stack-on-edc-10-15-services)
  - [Infrastructure Layer](#infrastructure-layer)
  - [EDC 1.0 Layer](#edc-10-layer)
  - [Identity (DCP) Layer](#identity-dcp-layer)
  - [CFM Layer](#cfm-layer)
  - [Application Layer](#application-layer)
  - [Static Export](#static-export)
- [DSP Contract Negotiation](#dsp-contract-negotiation)
- [Identity & Trust Framework (DCP)](#identity--trust-framework-dcp)

</details>

<!-- docs-index:end -->

Interactive diagrams of the Health Dataspace v2 architecture.

> **Rendered version:** [/docs/architecture](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/architecture)

## 5-Layer Knowledge Graph

The Neo4j knowledge graph organises health data across five architectural layers:

1. **L1 DSP Marketplace** — connector discovery, contract negotiation, ODRL policies
2. **L2 HealthDCAT-AP** — dataset metadata, distributions, quality metrics
3. **L3 FHIR R4 Clinical** — Patient, Encounter, Condition, Observation, Medication, Procedure
4. **L4 OMOP CDM Analytics** — Person, ConditionOccurrence, Measurement, DrugExposure
5. **L5 Biomedical Ontology** — SNOMED CT, LOINC, RxNorm, ICD-10

## Data Flow Pipeline

```
Synthea → FHIR R4 Bundles → Neo4j Graph → OMOP CDM → Analytics Dashboard
```

Each stage preserves full provenance through graph relationships (MAPPED_TO, CODED_BY).

## Deployment Topology — Full JAD Stack on EDC 1.0 (15 Services)

### Infrastructure Layer

| Service         | Port          | Purpose                           |
| --------------- | ------------- | --------------------------------- |
| Traefik         | :80 / :8090   | API gateway, \*.localhost routing |
| PostgreSQL 17   | :5432         | Runtime store (13 databases)      |
| HashiCorp Vault | :8200         | Secret management (file-backed)   |
| Keycloak        | :8080         | OIDC SSO (realm: edcv)            |
| NATS            | :4222 / :8222 | Async event mesh (JetStream)      |

### EDC 1.0 Layer

| Service       | Port   | Purpose                                                                                                                    | Depends On          |
| ------------- | ------ | -------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| Control Plane | :11003 | DSP protocol + management API                                                                                              | PG, Vault, NATS, KC |
| siglet        | —      | HttpData-PULL data plane: answers Data Plane Signaling, issues the access token; the Neo4j proxy serves the data (ADR-078) | Vault               |
| Data Plane    | —      | DataPlane SDK data plane that pushes into an attested SPE over HTTP and Kafka (ADR-095)                                    | PG, KC              |

### Identity (DCP) Layer

| Service        | Port   | Purpose                   | Depends On    |
| -------------- | ------ | ------------------------- | ------------- |
| Identity Hub   | :11005 | DCP v1.0 — DID + VC store | PG, Vault, KC |
| Issuer Service | :10013 | VC issuance + DID:web     | PG, Vault, KC |

### CFM Layer

| Service           | Port   | Purpose                                                                      | Depends On |
| ----------------- | ------ | ---------------------------------------------------------------------------- | ---------- |
| Tenant Manager    | :18181 | CFM tenant lifecycle                                                         | PG, KC     |
| Provision Manager | :18182 | CFM resource provisioning                                                    | PG, KC, CP |
| 6 CFM Agents      | —      | Background provisioning (jwtlet, EDCV, IH, registration, onboarding, siglet) | Various    |

CFM starts only with the `cfm` profile, from our two forks (ADR-102).

### Application Layer

| Service     | Port          | Purpose                           | Depends On |
| ----------- | ------------- | --------------------------------- | ---------- |
| Neo4j 5     | :7474 / :7687 | Knowledge graph (APOC, GDS, n10s) | —          |
| Neo4j Proxy | :9090         | Express bridge: UI ↔ Neo4j       | CP         |
| Next.js UI  | :3000 / :3003 | Application frontend              | Neo4j      |

### Static Export

| Target       | URL                                           | Notes                                   |
| ------------ | --------------------------------------------- | --------------------------------------- |
| GitHub Pages | ma3u.github.io/MinimumViableHealthDataspacev2 | Static export, mock data, no API routes |

## DSP Contract Negotiation

1. Data User queries HealthDCAT-AP catalog
2. Data User submits data permit application (EHDS Art. 67-68)
3. HDAB Authority approves and issues the data permit (an `HDABApproval` node; no transfer starts without it)
4. Data User sends Contract Negotiation Request (DSP Protocol)
5. Data Holder's connector evaluates the policy against the Data User's credentials (DCP)
6. Contract Agreement → Transfer Request → Data Transfer (FHIR/OMOP)

## Identity & Trust Framework (DCP)

- **Identity Hub** — DID + VC store (DCP v1.0)
- **Issuer Service**: Mints EHDS-specific credentials (Membership, EHDS Participant, Data Processing Purpose, Data Quality Label, Manufacturer)
- **Keycloak** — SSO/OIDC authentication
- **Trust Anchor** — Credential registry for VC verification
- **Secure Token Service** — JWT/OAuth2 token exchange
