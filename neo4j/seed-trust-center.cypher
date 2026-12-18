// Copyright (c) 2026 Sopra Steria SE and others
//
// This program and the accompanying materials are made available under the
// terms of the Apache License, Version 2.0 which is available at
// https://www.apache.org/licenses/LICENSE-2.0.
//
// SPDX-License-Identifier: Apache-2.0

// Phase 18: Trust Center & Federated Pseudonym Resolution — Seed Data
// EHDS Art. 66 (pseudonymisation), Art. 73 (secure processing environment) and
// Art. 75 (HealthData@EU, cross-border). Adopted numbers of Regulation (EU)
// 2025/327; this file used to cite the proposal's Art. 50 and 51 (#694).
//
// Run after init-schema.cypher and insert-synthetic-schema-data.cypher:
//   cat neo4j/seed-trust-center.cypher | docker exec -i health-dataspace-neo4j \
//     cypher-shell -u neo4j -p healthdataspace

// ============================================================
// 0. Remove the trust centres this seed used to create
// ============================================================

// Until the rename to fictional names, this file created "RKI Trust Center
// DE" and "RIVM Trust Center NL", named after real institutions. The seed
// only MERGEs, so a graph seeded before the rename kept both next to the new
// ones: the live demo listed four trust centres on 2026-10-02 (#404). Delete
// them by their exact old names and DIDs. A no-op on a graph that never had
// them, so it is as idempotent as the rest of the file.
MATCH (old:TrustCenter)
WHERE old.name IN ["RKI Trust Center DE", "RIVM Trust Center NL"]
   OR old.did IN ["did:web:rki.de:trustcenter", "did:web:rivm.nl:trustcenter"]
DETACH DELETE old;

// ============================================================
// 1. Trust Center nodes (Layer 1 extension)
// ============================================================

// DE: fictional, like every participant here. See .claude/rules/code-style.md.
MERGE (tc_de:TrustCenter {name: "MedReg DE Trust Centre"})
SET tc_de += {
  operatedBy: "MedReg DE",
  country: "DE",
  status: "active",
  protocol: "deterministic-pseudonym-v1",
  endpoint: "https://trustcentre.medreg.de/resolve",
  did: "did:web:medreg.de:trustcentre",
  createdAt: datetime("2025-01-01T00:00:00Z"),
  description: "German national trust center serving the secure processing " +
               "environment (EHDS Art. 73). " +
               "Implements stateless HMAC-based pseudonym resolution for " +
               "cross-provider longitudinal patient linkage."
};

// NL: fictional, paired with the Limburg Medical Centre data holder.
MERGE (tc_nl:TrustCenter {name: "Limburg Trust Centre NL"})
SET tc_nl += {
  operatedBy: "Limburg Medical Centre",
  country: "NL",
  status: "active",
  protocol: "deterministic-pseudonym-v1",
  endpoint: "https://trustcentre.lmc.nl/resolve",
  did: "did:web:lmc.nl:trustcentre",
  createdAt: datetime("2025-02-01T00:00:00Z"),
  description: "Dutch national trust center under HDAB authority. " +
               "Recognises the German trust centre's pseudonyms for " +
               "cross-border studies over HealthData@EU (EHDS Art. 75)."
};

// ============================================================
// 2. HDAB Approval → Trust Center governance relationships
// ============================================================

// A trust centre resolves pseudonyms for the data held in its own country,
// under an approved access-body permit for that data. Until #404 this block
// matched approvals (hdab-approval-001/002) and datasets (dataset-fhir-*)
// that no seed creates, so neither edge existed on any stack.
//
// The approvals are MERGEd by id, not MATCHed: seed.sh runs this file before
// seed-compliance-matrix.cypher, which creates them and sets their status.
// MERGE on the same id lets either order produce the same graph.

