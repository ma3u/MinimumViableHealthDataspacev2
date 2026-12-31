// Copyright (c) 2026 Sopra Steria SE and others
//
// This program and the accompanying materials are made available under the
// terms of the Apache License, Version 2.0 which is available at
// https://www.apache.org/licenses/LICENSE-2.0.
//
// SPDX-License-Identifier: Apache-2.0

// Neo4j schema initialization for the Health Dataspace Graph
// Run against a fresh Neo4j instance after startup
// See: health-dataspace-graph-schema.md for full documentation

// ============================================================
// Layer 1: Dataspace Marketplace Metadata
// ============================================================
CREATE CONSTRAINT participant_id IF NOT EXISTS FOR (p:Participant) REQUIRE p.participantId IS UNIQUE;
CREATE INDEX participant_type IF NOT EXISTS FOR (p:Participant) ON (p.participantType);
CREATE CONSTRAINT product_id IF NOT EXISTS FOR (dp:DataProduct) REQUIRE dp.productId IS UNIQUE;
CREATE INDEX product_type IF NOT EXISTS FOR (dp:DataProduct) ON (dp.productType);
CREATE CONSTRAINT contract_id IF NOT EXISTS FOR (c:Contract) REQUIRE c.contractId IS UNIQUE;
CREATE CONSTRAINT access_application_id IF NOT EXISTS FOR (aa:AccessApplication) REQUIRE aa.applicationId IS UNIQUE;
CREATE INDEX access_application_status IF NOT EXISTS FOR (aa:AccessApplication) ON (aa.status);
CREATE CONSTRAINT hdab_approval_id IF NOT EXISTS FOR (ha:HDABApproval) REQUIRE ha.approvalId IS UNIQUE;
// What the operator did about an expiring credential, and what the access
// body decided (/api/credentials/actions, #1344).
CREATE CONSTRAINT credential_action_id IF NOT EXISTS FOR (a:CredentialAction) REQUIRE a.actionId IS UNIQUE;
CREATE INDEX hdab_approval_status IF NOT EXISTS FOR (ha:HDABApproval) ON (ha.status);
// HealthDataRequest — Regulation (EU) 2025/327 Art. 69: a request for a
// statistic, answered only in anonymised statistical format (issue #206)
CREATE CONSTRAINT health_data_request_id IF NOT EXISTS FOR (r:HealthDataRequest) REQUIRE r.requestId IS UNIQUE;
CREATE INDEX health_data_request_status IF NOT EXISTS FOR (r:HealthDataRequest) ON (r.status);
// NonComplianceFinding, InformationRequest — Regulation (EU) 2025/327 Art. 63:
// the access body's supervision of data users and holders (issue #206, M4).
CREATE CONSTRAINT non_compliance_finding_id IF NOT EXISTS FOR (f:NonComplianceFinding) REQUIRE f.findingId IS UNIQUE;
CREATE INDEX non_compliance_finding_status IF NOT EXISTS FOR (f:NonComplianceFinding) ON (f.status);
CREATE CONSTRAINT information_request_id IF NOT EXISTS FOR (i:InformationRequest) REQUIRE i.requestId IS UNIQUE;
// ResultCommunication — Art. 61(4): the results a data user communicates
// within 18 months of the end of processing (issue #206, M6).
CREATE CONSTRAINT result_communication_id IF NOT EXISTS FOR (rc:ResultCommunication) REQUIRE rc.resultId IS UNIQUE;
// TransferEvent.retainUntil — Art. 73(1)(e): logs kept at least one year (M3).
CREATE INDEX transfer_event_retain_until IF NOT EXISTS FOR (te:TransferEvent) ON (te.retainUntil);

