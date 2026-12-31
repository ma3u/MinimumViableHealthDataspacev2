# openEHR path 1 into the graph

Written by `scripts/openehr/path1.py compare` (#1386 A3). The compositions the
round trip committed to EHRbase go through openFHIR to FHIR and
`scripts/load_fhir_neo4j.py` into L3, then `neo4j/fhir-to-omop-transform.cypher`
into L4. Three runs on a throwaway Neo4j:

- **openEHR alone:** the patients, then path 1. `patient-2000` opted out first (Art. 71, ADR-062).
- **FHIR direct:** the same documents straight through the loader, as the hub loads them.
- **both:** FHIR direct, then path 1 on top, then path 1 again.

## L3, records per label

| Label | openEHR alone | FHIR direct | both | of which openEHR | openEHR and opted out |
| --- | ---: | ---: | ---: | ---: | ---: |
| Condition | 16 | 21 | 21 | 0 | 1 |
| Observation | 12 | 12 | 12 | 0 | 0 |
| MedicationRequest | 0 | 12 | 12 | 0 | 0 |
| Procedure | 3 | 2 | 2 | 0 | 1 |
| AllergyIntolerance | 1 | 1 | 1 | 0 | 0 |
| Encounter | 0 | 0 | 0 | 0 | 0 |

## L4, OMOP rows per table

| Table | openEHR alone | FHIR direct | both | added by openEHR | opted out (alone) |
| --- | ---: | ---: | ---: | ---: | ---: |
| OMOPPerson | 5 | 5 | 5 | 0 | 1 |
| OMOPVisitOccurrence | 0 | 0 | 0 | 0 | 0 |
| OMOPConditionOccurrence | 16 | 21 | 21 | 0 | 1 |
| OMOPMeasurement | 10 | 10 | 10 | 0 | 0 |
| OMOPDrugExposure | 0 | 12 | 12 | 0 | 0 |
| OMOPProcedureOccurrence | 3 | 2 | 2 | 0 | 1 |

## Path 1 beside the direct load

A record the patient already has is confirmed, not written again (the rule of the
FHIR document import, #1173). What path 1 wrote anyway is what it could not match.

| Label | confirmed | written |
| --- | ---: | ---: |
| Condition | 16 | 0 |
| Observation | 12 | 0 |
| Procedure | 3 | 0 |
| AllergyIntolerance | 1 | 0 |

A second run changes nothing in the graph: **yes** (it wrote 0 records again under their own keys).

12 lab results had no effective time of their own and took their report's.

## Refused

A composition whose FHIR holds a code more often than the composition does is not
imported at all: openFHIR overwrote one of its records with another.

- `P2` EPS Patient Summary: 84114007 2 times, the composition holds it 1

## Not loaded

Resource types openFHIR returned that `load_fhir_neo4j.py` does not write:

- DiagnosticReport: 3

## L2 and L5 (openEHR alone)

- 3 `OpenEhrTemplate` nodes, 3 `MAPS_TO` an EEHRxF profile (0 validated; #1386 A5 validates).
- 22 term bindings as `CodeMapping` (ADR-103), 0 of them with `TO_CODE` to a concept the graph holds.
- 8 imports `USED` their template; 32 of 32 records from openEHR are `CODED_BY` a concept.

## Provenance

openEHR alone: 8 `Provenance` nodes (activity `openehr-import`), 32 `TARGET` links. Both: 8 nodes, 32 links, 32 of them to records the direct load had written.
