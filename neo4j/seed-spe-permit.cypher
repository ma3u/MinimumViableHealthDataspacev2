// Copyright (c) 2026 Sopra Steria SE and others
//
// This program and the accompanying materials are made available under the
// terms of the Apache License, Version 2.0 which is available at
// https://www.apache.org/licenses/LICENSE-2.0.
//
// SPDX-License-Identifier: Apache-2.0

// ==============================================================================
// The SPE workspaces' permit and the dataset it covers (ADR-121)
//
// The SPE loader releases into a workspace only the patients of the datasets
// its permit GRANTS_ACCESS_TO (services/spe-loader/src/hub.ts). The demo's
// permit, hdab-medreg-spe-2026-001 (SPE_PERMIT_ID on compose and Azure), was
// made by the loader's record-permit step with no dataset, which the loader
// now refuses. MedReg DE grants it the hub's Synthea cohort, which AlphaKlinik
// Berlin publishes and Limburg Medical Centre offers too, so the two
// workspaces split it as before (ADR-069).
//
// The properties are the ones recordPermit sets on create; recordPermit keeps
// adding the policy hashes. Idempotent: MERGE only, safe to re-run.
// ==============================================================================

MERGE (a:HDABApproval {approvalId: 'hdab-medreg-spe-2026-001'})
  ON CREATE SET a.status = 'APPROVED',
                a.name = 'Data permit for the SPE workspaces (PharmaCo Research AG)',
                a.permittedPurpose = 'Scientific research (EHDS Art. 53(1)(e))',
                a.ehdsArticle = 'Art. 68',
                a.hdabOfficer = 'MedReg DE',
                a.approvedAt = datetime(),
                a.createdBy = 'seed-spe-permit';

MATCH (a:HDABApproval {approvalId: 'hdab-medreg-spe-2026-001'})
MATCH (ds:HealthDataset {datasetId: 'dataset:synthea-fhir-r4-mvd'})
MERGE (a)-[:GRANTS_ACCESS_TO]->(ds);