// ============================================================
// Layer 2: HealthDCAT-AP Metadata (W3C HealthDCAT-AP vocabulary)
// See: https://data.health.europa.eu/healthdcat-ap/releases/latest/
// ============================================================
CREATE CONSTRAINT catalog_id IF NOT EXISTS FOR (cat:Catalog) REQUIRE cat.catalogId IS UNIQUE;
CREATE CONSTRAINT dataset_id IF NOT EXISTS FOR (hd:HealthDataset) REQUIRE hd.datasetId IS UNIQUE;
// DCAT-AP dcat:DataService of another data space, from the crawl (#934): a
// bonus programme carries the second label :BonusProgramme.
CREATE CONSTRAINT data_service_id IF NOT EXISTS FOR (ds:DataService) REQUIRE ds.serviceId IS UNIQUE;
CREATE CONSTRAINT distribution_id IF NOT EXISTS FOR (d:Distribution) REQUIRE d.distributionId IS UNIQUE;
CREATE CONSTRAINT contact_point_id IF NOT EXISTS FOR (cp:ContactPoint) REQUIRE cp.contactId IS UNIQUE;
// HealthDCAT-AP Release 9 variables (#700): healthdcatap:hasVariables -> csvw:TableGroup
// (:HealthDataset)-[:HAS_VARIABLES]->(:VariablesTableGroup)-[:HAS_TABLE]->(:VariablesTable)-[:HAS_COLUMN]->(:VariablesColumn)
CREATE CONSTRAINT variables_table_group_id IF NOT EXISTS FOR (tg:VariablesTableGroup) REQUIRE tg.groupId IS UNIQUE;
CREATE CONSTRAINT variables_table_id IF NOT EXISTS FOR (tb:VariablesTable) REQUIRE tb.tableId IS UNIQUE;
CREATE CONSTRAINT variables_column_id IF NOT EXISTS FOR (c:VariablesColumn) REQUIRE c.columnId IS UNIQUE;
CREATE CONSTRAINT organization_id IF NOT EXISTS FOR (org:Organization) REQUIRE org.organizationId IS UNIQUE;
// A figure a national source released for publication (ADR-094, #1123): the
// hub may hold it, never the rows behind it. Carries sourceUrl, licence,
// releaseDate and the source's smallCountRule.
// (:HealthDataset)-[:HAS_PUBLISHED_AGGREGATE]->(:PublishedAggregate)
CREATE CONSTRAINT published_aggregate_id IF NOT EXISTS FOR (pa:PublishedAggregate) REQUIRE pa.aggregateId IS UNIQUE;

// ============================================================
// Layer 2b: EEHRxF Profile Metadata
// ============================================================
CREATE CONSTRAINT eehrxf_category_id IF NOT EXISTS FOR (c:EEHRxFCategory) REQUIRE c.categoryId IS UNIQUE;
CREATE CONSTRAINT eehrxf_profile_id IF NOT EXISTS FOR (p:EEHRxFProfile) REQUIRE p.profileId IS UNIQUE;
CREATE INDEX eehrxf_profile_base IF NOT EXISTS FOR (p:EEHRxFProfile) ON (p.baseResource);
// The HL7 FHIR Validator run the profile results come from (#1144)
CREATE CONSTRAINT eehrxf_validation_run_id IF NOT EXISTS FOR (v:EEHRxFValidationRun) REQUIRE v.runId IS UNIQUE;
// HL7 Europe drafts the hub plans to track, shown on /eehrxf (#1144, #1145)
CREATE CONSTRAINT eehrxf_planned_guide_id IF NOT EXISTS FOR (g:EEHRxFPlannedGuide) REQUIRE g.guideId IS UNIQUE;
// The EEHRxF implementing act (Art. 15(1)) whose annexes define the categories (#1205)
CREATE CONSTRAINT eehrxf_implementing_act_ref IF NOT EXISTS FOR (a:EEHRxFImplementingAct) REQUIRE a.reference IS UNIQUE;
// German profiles (MII Kerndatensatz) with their validation results,
// never counted as EEHRxF coverage; (:NationalProfile)-[:CORRESPONDS_TO]->(:EEHRxFProfile),
// and (:Distribution)-[:CONFORMS_TO]->(:NationalProfile) for the FHIR facade's
// distribution, where every facade resource of the class passed (#1261)
CREATE CONSTRAINT national_profile_id IF NOT EXISTS FOR (p:NationalProfile) REQUIRE p.profileId IS UNIQUE;
CREATE CONSTRAINT national_profile_guide_id IF NOT EXISTS FOR (g:NationalProfileGuide) REQUIRE g.guideId IS UNIQUE;
// openEHR templates a CDR's records were made with (#1386 A4, ADR-116), from
// register-openehr-templates.cypher, which path 1 loads with its first import:
// (:OpenEhrTemplate)-[:MAPS_TO]->(:EEHRxFProfile), validated false until A5,
// (:OpenEhrTemplate)-[:BINDS]->(:CodeMapping) for its term bindings, and
// (:Provenance {activity: 'openehr-import'})-[:USED]->(:OpenEhrTemplate)
CREATE CONSTRAINT openehr_template_id IF NOT EXISTS FOR (t:OpenEhrTemplate) REQUIRE t.templateId IS UNIQUE;

