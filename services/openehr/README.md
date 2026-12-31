# openEHR as an EHDS source (#1386, ADR-116)

The stack [ADR-116](../../docs/ADRs/ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md)
decided on, as a compose overlay that is off by default:
[`docker-compose.openehr.yml`](../../docker-compose.openehr.yml). It stands
alone; nothing else of the stack has to run. To see what the hub shows of it,
with screenshots, follow [the openEHR demo](../../docs/developer/openehr-demo.md).

```bash
docker compose -f docker-compose.openehr.yml up -d --build --wait
docker compose -f docker-compose.openehr.yml down        # keeps the volumes
docker compose -f docker-compose.openehr.yml down -v     # and drops the data
```

The first `up` builds Eos (about 70 seconds on an M-series Mac). With empty
volumes every service is healthy about three and a half minutes later (the
databases initialise, EHRbase runs its migrations); with the volumes there,
about 90 seconds.

## What runs

| Service       | What                                                                                   | Port | Memory limit | Idle, measured |
| ------------- | -------------------------------------------------------------------------------------- | ---- | ------------ | -------------- |
| `ehrbase`     | EHRbase 2.40.0, the openEHR CDR (REST API, AQL)                                        | 8101 | 1 GiB        | 390 MiB        |
| `ehrbase-db`  | `postgres:17.7-alpine` with [`ehrbase-db/10-createdb.sql`](ehrbase-db/10-createdb.sql) | none | 512 MiB      | 43 MiB         |
| `openfhir`    | openFHIR 3.0.8, open-source build (openEHR to FHIR)                                    | 8102 | 768 MiB      | 466 MiB        |
| `openfhir-db` | MongoDB 8.0.40, which the open-source build needs                                      | none | 512 MiB      | 241 MiB        |
| `eos`         | Eos, built from [`eos/Dockerfile`](eos/Dockerfile) (openEHR to OMOP CDM 5.4)           | 8103 | 768 MiB      | 415 MiB        |
| `omop-db`     | the same Dockerfile's `omop-db` target: Postgres with Eos's CDM 5.4 tables             | none | 512 MiB      | 41 MiB         |

Measured on 2026-12-22 (OrbStack, arm64), right after start with one EHR:
1.6 GiB in use, 4 GiB of limits.

**Memory next to the rest of the stack**, worked out from the limits, not
measured together: the overlay alone runs in 4 GB of Docker memory. The
minimal stack (`docker-compose.yml`) gives its Neo4j a 2 GB heap and a 1 GB
page cache and the second Neo4j a 1 GB heap, so next to it give Docker
10 GB. The JAD stack needs 8 GB on its own and Matchbox about 3.5 GB more
(ADR-097): next to JAD give Docker 12 GB, 16 GB with Matchbox as well.

## Try it

Basic auth, local only: `ehrbase-user` / `ehrbase-local` (override with
`OPENEHR_USER` and `OPENEHR_PASSWORD`; the admin pair with
`OPENEHR_ADMIN_USER` and `OPENEHR_ADMIN_PASSWORD`).

```bash
export OPENEHR_USER=ehrbase-user OPENEHR_PASSWORD=ehrbase-local   # the defaults

# EHRbase: health without a login, everything else with one
curl -s http://localhost:8101/ehrbase/management/health          # {"status":"UP",...}
curl -s -u "$OPENEHR_USER:$OPENEHR_PASSWORD" -H 'Accept: application/json' \
  http://localhost:8101/ehrbase/rest/status                       # versions, Postgres 17.7
curl -s -u "$OPENEHR_USER:$OPENEHR_PASSWORD" -X POST -H 'Accept: application/json' \
  -H 'Prefer: return=representation' \
  http://localhost:8101/ehrbase/rest/openehr/v1/ehr               # 201, a new EHR

# openFHIR
curl -s http://localhost:8102/health                               # UP
curl -s http://localhost:8102/bootstrap                            # what it loaded from the folders below

# Eos: converts once the OMOP vocabulary subset is in omop-db (#1386 A9)
python3 scripts/openehr/vocabulary.py load                         # the subset, from api.ohdsi.org
docker restart health-dataspace-eos                                # Eos reads concept 0 when it starts
curl -s -X POST http://localhost:8103/person                       # every EHR: test data only, see A6 opt-out
curl -s -X POST http://localhost:8103/ehr                          # their compositions into OMOP
python3 scripts/openehr/vocabulary.py check                        # all of it, with a report
python3 scripts/openehr/eos.py check                               # opt-out, app accounts and is_queryable in front of Eos
python3 scripts/openehr/spe.py check                               # what each SPE workspace receives (needs the loader built)
python3 scripts/openehr/path2.py check                             # path 1, Eos and path 2 in L4 (ADR-119)
```

