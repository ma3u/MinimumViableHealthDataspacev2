# Fixtures for compare.py (#1432)

Hand-written, synthetic CDM rows: no patient, real or generated, is behind them. They are not
the output of a real run; they show, one each, the differences the comparison has to find
between the hub's graph export (`graph/`) and the IG's StructureMaps (`ig/`), using the
findings recorded in [`../ig.json`](../ig.json):

| Table                  | Difference                                                                       | Why it is plausible                                        |
| ---------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `person`               | `year_of_birth` 1985 vs 1984                                                     | a plain disagreement                                       |
| `measurement`          | the systolic component row has no `person_id` and no source value on the IG side | finding `bp-components-unkeyed`                            |
| `measurement`          | an uncategorised glucose value only in the graph                                 | the IG maps Observations by category only                  |
| `condition_occurrence` | source value `44054006` vs `Diabetes mellitus type 2`                            | finding `condition-source-value-is-display`                |
| `drug_exposure`        | a row only in the graph                                                          | the IG maps MedicationStatement, the hub MedicationRequest |
| `observation`          | a smoking status row only on the IG side                                         | the hub's Cypher has no Observation table                  |

Keys are the ADR-098 integers of `Patient/fixture-p1`, `Observation/fixture-hba1c` and so on
(`cdm.cdm_id`). `test_fhir_omop.py` asserts exactly these differences.