// ============================================================
// Layer 3: FHIR Clinical Knowledge Graph
// ============================================================
CREATE CONSTRAINT patient_id IF NOT EXISTS FOR (p:Patient) REQUIRE p.resourceId IS UNIQUE;
CREATE INDEX patient_identifier IF NOT EXISTS FOR (p:Patient) ON (p.identifier);
CREATE CONSTRAINT condition_id IF NOT EXISTS FOR (c:Condition) REQUIRE c.resourceId IS UNIQUE;
CREATE INDEX condition_code IF NOT EXISTS FOR (c:Condition) ON (c.code);
CREATE CONSTRAINT observation_id IF NOT EXISTS FOR (o:Observation) REQUIRE o.resourceId IS UNIQUE;
CREATE INDEX observation_code IF NOT EXISTS FOR (o:Observation) ON (o.code);
CREATE INDEX observation_category IF NOT EXISTS FOR (o:Observation) ON (o.category);
CREATE CONSTRAINT medication_request_id IF NOT EXISTS FOR (mr:MedicationRequest) REQUIRE mr.resourceId IS UNIQUE;
// Study results beyond laboratory values (ADR-059): reports, vaccinations, the medication plan
CREATE CONSTRAINT diagnostic_report_id IF NOT EXISTS FOR (dr:DiagnosticReport) REQUIRE dr.resourceId IS UNIQUE;
CREATE INDEX diagnostic_report_category IF NOT EXISTS FOR (dr:DiagnosticReport) ON (dr.category);
CREATE CONSTRAINT immunization_id IF NOT EXISTS FOR (im:Immunization) REQUIRE im.resourceId IS UNIQUE;
CREATE CONSTRAINT medication_statement_id IF NOT EXISTS FOR (ms:MedicationStatement) REQUIRE ms.resourceId IS UNIQUE;
CREATE INDEX medication_statement_plan IF NOT EXISTS FOR (ms:MedicationStatement) ON (ms.planId);
CREATE INDEX medication_code IF NOT EXISTS FOR (mr:MedicationRequest) ON (mr.medicationCode);
CREATE CONSTRAINT encounter_id IF NOT EXISTS FOR (e:Encounter) REQUIRE e.resourceId IS UNIQUE;
CREATE CONSTRAINT procedure_id IF NOT EXISTS FOR (pr:Procedure) REQUIRE pr.resourceId IS UNIQUE;
CREATE INDEX procedure_code IF NOT EXISTS FOR (pr:Procedure) ON (pr.code);
// scripts/load_fhir_neo4j.py finds every record by `id` (#1581)
CREATE INDEX patient_record_id IF NOT EXISTS FOR (n:Patient) ON (n.id);
CREATE INDEX encounter_record_id IF NOT EXISTS FOR (n:Encounter) ON (n.id);
CREATE INDEX condition_record_id IF NOT EXISTS FOR (n:Condition) ON (n.id);
CREATE INDEX observation_record_id IF NOT EXISTS FOR (n:Observation) ON (n.id);
CREATE INDEX medicationrequest_record_id IF NOT EXISTS FOR (n:MedicationRequest) ON (n.id);
CREATE INDEX procedure_record_id IF NOT EXISTS FOR (n:Procedure) ON (n.id);
CREATE INDEX allergyintolerance_record_id IF NOT EXISTS FOR (n:AllergyIntolerance) ON (n.id);
// FHIR documents read back into the record (#1173): allergies an imported
// Patient Summary carries, the document itself (metadata and SHA-256, not
// its content) and one Provenance per import, linked to every node it touched
CREATE CONSTRAINT allergy_intolerance_id IF NOT EXISTS FOR (a:AllergyIntolerance) REQUIRE a.resourceId IS UNIQUE;
CREATE CONSTRAINT document_reference_id IF NOT EXISTS FOR (d:DocumentReference) REQUIRE d.documentId IS UNIQUE;
CREATE CONSTRAINT provenance_id IF NOT EXISTS FOR (pv:Provenance) REQUIRE pv.provenanceId IS UNIQUE;
// Who and what produced a record (#1217, ADR-104): EHDSHealthProfessional,
// EHDSOrganisation and EHDSDevice of the draft EEHRxF act's Annex X as nodes,
// not strings. CareOrganization is the provider that treats; the L1
// Participant and its Organization publish datasets and stay separate.
CREATE CONSTRAINT practitioner_id IF NOT EXISTS FOR (pr:Practitioner) REQUIRE pr.resourceId IS UNIQUE;
CREATE INDEX practitioner_identifier IF NOT EXISTS FOR (pr:Practitioner) ON (pr.identifier);
CREATE CONSTRAINT practitioner_role_id IF NOT EXISTS FOR (prr:PractitionerRole) REQUIRE prr.resourceId IS UNIQUE;
CREATE CONSTRAINT care_organization_id IF NOT EXISTS FOR (co:CareOrganization) REQUIRE co.resourceId IS UNIQUE;
CREATE INDEX care_organization_identifier IF NOT EXISTS FOR (co:CareOrganization) ON (co.identifier);
CREATE CONSTRAINT device_id IF NOT EXISTS FOR (dv:Device) REQUIRE dv.resourceId IS UNIQUE;
// The performer the seeds wrote as text; seed-care-providers.cypher links the
// records to their nodes through these, an index seek rather than a scan.
CREATE INDEX observation_performer IF NOT EXISTS FOR (o:Observation) ON (o.performer);
CREATE INDEX diagnostic_report_performer IF NOT EXISTS FOR (dr:DiagnosticReport) ON (dr.performer);
CREATE INDEX immunization_performer IF NOT EXISTS FOR (im:Immunization) ON (im.performer);

