// ==============================================================================
// Versioned code mappings in L5 (#1219, ADR-103). GENERATED: do not edit by hand.
//
// Written by scripts/terminology/build_code_mappings.py on 2026-11-28, which says
// where each code was read and checked. Art. 6 of the draft EEHRxF implementing
// act wants the original code and the mapped code side by side, with both
// versions, the degree of equivalence and who validated the mapping:
//
//   (:CodeMapping {mappingId, sourceSystem, sourceVersion, sourceCode,
//                  targetSystem, targetVersion, targetCode, equivalence,
//                  mappedBy, validatedBy, validatedOn, reviewStatus})
//     -[:FROM_CODE]->(source concept)   -[:TO_CODE]->(target concept)
//
// equivalence uses the R4 ConceptMap values (wider: the target means more than
// the source). Sources: NLM RxNorm 02-Nov-2026 (its ATC property, UMLS
// restriction level 0), ATC and EDQM Standard Terms as tx.fhir.org serves them,
// Orphanet nomenclature 2026-06-23 (CC BY 4.0), the SNOMED CT GPS 20200930 as HL7 THO
// enumerates it (CC BY 4.0). Every statement matches a literal label on its
// constrained key, so each lookup is an index seek. Idempotent.
//
// neo4j/seed.sh runs it after neo4j/seed-omop-concept-ids.cypher. By hand:
//
//   docker exec -i health-dataspace-neo4j \
//     cypher-shell -u neo4j -p healthdataspace < neo4j/seed-code-mappings.cypher
// ==============================================================================

