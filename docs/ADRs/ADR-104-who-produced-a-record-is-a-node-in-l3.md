# ADR-104: Who and what produced a record are L3 nodes: Practitioner, PractitionerRole, CareOrganization, Device

Date: 2026-11-28

**Status:** Proposed (2026-11-28)
**Relates to:** [ADR-062](ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md) (an opted-out person's records stay out), [ADR-103](ADR-103-code-mappings-are-versioned-nodes-in-l5.md) (the same facade adds mapped codes), [ADR-093](ADR-093-a-professional-reads-what-the-person-has-not-restricted.md) (the care journey of #1120 will use these nodes)
**Tracks:** [#1217](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1217), from the gap analysis of the draft EEHRxF implementing act in [#1205](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1205)

## Context

Annex X of the draft EEHRxF implementing act (Ares(2026)10884928) defines EHDSHealthProfessional, EHDSOrganisation and EHDSDevice, with ISCO-08 for the profession (annex line 2821) and EMDN for the device type (line 2485). An ePrescription needs a health professional as its author, 1..\* (lines 770 to 771).

The graph had no node for any of them on 2026-11-28:

- The seeds wrote the performer as text: `performer: 'AlphaKlinik Berlin, Zentrallabor (fictional)'` on 189 Observations, 5 DiagnosticReports and 11 Immunizations ([`seed-study-results.cypher`](../../neo4j/seed-study-results.cypher#L28), [`seed-persona-overview.cypher`](../../neo4j/seed-persona-overview.cypher)), a fitness tracker included.
- No MedicationRequest named a prescriber; the facade answered `requester` with a data-absent reason.
- [`scripts/load_fhir_neo4j.py`](../../scripts/load_fhir_neo4j.py) dropped Synthea's Practitioner, PractitionerRole, Organization and Device resources.
- The document read-back kept authors and custodian as strings ([`store.ts`](../../ui/src/lib/fhir-documents/store.ts)).
- The EEHRxF validation had tested 0 Practitioners and 0 PractitionerRoles.

The label `Organization` already exists: the L1 participant's legal entity, which publishes datasets ([`migrate-dataset-publishers.cypher`](../../neo4j/migrate-dataset-publishers.cypher)). A hospital department that measures a value is not that.

## Decision

1. **Four L3 labels, keyed by `resourceId`** ([`init-schema.cypher`](../../neo4j/init-schema.cypher)): `Practitioner`, `PractitionerRole`, `CareOrganization` and `Device`, with `identifier` indexes on the first and third. `CareOrganization` is the provider that treats; the L1 `Organization` stays the publisher, and the two are not merged. The FHIR facade serves a `CareOrganization` as an R4 `Organization`.
2. **Relationships name what the record says:** `(record)-[:PERFORMED_BY]->(CareOrganization|PractitionerRole|Practitioner)`, `(Observation)-[:MEASURED_BY]->(Device)`, `(MedicationRequest)-[:PRESCRIBED_BY]->(PractitionerRole|Practitioner)`, `(Encounter)-[:PARTICIPANT|SERVICE_PROVIDER]->`, `(DocumentReference)-[:AUTHORED_BY|CUSTODIAN]->`, and `(PractitionerRole)-[:PRACTITIONER]->(Practitioner)`, `-[:AT_ORGANIZATION]->(CareOrganization)-[:PART_OF]->(CareOrganization)`. `PRESCRIBED_BY`, not `REQUESTED_BY`: the local graph already holds 15,771 `(:TransferEvent)-[:REQUESTED_BY]->(:Participant)` edges, the participant that asked for a transfer.
3. **The text stays.** `performer` remains on the records for the pages that show it; the nodes are added beside it, never in place of it.
4. **Codes as properties:** `PractitionerRole.iscoCode` (ISCO-08, system `urn:oid:2.16.840.1.113883.2.9.6.2.7`, HL7 THO's NamingSystem ISCO08) and `Device.emdnCode`. EMDN's FHIR system is HL7 Europe's EU Common Terminologies CodeSystem (`http://hl7europe.org/fhir/terminology/ehdsi/ValueSet/eHDSIMedicalDevice`, 0.4.0, a continuous build); it is one constant, `EMDN` in [`fhir-resource.ts`](../../services/neo4j-proxy/src/fhir-resource.ts), to be rechecked when the guide is published. A consumer wearable is no medical device under Regulation (EU) 2017/745, has no EMDN code, and says so (`medicalDevice: false`).
5. **Three writers, one shape:** [`neo4j/seed-care-providers.cypher`](../../neo4j/seed-care-providers.cypher) for the seeds' fictional departments, practices, professionals and devices; the Synthea loader, which resolves the conditional references (`Practitioner?identifier=…`) by identifier and loads the information bundles first; the document read-back, which writes a node once (ON CREATE) and keeps the hub's own key when a document carries the hub's identifier. Every MATCH seeks a literal label on an indexed key, checked with EXPLAIN (#1288).
6. **The facade serves them** ([`care-actors.ts`](../../services/neo4j-proxy/src/care-actors.ts)): one query per `$everything`, each linked node once, after the Patient, and the records refer to them by reference. The facade claims practitioner-eu-core, practitioner-role-eu-core and organization-eu-core, which every facade resource of those classes passed.

## Consequences

- A prescription names its prescriber; a laboratory value its laboratory by reference; a wearable's values their device. The validator tests Practitioners and PractitionerRoles (4/4 and 3/3 on 2026-11-28).
- The care journey (#1120, ADR-093) can hang access decisions and the Art. 9 access log on `PractitionerRole` nodes rather than on names.
- A record whose actor node is missing keeps what the mapper made of its text, so a partly seeded graph degrades to the old answer.
- Synthea's Practitioners carry US NPI identifiers and taxonomy codes, not ISCO-08; `roleCode` and `roleSystem` keep them, `iscoCode` stays empty.
- No Device profile is in the validation set yet; the Devices are served but not validated.
- The graph explorer shows the four labels in L3 ([#1297](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1297)). They are reached from the demo patients P1 and P2, which both explorer views list first ([#1309](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1309)), through their records ([#1305](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1305)). A Synthea patient's records lead to them only after the loader has run again on that graph.

## Alternatives considered

- **Reuse the L1 `Organization` for care providers.** Mixes the dataset publisher with the department that measured a value; a hospital can treat without publishing, and the publisher migration would then pick up care departments.
- **Keep the text and add a reference string.** No constraint, no index, no place for ISCO or EMDN, and the same GP spelled twice is two people.
- **Device as a performer.** R4 `Observation.performer` does not take a Device; `Observation.device` does.
- **`REQUESTED_BY` for the prescriber.** Already used for the participant that requested a transfer; a query on the type would mix both.