// ============================================================
// Layer 4: OMOP Research Analytics
// ============================================================
// ADR-098: each OMOP label is keyed by its CDM column, an integer derived from
// the FHIR reference (neo4j/fhir-to-omop-transform.cypher, step 0 and after).
CREATE CONSTRAINT omop_person_id IF NOT EXISTS FOR (op:OMOPPerson) REQUIRE op.personId IS UNIQUE;
CREATE CONSTRAINT omop_visit_occurrence_id IF NOT EXISTS FOR (ov:OMOPVisitOccurrence) REQUIRE ov.visitOccurrenceId IS UNIQUE;
CREATE CONSTRAINT omop_condition_occurrence_id IF NOT EXISTS FOR (oco:OMOPConditionOccurrence) REQUIRE oco.conditionOccurrenceId IS UNIQUE;
CREATE INDEX omop_condition_concept IF NOT EXISTS FOR (oco:OMOPConditionOccurrence) ON (oco.conditionConceptId);
// The source code (SNOMED CT, RxNorm) beside the OMOP standard concept id; neo4j/seed-omop-concept-ids.cypher maps one to the other (#1167).
CREATE INDEX omop_condition_source IF NOT EXISTS FOR (oco:OMOPConditionOccurrence) ON (oco.conditionSourceValue);
CREATE CONSTRAINT omop_measurement_id IF NOT EXISTS FOR (om:OMOPMeasurement) REQUIRE om.measurementId IS UNIQUE;
CREATE INDEX omop_measurement_concept IF NOT EXISTS FOR (om:OMOPMeasurement) ON (om.measurementConceptId);
CREATE CONSTRAINT omop_drug_exposure_id IF NOT EXISTS FOR (od:OMOPDrugExposure) REQUIRE od.drugExposureId IS UNIQUE;
CREATE INDEX omop_drug_concept IF NOT EXISTS FOR (od:OMOPDrugExposure) ON (od.drugConceptId);
CREATE INDEX omop_drug_source IF NOT EXISTS FOR (od:OMOPDrugExposure) ON (od.drugSourceValue);
CREATE CONSTRAINT omop_procedure_occurrence_id IF NOT EXISTS FOR (opo:OMOPProcedureOccurrence) REQUIRE opo.procedureOccurrenceId IS UNIQUE;
CREATE INDEX omop_procedure_concept IF NOT EXISTS FOR (opo:OMOPProcedureOccurrence) ON (opo.procedureConceptId);

