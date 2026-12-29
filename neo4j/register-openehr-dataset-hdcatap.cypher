// Copyright (c) 2026 Sopra Steria SE and others
//
// This program and the accompanying materials are made available under the
// terms of the Apache License, Version 2.0 which is available at
// https://www.apache.org/licenses/LICENSE-2.0.
//
// SPDX-License-Identifier: Apache-2.0

// =============================================================================
// HealthDCAT-AP description of the records AlphaKlinik Berlin keeps in its
// openEHR CDR (#1386 A6, ADR-116)
//
// The optional openEHR overlay (docker-compose.openehr.yml, off by default,
// ADR-116 decision 6) holds AlphaKlinik Berlin's records in EHRbase; path 1
// (scripts/openehr/path1.py) imports them through openFHIR into L3, and the
// transform takes them into L4. This file describes that data as a dataset
// of its own:
//
//   - dct:conformsTo names the three standards it is in: openEHR at the
//     source, FHIR R4 in the graph, OMOP CDM 5.4 after the transform
//     (conformsToStandards; conformsTo stays the one string the rest of the
//     hub reads, the source's).
//   - Its distribution conformsTo the openEHR templates the CDR holds
//     (CONFORMS_TO an OpenEhrTemplate, whose canonical is the .opt file the
//     hub publishes).
//   - Its people are the patients with a record from openEHR, written or
//     confirmed by the import (FROM_DATASET),
//     so register-healthdcat-ap-r9.cypher derives the population, ages,
//     period and codes from them, without anyone who opted out (Art. 71,
//     ADR-062), and adds what Release 9 makes mandatory. An app account is not
//     one of them: it is a real person's, who gave no study consent (ADR-124).
//
// path1.py load runs this file and then register-healthdcat-ap-r9.cypher
// after an import; neo4j/seed.sh runs both after seed-openehr-records.cypher,
// on a hub without the openEHR stack (ADR-127). Idempotent. The holder is fictional (AlphaKlinik Berlin);
// a graph without that Participant gets the dataset without a publisher.
// =============================================================================

MERGE (d:HealthDataset {datasetId: 'dataset:alphaklinik-openehr-cdr'})
  ON CREATE SET d.createdAt = datetime(), d.issued = date('2026-12-22')
SET d.title = 'AlphaKlinik Berlin openEHR records (synthetic)',
    d.description = 'Synthetic patient records that AlphaKlinik Berlin (fictional) keeps in an openEHR clinical data repository (EHRbase 2.40.0): European Patient Summaries and laboratory reports, in the openEHR templates named on the distribution. They were read only through the openEHR REST API and AQL, mapped with openFHIR 3.0.8 to FHIR R4 and loaded into the hub\'s graph, then transformed into OMOP CDM 5.4.',
    d.conformsTo = 'openEHR',
    d.conformsToStandards = ['openEHR', 'FHIR R4', 'OMOP CDM 5.4'],
    // Art. 51(1)(a): electronic health data from EHR systems, lab results included.
    d.hdcatapHealthCategories = ['EHRS'],
    d.hdcatapPopulationCoverage = 'Synthetic patients of the hub whose records AlphaKlinik Berlin keeps in its openEHR CDR',
    d.hdcatapKeywords = ['openEHR', 'EHRbase', 'European Patient Summary', 'laboratory report', 'synthetic data', 'EHDS secondary use'],
    d.dctSpatial = ['DE'],
    d.source = 'openEHR CDR (EHRbase 2.40.0) through openFHIR 3.0.8, path 1 of ADR-116',
    d.modified = date('2026-12-22'),
    d.modifiedAt = datetime();

MATCH (d:HealthDataset {datasetId: 'dataset:alphaklinik-openehr-cdr'})
MATCH (holder:Participant {participantId: 'did:web:alpha-klinik.de:participant'})
MERGE (d)-[:PUBLISHED_BY]->(holder);

// The CDR as a distribution: reached through the access body under a permit,
// like every non-public dataset (register-healthdcat-ap-r9.cypher sets the
// access URL), in the openEHR templates it holds.
MERGE (x:Distribution {distributionId: 'dist:alphaklinik-openehr-cdr:openehr'})
  ON CREATE SET x.createdAt = datetime()
SET x.title = 'openEHR compositions of the CDR (ITS-REST 1.1 and AQL)',
    x.format = 'JSON',
    x.mediaType = 'application/json',
    x.conformsTo = 'openEHR';

MATCH (d:HealthDataset {datasetId: 'dataset:alphaklinik-openehr-cdr'})
MATCH (x:Distribution {distributionId: 'dist:alphaklinik-openehr-cdr:openehr'})
MERGE (d)-[:HAS_DISTRIBUTION]->(x);

MATCH (t:OpenEhrTemplate) WHERE t.file IS NOT NULL
SET t.canonical = 'https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/' + replace(t.file, ' ', '%20')
WITH t
MATCH (x:Distribution {distributionId: 'dist:alphaklinik-openehr-cdr:openehr'})
MERGE (x)-[:CONFORMS_TO]->(t);

// Its people: every patient with a record path 1 imported from openEHR, or
// confirmed (the hub had it already; the import's Provenance points at it).
// The same accounts stay out as in fhir-to-omop-transform.cypher.
MATCH (d:HealthDataset {datasetId: 'dataset:alphaklinik-openehr-cdr'})
MATCH (p:Patient)
WHERE EXISTS { MATCH (p)--(n) WHERE n.sourceSystem = 'openEHR' }
  AND coalesce(p.sandbox, false) = false AND p.appAccount IS NULL
MERGE (p)-[:FROM_DATASET]->(d);

MATCH (d:HealthDataset {datasetId: 'dataset:alphaklinik-openehr-cdr'})
MATCH (:Provenance {activity: 'openehr-import'})-[:TARGET]->(n)
MATCH (p:Patient)-[:HAS_CONDITION|HAS_OBSERVATION|HAS_MEDICATION|HAS_MEDICATION_REQUEST|HAS_PROCEDURE|HAS_ENCOUNTER]->(n)
WHERE coalesce(p.sandbox, false) = false AND p.appAccount IS NULL
MERGE (p)-[:FROM_DATASET]->(d);

// A link an earlier run wrote for such an account goes.
MATCH (p:Patient)-[link:FROM_DATASET]->(:HealthDataset {datasetId: 'dataset:alphaklinik-openehr-cdr'})
WHERE p.sandbox = true OR p.appAccount IS NOT NULL
DELETE link;
