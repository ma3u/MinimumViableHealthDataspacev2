# ADR-130: A dataspace offer is held to the permit for its own dataset

Date: 2026-12-26

**Status:** Accepted (2026-12-26, by the maintainer); proposed 2026-12-26
**Tracks:** [#1386](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1386)
**Relates to:** [ADR-128](ADR-128-the-openehr-offer-checks-its-permit-at-every-read.md) (the openEHR offer), [ADR-077](ADR-077-a-minimal-set-of-standard-data-sharing-policies.md) (standard policies), [ADR-095](ADR-095-a-push-data-plane-on-the-dataplane-sdk-beside-siglet.md) (push), [ADR-117](ADR-117-healthdcat-ap-release-9-and-its-official-namespace.md) (the catalogue), [ADR-121](ADR-121-the-permit-chooses-what-an-spe-workspace-receives.md) (the permit chooses)

## Context

A data permit covers a dataset (Regulation (EU) 2025/327, Art. 68). A
connector agreement names an asset, such as `fhir-cohort-bundle`. ADR-128 made
the two the same for the openEHR offer and left the hub's other offers as they
were. Two gaps stayed:

- **Any valid permit passed.** Nothing linked an asset to a dataset, so the
  gate in front of `POST /api/transfers` fell back to any valid permit of the
  consumer. PharmaCo's only permit was for the OMOP dataset, and its FHIR
  transfers ran under it. The gate also believed the asset the caller named,
  while the connector transfers what the agreement names.
- **Record ids named the patient.** The seeds build them from the patient's id
  (`cond-p1-38341003`). Patient ids were replaced, record ids were not.

## Decision

1. **The link is in the graph.** A dataset's `Distribution` lists the connector
   assets that release it, in `assetIds`. The maintainer chose this over a table
   in the UI's code: the catalogue says what an offer is.
   [`register-dataspace-assets.cypher`](../../neo4j/register-dataspace-assets.cypher)
   seeds it, and `neo4j/seed.sh` fails when the link is missing.
2. **The asset decides, not the caller.** The gate takes the asset from the
   connector's agreement and the dataset from the graph, and asks for a permit
   for that dataset. A dataset the caller names beside it changes nothing.
3. **No link, no transfer.** An asset that no dataset lists, or that several
   do, is refused. The exceptions are `healthdcatap-catalog` and
   `federated-healthdcatap-catalog`: they release the catalogue's metadata and
   still pass under any valid permit.
4. **PharmaCo gets a permit for the FHIR cohort**, `hdab-medreg-pharmaco-2026-002`,
   on an application of its own. Its pending application for the same dataset
   stays pending: the access body decides it in the demo.
5. **Every FHIR record leaves under a pseudonym**, on a pull and on a push, with
   the key and the form ADR-128 introduced. References between records are
   rewritten to match, so they still resolve.

| Assets                                                                                            | Dataset                          |
| ------------------------------------------------------------------------------------------------- | -------------------------------- |
| `fhir-patient-search`, `fhir-observation-bundle`, `fhir-patient-everything`, `fhir-cohort-bundle` | `dataset:synthea-fhir-r4-mvd`    |
| `ecg-holter-hour`, `ecg-holter-stream`, and the eight FHIR assets of the demo history             | `dataset:synthea-fhir-r4-mvd`    |
| `omop-cohort-statistics`                                                                          | `dataset:omop-cdm-v54-analytics` |
| `dataset:alphaklinik-openehr-cdr`                                                                 | itself (ADR-128)                 |

The Holter recording has no catalogue entry of its own. It counts as part of
AlphaKlinik Berlin's synthetic FHIR dataset until it gets one.

## Consequences

- **Seed before deploy.** On a graph without the new seed file no asset is
  linked, so every transfer of these offers is refused.
- An agreement signed before PharmaCo's new permit is negotiated anew, since an
  agreement is used again only under a permit older than itself.
- An asset a holder registers on `/data/share` has no dataset yet, so its
  transfers are refused until a distribution lists it.
- Not linked, and refused here: PharmaCo's `research-data-request` and
  `omop-analytics-query`, which release no dataset of the catalogue. The
  insurer's `bonus-programme-answer` rests on consent and does not pass this gate.
- A transfer asks the connector for its agreement first, one more read. If that
  read fails, the transfer does not start.
- The gate still runs only when the hub starts a transfer. Only the openEHR
  offer checks its permit at every read (ADR-128).