// ============================================================
// Layer 5: Clinical Ontology Backbone
// ============================================================
CREATE CONSTRAINT snomed_concept_id IF NOT EXISTS FOR (sc:SnomedConcept) REQUIRE sc.conceptId IS UNIQUE;
CREATE CONSTRAINT loinc_code IF NOT EXISTS FOR (lc:LoincCode) REQUIRE lc.loincNumber IS UNIQUE;
CREATE CONSTRAINT icd10_code IF NOT EXISTS FOR (icd:ICD10Code) REQUIRE icd.code IS UNIQUE;
CREATE CONSTRAINT rxnorm_rxcui IF NOT EXISTS FOR (rx:RxNormConcept) REQUIRE rx.rxcui IS UNIQUE;
// Versioned code mappings (#1219, ADR-103): the original code and the mapped
// one side by side, with both versions, the equivalence and who validated it;
// neo4j/seed-code-mappings.cypher writes them, the FHIR facade reads them by
// source code. ATC and EDQM for medicines, Orphacode for rare diseases.
CREATE CONSTRAINT code_mapping_id IF NOT EXISTS FOR (cm:CodeMapping) REQUIRE cm.mappingId IS UNIQUE;
CREATE INDEX code_mapping_source IF NOT EXISTS FOR (cm:CodeMapping) ON (cm.sourceSystem, cm.sourceCode);
CREATE CONSTRAINT atc_code IF NOT EXISTS FOR (a:AtcCode) REQUIRE a.code IS UNIQUE;
CREATE CONSTRAINT edqm_dose_form_code IF NOT EXISTS FOR (f:EdqmDoseForm) REQUIRE f.code IS UNIQUE;
CREATE CONSTRAINT orpha_code IF NOT EXISTS FOR (o:OrphaCode) REQUIRE o.code IS UNIQUE;
// NeDRex (REPO4EU) disorders, drugs and the release they come from: the subset
// scripts/nedrex/import_nedrex.py writes to neo4j/seed-nedrex.cypher (#1167).
CREATE CONSTRAINT nedrex_release_version IF NOT EXISTS FOR (nr:NeDRexRelease) REQUIRE nr.version IS UNIQUE;
CREATE CONSTRAINT nedrex_disorder_id IF NOT EXISTS FOR (nd:NeDRexDisorder) REQUIRE nd.nedrexId IS UNIQUE;
CREATE INDEX nedrex_disorder_mondo IF NOT EXISTS FOR (nd:NeDRexDisorder) ON (nd.mondoId);
CREATE CONSTRAINT nedrex_drug_id IF NOT EXISTS FOR (ndr:NeDRexDrug) REQUIRE ndr.nedrexId IS UNIQUE;

// ============================================================
// Layer 1b: Verifiable Credentials (DCP v1.0 + EHDS)
// ============================================================
CREATE CONSTRAINT vc_id IF NOT EXISTS FOR (vc:VerifiableCredential) REQUIRE vc.credentialId IS UNIQUE;
CREATE INDEX vc_type IF NOT EXISTS FOR (vc:VerifiableCredential) ON (vc.credentialType);
CREATE INDEX vc_subject IF NOT EXISTS FOR (vc:VerifiableCredential) ON (vc.subjectDid);
CREATE INDEX vc_status IF NOT EXISTS FOR (vc:VerifiableCredential) ON (vc.status);

// ============================================================
// Layer 1c: CFM Tenant Profiles + VPAs (Virtual Participant Agents)
// Each :Participant exposes one :ParticipantProfile per dataspace,
// which in turn owns the CFM-provisioned :VPA runtime instances
// (cfm.connector, cfm.credentialservice, cfm.dataplane). Mirrors
// the response shape of the CFM TenantManager `/v1alpha1/tenants`
// API so the operator dashboard works identically whether data
// comes from CFM (JAD) or the Neo4j fallback (Azure).
// ============================================================
CREATE CONSTRAINT participant_profile_id IF NOT EXISTS FOR (pp:ParticipantProfile) REQUIRE pp.profileId IS UNIQUE;
CREATE INDEX participant_profile_tenant IF NOT EXISTS FOR (pp:ParticipantProfile) ON (pp.tenantId);
CREATE CONSTRAINT vpa_id IF NOT EXISTS FOR (v:VPA) REQUIRE v.vpaId IS UNIQUE;
CREATE INDEX vpa_state IF NOT EXISTS FOR (v:VPA) ON (v.state);
CREATE INDEX vpa_type IF NOT EXISTS FOR (v:VPA) ON (v.vpaType);

// ============================================================
// Phase 20: Patient Portal — GDPR Art. 15-22 / EHDS Chapter II
// Consent to join a study (GDPR Art. 9(2)(a), withdrawable Art. 7(3)), insights
// ============================================================
CREATE CONSTRAINT patient_consent_id IF NOT EXISTS FOR (pc:PatientConsent) REQUIRE pc.consentId IS UNIQUE;
CREATE INDEX patient_consent_patient IF NOT EXISTS FOR (pc:PatientConsent) ON (pc.patientId);
CREATE INDEX patient_consent_study IF NOT EXISTS FOR (pc:PatientConsent) ON (pc.studyId);
CREATE INDEX patient_consent_revoked IF NOT EXISTS FOR (pc:PatientConsent) ON (pc.revoked);
// Consent to one bonus program and the transfers it allows (#934 step 4,
// ADR-080 decision 6): its own record, not study consent and not the opt-out.
CREATE CONSTRAINT programme_consent_id IF NOT EXISTS FOR (c:ProgrammeConsent) REQUIRE c.consentId IS UNIQUE;
CREATE INDEX programme_consent_patient IF NOT EXISTS FOR (c:ProgrammeConsent) ON (c.patientId, c.programmeId);
CREATE CONSTRAINT programme_transfer_id IF NOT EXISTS FOR (t:ProgrammeTransfer) REQUIRE t.transferId IS UNIQUE;

