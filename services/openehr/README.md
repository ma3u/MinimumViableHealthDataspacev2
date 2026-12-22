# openEHR as an EHDS source (#1386, ADR-116)

The stack [ADR-116](../../docs/ADRs/ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md)
decided on, as a compose overlay that is off by default:
[`docker-compose.openehr.yml`](../../docker-compose.openehr.yml). It stands
alone; nothing else of the stack has to run.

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

# Eos: answers, finds the EHRs, and cannot convert them yet (see below)
curl -s -X POST http://localhost:8103/person
```

## Folders

| Folder                         | Mounted into                                | Holds                                               |
| ------------------------------ | ------------------------------------------- | --------------------------------------------------- |
| [`templates/`](templates/)     | openFHIR, `/app/bootstrap/templates`        | openEHR operational templates, `*.opt`              |
| [`fhirconnect/`](fhirconnect/) | openFHIR, `/app/bootstrap/fhirconnect`      | FHIRconnect mappings, `*.yaml` and `*.context.yaml` |
| [`omocl/`](omocl/)             | not yet (see below)                         | OMOCL mappings for Eos                              |
| [`ehrbase-db/`](ehrbase-db/)   | `ehrbase-db`, `/docker-entrypoint-initdb.d` | EHRbase's createdb script                           |
| [`eos/`](eos/)                 | build context                               | the Eos and OMOP database images                    |

Templates and mappings arrive with #1386 A2 (the freshEHR/Nictiz EHDS set).
openFHIR loads them at start and on `POST /$bootstrap`.

## What A1 found

1. **openFHIR loads `.yaml`, not `.yml`.** Its bootstrap takes files ending in
   `.yaml`, `context.yaml` or `.opt` and logs every other file as skipped. The
   FHIRconnect mappings must be `*.yaml` (#1386 A1 said `*.yml`).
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

## Not yet

- Templates, mappings and synthetic compositions (A2).
- Both paths into the graph and the comparison report (A3).
- A CI job (`openehr-roundtrip.yml`, A8) and anything on Azure (A9).