// ── 1. ATC codes and the RxNorm to ATC mappings ──────────────────────────────
UNWIND [
  {mappingId: 'rxnorm:2551->atc:J01MA02@2026', source: '2551', sourceDisplay: 'ciprofloxacin', sourceVersion: 'RxNorm 02-Nov-2026', target: 'J01MA02', targetDisplay: 'ciprofloxacin', targetVersion: '2026', equivalence: 'inexact', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 2551', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:104377->atc:C09AA03@2026', source: '104377', sourceDisplay: 'lisinopril 10 MG Oral Tablet [Zestril]', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C09AA03', targetDisplay: 'lisinopril', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 29046', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:197361->atc:C08CA01@2026', source: '197361', sourceDisplay: 'amlodipine 5 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C08CA01', targetDisplay: 'amlodipine', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 17767', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:197381->atc:C07AB03@2026', source: '197381', sourceDisplay: 'atenolol 50 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C07AB03', targetDisplay: 'atenolol', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 1202', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:197591->atc:N05BA01@2026', source: '197591', sourceDisplay: 'diazepam 5 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'N05BA01', targetDisplay: 'diazepam', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 3322', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:197696->atc:N02AB03@2026', source: '197696', sourceDisplay: '72 HR fentanyl 0.075 MG/HR Transdermal System', sourceVersion: 'RxNorm 02-Nov-2026', target: 'N02AB03', targetDisplay: 'fentanyl', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 4337', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:197770->atc:C03AA03@2026', source: '197770', sourceDisplay: 'hydrochlorothiazide 50 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C03AA03', targetDisplay: 'hydrochlorothiazide', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 5487', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:197805->atc:M01AE01@2026', source: '197805', sourceDisplay: 'ibuprofen 400 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'M01AE01', targetDisplay: 'ibuprofen', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 5640', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:197807->atc:M01AE01@2026', source: '197807', sourceDisplay: 'ibuprofen 800 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'M01AE01', targetDisplay: 'ibuprofen', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 5640', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:197884->atc:C09AA03@2026', source: '197884', sourceDisplay: 'lisinopril 40 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C09AA03', targetDisplay: 'lisinopril', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 29046', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:198013->atc:M01AE02@2026', source: '198013', sourceDisplay: 'naproxen 250 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'M01AE02', targetDisplay: 'naproxen', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 7258', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:198051->atc:A02BC01@2026', source: '198051', sourceDisplay: 'omeprazole 20 MG Delayed Release Oral Capsule', sourceVersion: 'RxNorm 02-Nov-2026', target: 'A02BC01', targetDisplay: 'omeprazole', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 7646', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:198145->atc:H02AB07@2026', source: '198145', sourceDisplay: 'prednisone 10 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'H02AB07', targetDisplay: 'prednisone', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 8640', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:198189->atc:C09AA05@2026', source: '198189', sourceDisplay: 'ramipril 5 MG Oral Capsule', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C09AA05', targetDisplay: 'ramipril', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 35296', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:198211->atc:C10AA01@2026', source: '198211', sourceDisplay: 'simvastatin 40 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C10AA01', targetDisplay: 'simvastatin', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 36567', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:198240->atc:L02BA01@2026', source: '198240', sourceDisplay: 'tamoxifen 10 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'L02BA01', targetDisplay: 'tamoxifen', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 10324', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:198405->atc:M01AE01@2026', source: '198405', sourceDisplay: 'ibuprofen 100 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'M01AE01', targetDisplay: 'ibuprofen', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 5640', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:198440->atc:N02BE01@2026', source: '198440', sourceDisplay: 'acetaminophen 500 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'N02BE01', targetDisplay: 'paracetamol', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 161', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:213169->atc:B01AC04@2026', source: '213169', sourceDisplay: 'clopidogrel 75 MG Oral Tablet [Plavix]', sourceVersion: 'RxNorm 02-Nov-2026', target: 'B01AC04', targetDisplay: 'clopidogrel', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 32968', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:243670->atc:B01AC06@2026', source: '243670', sourceDisplay: 'aspirin 81 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'B01AC06', targetDisplay: 'acetylsalicylic acid', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 1191', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:245314->atc:R03AC02@2026', source: '245314', sourceDisplay: 'albuterol 5 MG/ML Inhalation Solution', sourceVersion: 'RxNorm 02-Nov-2026', target: 'R03AC02', targetDisplay: 'salbutamol', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 435', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:259255->atc:C10AA05@2026', source: '259255', sourceDisplay: 'atorvastatin 80 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C10AA05', targetDisplay: 'atorvastatin', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 83367', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:308136->atc:C08CA01@2026', source: '308136', sourceDisplay: 'amlodipine 2.5 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C08CA01', targetDisplay: 'amlodipine', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 17767', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:309362->atc:B01AC04@2026', source: '309362', sourceDisplay: 'clopidogrel 75 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'B01AC04', targetDisplay: 'clopidogrel', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 32968', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:310429->atc:C03CA01@2026', source: '310429', sourceDisplay: 'furosemide 20 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C03CA01', targetDisplay: 'furosemide', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 4603', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:310431->atc:N02BF01@2026', source: '310431', sourceDisplay: 'gabapentin 300 MG Oral Capsule', sourceVersion: 'RxNorm 02-Nov-2026', target: 'N02BF01', targetDisplay: 'gabapentin', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 25480', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:310490->atc:A10BB07@2026', source: '310490', sourceDisplay: 'glipizide 5 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'A10BB07', targetDisplay: 'glipizide', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 4821', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:310798->atc:C03AA03@2026', source: '310798', sourceDisplay: 'hydrochlorothiazide 25 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C03AA03', targetDisplay: 'hydrochlorothiazide', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 5487', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:311041->atc:A10AE04@2026', source: '311041', sourceDisplay: 'insulin glargine 100 UNT/ML Injectable Solution', sourceVersion: 'RxNorm 02-Nov-2026', target: 'A10AE04', targetDisplay: 'insulin glargine', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 274783', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:311671->atc:C03BA08@2026', source: '311671', sourceDisplay: 'metolazone 5 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C03BA08', targetDisplay: 'metolazone', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 6916', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:312938->atc:N06AB06@2026', source: '312938', sourceDisplay: 'sertraline 100 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'N06AB06', targetDisplay: 'sertraline', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 36437', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:312941->atc:N06AB06@2026', source: '312941', sourceDisplay: 'sertraline 50 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'N06AB06', targetDisplay: 'sertraline', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 36437', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:312961->atc:C10AA01@2026', source: '312961', sourceDisplay: 'simvastatin 20 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C10AA01', targetDisplay: 'simvastatin', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 36567', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:313988->atc:C03CA01@2026', source: '313988', sourceDisplay: 'furosemide 40 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C03CA01', targetDisplay: 'furosemide', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 4603', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:314076->atc:C09AA03@2026', source: '314076', sourceDisplay: 'lisinopril 10 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C09AA03', targetDisplay: 'lisinopril', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 29046', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:314077->atc:C09AA03@2026', source: '314077', sourceDisplay: 'lisinopril 20 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C09AA03', targetDisplay: 'lisinopril', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 29046', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:314200->atc:A02BC02@2026', source: '314200', sourceDisplay: 'pantoprazole 40 MG Delayed Release Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'A02BC02', targetDisplay: 'pantoprazole', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 40790', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:316672->atc:C10AA01@2026', source: '316672', sourceDisplay: 'simvastatin 10 MG', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C10AA01', targetDisplay: 'simvastatin', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 36567', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:352272->atc:N06AB10@2026', source: '352272', sourceDisplay: 'escitalopram 10 MG Oral Tablet [Lexapro]', sourceVersion: 'RxNorm 02-Nov-2026', target: 'N06AB10', targetDisplay: 'escitalopram', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 321988', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:562251->atc:J01CR02@2026', source: '562251', sourceDisplay: 'amoxicillin 250 MG / clavulanate 125 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'J01CR02', targetDisplay: 'amoxicillin and beta-lactamase inhibitor', targetVersion: '2026', equivalence: 'wider', mappedBy: 'MVHD (ADR-103), by the WHO name of the substance; RxNorm 02-Nov-2026 carries no ATC code', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:617310->atc:C10AA05@2026', source: '617310', sourceDisplay: 'atorvastatin 20 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C10AA05', targetDisplay: 'atorvastatin', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 83367', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:617311->atc:C10AA05@2026', source: '617311', sourceDisplay: 'atorvastatin 40 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C10AA05', targetDisplay: 'atorvastatin', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 83367', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:854905->atc:C07AB07@2026', source: '854905', sourceDisplay: 'bisoprolol fumarate 5 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C07AB07', targetDisplay: 'bisoprolol', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 19484', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:855332->atc:B01AA03@2026', source: '855332', sourceDisplay: 'warfarin sodium 5 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'B01AA03', targetDisplay: 'warfarin', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 11289', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:859747->atc:C10AA07@2026', source: '859747', sourceDisplay: 'rosuvastatin calcium 10 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C10AA07', targetDisplay: 'rosuvastatin', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 301542', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:860975->atc:A10BA02@2026', source: '860975', sourceDisplay: '24 HR metformin hydrochloride 500 MG Extended Release Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'A10BA02', targetDisplay: 'metformin', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 6809', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:861004->atc:A10BA02@2026', source: '861004', sourceDisplay: 'metformin hydrochloride 1000 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'A10BA02', targetDisplay: 'metformin', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 6809', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:861007->atc:A10BA02@2026', source: '861007', sourceDisplay: 'metformin hydrochloride 500 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'A10BA02', targetDisplay: 'metformin', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 6809', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:866436->atc:C07AB02@2026', source: '866436', sourceDisplay: '24 HR metoprolol succinate 50 MG Extended Release Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C07AB02', targetDisplay: 'metoprolol', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 6918', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:897122->atc:A10BJ02@2026', source: '897122', sourceDisplay: '3 ML liraglutide 6 MG/ML Pen Injector', sourceVersion: 'RxNorm 02-Nov-2026', target: 'A10BJ02', targetDisplay: 'liraglutide', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 475968', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:966221->atc:H03AA01@2026', source: '966221', sourceDisplay: 'levothyroxine sodium 0.05 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'H03AA01', targetDisplay: 'levothyroxine sodium', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 40144', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:979492->atc:C09CA01@2026', source: '979492', sourceDisplay: 'losartan potassium 50 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'C09CA01', targetDisplay: 'losartan', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 52175', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:1049630->atc:R06AA02@2026', source: '1049630', sourceDisplay: 'diphenhydramine hydrochloride 25 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'R06AA02', targetDisplay: 'diphenhydramine', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 3498', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:1246304->atc:R03AK07@2026', source: '1246304', sourceDisplay: '120 ACTUAT budesonide 0.16 MG/ACTUAT / formoterol fumarate 0.0045 MG/ACTUAT Metered Dose Inhaler', sourceVersion: 'RxNorm 02-Nov-2026', target: 'R03AK07', targetDisplay: 'formoterol and budesonide', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 389132', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:1364445->atc:B01AF02@2026', source: '1364445', sourceDisplay: 'apixaban 5 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'B01AF02', targetDisplay: 'apixaban', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 1364430', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:1488569->atc:A10BK01@2026', source: '1488569', sourceDisplay: 'dapagliflozin 10 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'A10BK01', targetDisplay: 'dapagliflozin', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 1488564', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:1545658->atc:A10BK03@2026', source: '1545658', sourceDisplay: 'empagliflozin 10 MG Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: 'A10BK03', targetDisplay: 'empagliflozin', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 1545653', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:1546356->atc:B01AE07@2026', source: '1546356', sourceDisplay: 'dabigatran', sourceVersion: 'RxNorm 02-Nov-2026', target: 'B01AE07', targetDisplay: 'dabigatran etexilate', targetVersion: '2026', equivalence: 'inexact', mappedBy: 'MVHD (ADR-103), by the WHO name of the substance; RxNorm 02-Nov-2026 carries no ATC code', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:2123111->atc:R03AC02@2026', source: '2123111', sourceDisplay: 'NDA020503 200 ACTUAT albuterol 0.09 MG/ACTUAT Metered Dose Inhaler', sourceVersion: 'RxNorm 02-Nov-2026', target: 'R03AC02', targetDisplay: 'salbutamol', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 435', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:2553601->atc:A10BJ06@2026', source: '2553601', sourceDisplay: '0.5 ML semaglutide 1 MG/ML Auto-Injector', sourceVersion: 'RxNorm 02-Nov-2026', target: 'A10BJ06', targetDisplay: 'semaglutide', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 1991302', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:2601743->atc:A10BX16@2026', source: '2601743', sourceDisplay: '0.5 ML tirzepatide 10 MG/ML Auto-Injector', sourceVersion: 'RxNorm 02-Nov-2026', target: 'A10BX16', targetDisplay: 'tirzepatide', targetVersion: '2026', equivalence: 'wider', mappedBy: 'NLM RxNorm 02-Nov-2026, ATC property of RxCUI 2601723', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'}
] AS m
MERGE (a:AtcCode {code: m.target})
SET a.display = m.targetDisplay, a.system = 'http://www.whocc.no/atc',
    a.version = m.targetVersion, a.level = 5
MERGE (cm:CodeMapping {mappingId: m.mappingId})
SET cm.sourceSystem = 'http://www.nlm.nih.gov/research/umls/rxnorm',
    cm.sourceVersion = m.sourceVersion,
    cm.sourceCode = m.source, cm.sourceDisplay = m.sourceDisplay,
    cm.targetSystem = 'http://www.whocc.no/atc', cm.targetVersion = m.targetVersion,
    cm.targetCode = m.target, cm.targetDisplay = m.targetDisplay,
    cm.equivalence = m.equivalence, cm.mappedBy = m.mappedBy,
    cm.validatedBy = m.validatedBy, cm.validatedOn = date(m.validatedOn),
    cm.reviewStatus = m.reviewStatus
MERGE (cm)-[:TO_CODE]->(a)
WITH cm, m
MATCH (r:RxNormConcept {rxcui: m.source})
MERGE (cm)-[:FROM_CODE]->(r);

// ── 2. RxNorm dose forms and their EDQM Standard Terms ──────────────────────
UNWIND [
  {product: '104377', doseForm: '317541', display: 'Oral Tablet'},
  {product: '197361', doseForm: '317541', display: 'Oral Tablet'},
  {product: '197381', doseForm: '317541', display: 'Oral Tablet'},
  {product: '197591', doseForm: '317541', display: 'Oral Tablet'},
  {product: '197696', doseForm: '316987', display: 'Transdermal System'},
  {product: '197770', doseForm: '317541', display: 'Oral Tablet'},
  {product: '197805', doseForm: '317541', display: 'Oral Tablet'},
  {product: '197807', doseForm: '317541', display: 'Oral Tablet'},
  {product: '197884', doseForm: '317541', display: 'Oral Tablet'},
  {product: '198013', doseForm: '317541', display: 'Oral Tablet'},
  {product: '198051', doseForm: '316995', display: 'Delayed Release Oral Capsule'},
  {product: '198145', doseForm: '317541', display: 'Oral Tablet'},
  {product: '198189', doseForm: '316965', display: 'Oral Capsule'},
  {product: '198211', doseForm: '317541', display: 'Oral Tablet'},
  {product: '198240', doseForm: '317541', display: 'Oral Tablet'},
  {product: '198405', doseForm: '317541', display: 'Oral Tablet'},
  {product: '198440', doseForm: '317541', display: 'Oral Tablet'},
  {product: '213169', doseForm: '317541', display: 'Oral Tablet'},
  {product: '243670', doseForm: '317541', display: 'Oral Tablet'},
  {product: '245314', doseForm: '346161', display: 'Inhalation Solution'},
  {product: '259255', doseForm: '317541', display: 'Oral Tablet'},
  {product: '308136', doseForm: '317541', display: 'Oral Tablet'},
  {product: '309362', doseForm: '317541', display: 'Oral Tablet'},
  {product: '310429', doseForm: '317541', display: 'Oral Tablet'},
  {product: '310431', doseForm: '316965', display: 'Oral Capsule'},
  {product: '310490', doseForm: '317541', display: 'Oral Tablet'},
  {product: '310798', doseForm: '317541', display: 'Oral Tablet'},
  {product: '311041', doseForm: '316949', display: 'Injectable Solution'},
  {product: '311671', doseForm: '317541', display: 'Oral Tablet'},
  {product: '312938', doseForm: '317541', display: 'Oral Tablet'},
  {product: '312941', doseForm: '317541', display: 'Oral Tablet'},
  {product: '312961', doseForm: '317541', display: 'Oral Tablet'},
  {product: '313988', doseForm: '317541', display: 'Oral Tablet'},
  {product: '314076', doseForm: '317541', display: 'Oral Tablet'},
  {product: '314077', doseForm: '317541', display: 'Oral Tablet'},
  {product: '314200', doseForm: '10312', display: 'Delayed Release Oral Tablet'},
  {product: '352272', doseForm: '317541', display: 'Oral Tablet'},
  {product: '562251', doseForm: '317541', display: 'Oral Tablet'},
  {product: '617310', doseForm: '317541', display: 'Oral Tablet'},
  {product: '617311', doseForm: '317541', display: 'Oral Tablet'},
  {product: '854905', doseForm: '317541', display: 'Oral Tablet'},
  {product: '855332', doseForm: '317541', display: 'Oral Tablet'},
  {product: '859747', doseForm: '317541', display: 'Oral Tablet'},
  {product: '860975', doseForm: '316945', display: 'Extended Release Oral Tablet'},
  {product: '861004', doseForm: '317541', display: 'Oral Tablet'},
  {product: '861007', doseForm: '317541', display: 'Oral Tablet'},
  {product: '866436', doseForm: '316945', display: 'Extended Release Oral Tablet'},
  {product: '897122', doseForm: '1649571', display: 'Pen Injector'},
  {product: '966221', doseForm: '317541', display: 'Oral Tablet'},
  {product: '979492', doseForm: '317541', display: 'Oral Tablet'},
  {product: '1049630', doseForm: '317541', display: 'Oral Tablet'},
  {product: '1246304', doseForm: '721654', display: 'Metered Dose Inhaler'},
  {product: '1364445', doseForm: '317541', display: 'Oral Tablet'},
  {product: '1488569', doseForm: '317541', display: 'Oral Tablet'},
  {product: '1545658', doseForm: '317541', display: 'Oral Tablet'},
  {product: '2123111', doseForm: '721654', display: 'Metered Dose Inhaler'},
  {product: '2553601', doseForm: '1649570', display: 'Auto-Injector'},
  {product: '2601743', doseForm: '1649570', display: 'Auto-Injector'}
] AS m
MATCH (r:RxNormConcept {rxcui: m.product})
MERGE (df:RxNormConcept {rxcui: m.doseForm})
  ON CREATE SET df.code = m.doseForm
SET df.display = m.display, df.tty = 'DF',
    df.system = 'http://www.nlm.nih.gov/research/umls/rxnorm'
MERGE (r)-[:HAS_DOSE_FORM]->(df);

UNWIND [
  {mappingId: 'rxnorm:10312->edqm:10225000@5 February 2025', source: '10312', sourceDisplay: 'Delayed Release Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: '10225000', targetDisplay: 'Gastro-resistant tablet', targetVersion: '5 February 2025', equivalence: 'equivalent', mappedBy: 'MVHD (ADR-103), RxNorm dose form to EDQM pharmaceutical dose form', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:316945->edqm:10226000@5 February 2025', source: '316945', sourceDisplay: 'Extended Release Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: '10226000', targetDisplay: 'Prolonged-release tablet', targetVersion: '5 February 2025', equivalence: 'equivalent', mappedBy: 'MVHD (ADR-103), RxNorm dose form to EDQM pharmaceutical dose form', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:316949->edqm:11201000@5 February 2025', source: '316949', sourceDisplay: 'Injectable Solution', sourceVersion: 'RxNorm 02-Nov-2026', target: '11201000', targetDisplay: 'Solution for injection', targetVersion: '5 February 2025', equivalence: 'equivalent', mappedBy: 'MVHD (ADR-103), RxNorm dose form to EDQM pharmaceutical dose form', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:316965->edqm:10210000@5 February 2025', source: '316965', sourceDisplay: 'Oral Capsule', sourceVersion: 'RxNorm 02-Nov-2026', target: '10210000', targetDisplay: 'Capsule, hard', targetVersion: '5 February 2025', equivalence: 'narrower', mappedBy: 'MVHD (ADR-103), RxNorm dose form to EDQM pharmaceutical dose form', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:316987->edqm:10519000@5 February 2025', source: '316987', sourceDisplay: 'Transdermal System', sourceVersion: 'RxNorm 02-Nov-2026', target: '10519000', targetDisplay: 'Transdermal patch', targetVersion: '5 February 2025', equivalence: 'equivalent', mappedBy: 'MVHD (ADR-103), RxNorm dose form to EDQM pharmaceutical dose form', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:316995->edqm:10212000@5 February 2025', source: '316995', sourceDisplay: 'Delayed Release Oral Capsule', sourceVersion: 'RxNorm 02-Nov-2026', target: '10212000', targetDisplay: 'Gastro-resistant capsule, hard', targetVersion: '5 February 2025', equivalence: 'narrower', mappedBy: 'MVHD (ADR-103), RxNorm dose form to EDQM pharmaceutical dose form', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:317541->edqm:10219000@5 February 2025', source: '317541', sourceDisplay: 'Oral Tablet', sourceVersion: 'RxNorm 02-Nov-2026', target: '10219000', targetDisplay: 'Tablet', targetVersion: '5 February 2025', equivalence: 'narrower', mappedBy: 'MVHD (ADR-103), RxNorm dose form to EDQM pharmaceutical dose form', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:346161->edqm:11101000@5 February 2025', source: '346161', sourceDisplay: 'Inhalation Solution', sourceVersion: 'RxNorm 02-Nov-2026', target: '11101000', targetDisplay: 'Nebuliser solution', targetVersion: '5 February 2025', equivalence: 'equivalent', mappedBy: 'MVHD (ADR-103), RxNorm dose form to EDQM pharmaceutical dose form', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:721654->edqm:11107000@5 February 2025', source: '721654', sourceDisplay: 'Metered Dose Inhaler', sourceVersion: 'RxNorm 02-Nov-2026', target: '11107000', targetDisplay: 'Pressurised inhalation, suspension', targetVersion: '5 February 2025', equivalence: 'narrower', mappedBy: 'MVHD (ADR-103), RxNorm dose form to EDQM pharmaceutical dose form', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:1649570->edqm:50060200@5 February 2025', source: '1649570', sourceDisplay: 'Auto-Injector', sourceVersion: 'RxNorm 02-Nov-2026', target: '50060200', targetDisplay: 'Solution for injection in pre-filled pen', targetVersion: '5 February 2025', equivalence: 'inexact', mappedBy: 'MVHD (ADR-103), RxNorm dose form to EDQM pharmaceutical dose form', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'rxnorm:1649571->edqm:50060200@5 February 2025', source: '1649571', sourceDisplay: 'Pen Injector', sourceVersion: 'RxNorm 02-Nov-2026', target: '50060200', targetDisplay: 'Solution for injection in pre-filled pen', targetVersion: '5 February 2025', equivalence: 'equivalent', mappedBy: 'MVHD (ADR-103), RxNorm dose form to EDQM pharmaceutical dose form', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'}
] AS m
MERGE (f:EdqmDoseForm {code: m.target})
SET f.display = m.targetDisplay, f.system = 'http://standardterms.edqm.eu',
    f.version = m.targetVersion
MERGE (cm:CodeMapping {mappingId: m.mappingId})
SET cm.sourceSystem = 'http://www.nlm.nih.gov/research/umls/rxnorm',
    cm.sourceVersion = m.sourceVersion,
    cm.sourceCode = m.source, cm.sourceDisplay = m.sourceDisplay,
    cm.targetSystem = 'http://standardterms.edqm.eu', cm.targetVersion = m.targetVersion,
    cm.targetCode = m.target, cm.targetDisplay = m.targetDisplay,
    cm.targetElement = 'Medication.form',
    cm.equivalence = m.equivalence, cm.mappedBy = m.mappedBy,
    cm.validatedBy = m.validatedBy, cm.validatedOn = date(m.validatedOn),
    cm.reviewStatus = m.reviewStatus
MERGE (cm)-[:TO_CODE]->(f)
WITH cm, m
MATCH (df:RxNormConcept {rxcui: m.source})
MERGE (cm)-[:FROM_CODE]->(df);

// ── 3. Orphacodes for the hub's rare diseases ───────────────────────────────
UNWIND [
  {mappingId: 'sct:90935002->orpha:448@2026-06-23', source: '90935002', sourceDisplay: 'Hemophilia', sourceVersion: 'http://snomed.info/sct/900000000000207008/version/20260701', target: '448', targetDisplay: 'Hemophilia', targetType: 'Clinical group', targetVersion: '2026-06-23', equivalence: 'equivalent', mappedBy: 'name match against Orphanet nomenclature 2026-06-23 (Orphadata product 1, CC BY 4.0)', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'sct:56717001->orpha:3389@2026-06-23', source: '56717001', sourceDisplay: 'Tuberculosis', sourceVersion: 'http://snomed.info/sct/900000000000207008/version/20260701', target: '3389', targetDisplay: 'Tuberculosis', targetType: 'Disease', targetVersion: '2026-06-23', equivalence: 'equivalent', mappedBy: 'name match against Orphanet nomenclature 2026-06-23 (Orphadata product 1, CC BY 4.0)', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'},
  {mappingId: 'sct:398254007->orpha:275555@2026-06-23', source: '398254007', sourceDisplay: 'Pre-eclampsia', sourceVersion: 'http://snomed.info/sct/900000000000207008/version/20260701', target: '275555', targetDisplay: 'Preeclampsia', targetType: 'Disease', targetVersion: '2026-06-23', equivalence: 'equivalent', mappedBy: 'name match against Orphanet nomenclature 2026-06-23 (Orphadata product 1, CC BY 4.0)', validatedBy: 'scripts/terminology/build_code_mappings.py on 2026-11-28: codes looked up on tx.fhir.org and rxnav.nlm.nih.gov', validatedOn: '2026-11-28', reviewStatus: 'unreviewed'}
] AS m
MERGE (o:OrphaCode {code: m.target})
SET o.display = m.targetDisplay, o.system = 'http://www.orpha.net',
    o.version = m.targetVersion, o.disorderType = m.targetType
MERGE (cm:CodeMapping {mappingId: m.mappingId})
SET cm.sourceSystem = 'http://snomed.info/sct', cm.sourceVersion = m.sourceVersion,
    cm.sourceCode = m.source, cm.sourceDisplay = m.sourceDisplay,
    cm.targetSystem = 'http://www.orpha.net', cm.targetVersion = m.targetVersion,
    cm.targetCode = m.target, cm.targetDisplay = m.targetDisplay,
    cm.equivalence = m.equivalence, cm.mappedBy = m.mappedBy,
    cm.validatedBy = m.validatedBy, cm.validatedOn = date(m.validatedOn),
    cm.reviewStatus = m.reviewStatus
MERGE (cm)-[:TO_CODE]->(o)
WITH cm, m
MATCH (s:SnomedConcept {conceptId: m.source})
MERGE (cm)-[:FROM_CODE]->(s);

// ── 4. SNOMED CT Global Patient Set, release 20200930 ────────────────────────
UNWIND ['13644009', '13645005', '18286008', '22298006', '23426006', '34000006', '35025007', '35489007', '38341003', '40055000', '40930008', '44054006', '46635009', '49436004', '50711007', '53741008', '55822004', '56717001', '64572001', '66857006', '68566005', '69896004', '71388002', '73211009', '73430006', '73595000', '77176002', '77477000', '80146002', '84114007', '86406008', '87522002', '90560007', '90708001', '90935002', '103693007', '127786006', '128462008', '176795006', '190828008', '195967001', '197480006', '230572002', '230690007', '232717009', '235856003', '239720000', '254637007', '254837009', '267036007', '271825005', '278860009', '363406005', '367498001', '371572003', '371631005', '387713003', '396275006', '398254007', '399068003', '414545008', '414916001', '415749005', '433144002', '709044004', '710824005'] AS code
MATCH (s:SnomedConcept {conceptId: code})
SET s.snomedGps = true, s.snomedGpsRelease = '20200930';

UNWIND ['93761005', '105355006', '116140006', '156370009', '173160006', '174041007', '241217004', '252160004', '440383008'] AS code
MATCH (s:SnomedConcept {conceptId: code})
SET s.snomedGps = false, s.snomedGpsRelease = '20200930';

// ── 5. ICD-10 edition: WHO ICD-10 or ICD-10-CM ──────────────────────────────
UNWIND [
  {code: 'B18.2', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'B20', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'C18.9', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'C34.90', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: false, inCm: true},
  {code: 'C50.911', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: false, inCm: true},
  {code: 'C61', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'D50.9', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'E03.9', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'E11', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'E11.40', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: false, inCm: true},
  {code: 'E11.65', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: false, inCm: true},
  {code: 'E11.9', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'E66.01', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: false, inCm: true},
  {code: 'E78.5', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'F32.1', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'F41.1', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'I10', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'I21.3', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'I25.10', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: false, inCm: true},
  {code: 'I48.91', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: false, inCm: true},
  {code: 'I50.9', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'I63.9', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'J44.1', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'J45.20', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: false, inCm: true},
  {code: 'J45.9', edition: 'WHO', system: 'http://hl7.org/fhir/sid/icd-10', inWho: true, inCm: true},
  {code: 'K50.90', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: false, inCm: true},
  {code: 'L40.50', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: false, inCm: true},
  {code: 'M05.79', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: false, inCm: true},
  {code: 'M17.11', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: false, inCm: true},
  {code: 'M66.9', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: false, inCm: true},
  {code: 'N18.3', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'N18.4', edition: 'CM', system: 'http://hl7.org/fhir/sid/icd-10-cm', inWho: true, inCm: true},
  {code: 'N39.0', edition: 'WHO', system: 'http://hl7.org/fhir/sid/icd-10', inWho: true, inCm: true}
] AS m
MATCH (i:ICD10Code {code: m.code})
SET i.edition = m.edition, i.system = m.system,
    i.inWhoIcd10 = m.inWho, i.inIcd10Cm = m.inCm, i.editionCheckedOn = date('2026-11-28');