// MedReg DE: PharmaCo's standing permit on AlphaKlinik's OMOP data.
MERGE (ha_de:HDABApproval {approvalId: "hdab-medreg-pharmaco-2026-001"})
MERGE (tc_de:TrustCenter {name: "MedReg DE Trust Centre"})
MERGE (tc_de)-[:GOVERNED_BY]->(ha_de);

// Limburg NL: no access body of its own in the demo, so the cross-border
// permit IRS granted LMC on a single application across NL and FR (Art. 67(3)).
MERGE (ha_nl:HDABApproval {approvalId: "hdab-irs-lmc-2026-001"})
MERGE (tc_nl:TrustCenter {name: "Limburg Trust Centre NL"})
MERGE (tc_nl)-[:GOVERNED_BY]->(ha_nl);

// ============================================================
// 3. Trust Center → HealthDataset resolution scope
// ============================================================

// DE: both datasets AlphaKlinik Berlin publishes.
MATCH (ds:HealthDataset)
WHERE ds.datasetId IN [
  "dataset:synthea-fhir-r4-mvd",
  "dataset:omop-cdm-v54-analytics"
]
MERGE (tc_de:TrustCenter {name: "MedReg DE Trust Centre"})
MERGE (tc_de)-[:RESOLVES_PSEUDONYMS_FOR]->(ds);

// NL: the registry Limburg Medical Centre publishes.
MATCH (ds:HealthDataset)
WHERE ds.datasetId IN ["dataset:prostate-cancer-registry"]
MERGE (tc_nl:TrustCenter {name: "Limburg Trust Centre NL"})
MERGE (tc_nl)-[:RESOLVES_PSEUDONYMS_FOR]->(ds);

// ============================================================
// 4. Cross-border mutual recognition
// ============================================================

// The adopted Regulation has no article on trust centres recognising each
// other; the closest provision is HealthData@EU, the cross-border
// infrastructure (Art. 75). The edge used to cite "EHDS Art. 51", the
// proposal's numbering, which in the adopted text is minimum data categories.
// MERGE on the edge alone and SET the properties, so a graph seeded with the
// old framework gets it corrected rather than a second edge next to it.
MERGE (tc_de:TrustCenter {name: "MedReg DE Trust Centre"})
MERGE (tc_nl:TrustCenter {name: "Limburg Trust Centre NL"})
MERGE (tc_de)-[r1:MUTUALLY_RECOGNISES]->(tc_nl)
  ON CREATE SET r1.since = date("2025-03-01"), r1.status = "active"
  ON MATCH SET r1.status = coalesce(r1.status, "active")
SET r1.framework = "Art. 75"
MERGE (tc_nl)-[r2:MUTUALLY_RECOGNISES]->(tc_de)
  ON CREATE SET r2.since = date("2025-03-01"), r2.status = "active"
  ON MATCH SET r2.status = coalesce(r2.status, "active")
SET r2.framework = "Art. 75";

// ============================================================
// 5. Sample SPE Sessions (TEE-attested)
// ============================================================

MERGE (spe1:SPESession {sessionId: "spe-session-001"})
SET spe1 += {
  studyId: "study-diabetes-de-nl-2025",
  status: "active",
  attestation: "sha256:a59aa00a8540f63528fd8e9c1731fed118a82b68cf03d65780e9053ae6f0a7d0",
  approvedCodeHash: "sha256:a92de975fd6a22a6eb6cb760c67937829bc9f3c7da49362afca2a54f3ad9dc67",
  createdAt: datetime("2025-03-15T09:00:00Z"),
  createdBy: "did:web:medreg.de:hdab",
  kAnonymityThreshold: 5,
  outputPolicy: "aggregate-only",
  // Attestation shape per ADR-037. Simulated in this seed: no confidential
  // node produced these. The field names and lengths match what Contrast
  // actually yields, so phase 2 substitutes real values without a migration.
  simulated: true,
  teeType: "AMD SEV-SNP",
  policyHash: "sha256:c2775865d3e11ffe183c42f114177cf5899bf95467b2d8430f966a42800a653c",
  coordinatorEndpoint: "coordinator.spe.internal:1313",
  attestedAt: datetime("2025-03-15T09:02:11Z"),
  verifiedBy: "did:web:medreg.de:hdab"
};

