# HealthDCAT-AP description of the openEHR CDR's dataset

Written by `scripts/openehr/dataset.py check` (#1386 A6). The description is
what `GET /catalog/datasets` served from a graph that held the CDR's people and
path 1's import: [`dataset.jsonld`](dataset.jsonld).

- Standards: FHIR, OMOP-CDM, OPENEHR
- Templates on the distribution: EPS%20Patient%20Summary.opt, KDS_Laborbericht.opt
- People: 5, aged 42 to 68; `patient-2000` opted out
- Publisher: AlphaKlinik Berlin

| Check | Result | Observed |
| ----- | ------ | -------- |
| The catalogue passes the official HealthDCAT-AP Release 9 SHACL | pass | 2. HealthDCAT-AP Release 9, non-public: conforms (0 violations); shape repairs: 1 |
| It names openEHR, FHIR and OMOP CDM as the dataset's standards | pass | FHIR, OMOP-CDM, OPENEHR |
| Its distribution names every openEHR template the CDR holds | pass | 2 of 2 |
| Its people are those with a record from openEHR, without the one who opted out | pass | 5 described, 5 expected |
| Its ages come from people with a birth date | pass | 42 to 68 |
| Its publisher is the holder, AlphaKlinik Berlin | pass | AlphaKlinik Berlin |
