# ADR-112: OMOP keys are 64-bit in the CDM export

Date: 2026-12-19

**Status:** Accepted (2026-12-19, by the maintainer: "use a 64-bit column for the OMOP keys")
**Amends:** [ADR-098](ADR-098-omop-rows-are-keyed-by-their-cdm-id.md) decision 2 (the key is 52 bits of the MD5 of the FHIR reference): the key stands as it is; this ADR decides the type of the column it is written to outside the graph. ADR-098 is not edited.
**Relates to:** [ADR-063](ADR-063-healthdcat-ap-release-8-and-its-namespace.md) (the catalogue describes the export's columns)
**Tracks:** [#1432](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1432), open question 6

## Context

ADR-098 keys every OMOP row by an integer derived from its FHIR reference: the first 13 hex
digits (52 bits) of the MD5 of `<FHIR type>/<FHIR id>`, for example `4193338120510248`. In the
graph and in JavaScript that is safe: it stays below `Number.MAX_SAFE_INTEGER`.

Running the HL7 FHIR to OMOP IG 2.0.0 against the hub (#1432, 2026-12-19) showed that the key
does not fit two 32-bit integers:

- the OMOP CDM v5.4 DDL declares `person_id`, `visit_occurrence_id`, `condition_occurrence_id`,
  `measurement_id` and the other primary and foreign keys as `INTEGER`, 32-bit signed
  ([OHDSI CommonDataModel, `OMOPCDM_postgresql_5.4_ddl.sql`](https://github.com/OHDSI/CommonDataModel/blob/v5.4.2/inst/ddl/5.4/postgresql/OMOPCDM_postgresql_5.4_ddl.sql));
- the IG's StructureMaps cast every key to FHIR `integer`, also 32-bit signed
  (finding `int32-keys` in [`scripts/fhir-omop/ig.json`](../../scripts/fhir-omop/ig.json)).

A table loaded from our export into a stock CDM schema fails on the first row. Two ways out were
on the table:

1. a 64-bit column (`BIGINT`) for the keys in our export, the key unchanged;
2. a 31-bit key, which would supersede ADR-098 decision 2.

A 31-bit key has a 1 % chance of a collision at about 6,600 rows and an even chance at about
55,000 (birthday bound, `sqrt(2 ln(1/(1-p)) 2^31)`): within reach of one hospital's export. A
52-bit key reaches the even chance at about 79 million rows.

## Decision

1. **The CDM export declares every OMOP key column as `BIGINT`.** That is each table's primary
   key and every column that refers to one: `person_id`, `visit_occurrence_id`,
   `condition_occurrence_id`, `measurement_id`, `drug_exposure_id`, `procedure_occurrence_id`,
   `observation_id`. `scripts/fhir-omop/cdm.py` (`KEY_COLUMNS`, `sql_type()`) is the one place
   that says so; `write_tables()` writes the DDL as `ddl.sql` next to the CSVs.
2. **The deviation is stated wherever the export's schema is.** The DDL's header says it deviates
   from the CDM v5.4 DDL in these columns only. Concept ids stay `INTEGER` as the CDM has them.
3. **The catalogue says the same.** A generated dataset's variables (HealthDCAT-AP,
   `csvw:datatype`) declare the key columns as `long`, CSVW's 64-bit integer, and not `integer`.
4. **The key is unchanged.** ADR-098's 52-bit key is what goes in the column. A 31-bit stand-in
   (`cdm.int32_surrogate`) exists only for feeding the IG's maps in the harness's adapted run, and
   is mapped back before anything is written.
5. **A test fails** when the export or the catalogue declares a key column 32-bit.

## Alternatives

- **A 31-bit key (superseding ADR-098 decision 2).** Fits the stock DDL and the IG's casts, but
  collides early (above) and changes every key in the graph, the seeds and the pipelines ADR-098
  migrated. Rejected.
- **Text keys.** The CDM defines integer keys; tools that join on them (OHDSI DQD, ATLAS) expect
  integers. Rejected.
- **Leave the stock DDL and let a loader fail.** That is the state the finding describes. Rejected.

## Consequences

- A partner loads our export into a CDM schema whose key columns are `BIGINT`. Of OHDSI's DDLs
  for v5.4.2 only BigQuery's has 64-bit keys (`INT64`); PostgreSQL, SQL Server, DuckDB and Spark
  declare `integer`, so the partner uses our `ddl.sql` or widens those columns.
- The IG's maps still cannot take our keys as they are; that stays an upstream finding for the IG
  (#1432 step 7), not something the export works around.
- Concept ids are not affected: the vocabulary's ids fit `INTEGER`.