MERGE (spe2:SPESession {sessionId: "spe-session-002"})
SET spe2 += {
  studyId: "study-cardio-nl-2025",
  status: "completed",
  attestation: "sha256:da8c5c1d580565ce2210b65560c09a298f7f63e512b01fe404df7ecfbad20ac5",
  approvedCodeHash: "sha256:5c14374f008bf035388906c6ac732b59bb27b69ab7a70ab17d08d85c932158f2",
  createdAt: datetime("2025-02-10T14:30:00Z"),
  createdBy: "did:web:medreg.de:hdab",
  kAnonymityThreshold: 5,
  outputPolicy: "aggregate-only",
  // Attestation shape per ADR-037. Simulated in this seed: no confidential
  // node produced these. The field names and lengths match what Contrast
  // actually yields, so phase 2 substitutes real values without a migration.
  simulated: true,
  teeType: "AMD SEV-SNP",
  policyHash: "sha256:e938dd986b73e1939f83182761e550a902ebcbb528d6685bec118f2e72c4074c",
  coordinatorEndpoint: "coordinator.spe.internal:1313",
  attestedAt: datetime("2025-03-15T09:02:11Z"),
  verifiedBy: "did:web:medreg.de:hdab"
};

// ============================================================
// 6. Sample Provider Pseudonyms (never exposed to researchers)
// ============================================================

MERGE (pp1:ProviderPseudonym {psnId: "psn-alphaklinik-pat001"})
SET pp1 += {
  providerId: "did:web:alpha-klinik.de:participant",
  studyId: "study-diabetes-de-nl-2025",
  createdAt: datetime("2025-03-15T09:05:00Z")
};

MERGE (pp2:ProviderPseudonym {psnId: "psn-lmc-pat001"})
SET pp2 += {
  providerId: "did:web:lmc.nl:clinic",
  studyId: "study-diabetes-de-nl-2025",
  createdAt: datetime("2025-03-15T09:05:00Z")
};

// ============================================================
// 7. Sample Research Pseudonyms (issued by Trust Center, SPE-only)
// ============================================================

MERGE (rp1:ResearchPseudonym {rpsnId: "rpsn-study-diabetes-patient-A"})
SET rp1 += {
  studyId: "study-diabetes-de-nl-2025",
  revoked: false,
  issuedBy: "did:web:medreg.de:trustcentre",
  issuedAt: datetime("2025-03-15T09:06:00Z"),
  mode: "stateless"
};

// Link provider pseudonyms → research pseudonym
MERGE (pp1:ProviderPseudonym {psnId: "psn-alphaklinik-pat001"})
MERGE (pp2:ProviderPseudonym {psnId: "psn-lmc-pat001"})
MERGE (rp1:ResearchPseudonym {rpsnId: "rpsn-study-diabetes-patient-A"})
MERGE (rp1)-[:LINKED_FROM]->(pp1)
MERGE (rp1)-[:LINKED_FROM]->(pp2);

// Link research pseudonym → SPE session
MERGE (rp1:ResearchPseudonym {rpsnId: "rpsn-study-diabetes-patient-A"})
MERGE (spe1:SPESession {sessionId: "spe-session-001"})
MERGE (rp1)-[:USED_IN]->(spe1);

// ============================================================
// 8. Trust Center → SPE Session governance
// ============================================================

MERGE (tc_de:TrustCenter {name: "MedReg DE Trust Centre"})
MERGE (spe1:SPESession {sessionId: "spe-session-001"})
MERGE (tc_de)-[:MANAGES]->(spe1);

MERGE (tc_nl:TrustCenter {name: "Limburg Trust Centre NL"})
MERGE (spe2:SPESession {sessionId: "spe-session-002"})
MERGE (tc_nl)-[:MANAGES]->(spe2);