// Opt-out from secondary use, EHDS Art. 71 (ADR-062). One OptOutRecord per
// opt-out, (:Patient)-[:OPTED_OUT]->(:OptOutRecord {optOutId, patientId,
// optedOutAt, source, reversedAt, reversalSource}), never deleted, so the
// state on any date can be reconstructed. While one is open, the person's
// Patient, OMOPPerson and person-level nodes carry the OptedOut label, which
// every secondary-use query excludes (ui/src/lib/opt-out.ts,
// services/neo4j-proxy/src/opt-out.ts). An app account and what its app sent
// carry OwnUseOnly, which the same queries exclude and nothing lifts (ADR-133).
// A record whose status says the event did not happen or was not confirmed
// carries NotRealised, which the question assistant's queries exclude (ADR-135).
CREATE CONSTRAINT opt_out_record_id IF NOT EXISTS FOR (o:OptOutRecord) REQUIRE o.optOutId IS UNIQUE;
CREATE INDEX opt_out_record_patient IF NOT EXISTS FOR (o:OptOutRecord) ON (o.patientId);
CREATE INDEX opt_out_record_open IF NOT EXISTS FOR (o:OptOutRecord) ON (o.reversedAt);

CREATE CONSTRAINT research_insight_id IF NOT EXISTS FOR (ri:ResearchInsight) REQUIRE ri.insightId IS UNIQUE;
CREATE INDEX research_insight_study IF NOT EXISTS FOR (ri:ResearchInsight) ON (ri.studyId);

// ============================================================
// Persona overview (discussion #265): studies with enrolment, quality label
// assessments per quarter. Seeded by seed-persona-overview.cypher.
// ============================================================
CREATE CONSTRAINT research_study_id IF NOT EXISTS FOR (rs:ResearchStudy) REQUIRE rs.studyId IS UNIQUE;
CREATE INDEX research_study_institution IF NOT EXISTS FOR (rs:ResearchStudy) ON (rs.institutionDid);
CREATE CONSTRAINT study_enrolment_id IF NOT EXISTS FOR (se:StudyEnrolment) REQUIRE se.enrolmentId IS UNIQUE;
CREATE INDEX study_enrolment_study IF NOT EXISTS FOR (se:StudyEnrolment) ON (se.studyId);
CREATE CONSTRAINT quality_assessment_id IF NOT EXISTS FOR (qa:QualityAssessment) REQUIRE qa.assessmentId IS UNIQUE;
CREATE INDEX quality_assessment_period IF NOT EXISTS FOR (qa:QualityAssessment) ON (qa.period);
CREATE INDEX transfer_event_month IF NOT EXISTS FOR (te:TransferEvent) ON (te.timestamp);

// ============================================================
// Phase 18: Trust Center & Federated Pseudonym Resolution
// EHDS Art. 66 (pseudonymisation), Art. 73 (secure processing environment),
// Art. 75 (HealthData@EU, cross-border); adopted numbers, Reg. (EU) 2025/327
// ============================================================

// Trust Center nodes — operated by national HDAB-designated authorities
CREATE CONSTRAINT trust_center_name IF NOT EXISTS FOR (tc:TrustCenter) REQUIRE tc.name IS UNIQUE;
CREATE INDEX trust_center_country IF NOT EXISTS FOR (tc:TrustCenter) ON (tc.country);
CREATE INDEX trust_center_status IF NOT EXISTS FOR (tc:TrustCenter) ON (tc.status);

// Provider Pseudonyms — per-provider opaque patient identifiers
// Never shared with researchers; only the Trust Center maps them
CREATE CONSTRAINT provider_psn_id IF NOT EXISTS FOR (pp:ProviderPseudonym) REQUIRE pp.psnId IS UNIQUE;
CREATE INDEX provider_psn_provider IF NOT EXISTS FOR (pp:ProviderPseudonym) ON (pp.providerId);

