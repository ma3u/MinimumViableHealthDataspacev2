# What an SPE offers, and the standards it works with

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-22 · [All documents](../README.md) · Previous: [Secure processing environment](secure-processing-environment.md) · Next: [Moving the SPE to Contrast](../spe-contrast-migration.md)

<details open>
<summary>Contents</summary>

- [Hardware and runtime](#hardware-and-runtime)
- [Tools a data user gets](#tools-a-data-user-gets)
- [Data models, terminologies and metadata](#data-models-terminologies-and-metadata)
- [Not yet](#not-yet)

</details>

<!-- docs-index:end -->

The public list that the draft implementing act on secure processing
environments asks for (Regulation (EU) 2025/327, Art. 73(5), draft
Ares(2026)10903532): the hardware, software and tools an SPE of this hub
offers (draft Art. 9(2)), and the data models, terminologies and metadata
standards its federation shares, with their versions (draft Art. 18(2)(a),
(b)). The checklist on `/compliance/spe-act` links here (#1225).

The hub is a demonstrator with synthetic data. Links are pinned to commit
`34177db0`, so each one shows the line as it was when this list was written.

## Hardware and runtime

| What                 | Version or value                                                               | Source                                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Confidential compute | AMD SEV-SNP, Azure Container Instances confidential SKU, West Europe           | [spe-workspace.template.json](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/scripts/azure/aci/spe-workspace.template.json), ADR-069               |
| Size per workspace   | 1.5 vCPU, 4 GiB memory for Neo4j                                               | [spe-workspace.template.json#L133](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/scripts/azure/aci/spe-workspace.template.json#L133)              |
| Attestation and keys | Trustee (CNCF Confidential Containers), run for the access body                | [ADR-068](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/docs/ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md) |
| TCB minimum          | per component, not a list of accepted versions                                 | [ADR-073](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/docs/ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md)                                 |
| Database             | Neo4j 5.26.28 Community, in memory and ephemeral storage inside the TEE        | [env.sh#L134](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/scripts/azure/env.sh#L134)                                                            |
| Loader               | `spe-loader` on Node.js 22, image pinned by digest                             | [Dockerfile#L21](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/services/spe-loader/Dockerfile#L21)                                                |
| Availability         | starts on demand, about four minutes from stopped; stops after 30 minutes idle | [ADR-072](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/docs/ADRs/ADR-072-spe-workspaces-start-on-demand.md)                                      |

## Tools a data user gets

An SPE of this hub is query-only: there is no notebook, remote desktop or
shared folder (draft Art. 6 is rated "partly met" for that reason, #1132).
Every tool applies the same output check: groups smaller than k = 5 are
dropped and cells below 5 shown as `<5`
([config.ts#L109](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/services/neo4j-proxy/src/config.ts#L109)),
and people who opted out (EHDS Art. 71) are left out.

| Tool                               | Where                             | What it returns                                                                                                                                                                                                  |
| ---------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Federated query                    | `/query`, `POST /federated/query` | counts per workspace, masked inside each workspace ([federated.ts#L81](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/services/neo4j-proxy/src/routes/federated.ts#L81))                   |
| Federated statistics               | `GET /federated/stats`            | totals, top conditions, gender split ([federated.ts#L334](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/services/neo4j-proxy/src/routes/federated.ts#L334))                               |
| Plain-language query               | `/query` with natural language    | the same aggregates, from a question in words                                                                                                                                                                    |
| Statistical request (EHDS Art. 69) | `/requests`                       | anonymised statistics after the access body approves the request; a batch job with its status shown (draft Art. 14(3))                                                                                           |
| OMOP analytics                     | `/analytics`                      | cohort statistics on the OMOP CDM copy                                                                                                                                                                           |
| Import into a workspace            | `/compliance` (EHDS Approval)     | a user's import waits in staging until the access body approves it ([spe-import.ts#L99](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/services/neo4j-proxy/src/routes/spe-import.ts#L99)) |

## Data models, terminologies and metadata

| Standard                      | Version                        | Where the hub states it                                                                                                                                                                                                                                                                        |
| ----------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HL7 FHIR                      | R4, 4.0.1                      | [fhir-capability.ts#L203](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/services/neo4j-proxy/src/fhir-capability.ts#L203), [matchbox application.yaml#L38](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/services/matchbox/application.yaml#L38) |
| OMOP CDM                      | 5.4                            | [insert-synthetic-schema-data.cypher#L814](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/neo4j/insert-synthetic-schema-data.cypher#L814), ADR-098                                                                                                                       |
| HealthDCAT-AP                 | Release 9                      | [healthdcat-ap.ts#L2](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/services/neo4j-proxy/src/healthdcat-ap.ts#L2), ADR-117                                                                                                                                              |
| LOINC                         | release not pinned             | codes carry the system `http://loinc.org` only                                                                                                                                                                                                                                                 |
| SNOMED CT                     | edition and release not pinned | codes carry the system `http://snomed.info/sct` only                                                                                                                                                                                                                                           |
| NeDRex disease subset         | 2.2.13                         | [seed-nedrex.cypher#L62](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/neo4j/seed-nedrex.cypher#L62)                                                                                                                                                                    |
| Units                         | UCUM                           | [ucum.ts](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/services/neo4j-proxy/src/ucum.ts)                                                                                                                                                                               |
| Dataspace Protocol            | 2025-1                         | [api-conventions.md](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/34177db0/.claude/rules/api-conventions.md)                                                                                                                                                                    |
| Decentralised Claims Protocol | 1.0                            | same                                                                                                                                                                                                                                                                                           |
| ODRL                          | 2.2                            | same                                                                                                                                                                                                                                                                                           |

## Not yet

- The LOINC and SNOMED CT releases are not pinned, and a FHIR-to-OMOP code
  mapping does not carry the version it was made with (#1219). Until both
  are, draft Art. 18(2)(b) stays "partly met".
- A per-permit workspace with pre-approved tools is planned in #1132; the
  export review in #1133.
