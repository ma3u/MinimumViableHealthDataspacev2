// Copyright (c) 2026 Sopra Steria SE and others
//
// This program and the accompanying materials are made available under the
// terms of the Apache License, Version 2.0 which is available at
// https://www.apache.org/licenses/LICENSE-2.0.
//
// SPDX-License-Identifier: Apache-2.0

// ==============================================================================
// Which dataset each offer on the dataspace connector releases (ADR-130)
//
// A data permit covers a dataset (Regulation (EU) 2025/327, Art. 68); a
// connector agreement names an asset, such as fhir-cohort-bundle. A dataset's
// dataspace Distribution lists the assets that release it in `assetIds`, and
// the permit gate (ui/src/lib/permit-gate.ts) holds a transfer of the asset
// to a permit for that dataset. An asset no Distribution lists is refused.
// An asset a holder registers on /data/share is linked by the hub, on a
// Distribution of its own (ui/src/lib/asset-dataset.ts), which this leaves alone.
// Not listed on purpose:
//   - healthdcatap-catalog, federated-healthdcatap-catalog: they release the
//     catalogue's metadata, not a dataset; the gate names them.
//   - an asset whose id is a dataset's id (ADR-128): it is its own link.
//   - bonus-programme-answer: consented primary use, never through this gate.
//   - research-data-request, omop-analytics-query: PharmaCo's own services,
//     which release no dataset of the catalogue.
//
// Runs after register-healthdcat-ap-r9.cypher, which gives a dataset without
// any distribution its access distribution; so this file sets the access URL
// and the legislation itself. Needs the two datasets and PharmaCo's and MedReg
// DE's Participants. Idempotent: MERGE only, safe to re-run.
// ==============================================================================

// ── 1. The FHIR offers of AlphaKlinik Berlin and Limburg Medical Centre ──
// First the assets jad/seed-data-assets.sh registers, then those the demo
// history offers when no connector answers (scripts/generate-transfer-mocks.py).
// The Holter recording has no catalogue entry of its own; it is a synthetic
// FHIR record AlphaKlinik offers under the same permit policy.
MATCH (ds:HealthDataset {datasetId: 'dataset:synthea-fhir-r4-mvd'})
MERGE (x:Distribution {distributionId: 'dist:synthea-fhir-r4-mvd:dataspace'})
  ON CREATE SET x.createdAt = datetime()
SET x.title = 'FHIR R4 over the Dataspace Protocol',
    x.format = 'JSON',
    x.mediaType = 'application/fhir+json',
    x.conformsTo = 'http://hl7.org/fhir/R4',
    x.accessURL = 'https://ehds.mabu.red/data/discover?dataset=dataset%3Asynthea-fhir-r4-mvd',
    x.hdcatapApplicableLegislation = ['http://data.europa.eu/eli/reg/2025/327/oj'],
    x.assetIds = [
      'fhir-patient-search', 'fhir-observation-bundle',
      'fhir-patient-everything', 'fhir-cohort-bundle',
      'ecg-holter-hour', 'ecg-holter-stream',
      'fhir-condition-list', 'fhir-medication-request',
      'fhir-encounter-history', 'fhir-diagnostic-report',
      'fhir-immunization-record', 'fhir-allergy-intolerance',
      'fhir-procedure-bundle', 'fhir-care-plan'
    ],
    // The gate counts the link only for what these organisations provide: any
    // holder may register an asset under one of these ids.
    x.providedBy = [
      'did:web:alpha-klinik.de:participant', 'did:web:lmc.nl:clinic'
    ]
MERGE (ds)-[:HAS_DISTRIBUTION]->(x);

// ── 2. The OMOP cohort statistics of Limburg Medical Centre ──
MATCH (ds:HealthDataset {datasetId: 'dataset:omop-cdm-v54-analytics'})
MERGE (x:Distribution {distributionId: 'dist:omop-cdm-v54-analytics:dataspace'})
  ON CREATE SET x.createdAt = datetime()
SET x.title = 'OMOP cohort statistics over the Dataspace Protocol',
    x.format = 'JSON',
    x.mediaType = 'application/json',
    x.conformsTo = 'OMOP CDM v5.4',
    x.accessURL = 'https://ehds.mabu.red/data/discover?dataset=dataset%3Aomop-cdm-v54-analytics',
    x.hdcatapApplicableLegislation = ['http://data.europa.eu/eli/reg/2025/327/oj'],
    x.assetIds = ['omop-cohort-statistics'],
    x.providedBy = ['did:web:lmc.nl:clinic']
MERGE (ds)-[:HAS_DISTRIBUTION]->(x);

// ── 3. PharmaCo's data permit for the FHIR cohort (Art. 68) ──
// PharmaCo pulled the FHIR offers under its OMOP permit until the gate
// compared the two. Its application app-pharmaco-medreg-2026-002 for the same
// dataset stays PENDING on purpose: the access body decides it in the demo.
// This is a separate one, decided on the day the gate changed, so an agreement
// signed before it is negotiated anew (lib/agreement-reuse.ts, rule 5).
// It ends before the OMOP permit does: a query that names no dataset runs
// under the valid permit that lasts longest, which stays the OMOP one.
// Set on create only: a permit the access body revoked stays revoked.
MATCH (pharmaco:Participant {participantId: 'did:web:pharmaco.de:research'})
MATCH (medreg:Participant {participantId: 'did:web:medreg.de:hdab'})
MATCH (synthea:HealthDataset {datasetId: 'dataset:synthea-fhir-r4-mvd'})
MERGE (app:AccessApplication {applicationId: 'app-pharmaco-medreg-fhir-standing'})
  ON CREATE SET app.name = 'PharmaCo FHIR cohort over the dataspace',
                app.applicantId = pharmaco.participantId,
                app.datasetId = synthea.datasetId,
                app.requestedPurpose = 'SCIENTIFIC_RESEARCH',
                app.status = 'APPROVED',
                app.submittedAt = datetime('2026-11-16T09:00:00Z'),
                app.applicantCategory = 'COMMERCIAL',
                app.justification = 'Transfers of the synthetic FHIR cohort over the Dataspace Protocol into the secure processing environment.',
                app.dataMinimisationStatement = 'Pseudonymised FHIR R4 records of the synthetic cohort; no direct identifiers.',
                app.namedPersons = 'Research Analyst (researcher@pharmaco.de), data scientist',
                app.ehdsArticle = 'Art. 67'
MERGE (pharmaco)-[:SUBMITTED]->(app)
MERGE (medreg)-[:REVIEWED]->(app)
MERGE (app)-[:REQUESTS]->(synthea)
MERGE (permit:HDABApproval {approvalId: 'hdab-medreg-pharmaco-2026-002'})
  ON CREATE SET permit.name = 'MedReg DE permit: PharmaCo FHIR cohort',
                permit.status = 'APPROVED',
                permit.applicationId = app.applicationId,
                permit.approvedAt = datetime('2026-12-26T08:00:00Z'),
                permit.validUntil = datetime('2028-06-30T23:59:59Z'),
                permit.permittedPurpose = 'SCIENTIFIC_RESEARCH',
                permit.conditions = ['Secure processing environment only', 'Pseudonymised records only', 'Results communicated under Art. 61(4)'],
                permit.hdabOfficer = 'Anke Hoffmann (MedReg DE)',
                permit.ehdsArticle = 'Art. 68'
MERGE (permit)-[:APPROVES]->(app)
MERGE (permit)-[:GRANTS_ACCESS_TO]->(synthea);