// Research Pseudonyms — cross-provider research identifiers issued by Trust Center
// Only visible within the SPE; never returned to the data user
CREATE CONSTRAINT research_psn_id IF NOT EXISTS FOR (rp:ResearchPseudonym) REQUIRE rp.rpsnId IS UNIQUE;
CREATE INDEX research_psn_study IF NOT EXISTS FOR (rp:ResearchPseudonym) ON (rp.studyId);
CREATE INDEX research_psn_revoked IF NOT EXISTS FOR (rp:ResearchPseudonym) ON (rp.revoked);

// SPE Sessions — TEE-attested Secure Processing Environment sessions
// Sessions are created by the HDAB, not the researcher
CREATE CONSTRAINT spe_session_id IF NOT EXISTS FOR (ss:SPESession) REQUIRE ss.sessionId IS UNIQUE;
CREATE INDEX spe_session_status IF NOT EXISTS FOR (ss:SPESession) ON (ss.status);
CREATE INDEX spe_session_study IF NOT EXISTS FOR (ss:SPESession) ON (ss.studyId);

// ============================================================
// Data Transfers & Transfer Events (DSP audit trail)
// ============================================================

// DataTransfer — contract-level bulk data transfer process
CREATE CONSTRAINT data_transfer_id IF NOT EXISTS FOR (dt:DataTransfer) REQUIRE dt.id IS UNIQUE;
CREATE INDEX data_transfer_status IF NOT EXISTS FOR (dt:DataTransfer) ON (dt.status);

// TransferEvent — individual data access event (EHDS audit trail)
CREATE CONSTRAINT transfer_event_id IF NOT EXISTS FOR (te:TransferEvent) REQUIRE te.eventId IS UNIQUE;
CREATE INDEX transfer_event_timestamp IF NOT EXISTS FOR (te:TransferEvent) ON (te.timestamp);
CREATE INDEX transfer_event_endpoint IF NOT EXISTS FOR (te:TransferEvent) ON (te.endpoint);
CREATE INDEX transfer_event_participant IF NOT EXISTS FOR (te:TransferEvent) ON (te.participant);
// The permit an access event ran under (Art. 73(1)(e) logs, issue #206)
CREATE INDEX transfer_event_permit IF NOT EXISTS FOR (te:TransferEvent) ON (te.permitId);
// The audit trail counts a contract's events (ui/src/lib/audit-trail.ts).
CREATE INDEX transfer_event_contract IF NOT EXISTS FOR (te:TransferEvent) ON (te.contractId);

// ============================================================
// Phase 24: ODRL Policy Enforcement & GraphRAG
// ============================================================

// ODRL Policy — runtime-enforced access control policies
CREATE CONSTRAINT odrl_policy_id IF NOT EXISTS FOR (pol:OdrlPolicy) REQUIRE pol.policyId IS UNIQUE;

// Query Audit Events, EHDS Art. 73(1)(e) logging. Superseded for new
// records by the hash-chained AuditEvent below (#418); kept for history.
CREATE CONSTRAINT query_audit_event_id IF NOT EXISTS FOR (qa:QueryAuditEvent) REQUIRE qa.eventId IS UNIQUE;

// Tamper-evident query audit (ADR-045 plane 2, #418): FHIR AuditEvent records
// hash-chained per chain; one AuditChain head node per chain serialises writes.
CREATE CONSTRAINT audit_event_id IF NOT EXISTS FOR (e:AuditEvent) REQUIRE e.id IS UNIQUE;
CREATE CONSTRAINT audit_chain_id IF NOT EXISTS FOR (c:AuditChain) REQUIRE c.id IS UNIQUE;
CREATE INDEX audit_event_chain_seq IF NOT EXISTS FOR (e:AuditEvent) ON (e.chain, e.seq);
// The dashboards count a chain by time range (GET /audit/chains/:chain/stats);
// the proxy also creates this index itself (audit-chain.ts, STATS_INDEX).
CREATE INDEX audit_event_chain_recorded IF NOT EXISTS FOR (e:AuditEvent) ON (e.chain, e.recorded);
// Each append looks up its EDC event id, so a retried connector callback is not
// recorded twice; without this index that lookup read every AuditEvent of every
// chain (#1451). The proxy also creates it itself (audit-chain.ts, DEDUPE_INDEX).
CREATE INDEX audit_event_chain_dedupe IF NOT EXISTS FOR (e:AuditEvent) ON (e.chain, e.dedupeKey);

