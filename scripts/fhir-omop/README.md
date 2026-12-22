# FHIR to OMOP: the hub's Cypher against the HL7 IG

Issue [#1432](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1432), discussion
[#1428](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1428). The hub maps
FHIR (L3) to OMOP CDM v5.4 (L4) with its own Cypher,
[`neo4j/fhir-to-omop-transform.cypher`](../../neo4j/fhir-to-omop-transform.cypher). This harness
runs the same FHIR through the StructureMaps of the
[HL7 FHIR to OMOP IG 2.0.0](https://hl7.org/fhir/uv/omop/2.0.0/en/) and diffs both outputs table
by table. Report-only: nothing here gates a build except the unit tests.

| File                | What it does                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------------- |
| `ig.json`           | the IG pinned by version and sha256, its R4 maps, the routing, every finding below                    |
| `ig.py`             | `route()`; `ig.py verify <package.tgz>` checks a download against the pin                             |
| `cdm.py`            | ADR-098 keys, IG output normalised into keyed CDM rows, CSV in and out, `ddl.sql` with 64-bit keys    |
| `transform.py`      | Bundles through Matchbox `$transform`, one CSV per table and `run.json`                               |
| `export_graph.py`   | the graph's L4 rows (those `MAPPED_TO` from FHIR, opt-outs left out) as CDM CSV                       |
| `catalog.py`        | a run as a researcher's HealthDCAT-AP entry, and the Cypher seed that publishes it                    |
| `compare.py`        | per-table diff: rows on one side only, differing values, columns only one side fills                  |
| `report/`           | the runs of 2026-12-19 on the Synthea sample and the Klarbefund golden bundles                        |
| `test_fhir_omop.py` | unit tests, standard library only: `python3 -m unittest discover -s scripts/fhir-omop -p "test_*.py"` |

## Run it locally (OrbStack or Docker Desktop)

Everything below ran on OrbStack on 2026-12-19. Commands from the repository root.

1. Matchbox with the IG, port 8097 (first start fetches the packages, about 20 minutes):

   ```bash
   docker compose -f docker-compose.omop.yml up -d
   curl -s http://localhost:8097/matchboxv3/actuator/health
   ```

   Ready when it answers `{"status":"UP",...}`. Its own UI: http://localhost:8097/matchboxv3/

2. The IG's side, as received and adapted (see "Adapted run" below):

   ```bash
   python3 scripts/fhir-omop/transform.py --matchbox http://localhost:8097/matchboxv3/fhir --out /tmp/fhir-omop/ig-as-received scripts/eehrxf/samples/synthea-sample.json
   ```

   ```bash
   python3 scripts/fhir-omop/transform.py --adapt keys,dates --matchbox http://localhost:8097/matchboxv3/fhir --out /tmp/fhir-omop/ig-adapted scripts/eehrxf/samples/synthea-sample.json
   ```

3. The hub's side: a throwaway Neo4j with APOC, the sample loaded, the Cypher run, L4 exported.
   Needs the `neo4j` Python driver (`pip install neo4j`). Bolt goes to a free port Docker picks,
   read back into `BOLT` (OrbStack can keep a port of a removed container, so a fixed one may be
   refused). Authentication is off: the container answers on 127.0.0.1 only and holds the
   synthetic sample only, so the drivers' password is ignored:

   ```bash
   docker run -d --name fhir-omop-neo4j -p 127.0.0.1::7687 -e NEO4J_AUTH=none -e 'NEO4J_PLUGINS=["apoc"]' neo4j:5.26.34-community
   ```

   ```bash
   BOLT="bolt://$(docker port fhir-omop-neo4j 7687)"
   until docker exec fhir-omop-neo4j cypher-shell "RETURN 1" >/dev/null 2>&1; do sleep 5; done
   mkdir -p /tmp/fhir-omop/fhir && cp scripts/eehrxf/samples/synthea-sample.json /tmp/fhir-omop/fhir/
   docker exec -i fhir-omop-neo4j cypher-shell < neo4j/init-schema.cypher
   python3 scripts/load_fhir_neo4j.py --dir /tmp/fhir-omop/fhir --uri "$BOLT" --password unused
   docker exec -i fhir-omop-neo4j cypher-shell < neo4j/fhir-to-omop-transform.cypher
   python3 scripts/fhir-omop/export_graph.py --uri "$BOLT" --password unused --out /tmp/fhir-omop/graph
   ```

4. Compare:

   ```bash
   python3 scripts/fhir-omop/compare.py --left /tmp/fhir-omop/graph --right /tmp/fhir-omop/ig-adapted --out /tmp/fhir-omop/report.json
   ```

5. Clean up: `docker rm -f fhir-omop-neo4j` and `docker compose -f docker-compose.omop.yml down`
   (add `-v` to drop the fetched packages).

## Adapted run

As received, the IG's maps turn 20 of the Synthea sample's 183 resources into rows (below).
To compare what the maps do with the content, `transform.py --adapt keys,dates` sends a copy of
each resource with two changes, and labels the run `adapted` in `run.json`:

- `keys`: the identifier becomes a 31-bit stand-in of the resource's ADR-098 key, and `subject`,
  `patient`, `encounter` and `performer` references become `<Type>/<stand-in>`, so the maps'
  integer casts succeed. The harness maps every stand-in back to its ADR-098 key.
- `dates`: the dateTime of Condition onset, abatement and recorded date, Procedure performed and
  MedicationStatement effective keeps its date only.

Each adaptation exists because of a finding; the as-received run is the IG's real behaviour.

## The export's schema

Every directory the harness writes (`transform.py --out`, `export_graph.py --out`) holds one CSV
per CDM table and `ddl.sql`, the `CREATE TABLE` statements for the columns it holds. The key
columns (`person_id`, `visit_occurrence_id`, `condition_occurrence_id`, `measurement_id`,
`drug_exposure_id`, `procedure_occurrence_id`, `observation_id`) are `BIGINT`: a deviation from
the [CDM v5.4 DDL](https://github.com/OHDSI/CommonDataModel/blob/v5.4.2/inst/ddl/5.4/postgresql/OMOPCDM_postgresql_5.4_ddl.sql),
which declares them `INTEGER`, because an ADR-098 key has 52 bits
([ADR-112](../../docs/ADRs/ADR-112-omop-keys-are-64-bit-in-the-cdm-export.md)). Concept ids stay
`INTEGER`. The catalogue entry declares the same columns as CSVW `long`. To load one table
(`pip install duckdb`):

```bash
python3 -c "import duckdb; c = duckdb.connect(); c.execute(open('/tmp/fhir-omop/graph/ddl.sql').read()); c.execute(\"COPY person FROM '/tmp/fhir-omop/graph/person.csv' (HEADER)\"); print(c.execute('SELECT person_id, typeof(person_id) FROM person').fetchall())"
```

## The researcher's catalogue entry

`catalog.py` turns a run into what a researcher reads before asking for access, a
HealthDCAT-AP Release 9 dataset (ADR-117): how many people and records, which tables and
which of their columns are filled, the period, code systems and most frequent codes, how the
extract was made, and per table how many rows have no person and how far it agrees with the
hub's own transform. It reads the run's CSVs for the profile and keeps only aggregates.

```bash
python3 scripts/fhir-omop/catalog.py profile --run /tmp/fhir-omop/ig-adapted --fhir scripts/eehrxf/samples/synthea-sample.json --out scripts/fhir-omop/report/synthea/profile-adapted.json
```

```bash
python3 scripts/fhir-omop/catalog.py seed --source "synthea-fhir-r4-mvd=scripts/fhir-omop/report/synthea/profile-adapted.json,scripts/fhir-omop/report/synthea/compare-adapted.json" --out neo4j/register-omop-ig-catalogue.cypher
```

`neo4j/seed.sh` loads the seed before `register-healthdcat-ap-r9.cypher`, which completes it
(access rights, contact point, each distribution's access URL). A unit test fails when the
committed seed is not what the committed profile generates. The dataset is
`dataset:omop-ig:synthea-fhir-r4-mvd`: `/catalog` finds it under Standard: OMOP CDM and shows
"How this dataset was made"; `/api/catalog/jsonld?id=...` gives `prov:wasGeneratedBy` and
`dqv:hasQualityMeasurement`.

## Findings, 2026-12-19

Matchbox v4.1.21 in R4 mode, `hl7.fhir.uv.omop#2.0.0`. Inputs: the Synthea sample of
`scripts/eehrxf` (183 resources, 12 patients, all events on one patient) and the nine Klarbefund
golden bundles (76 resources). Every value is synthetic or fictional. Reports:
[`report/synthea/`](report/synthea/), [`report/klarbefund/`](report/klarbefund/). Each finding has
an id in [`ig.json`](ig.json).

### Filed with HL7, 2026-12-21

Five tickets in HL7 Jira, specification "FHIR to OMOP FHIR IG", raised in 2.0.0, all Correction
([#1449](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1449)). Each finding in
`ig.json` that a ticket covers names it in `hl7Jira`.

| Ticket                                               | Findings                                                            |
| ---------------------------------------------------- | ------------------------------------------------------------------- |
| [FHIR-60394](https://jira.hl7.org/browse/FHIR-60394) | `keys-from-identifier`, `int32-keys`, `performer-cast`              |
| [FHIR-60395](https://jira.hl7.org/browse/FHIR-60395) | `date-cast-fails-on-time`                                           |
| [FHIR-60396](https://jira.hl7.org/browse/FHIR-60396) | `vital-signs-unkeyed`, `bp-components-unkeyed`                      |
| [FHIR-60397](https://jira.hl7.org/browse/FHIR-60397) | `concept-columns-carry-source`, `condition-source-value-is-display` |
| [FHIR-60398](https://jira.hl7.org/browse/FHIR-60398) | `observation-map-maps-nothing`                                      |

Not filed: `package-is-r5` (packaging, not a mapping error), and `recordset-v4-imports-r5` and
`immunization-subject`, which are read from the maps and wait for a real run. The cause of
`observation-map-maps-nothing` is confirmed: FHIRPath's `contains` with seven codes on the right
is always false (HL7 validator 7.0.5, 2026-12-21).

### Running the IG

- **An R4 Matchbox runs the IG's R4 maps** although the package is R5 (`package-is-r5`). It fetches
  R5 core, R5 terminology, R5 extensions and IPA with their R4 dependencies. First start about 20
  minutes on a busy laptop, 1 GB in use after start. Baking the packages into an image, as ADR-097
  does for the validator, is the next step.

### The IG's maps on real input

| Map                    | Synthea as received | Synthea adapted | Why                                                                               |
| ---------------------- | ------------------- | --------------- | --------------------------------------------------------------------------------- |
| PersonMapV4            | 0 of 12, HTTP 500   | 12 of 12        | `int32-keys`, `keys-from-identifier`: a UUID identifier cast to integer           |
| EncounterVisitMapV4    | 0 of 20, HTTP 500   | 20 of 20        | same                                                                              |
| ConditionMapV4         | 0 of 20, HTTP 500   | 20 of 20        | `date-cast-fails-on-time`: `cast(dateTime, 'date')` with a time                   |
| ProcedureMapV4         | 0 of 20, HTTP 500   | 20 of 20        | same                                                                              |
| MeasurementMapV4 (lab) | 0 of 20, HTTP 500   | 20 of 20        | the subject reference (`urn:uuid:...`) cast to integer                            |
| SimpleVitalSignsMapV4  | 20 of 20, no person | 20 of 20        | `vital-signs-unkeyed`: no rule for `person_id` or `measurement_id`                |
| ObservationMapV4       | 0 of 51, empty      | 0 of 51         | `observation-map-maps-nothing`: social history, survey, exam, procedure all empty |
| MedicationRequest      | 20 not sent         | 20 not sent     | no map: the IG maps MedicationStatement only                                      |

The Klarbefund bundles behave the same way: the patients map (they carry no identifier, so the
rows have no `person_id`), laboratory values fail on `performer` cast to `provider_id`
(`performer-cast`), the procedure and imaging Observations map to nothing, and DiagnosticReport,
DocumentReference, Provenance, Organization and Composition have no map.

**Keys do not fit 32 bits.** Even an integer key fails the cast when it is an ADR-098 key
(`4193338120510248`): FHIR `integer` is 32-bit signed, and so is the `INTEGER` the OMOP CDM v5.4 DDL
declares for `person_id` and the event ids. This is a finding about the hub as much as the IG:
ADR-098's 52-bit key fits the graph and JavaScript, not a standard CDM table. **Decided
2026-12-19** in [ADR-112](../../docs/ADRs/ADR-112-omop-keys-are-64-bit-in-the-cdm-export.md): our
CDM export declares the key columns `BIGINT` and keeps the ADR-098 key. Loading the two exports of
this run into DuckDB with the stock `INTEGER` keys fails every table on its first row; with
`BIGINT` keys every table loads.

**Concept columns carry source codes.** `measurement_concept_id` holds the LOINC code,
`value_as_concept_id` the SNOMED code of a coded result (numeric, so it looks like a valid concept
id), the vital-signs map puts the display into `measurement_concept_id`, the unit string into
`unit_concept_id` and the OMOP concept (3025315, body weight) into `measurement_type_concept_id`.
`condition_source_value` is the display, not the code.

### The two paths side by side (adapted run)

| Table                  | Graph | IG  | Agree | Differences                                                                    |
| ---------------------- | ----- | --- | ----- | ------------------------------------------------------------------------------ |
| `visit_occurrence`     | 20    | 20  | 100 % | none                                                                           |
| `procedure_occurrence` | 20    | 20  | 100 % | none                                                                           |
| `condition_occurrence` | 20    | 20  | 0 %   | `condition_source_value`: our code vs the IG's display                         |
| `measurement`          | 40    | 40  | 40 %  | vital signs: no `person_id` and display as source on the IG side; 4 coded labs |
| `person`               | 1     | 12  | 8 %   | the Cypher makes a person only for a patient with events, the IG for every one |
| `drug_exposure`        | 20    | 0   |       | no MedicationRequest map in the IG                                             |

Found in **our** Cypher:

- A coded laboratory result (urine colour, odour: `valueCodeableConcept`) became
  `value_as_number` 0.0, and its value was lost; the IG writes the code to `value_as_concept_id` and
  leaves the number empty. Four rows in the sample. **Fixed 2026-12-22:** the loader keeps the
  coded value (`valueCode`, `valueCodeSystem`, `valueDisplay`), and the Cypher writes its code to
  `value_source_value`, `value_as_concept_id` 0 (no standard concept yet, as
  `measurement_concept_id`) and no number. A row written as 0.0 before is corrected on the next
  run. The graph side of the Synthea sample, re-run on 2026-12-22, has the four rows with an empty
  `value_as_number` and their SNOMED codes, and no 0.0 left, so they no longer differ from the IG on
  `value_as_number`. The reports under `report/` are the run of 2026-12-19.
- Columns the IG fills and the Cypher does not: every `*_datetime`, `visit_end_date`,
  `condition_end_date`, `procedure_end_date`, `visit_source_value`, the type concepts (32817, EHR),
  the condition status, the birth month and day, and `visit_occurrence_id` on the event rows.

### Not tested yet

The blood pressure map and RecordSetMapV4 (no blood pressure panel in the samples), Immunization
and AllergyIntolerance (none in the samples), and the OHDSI Data Quality Dashboard.