The round trip (#1386 A2) sends the hub's EEHRxF documents through openFHIR
into EHRbase and back, and writes what survived to
[`scripts/openehr/report/roundtrip.md`](../../scripts/openehr/report/roundtrip.md):

```bash
python3 scripts/openehr/roundtrip.py                                   # about 20 s
python3 -m unittest discover -s scripts/openehr -p "test_*.py" -v      # no network
```

The same run writes what openFHIR made of each stored composition to
[`scripts/eehrxf/samples/openehr/`](../../scripts/eehrxf/samples/openehr/),
with openFHIR's fresh uuids numbered and the commit time replaced by the
document's date, so a rerun gives the same files. The EEHRxF validation
(#1144) checks them as its source `openehr` (#1386 A5):

```bash
python3 scripts/eehrxf/validate.py && python3 scripts/eehrxf/build.py # a few minutes, Java 21
```

Path 1 (#1386 A3) reads those compositions back from EHRbase through AQL,
turns each into FHIR with openFHIR and loads it into L3 with
`scripts/load_fhir_neo4j.py`; `neo4j/fhir-to-omop-transform.cypher` takes it
on into L4. `compare` runs three scenarios on a throwaway Neo4j (never the
hub's: it wipes the database and refuses any container not named
`openehr-path1*`) and writes
[`scripts/openehr/report/path1.md`](../../scripts/openehr/report/path1.md).
It needs the `neo4j` driver and Python 3.10 or later, like the loader:

```bash
docker run -d --name openehr-path1-neo4j -p 127.0.0.1::7687 -e NEO4J_AUTH=none \
  -e 'NEO4J_PLUGINS=["apoc"]' neo4j:5.26.35-community
python3 scripts/openehr/path1.py compare                               # about 30 s
python3 scripts/openehr/path1.py load --uri bolt://localhost:7687      # one Neo4j, no wipe
docker rm -f openehr-path1-neo4j
```

`load` stops at the first composition of a person the graph does not hold.
On a hub whose seeds lack some of the six people, add `--known-only`: it
leaves those compositions out unread and names them.

The opt-out black-box test (#1386 A5) uses the same throwaway Neo4j and a
neo4j-proxy started against it, and writes
[`scripts/openehr/report/optout.md`](../../scripts/openehr/report/optout.md):

```bash
(cd services/neo4j-proxy && npm ci && npm run build:rules && \
  PORT=9190 NEO4J_URI=bolt://$(docker port openehr-path1-neo4j 7687) npx tsx src/index.ts) &
python3 scripts/openehr/optout.py                                      # about 30 s
```

The Art. 9 access log (#1386 A5) runs the same way and writes
[`scripts/openehr/report/access-log.md`](../../scripts/openehr/report/access-log.md).
Against a hub, `copy` appends the CDR's commits to each person's record chain
and `path1.py load --audit-proxy` records every read before it reads:

```bash
python3 scripts/openehr/access_log.py check                            # throwaway Neo4j, about 30 s
python3 scripts/openehr/access_log.py copy --proxy http://localhost:9090
python3 scripts/openehr/path1.py load --audit-proxy http://localhost:9090
```

The Art. 7 check (#1386 A5) imports into the same throwaway Neo4j, has the
hub's own builders write each person's Patient Summary, laboratory reports and,
for the reference stay, hospital discharge report into
[`scripts/openehr/report/export/`](../../scripts/openehr/report/export) and
validates them (Java 21, `ui/node_modules`), with the result in
[`export.md`](../../scripts/openehr/report/export.md):

```bash
python3 scripts/openehr/export.py check                                # about 1 min
```

The templates and their term bindings (#1386 A4) are generated from the
`.opt` files and the FHIRconnect context mappings into
`neo4j/register-openehr-templates.cypher`; path 1 loads that file before its
first import, and `seed.sh` before the seeded records (below):

```bash
python3 scripts/openehr/templates.py            # after a template or mapping changes
python3 scripts/openehr/templates.py --check    # exit 1 if the Cypher is stale
python3 scripts/openehr/hub_seed.py             # after a new round trip
python3 scripts/openehr/hub_seed.py --check     # exit 1 if the Cypher is stale
```

## Folders

| Folder                         | Mounted into                                | Holds                                                                       |
| ------------------------------ | ------------------------------------------- | --------------------------------------------------------------------------- |
| [`templates/`](templates/)     | openFHIR, `/app/bootstrap/templates`        | openEHR operational templates, `*.opt`                                      |
| [`fhirconnect/`](fhirconnect/) | openFHIR, `/app/bootstrap/fhirconnect`      | FHIRconnect mappings, `*.yml`/`*.yaml` and `*.context.yml`/`*.context.yaml` |
| [`omocl/`](omocl/)             | not yet (see below)                         | OMOCL mappings for Eos                                                      |
| [`ehrbase-db/`](ehrbase-db/)   | `ehrbase-db`, `/docker-entrypoint-initdb.d` | EHRbase's createdb script                                                   |
| [`eos/`](eos/)                 | build context                               | the Eos and OMOP database images                                            |

openFHIR loads templates and mappings at start and on `POST /$bootstrap`.
The ones here are openFHIR 3.0.8's own test sets, byte for byte: the European
Patient Summary (EPS) and the MII KDS lab report. Their sources, checksum and
licences are in [`fhirconnect/README.md`](fhirconnect/README.md) and
[`templates/README.md`](templates/README.md).

## What A1 found

1. ~~openFHIR loads `.yaml`, not `.yml`.~~ **Wrong, corrected in A2.**
   openFHIR 3.0.8 loads both
   ([`BootstrapService.classify`](https://github.com/openFHIR/openfhir/blob/3.0.8/core/src/main/java/com/syntaric/openfhir/bootstrap/BootstrapService.java#L196-L207)).
   Only its log line for a skipped file names `.yaml` alone, and A1 took
   that line for the rule. The EPS set here is all `.yml` and loads.
2. **Eos reads every file in its mapping folders as a mapping.** It walks
   `mapping_conf/medical_data` and `person_data` on disk, with no filter on
   the file name, so an empty folder or a README there would break it. Eos
   ships OMOCL's 208 mappings (one pinned OMOCL commit); `omocl/` is mounted
   into it once it holds a mapping of our own (#1386 A3 path 2).
3. **Eos cannot be run from a fat jar.** It finds its mappings with
   `ClassLoader.getResource(...).getPath()`, which is no path inside a jar.
   The Dockerfile extracts the jar and starts it with Spring Boot's
   `JarLauncher`, as the upstream buildpack image does.
4. **Eos's own image does not fit.** `ghcr.io/sevkohler/eos` has the tags
   `latest`, `0.1` and `0.1.1`, amd64 only, built with OMOCL moved to that
   day's main. We build one Eos commit and one OMOCL commit, checksummed,
   for amd64 and arm64.
5. **`repo.ohdsi.org` did not answer** (connection timeout, 2026-12-22). Eos's
   pom lists it before Maven Central, so the build hung on every dependency.
   The Dockerfile sends all lookups to Central; the one artifact from OHDSI's
   repository, SqlRender, ships in Eos's `libs/`.
6. **Eos needs the vocabulary before it converts anything.** `POST /person`
   finds the EHR in EHRbase and fails on `Person.genderConcept`: the OMOP
   database has no concepts. That is ADR-116 decision 9 (a vocabulary subset
   built from the public OHDSI service, never an Athena download in CI), and
   comes with #1386 A3 path 2, together with the foreign keys left out of
   `omop-db` for now.
7. **Eos keys OMOP rows with `integer` from its own sequences**, the CDM v5.4
   type. The hub's own export uses the 52-bit key of ADR-098 in `BIGINT`
   columns (ADR-112). The path 2 loader into L4 has to map between the two.
8. **EHRbase's own Postgres image is from April 2024**
   (`ehrbase/ehrbase-v2-postgres:16.2`). Its createdb script runs unchanged
   on the stack's `postgres:17.7-alpine`, so the overlay uses that: one
   Postgres image to patch and scan.

## What A2 found

The round trip ran on 2026-12-22 against the nine EEHRxF documents the hub
publishes (`scripts/eehrxf/samples/documents`, six patient summaries and
three lab reports). Each went into an EHR of its patient (subject namespace
`alpha-klinik-berlin`, the hub's record id as subject id) and all nine came
back as FHIR. The details are in
[`roundtrip.md`](../../scripts/openehr/report/roundtrip.md).

1. **No patient summary is accepted as the hub writes it.** An empty
   section's `emptyReason` carries a code (`unavailable`) and no text. The EPS
   mapping turns it into `EVALUATION.absence.v2` from `emptyReason.text`
   alone, so the mandatory absence statement is missing, and the template
   allows one fixed text per section (`No information about allergies`, ...).
   openFHIR returns the composition anyway; EHRbase refuses it with 422. The
   FHIR is valid. The round trip records the refusal and sends the document
   again with that fixed text (`adapt()`); the mapping should derive it from
   the code.
2. **The EPS template has four of the summary's sections.** Allergies,
   problems, procedures and medical devices. The hub's medication summary
   (27 MedicationStatement and MedicationRequest) and immunizations (12) do
   not reach openEHR at all, and the medication summary is a required EPS
   section.
3. **Identifiers do not survive.** The hub's graph node, record and
   document identifiers are gone after the round trip on every resource
   type; only the lab report's filler id keeps its value, without its system.
   Path 1 of A3 cannot find its L3 node again by identifier; it has to match
   by patient, code and date.
4. **Lab results lose their context.** Through `KDS_Laborbericht`, every
   Observation came back with value, code and unit, and without
   `effectiveDateTime`, `referenceRange`, `category` and `performer`; the
   DiagnosticReport's `issued` became the time of the results. The hub's lab
   reports are HL7 Europe lab documents; KDS maps the MII profile, so part of
   this is the profile difference.
5. **The EEHRxF lab set is no baseline yet.** The FHIRconnect library's
   `projects/org.openehr/EEHRxF/lab` (commit
   [`2ba7cf5`](https://github.com/SevKohler/FHIRconnect-mapping-lib/tree/2ba7cf5dc9c37d135e06571ae0a8e58b702b3471/projects/org.openehr/EEHRxF/lab/bundle)),
   tried in a throwaway openFHIR: `lab_composition.yml` is commented out
   from its first line, so it fails to load, and the rest maps one analyte
   per report (1 of 5 for the hub's P1, 1 of 8 for the library's own
   example). KDS stays the lab set, as #1386 planned.
6. **One openFHIR holds one model mapper per name.** EPS and KDS both name
   `ACTION.procedure.v1`, `EVALUATION.problem_diagnosis.v1`,
   `CLUSTER.problem_qualifier.v2` and `CLUSTER.anatomical_location.v1`, with
   different content; whichever loads second fails. Here only the five KDS
   models the lab report needs are loaded. More sets will need tenants or one
   naming scheme across mapping projects.
7. **No set exists for the hospital discharge report**, neither in openFHIR's
   tests nor in the library. The hub wrote its own on 2026-12-30:
   [What the discharge report found](#what-the-discharge-report-found).
8. **Dates gain a time and the document its run time.** `2002-07-01` comes
   back as `2002-07-01T00:00:00`; the EPS composition's start time and the
   FHIR `Composition.date` become the time of the conversion, and its author
   `openFHIR`. `roundtrip.py` masks those run times so the report is the same
   on every run.

openEHR keeps demographics outside the composition, so Patient, Organization
and Provenance do not come back by design; the report lists them as lost all
the same.

## What the discharge report found

Local run, 2026-12-31, one fictional report (`P1`, a week in AlphaKlinik
Berlin with pneumonia, two medicines to take home and a penicillin allergy), with the hub's own template and mappings
([ADR-136](../../docs/ADRs/ADR-136-the-hub-writes-its-own-openehr-discharge-report.md)).
Field by field in [`roundtrip.md`](../../scripts/openehr/report/roundtrip.md).

1. **The stay, the procedure and both medicines come back complete**, the
   hospital course and the directions word for word. The diagnosis loses its category and recorded date, as in the
   patient summary.
2. **The result is not yet a valid European report.** Four things are missing
   or wrong: the patient, the author, the document's language, and the time
   zone of a date that had no time. With them put right by hand the first
   version (2026-12-30) passed `bundle-eu-hdr` 1.0.0 with 0 errors. The hub's own document builder
   adds them ([ADR-138](../../docs/ADRs/ADR-138-the-discharge-report-is-built-from-the-coded-stay.md)):
   imported by path 1 and written again from the graph, the report passes, and
   the stay's dates, reason, origin, destination, diagnosis, procedure,
   medicines and allergy are the ones the CDR was given ([`export.md`](../../scripts/openehr/report/export.md)).
   The hospital course, the directions and the names of author and hospital are
   lost: the graph keeps no free text.
3. **The author reaches openEHR and stays there.** `composer` holds the name;
   openFHIR 3.0.8 does not turn it into FHIR.
4. **`$reference` works only below another mapping.** At the first level of a
   composition openFHIR 3.0.8 reads it as the start archetype itself, so
   `hdr.transfer_summary.v1.yml` enters the stay first.
5. **A document needs `_bundleMetadata`** in the context file. Only the IPS
   profile becomes a `document` Bundle by itself.
6. **An order is always a discharge order.** `INSTRUCTION.medication_order.v3`
   has no field that says so; the section does. The mapping writes the category
   `discharge`, which is what
   [ADR-139](../../docs/ADRs/ADR-139-discharge-medication-is-what-the-source-marks-so.md)
   asks for. The dose is one sentence: a structured dose needs three more
   archetypes.
7. **"No known allergies" must be said in these words.** The EPS template allows
   four fixed statements, and openFHIR fills in the code's display. FHIR's own
   display, "Nil Known", is refused by EHRbase (422). Path 1 writes nothing for
   such a statement: openFHIR returns it as the section's `emptyReason`, not as
   a record, and the hub's report then says that it holds no information.
8. **EHRbase keeps the template it has.** After a change to the `.opt`, start
   from empty volumes (`down -v`); the round trip uploads a template only when
   its id is missing.

## What A3 path 1 found

Local run, 2026-12-22, nine compositions from the round trip; the numbers are
in [`path1.md`](../../scripts/openehr/report/path1.md).

1. **openFHIR 3.0.8 overwrites a record when a list holds more than ten.**
   `sliceForOccurrence` in `ToFhirMappingEngine`
   ([line 572 at tag 3.0.8](https://github.com/openfhir/openfhir/blob/3.0.8/core/src/main/java/com/syntaric/openfhir/mapping/tofhir/ToFhirMappingEngine.java#L572))
   tests `key.startsWith(prefix)` without a segment boundary, so the slice
   for occurrence `:1` also takes the keys of `:10` to `:19`, and the later
   values win. P2's summary holds twelve problems; EHRbase stores all twelve,
   and openFHIR hands back Hypertension (`38341003`) as a second Heart failure
   (`84114007`). With eleven problems the second becomes Gout; with ten
   nothing changes. The filter a few lines above checks `candidate + "/"` and
   is right. The A2 round trip counted this among the changed values without
   seeing the cause. Path 1 therefore refuses a composition whose FHIR holds
   a code more often than the composition does (`multiplied()`), and P2's
   summary stays out of the graph until openFHIR is fixed (an upstream issue,
   #1386 Part B).
2. **Lab results take their report's time.** openFHIR returns a KDS lab
   result without `effectiveDateTime` (A2 finding 4) while the
   DiagnosticReport keeps it. Without the time no lab value matched the
   direct load and path 1 wrote all 12 a second time, in L3 and in OMOP. With
   it, a result the report lists takes the report's time, and all 12 match.
3. **Matching by content works; nothing is written twice.** As the FHIR
   document import does it (#1173): same code for a condition, code and day
   for a procedure, code, day, value and unit for a result. With the direct
   load in the graph first, path 1 confirmed 16 conditions, 12 lab results
   and 1 procedure and wrote nothing; a second run changed nothing.
4. **What path 1 tags.** A record it writes carries `sourceSystem:
'openEHR'`, `compositionUid`, `templateId` and `ehrId` (ADR-116 decision
   1). A record it confirms keeps its own source and gets only the
   `Provenance` link: one `Provenance` per composition, activity
   `openehr-import`, agent the CDR's system id, `TARGET` to every record it
   wrote or confirmed. Its id is the composition version, so a new version is
   a new import.
5. **The opt-out reaches L4.** With `patient-2000` opted out before the
   import, its condition and procedure carry `OptedOut` in L3, and the
   transform carries it onto the OMOP person, condition and procedure.
6. **Not loaded.** `load_fhir_neo4j.py` writes no DiagnosticReport: three lab
   reports stay out. An allergy is imported since 2026-12-31. The EPS
   template has no medication section (A2 finding 2), so path 1 brings no
   drug exposure where the direct load brings 12.
7. **The direct load shares records between patients.** It keys a record by
   its FHIR id alone, so P1's summary and P1's own copy (two Patient nodes)
   share seven Condition nodes; path 1 keys by composition and keeps them
   apart, which is why it counts 16 conditions where the direct load counts 9
   outside P2. A question for the loader, not for path 1.

## What A4 found

Local run, 2026-12-22, the same nine compositions; the numbers are in the
"L2 and L5" section of [`path1.md`](../../scripts/openehr/report/path1.md).
The model is in
[`docs/health-dataspace-graph-schema.md`](../../docs/health-dataspace-graph-schema.md)
(sections 3.3, 4.1 and 6.1).

1. **Neither mapping writes an EEHRxF profile.** The EPS mapping declares the
   IPS Composition (`Composition-uv-ips` 2.0.0), the KDS mapping the MII lab
   report (`DiagnosticReportLab` 2025.0.0). So `MAPS_TO` points at the EEHRxF
   profile each is meant to serve (`composition-eps-eu`,
   `diagnostic-report-lab-eu`), carries the profile the mapping really writes
   as `mappingProfileUrl`, and says `validated: false` until A5 runs the
   EEHRxF validation on openFHIR's output.
2. **Only EPS has term bindings, and none of them reach a concept yet.** EPS
   binds eleven at-codes of `CLUSTER.problem_qualifier.v2` (diagnostic status,
   episodicity, current or past) to SNOMED CT; KDS binds nothing. They are
   `CodeMapping` nodes (ADR-103, `sourceSystem: 'openehr-local'`), and none has
   `TO_CODE`, because the graph holds none of the eleven concepts. The
   clinical codes themselves (the problems, the LOINC analytes) are not
   bindings but values: all 29 records path 1 wrote are `CODED_BY` a concept
   once `backfill-coded-by.cypher` has run, as `seed.sh` runs it.
3. **The chain from a record to its profile is in the graph.** A record
   path 1 wrote or confirmed is `TARGET` of its import's `Provenance`, which
   `USED` the template, which `MAPS_TO` the EEHRxF profile: 5 imports used EPS,
   3 used KDS.
4. **No CKM entry.** Neither template names one, so `OpenEhrTemplate` has no
   `ckmUrl`; `sourceUrl` says where the files were taken from.
5. **`Provenance` was missing from the graph explorer's labels**, though the
   document import (#1173) writes it. It is now in `LABEL_LAYER` (L3, "Record
   Origin") with `OpenEhrTemplate` (L2), in all five languages.

## What A5 found

Local run, 2026-12-22: the nine compositions through openFHIR 3.0.8, checked
by the HL7 FHIR Validator 7.0.5 against the HL7 Europe profiles and the German
ones in [`profiles.json`](../../scripts/eehrxf/profiles.json). The figures are
the `openehr` source in
[`validation-report.json`](../../scripts/eehrxf/validation-report.json); the
viewer on `/eehrxf` shows each resource with its errors. The source is
validated and never counted: the overlay is off by default (ADR-116 decision
6), so the deployed hub takes none of it in, and its coverage figures are the
same as before.

| Profile                                       | Passed |
| --------------------------------------------- | -----: |
| `condition-eu-core` (HL7 Europe Base 2.0.1)   |   0/20 |
| `composition-eps-eu` (EPS 1.0.0-ballot)       |    0/6 |
| `bundle-eps-eu` (EPS 1.0.0-ballot)            |    0/6 |
| `diagnostic-report-lab-eu` (Laboratory 2.1.0) |    0/3 |
| `kds-condition-de`, `kds-procedure-de` (MII)  |   0/21 |
| `kds-lab-diagnostic-report-de` (MII)          |    0/3 |
| gematik ePA and KBV MIO lab report and bundle |   0/12 |

None of the 35 EEHRxF resources passes, nor any German one. Almost all of
it comes from six causes, each in openFHIR's output for every composition:

1. **No subject, and no Patient.** No resource carries `subject`, and no
   Bundle holds a Patient entry, so `subject` (1..1 in every profile) and the
   EPS Bundle's required `patient` slice fail everywhere. The mappings write
   no Patient and refer to none; the CDR knows the patient only as the EHR's
   subject. A holder would have to add both from the EHR.
2. **Date-times without a time zone.** openEHR keeps the onset of a problem
   as a date-time, and openFHIR writes it as `2009-02-27T00:00:00`, which
   FHIR refuses: a time needs a zone. The hub's document said `2009-02-27`.
3. **Missing `fullUrl`.** The Composition and the lab DiagnosticReport come
   without one, so the Bundle profiles' entry rules and the `composition`
   slice fail.
4. **The Patient Summary misses required parts.** No medication section (the
   EPS template has none, A2 finding) and no `Composition.identifier`, both
   required by `composition-eu-eps`.
5. **The lab report is not an EU lab report.** The KDS output is a
   `collection`, not a document, so `bundle-lab-report-eu` never sees it; its
   DiagnosticReport lacks the R5 `composition` extension the EU profile
   requires; and its Observations carry no `category`, so the validator's
   laboratory filter never picks them: the 12 lab values are not tested at all.
6. **One rule not traced yet.** `kds-condition-de` reports
   `Condition.recordedDate` as missing on openFHIR's Conditions, but not on
   the hub's own, which have none either and pass. Why is not traced yet.

**The opt-out holds for records from openEHR**
([`optout.md`](../../scripts/openehr/report/optout.md)). `patient-2000`
objects at the hub (ADR-062); path 1 imports their composition, and the
transform takes it into L4. A neo4j-proxy started against that graph leaves
them out of the cohort figures (15 of 16 conditions, 5 of 6 persons), answers
404 for their OMOP timeline and their `$everything`, and serves the control
patient. On the CDR, EHRbase 2.40.0 does not apply openEHR's own
`EHR_STATUS.is_queryable`: set to false, the EHR's composition is still listed
by AQL and served. So the hub's opt-out record is what keeps a person out;
the CDR's flag is advice for the query writer.

**Art. 9 has the writes from the CDR, and the hub's reads, not anyone
else's reads** ([`access-log.md`](../../scripts/openehr/report/access-log.md)).
EHRbase keeps an `AUDIT_DETAILS` for every composition version: who committed
it, when, at which system, and whether it created, changed or deleted it.
`access_log.py` copies each one onto the person's hash-chained record chain
(ADR-045) as a FHIR `AuditEvent` `cdr-commit`, keyed on the version uid, so a
second copy appends nothing: 9 versions, 9 events, then 0. Path 1 records a
`cdr-read` before it reads each composition and stops if it cannot (fail
closed): 9 reads, 9 events. The chain verifies, and none of 46 names, codes,
displays and values of the imported records is on it. What EHRbase 2.40.0
does not keep is a read: its REST API and AQL serve a composition without a
trace. The REST layer gathers each request's ids for an audit plugin
(`RequestAwareAuditResultMapHolder`), but the open-source build ships no plugin
that logs them. So an Art. 9 log built from the CDR shows who wrote, and
only the hub's own reads; anyone reading the CDR directly is invisible. That
is the gap #1386 says to report to EHRbase with a failing test, after
Matthias's go.

**The Art. 7 Patient Summary from the graph passes where openFHIR's does
not** ([`export.md`](../../scripts/openehr/report/export.md)). On a graph that
holds only the CDR's people and what path 1 imported, the builder behind
`GET /api/patient/documents/patient-summary` writes each person's document.
All 17 imported records reach a document. The first run failed
`bundle-eps-eu` 3/6 and `condition-eu-core` 1/16 on one cause: openFHIR
writes an openEHR date as `2009-02-27T00:00:00`, path 1 stores it, and the
builder passed a time without a zone on. `fhirDateTime()` in
[`shared.ts`](../../ui/src/lib/fhir-documents/shared.ts) now keeps only the
day of such a time; then all six documents pass `bundle-eps-eu`,
`composition-eps-eu`, `patient-eu-core` and `organization-eu-core`, and all
16 Conditions `condition-eu-core`, where openFHIR's own output passes 0/6.
What the document cannot carry is what never reached the graph: P2's
composition (refused, openFHIR repeats a code), and any medication (openFHIR's EPS
output has none).

**So does the laboratory report.** The first run wrote none: openFHIR
puts the laboratory category on the DiagnosticReport only, path 1 stored the
12 values with an empty one, and the hub's builder leaves such a value out.
Path 1 now gives a value its report's category, as it already did with the
time. Then all three reports pass `bundle-lab-report-eu`, all 12 values
`observation-results-lab-eu`, and value, unit, day and status are the ones
the CDR was given. Lost on the way through the CDR: the laboratory's name, every
reference range, and the page and line of the two values read from paper.

**openFHIR has fixed P2's refused composition, but not released it.** The fix
for [openFHIR#198](https://github.com/openFHIR/openfhir/issues/198) came a
day after 3.0.9. Its `build` image of 2026-12-25
(`sha256:b4b5fc2b21e8…`) returns all 12 of P2's diagnoses, and writes the
missing `fullUrl` too. The overlay stays on 3.0.8 until a release has both.

What follows for the graph: `MAPS_TO` stays `validated: false` for both
templates, now because the validation ran and failed (see
[`register-openehr-templates.cypher`](../../neo4j/register-openehr-templates.cypher)).
Causes 1, 2 and 3 are in the mapping engine or the FHIRconnect mappings and
belong upstream; 4 and 5 need an EPS template with a medication section and
an EEHRxF lab mapping set, the gaps A2 already named.

## What A6 found

**The CDR's dataset is described in HealthDCAT-AP Release 9 and passes the
official SHACL** ([`dataset.md`](../../scripts/openehr/report/dataset.md),
the served JSON-LD in [`dataset.jsonld`](../../scripts/openehr/report/dataset.jsonld)).
[`register-openehr-dataset-hdcatap.cypher`](../../neo4j/register-openehr-dataset-hdcatap.cypher)
describes what path 1 imports as `dataset:alphaklinik-openehr-cdr`, held by
AlphaKlinik Berlin. `path1.py load` runs it after every import, then
[`register-healthdcat-ap-r9.cypher`](../../neo4j/register-healthdcat-ap-r9.cypher),
so the description follows the records. `scripts/openehr/dataset.py check`
serves it through a real neo4j-proxy (`GET /catalog/datasets`) on a graph
with the CDR's people, one of them opted out, and runs
[`validate.py`](../../scripts/healthdcat-ap/validate.py) on the answer: DCAT-AP
3.0.1 and Release 9 for non-public data both conform, 0 violations. The one
warning (a publisher that is not an EU-managed concept) is the same for every
dataset of the hub.

1. **`dct:conformsTo` names three standards.** The data is openEHR at the
   source, FHIR R4 in the graph and OMOP CDM 5.4 after the transform. The EU
   standard vocabulary has a term for each (`OPENEHR`, `FHIR`, `OMOP-CDM`);
   the serialiser
   ([`healthdcat-ap.ts`](../../services/neo4j-proxy/src/healthdcat-ap.ts))
   knew only the last two. It now maps openEHR, and a dataset with
   `conformsToStandards` gets each of them once. `conformsTo` stays the one
   string the rest of the hub reads.
2. **The templates go on the distribution, not the dataset.** Release 9
   restricts a dataset's `dct:conformsTo` to the EU vocabulary; DCAT-AP puts
   a schema or profile on the distribution, as the German profiles already
   are (#1261). The CDR's distribution is `CONFORMS_TO` each
   `OpenEhrTemplate`, whose `canonical` is the `.opt` file in this folder.
   The issue asked for Release 8; the hub moved to Release 9 with
   [ADR-117](../../docs/ADRs/ADR-117-healthdcat-ap-release-9-and-its-official-namespace.md).
3. **Its people are those with a record from openEHR.** Release 9's derived
   properties (people, ages, period, codes) come from them, without anyone
   who opted out (ADR-062): 5 described of the 6, `patient-2000` left out.
4. **A person without a birth date made the youngest age 200.** The derived
   ages started from 200 and took the lowest; a person path 1 imported
   before any demographics has no birth date. Release 9's step 6c now counts
   only people with one, and keeps the stated ages when none has. On the
   hub's seed every Patient has a birth date, so nothing changes there.

## What the vocabulary subset found (A9, path 2)

**Eos converts all ten compositions with 42 concepts**
([`vocabulary.md`](../../scripts/openehr/report/vocabulary.md)). ADR-116
decision 9 asked for a subset from the public OHDSI vocabulary service,
never an Athena download. Rather than guess which concepts Eos needs,
[`vocabulary.py`](../../scripts/openehr/vocabulary.py) `discover` lets Eos
say it: it loads what is known, logs omop-db's statements while Eos converts
every EHR, reads each concept query from that log, fetches what was missing
and runs again until Eos asks for nothing new: 10 concept ids
and 35 codes, in
[`vocabulary/manifest.json`](vocabulary/manifest.json). `check` builds the
subset from that manifest, loads it, runs Eos and counts what reached each
OMOP table: 7 persons, 11 visits, 35 conditions, 12 measurements, 2
observations and 8 procedures, every one with a standard concept. Two runs
write the same report.

1. **The repository holds ids and codes, never the concepts.** The SNOMED
   CT licence question of #1384 is open, so the manifest names only what to
   ask for; names are fetched when the subset is built and cached outside
   the repository (`~/.cache/mvhd/omop-vocabulary`). The report holds counts
   and codes, no concept names.
2. **Eos looks concepts up four ways.** By id for the ones it or its
   mappings fix (0; `9201` Inpatient Visit; `32817`, the EHR type concept;
   `32893` Confirmed diagnosis; `44789059`, the ethnicity it writes for every
   person); by vocabulary and code for each coded value
   (`http://snomed.info/sct` becomes `SNOMED`, `http://loinc.org` `LOINC`);
   by code alone for a unit when the quantity names no units system; and
   through "Maps to" when a concept is not standard, then by id again for
   the standard concept. Concept 0 must exist before Eos starts: it reads it
   once, at start. Without `9201` every composition fails with
   `InPatient Visit could not be found in the vocabulary`.
3. **Two units have no OMOP concept, and stay 0.** openEHR writes UCUM, and
   the lab report uses `mL/min/{1.73_m2}` (eGFR) and `{INR}`. OHDSI's UCUM
   vocabulary has neither code; the closest, `mL/min/1.73.m2`, is not
   standard. The subset lists them rather than guessing: 3 of 12
   measurements carry unit concept 0. The local openEHR code `at0131` has no
   concept either.
4. **No demographics reach `person`.** Gender, race and year of birth are
   0 for all six persons: openEHR keeps demographics outside the EHR, and
   the compositions carry none. Path 1 has the same gap (A6 set them by hand
   for its checks).
5. **Eos adds foreign keys the DDL left out.** It runs Hibernate with
   `ddl-auto: update`, which created 121 foreign keys on first start, most
   of them to `concept`. So the clinical tables are emptied before the
   vocabulary is replaced.
6. **For the comparison of the paths** (next): Eos maps P2's composition,
   which openFHIR refuses in path 1 (it repeats `84114007`). It writes 33
   condition rows where path 1 has 16 Conditions: two of the six persons
   have the same seven conditions, and four codes appear twice for one
   person. Which of these are in the compositions and which Eos adds is
   for that comparison.

## What path 2 in L4 found

**Path 2's rows sit next to path 1's in L4, and path 1 does not change**
([`path2.md`](../../scripts/openehr/report/path2.md)).
[`path2.py`](../../scripts/openehr/path2.py) `check` builds path 1 on the
throwaway Neo4j, runs Eos with the vocabulary subset on the EHRs that may go
to research ([`eos.py`](../../scripts/openehr/eos.py), below), and loads Eos's rows
into L4 as
[ADR-119](../../docs/ADRs/ADR-119-path-2-lives-in-l4-only-on-the-comparison-graph.md)
decides: on path 1's OMOP person (one per patient), tagged
`omopPath: 'eos'`, keyed per ADR-098 by the MD5 of an openEHR reference, and
linked from the path 1 node they match (same EHR, code and day) by
`MAPPED_TO {path: 'eos', lossOfDetail}`. All seven checks pass and two runs
write the same report.

1. **Loading path 2 into the hub's L4 would count every openEHR patient
   twice.** The transform finds a patient's person through `MAPPED_TO`, and
   the SPE release, the graph route and the NLQ schema read L4 the same way.
   That is why ADR-119 keeps path 2 on the comparison graph, and why the
   transform's "already mapped" checks now ignore a row with `omopPath`:
   path 1's 29 L4 rows are the same before, after and after a rerun.
2. **Every measurement matches, 3 of 10 without a unit concept.** The 10
   lab values of path 2 each pair with a path 1 Observation on the same day;
   the 3 losses are eGFR and INR, whose UCUM codes OHDSI does not have
   (A9 finding 3).
3. **15 of 31 conditions match, and the other 16 are explained.** 13 are
   P2's, whose composition openFHIR refuses in path 1, so path 2 carries
   conditions path 1 lost. The other 3 are one repeated condition per
   patient for three patients, which Eos writes twice. The one path 1
   Condition without a path 2 row is the opted-out patient's: path 1 still
   imports it and labels it `OptedOut` at the hub, Eos never sees it.
4. **4 of 6 visits carry the time openFHIR converted the document, not a
   clinical date.** openFHIR maps no date into a Patient Summary's start time
   and writes its own (round trip finding 8); Eos copies that time as it
   stands. Until 2026-12-28 this page and ADR-119 said Eos invents the date
   when it runs. That was wrong: both had run on the same day. A path 2 key
   includes the day, so it changes when the document is converted again, not
   with every Eos run. Procedures are the same: all 4 carry the conversion time, although the
   Patient Summary says when the X-ray was taken, and Eos writes each one twice.
5. **Allergies have no place in L4.** Eos writes an allergy as `observation`
   rows and the hub's L4 has no `OMOPObservation` label. The only allergy in
   the test data is the app account's, which Eos no longer gets (7).
6. **The opt-out reaches path 2 before Eos does.** The opted-out patient
   has no path 2 row at all: Eos is never sent their EHR. A row whose patient
   opts out after the export still gets `OptedOut`, and `eos.py`'s `purge`
   takes it out of omop-db.
7. **An app account has no OMOP person on this path either**
   ([ADR-124](../../docs/ADRs/ADR-124-app-accounts-stay-out-of-the-omop-layer.md)).
   Until 2026-12-28 path 1 left the account out and path 2 did not. Its 2 lab
   values are the 2 measurements only path 1 has, in L3.

## What the opt-out in front of Eos found (A6)

**Eos exports only the EHRs that may go to research**
([`eos.md`](../../scripts/openehr/report/eos.md)). Art. 71 and ADR-062 ask
that a person who objected is excluded before data leaves for secondary
use. [`eos.py`](../../scripts/openehr/eos.py) `check` makes a full Eos run
the baseline, then purges, then exports through the filter; all eight
checks pass and two runs write the same report.

1. **Eos's bare calls export everyone.** `POST /person` asks the CDR for
   every EHR (`SELECT e/ehr_id/value FROM EHR e`), and `POST /ehr` converts
   every EHR that has a person. Neither reads `EHR_STATUS.is_queryable`, and
   A5 found EHRbase does not filter on it either. So the filter sits in front
   of Eos, and Eos is never called bare: both endpoints take
   `{"ehrIds": [...]}` and convert only those.
2. **Three signals, one list.** An EHR is left out when its subject is
   `OptedOut` in the hub's graph (ADR-062), when it is a Klarbefund app
   account there (ADR-124), or when the CDR marks it not queryable. One AQL
   reads every EHR's subject and flag. In the run, the opt-out left out
   `patient-2000`, the app account `sandbox-demo`, the CDR's flag
   `fhir-pat-1002`; the other three EHRs converted exactly as in the full run
   (47 rows).
3. **A later opt-out needs a purge.** Eos has no delete. `purge` removes
   every row with the person's id, then their EHR mapping and person row, in
   one transaction (children first, for the foreign keys Eos's Hibernate
   adds): 13 rows before, none after, no orphans, everyone else unchanged.
4. **The flag is the CDR's, so the check sets it back.** `is_queryable` is
   false only for the run.
5. **What is not filtered.** The filter works per EHR: a single record the app
   sent into someone else's EHR would still go to Eos, where path 1 leaves it
   out (ADR-124). The test data has none. And `vocabulary.py` still calls Eos bare, on the
   synthetic test EHRs, to learn which concepts Eos asks for. It never runs
   against a holder's CDR.

## What the SPE release found (A6)

**The existing release path carries the openEHR source into the
workspaces unchanged, and since
[ADR-121](../../docs/ADRs/ADR-121-the-permit-chooses-what-an-spe-workspace-receives.md)
the permit chooses the data**
([`spe.md`](../../scripts/openehr/report/spe.md)). The hub releases into a
Secure Processing Environment through one path, the SPE loader
([ADR-068](../../docs/ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md)):
`extract` seals the hub graph for an SPE under a key only an attested
workspace gets. [`spe.py`](../../scripts/openehr/spe.py) `check` runs its
plain-text twin, `export`, for both SPEs against a throwaway hub that holds
the CDR's records through path 1 and a permit that `GRANTS_ACCESS_TO`
AlphaKlinik Berlin's dataset (`dataset:alphaklinik-openehr-cdr`), then
revokes the permit and exports again. All ten checks pass, and passing runs
write the same report. In one of six runs the throwaway hub's own load
missed two records of one patient before the loader ran; the check failed
on that, as it should. No new route was needed.

1. **Every record arrives once, with its provenance.** 27 of the 29
   openEHR records and their 27 L4 rows reach exactly one workspace each, and
   the other 2 are the app account's, which reach none (ADR-124); every record keeps `sourceSystem`, `compositionUid`,
   `templateId` and `ehrId`.
2. **The opt-out travels as a label.** The opted-out patient and both of
   their records arrive labelled `OptedOut`; the workspace enforces it
   ([ADR-062](../../docs/ADRs/ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md)).
   Path 2 is stricter: there `eos.py` keeps the patient out before Eos runs.
3. **The Provenance nodes stay on the hub.** The loader exports the labels
   it knows, and `Provenance`
   ([ADR-104](../../docs/ADRs/ADR-104-who-produced-a-record-is-a-node-in-l3.md))
   is not one of them, so the 8 nodes path 1 writes do not travel. What
   they add to the records' own fields (the importing agent and when) is
   not in the workspace.
4. **The permit chooses the data.** Before ADR-121 the loader picked every
   eligible patient on the hub, sorted by id, the first half to SPE-1
   (AlphaKlinik Berlin), the second to SPE-2 (Limburg Medical Centre), so 3
   of the 6 patients of AlphaKlinik's CDR landed in Limburg Medical Centre's
   workspace. Now it takes the patients of the datasets the permit grants,
   for the SPE whose holder publishes or offers them: all 5 patients go to
   SPE-1, SPE-2 is refused ("covers no dataset Limburg Medical Centre
   holds"), and the same permit revoked releases nothing. A dataset both
   clinics hold, such as the hub's Synthea cohort, is still split in halves.
   The scope is the patient, not the record: a patient in two datasets
   brings the records of both (ADR-121, Consequences).

## Where the hub shows an openEHR record (A8)

A diagnosis that path 1 brought in from the CDR says so in the patient's
`/overview`: its details name the source and template
(`openEHR CDR, template EPS Patient Summary`) and the composition it came
from, so a reader can find it in EHRbase. A diagnosis the hub took in as
FHIR shows only its code. The source is read from the record's own
`sourceSystem`, `compositionUid` and `templateId`
([`record-source.ts`](../../ui/src/lib/record-source.ts)); `sourceSystem`
alone is not enough, because a `CodeMapping` uses the same name for a code
system. `/eehrxf` lists the CDR as its own validated source since A5. The
retired graph explorer (`/graph`) is not changed.

A diagnosis the patient already had when path 1 ran carries none of those
fields: path 1 writes no second record, and its `Provenance` (activity
`openehr-import`) points at the existing one instead (ADR-104). The profile
route reads that Provenance too, so a diagnosis the CDR confirmed shows the
same source; the record's own fields win when it has them. On a local hub
graph with the FHIR seed, path 1 confirmed all 7 of P1's diagnoses and wrote
none, and before this change none of them showed a source. P2's summary was
refused (84114007 twice on the hub, once in the composition), so P2's
diagnoses still show none.

Path 1 writes records only where it is run (`path1.py load --uri ...`), and
nothing on Azure runs it (A9). A hub without the stack gets the same records
from `neo4j/seed-openehr-records.cypher`, which
[`hub_seed.py`](../../scripts/openehr/hub_seed.py) writes from the committed
round trip
([ADR-127](../../docs/ADRs/ADR-127-the-live-hub-gets-its-openehr-records-as-a-seed.md),
accepted 2026-12-26).

The journey
[`60-openehr-to-spe.spec.ts`](../../ui/__tests__/e2e/journeys/60-openehr-to-spe.spec.ts)
(J1130 to J1136) walks that seed in CI: the diagnosis with its source, the
validator's findings, the dataset in the catalogue, refused without a data
permit, released under one by the SPE loader's `export` to AlphaKlinik's
workspace only, refused again once revoked. Run it with
`scripts/run-e2e-local.sh 60-openehr`.

## Is a CDR ready for the hub? (A10)

[`run-cdr-conformance.sh`](../../scripts/openehr/run-cdr-conformance.sh)
checks what Levels 1 and 2 need from a clinical data repository, against any
CDR, through the openEHR REST API and AQL only:

```bash
scripts/openehr/run-cdr-conformance.sh http://localhost:8101/ehrbase/rest/openehr/v1
OPENEHR_USER=... OPENEHR_PASSWORD=... scripts/openehr/run-cdr-conformance.sh https://<cdr>/rest/openehr/v1
```

1. **system:** the CDR describes itself (`OPTIONS` on the REST base); the
   report is named after it.
2. **templates:** the EPS and KDS templates are uploaded, or already there,
   and read back.
3. **round trip:** the nine EEHRxF documents go through openFHIR into EHRs
   held by AlphaKlinik Berlin, are committed and read back
   ([`roundtrip.py`](../../scripts/openehr/roundtrip.py)).
4. **AQL:** the query path 1 sends finds exactly the compositions step 3
   committed, each with its template, and the query the Eos loader sends
   finds one queryable EHR per subject.
5. **EEHRxF:** openFHIR's FHIR for the stored compositions against the HL7
   Europe profiles. These are findings, not failures: they measure the
   mapping as much as the CDR.

Steps 1 to 4 decide the exit code. openFHIR stays the hub's own, whichever
CDR is tested (`OPENFHIR_URL`). EHRbase 2.40.0 passes all four in about 20
seconds with the validator:
[`report/conformance/ehrbase-v2.40.0.md`](../../scripts/openehr/report/conformance/ehrbase-v2.40.0.md).
Its EEHRxF findings are the A5 ones: 0 of 35 resources pass (Bundle, EPS
Composition, Condition, lab DiagnosticReport). The round trip clears and
recommits the test subjects' compositions, so run it on a CDR that holds
test data only.

Nothing in `scripts/openehr/` reaches past the REST API:
[`test_conformance.py`](../../scripts/openehr/test_conformance.py) fails on a
CDR URL not built from the configured REST base, on a JDBC URL or EHRbase's
database container in a script, and on an Eos that reads the CDR other than
over REST (`EOS_OPENEHR_BASE_URL`). CI runs the suite against EHRbase in
[`openehr-roundtrip.yml`](../../.github/workflows/openehr-roundtrip.yml) and
fails when the committed report differs.

Not yet: another CDR. FerroEHR, the Better sandbox, EHRServer and ArcEHR
would run the same command; results are published only with the vendor's
consent.

## Do freshEHR's mappings fit Xt-EHR 1.0.0?

[ADR-116](../../docs/ADRs/ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md)
takes the freshEHR/Nictiz templates and mappings
([freshehr/EHDS](https://github.com/freshehr/EHDS), the
[assessment](https://freshehr.notion.site/ehds-to-openehr) Nictiz
commissioned) as the baseline. Their annotations name the Xt-EHR EHDS
logical model element each openEHR node maps to, written for
[0.2.1](https://www.xt-ehr.eu/fhir/models/0.2.1/) (preview, 2025-10-10).
Xt-EHR released [1.0.0](https://www.xt-ehr.eu/fhir/models/1.0.0/) on
2026-04-13, and the draft Art. 15 act names its models (Annex IV:
EHDSPatientSummary).

```bash
python3 scripts/openehr/xtehr_drift.py
```

[`xtehr_drift.py`](../../scripts/openehr/xtehr_drift.py) checks every
annotation against both releases, inputs pinned (freshEHR commit `1a38396e`,
the sha256 of each Xt-EHR package); report in
[`report/xtehr-drift.md`](../../scripts/openehr/report/xtehr-drift.md):

1. Of 110 annotated paths, 76 are still valid, 27 moved and 6 are gone.
   Two models were renamed: `EHDSDosaging` is `EHDSDosage` (its timing now
   under `dosageDetails.repeat`), `EHDSMedicationStatement` is
   `EHDSMedicationUse`.
2. The clinical status of an allergy and of a condition moved into the
   header: `header.status` (1..1) took over `status` and `problemStatus`.
   A device's start and end date are one `periodOfUse`.
3. Gone without a successor: an allergy's `typeOfPropensity`, a dosage's
   coded `asNeededFor` and exact `timing.event`, a dispense's substitution
   reason, a prescription's preparation instructions.
4. One annotation never matched 0.2.1:
   `identifyingCode.identifyingCodeCodeableConcept` names a FHIR slice,
   not the model's `identifyingCode[x]`.
5. 1.0.0 adds obligations (`*Obligations`, `SHALL:able-to-populate` for the
   producer). No template maps a header element itself: eight of the
   eleven models oblige `header.subject` and `header.status`, the
   prescription, dispense and patient summary also the author and date, and
   only the two statuses that moved there are covered. A device's `udi` and
   `name`, three dosage details, a dispense's `relatedRequest` and a
   prescription item's `status` are not mapped either; the patient
   summary's alerts, immunisations and pregnancy sections are outside the
   six concepts.

The hub's own EPS template comes from openFHIR's test set, not freshEHR, so
none of this breaks the round trip. It matters when the freshEHR templates
become the baseline ADR-116 names: they need the 1.0.0 paths first. The
successors are our reading of the 1.0.0 definitions; Xt-EHR publishes no
element-level change log.

### The templates at 1.0.0

```bash
python3 scripts/openehr/xtehr_rewrite.py --out /tmp/freshehr-1.0.0
```

[`xtehr_rewrite.py`](../../scripts/openehr/xtehr_rewrite.py) writes that
change into freshEHR's templates, from the same pinned inputs. It replaces
annotation values in the text and nothing else, so each file keeps the
layout freshEHR's tooling gave it. The result is
[`report/freshehr-xtehr-1.0.0.patch`](../../scripts/openehr/report/freshehr-xtehr-1.0.0.patch),
which `git apply` takes in a checkout of commit `1a38396e`, and
[`report/xtehr-rewrite.md`](../../scripts/openehr/report/xtehr-rewrite.md):

1. 123 annotations name an EHDS model, in 16 templates; 12 templates
   change. 34 annotations take a new path, 129 values change in all.
2. Cardinality and definition change only where freshEHR had copied
   0.2.1's (16 cardinalities, 59 definitions); text written by hand and
   the bindings stay.
3. Afterwards 101 of the 107 distinct paths name a 1.0.0 element and every
   annotated cardinality is the model's. The other 6 are the paths without
   a successor (finding 3 above), left as they are: dropping a mapping is
   freshEHR's call.
4. The patch leaves out the mapping CSVs (freshEHR generates them from the
   templates' Web Template export) and the README's "0.2.1". freshEHR
   edits the templates in a modelling tool, so the change belongs there;
   the patch shows what to change.

Nothing goes to freshEHR without the maintainer's approval; offering it is
the open item of A2 in #1386.

## Offering the dataset over DSP (A7, optional)

Primary use (Level 1) and secondary use in an SPE (Level 2) work without a
connector. Level 3 adds the offer over the Dataspace Protocol
([ADR-128](../../docs/ADRs/ADR-128-the-openehr-offer-checks-its-permit-at-every-read.md)):

1. On the full JAD stack, with the graph seeded, `./jad/seed-data-assets.sh`
   registers the asset `dataset:alphaklinik-openehr-cdr` at AlphaKlinik Berlin
   under the policy `mvhd-ehds-permit-spe`.
2. `./jad/seed-contract-negotiation.sh` negotiates it as PharmaCo Research AG and
   starts an `HttpData-PULL` transfer, as for every other offer.
3. The pull answers 403 until the access body grants PharmaCo a permit for this
   dataset (`/compliance`), and again once the permit is revoked or expired.

AlphaKlinik needs no new credential: the connectors present the DCP 1.0
credentials they already hold.

### What A7 found

Run on the local stack (EDC 1.0) on 2026-12-26:

1. Negotiation FINALIZED, transfer STARTED, with no change to EDC or siglet.
2. One running transfer gave 403 without a permit for the dataset (PharmaCo
   held one for another), 3 patients and 18 records with it, and 403 again after
   it was revoked or had expired. Each read and refusal is a `TransferEvent`.
3. The first pull still carried the patients' ids inside the record ids
   (`cond-p1-38341003`). Record ids are pseudonyms now.

Pushed into an empty SPE workspace on 2026-12-27, over `HttpData-PUSH`,
`HttpStream-PUSH` and `HttpFile-PUSH`:

4. With a permit, every push COMPLETED: 3 patients and 18 records, each linked to
   its patient. No name, birth date or patient id was found in the workspace.
5. Without a permit, or with a revoked one, nothing arrived. But the transfer
   stayed STARTED for good, because EDC leaves an errored data flow to the
   operator ([gotcha](../../docs/gotchas.md)). The control plane now ends it
   TERMINATED, and the reason names the missing permit.

## Not yet

- DiagnosticReport through path 1: the loader writes none (A3 finding 6). A
  lab report is still exported: the hub groups
  values by patient, day and laboratory.
- openFHIR's next release (after 3.0.9): it brings P2's Patient Summary in.
- The rest of A5: testing the `EHR_ACCESS` directive model in FerroEHR against the Art. 8 restriction
  flow (#1120), which waits on the licence question to its author. The EU
  Health Data API design note is in
  [`issue-1386-openehr-source.md`](../../docs/planning/current/issue-1386-openehr-source.md#design-note-the-eu-health-data-api-over-an-openehr-holder-a5).

- Path 2 on the hub's own graph: by
  [ADR-119](../../docs/ADRs/ADR-119-path-2-lives-in-l4-only-on-the-comparison-graph.md)
  it stays on the comparison graph until a later ADR says which path the
  hub's L4 keeps for an openEHR holder.
- The openEHR stack on Azure (A9); its records can reach the hub as a seed
  (ADR-127). CI runs the round trip, the conformance suite, path 1 and the
  Art. 7 export
  ([`openehr-roundtrip.yml`](../../.github/workflows/openehr-roundtrip.yml));
  path 2, Eos and the SPE check still run on a laptop.