// A phone the patient connected with the Klarbefund app (#473, ADR-049):
// (:Patient)-[:HAS_APP_CONNECTION]->(:AppConnection {deviceId, username,
// deviceName, client, connectedAt, lastSeenAt}). One login per device id.
CREATE CONSTRAINT app_connection_device IF NOT EXISTS FOR (a:AppConnection) REQUIRE a.deviceId IS UNIQUE;
CREATE INDEX app_connection_username IF NOT EXISTS FOR (a:AppConnection) ON (a.username);
// The QR code that leads there, for its two minutes plus five of grace:
// (:AppPairing {id, username, expiresAt, deviceId, deviceName}). In Neo4j, not
// memory, because the UI runs more than one replica on Azure.
CREATE CONSTRAINT app_pairing_id IF NOT EXISTS FOR (p:AppPairing) REQUIRE p.id IS UNIQUE;
// The App Attest key an app-created account was attested with (ADR-054):
// (:AppAttestKey {keyId, username, createdBy, environment, createdAt}). One key,
// one account, ever; the record outlives the account's deletion.
CREATE CONSTRAINT app_attest_key_id IF NOT EXISTS FOR (k:AppAttestKey) REQUIRE k.keyId IS UNIQUE;
// #782: the national implementation of the EHDS, one profile per member
// state, with its national laws and its dates (neo4j/seed-jurisdictions.cypher).
CREATE CONSTRAINT jurisdiction_code IF NOT EXISTS FOR (j:Jurisdiction) REQUIRE j.code IS UNIQUE;
CREATE CONSTRAINT national_law_id IF NOT EXISTS FOR (l:NationalLaw) REQUIRE l.lawId IS UNIQUE;
CREATE CONSTRAINT jurisdiction_milestone_id IF NOT EXISTS FOR (m:JurisdictionMilestone) REQUIRE m.milestoneId IS UNIQUE;
// #876: a transfer imported into an SPE workspace, its records keyed on the
// dataset (services/neo4j-proxy/src/spe-import.ts). The SPE workspaces get the
// same constraints from this file where it is applied to them.
CREATE CONSTRAINT imported_dataset_id IF NOT EXISTS FOR (d:ImportedDataset) REQUIRE d.datasetId IS UNIQUE;
CREATE CONSTRAINT imported_record_key IF NOT EXISTS FOR (r:ImportedRecord) REQUIRE r.recordKey IS UNIQUE;
// A file pushed into the workspace with HttpFile-PUSH (ADR-095): one per flow.
CREATE CONSTRAINT imported_file_key IF NOT EXISTS FOR (f:ImportedFile) REQUIRE f.fileKey IS UNIQUE;
CREATE INDEX query_audit_timestamp IF NOT EXISTS FOR (qa:QueryAuditEvent) ON (qa.timestamp);
CREATE INDEX query_audit_participant IF NOT EXISTS FOR (qa:QueryAuditEvent) ON (qa.participantId);

// Fulltext indexes for natural language search (Phase 24f)
// Used by Tier 2 (fulltextSearch) in the NLQ resolution chain
CREATE FULLTEXT INDEX clinical_search IF NOT EXISTS
  FOR (n:Condition|Observation|MedicationRequest|Procedure)
  ON EACH [n.display, n.name, n.code];

CREATE FULLTEXT INDEX catalog_search IF NOT EXISTS
  FOR (n:HealthDataset|DataProduct)
  ON EACH [n.title, n.description, n.name];

CREATE FULLTEXT INDEX ontology_search IF NOT EXISTS
  FOR (n:SnomedConcept|LoincCode|ICD10Code|RxNormConcept)
  ON EACH [n.display, n.name];

// Vector indexes for GraphRAG (Neo4j 5.13+ Community)
// Embeddings generated via scripts/generate-embeddings.sh
CREATE VECTOR INDEX healthdataset_embedding IF NOT EXISTS
  FOR (d:HealthDataset) ON (d.embedding)
  OPTIONS {indexConfig: {`vector.dimensions`: 384, `vector.similarity_function`: 'cosine'}};

CREATE VECTOR INDEX condition_embedding IF NOT EXISTS
  FOR (c:Condition) ON (c.embedding)
  OPTIONS {indexConfig: {`vector.dimensions`: 384, `vector.similarity_function`: 'cosine'}};

CREATE VECTOR INDEX snomed_embedding IF NOT EXISTS
  FOR (s:SnomedConcept) ON (s.embedding)
  OPTIONS {indexConfig: {`vector.dimensions`: 384, `vector.similarity_function`: 'cosine'}};
