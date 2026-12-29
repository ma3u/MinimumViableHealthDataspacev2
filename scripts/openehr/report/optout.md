# Opt-out black-box test, openEHR source

Written by `scripts/openehr/optout.py` (#1386 A5, Art. 71, ADR-062).
Opted out: `patient-2000`. Control: `fhir-pat-1002`. App account: `sandbox-demo`.

## The CDR (EHRbase 2.40.0)

With `EHR_STATUS.is_queryable` set to false on the opted-out person's EHR, the AQL
path 1 runs still listed 1 of their 1 composition(s), and the composition itself answered HTTP 200. The flag was set back to true afterwards.

EHRbase does not apply the flag to a query; the exporting side has to.

## The hub (neo4j-proxy against the imported graph)

| Check | Result | Observed |
| ----- | ------ | -------- |
| Cohort figures leave out the opted-out person's conditions | pass | proxy 15, graph 16 of which 1 opted out |
| Cohort figures leave out the opted-out person | pass | proxy 4, graph 5 of which 1 opted out |
| The opted-out person's OMOP timeline is not found | pass | HTTP 404 |
| The opted-out person's FHIR $everything is not found | pass | HTTP 404 |
| The other person's OMOP timeline is served | pass | HTTP 200 |
| The other person's FHIR $everything is served | pass | HTTP 200 |
| The opted-out person's records came in through openEHR | pass | 2 L3 records with sourceSystem openEHR and OptedOut |
| The app account's openEHR records are kept out of OMOP (ADR-124) | pass | 2 records marked 'app account', 0 OMOP persons |
