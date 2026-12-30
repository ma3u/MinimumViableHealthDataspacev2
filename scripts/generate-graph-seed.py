#!/usr/bin/env python3
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Generate a large-scale Cypher seed for the Health Dataspace graph.

Uses real codes from public clinical ontologies:
  - SNOMED CT  (browser.ihtsdotools.org)
  - LOINC      (loinc.org)
  - ICD-10-CM  (icd10data.com / WHO)
  - RxNorm     (nlm.nih.gov/research/umls/rxnorm)

Target: 3 000+ nodes across all five layers of the graph schema.

Usage:
  python3 scripts/generate-graph-seed.py | \
    docker exec -i health-dataspace-neo4j \
      cypher-shell -u neo4j -p healthdataspace
"""

from __future__ import annotations

import hashlib
import random
import textwrap

random.seed(42)  # reproducible


# The OMOP visit concept of each encounter class drawn below (ADR-123).
VISIT_CONCEPTS = {"ambulatory": 9202, "inpatient": 9201, "emergency": 9203}


def cdm_id(reference: str) -> int:
    """ADR-098: an OMOP row's CDM key, 52 bits of the MD5 of its FHIR reference.

    neo4j/fhir-to-omop-transform.cypher derives the same integer with
    apoc.util.md5, so the transform finds these rows instead of writing them
    a second time.
    """
    return int(hashlib.md5(reference.encode()).hexdigest()[:13], 16)

# ─── Real public ontology codes ──────────────────────────────────────────────

# Every code checked with the SNOMED CT $lookup of r4.ontoserver.csiro.au on
# 2026-11-20 (#1167): the display it returns names the label next to it. Seven
# codes here used to name another disease (73211009 is diabetes unspecified,
# 267036007 dyspnoea, 363406005 colon cancer, ...); a graph seeded before is
# corrected by neo4j/migrate-snomed-condition-codes.cypher.
SNOMED = [
    (44054006,  "Type 2 Diabetes Mellitus"),
    (38341003,  "Essential Hypertension"),
    (195967001, "Asthma"),
    (13645005,  "COPD"),
    (84114007,  "Heart Failure"),
    (433144002, "CKD Stage 3"),
    (414545008, "Ischemic Heart Disease"),
    (49436004,  "Atrial Fibrillation"),
    (40930008,  "Hypothyroidism"),
    (35489007,  "Depression"),
    (197480006, "Anxiety Disorder"),
    (87522002,  "Iron Deficiency Anaemia"),
    (396275006, "Osteoarthritis"),
    (22298006,  "Myocardial Infarction"),
    (230690007, "Stroke"),
    (230572002, "Diabetic Neuropathy"),
    (399068003, "Malignant Neoplasm of Prostate"),
    (254637007, "Non-small Cell Lung Cancer"),
    (93761005,  "Primary Malignant Neoplasm of Colon"),
    (90708001,  "Kidney Disease"),
    (367498001, "Seasonal Allergic Rhinitis"),
    (278860009, "Chronic Low Back Pain"),
    (34000006,  "Crohn Disease"),
    (64572001,  "Disease"),  # parent concept
    (128462008, "Metastatic Disease"),
    (156370009, "Psoriatic Arthritis"),
    (69896004,  "Rheumatoid Arthritis"),
    (46635009,  "Type 1 Diabetes"),
    (254837009, "Malignant Neoplasm of Breast"),
    (50711007,  "Hepatitis C"),
    (86406008,  "HIV"),
    (56717001,  "Tuberculosis"),
    (398254007, "Pre-eclampsia"),
    (371631005, "Panic Disorder"),
    (90935002,  "Hemophilia"),
    (55822004,  "Hyperlipidaemia"),
    (414916001, "Obesity"),
]
# Deduplicate by concept ID
SNOMED = list({c[0]: c for c in SNOMED}.values())

# (code, name, UCUM unit, low, high, decimals). Each code and name checked
# against the NLM LOINC table (clinicaltables.nlm.nih.gov) on 2026-11-25; six
# names here used to name another test (14937-7 is urea nitrogen, not uric
# acid; 30313-1 arterial haemoglobin, not "Hemoglobin A1"). A value is drawn
# between low and high, in the unit, so no result is a pH of 150 (#1222).
LOINC = [
    ("4548-4", "HbA1c", "%", 4.5, 11, 1),
    ("2345-7", "Glucose [Mass/vol] in Serum", "mg/dL", 70, 250, 0),
    ("2160-0", "Creatinine [Mass/vol] in Serum", "mg/dL", 0.5, 3.5, 2),
    ("33914-3", "eGFR (MDRD)/1.73 sq M", "mL/min/{1.73_m2}", 15, 110, 0),
    ("2093-3", "Total Cholesterol [Mass/vol]", "mg/dL", 130, 300, 0),
    ("2571-8", "Triglycerides [Mass/vol]", "mg/dL", 50, 400, 0),
    ("2085-9", "HDL Cholesterol", "mg/dL", 25, 90, 0),
    ("13457-7", "LDL Cholesterol (calc)", "mg/dL", 50, 220, 0),
    ("8480-6", "Systolic Blood Pressure", "mm[Hg]", 100, 180, 0),
    ("8462-4", "Diastolic Blood Pressure", "mm[Hg]", 60, 110, 0),
    ("39156-5", "BMI", "kg/m2", 18, 42, 1),
    ("718-7", "Hemoglobin [Mass/vol]", "g/dL", 9, 17.5, 1),
    ("4544-3", "Hematocrit", "%", 30, 52, 1),
    ("6690-2", "WBC Count", "10*3/uL", 3, 15, 1),
    ("777-3", "Platelet Count", "10*3/uL", 100, 450, 0),
    ("2823-3", "Potassium [Moles/vol]", "mmol/L", 3.2, 5.8, 1),
    ("2951-2", "Sodium [Moles/vol]", "mmol/L", 128, 148, 0),
    ("1742-6", "ALT [U/L]", "U/L", 8, 120, 0),
    ("1920-8", "AST [U/L]", "U/L", 8, 110, 0),
    ("1975-2", "Total Bilirubin [Mass/vol]", "mg/dL", 0.2, 2.5, 1),
    ("2532-0", "LDH [U/L]", "U/L", 120, 400, 0),
    ("14959-1", "Microalbumin/Creatinine [Mass Ratio] Urine", "mg/g", 2, 300, 0),
    ("5902-2", "Prothrombin Time", "s", 10, 20, 1),
    ("3016-3", "TSH [Milli-int-unit/L]", "m[IU]/L", 0.2, 8, 2),
    ("3026-2", "Thyroxine (T4) [Mass/vol]", "ug/dL", 4.5, 12.5, 1),
    ("2276-4", "Ferritin [Mass/vol]", "ng/mL", 15, 400, 0),
    ("49765-1", "Calcium [Mass/vol] in Blood", "mg/dL", 8.4, 10.6, 1),
    ("14627-4", "Bicarbonate [Moles/vol] Venous", "mmol/L", 20, 30, 0),
    ("6768-6", "Alkaline Phosphatase [U/L]", "U/L", 40, 200, 0),
    ("30313-1", "Hemoglobin [Mass/vol] Arterial", "g/dL", 10, 17, 1),
    ("2028-9", "CO2 Total", "mmol/L", 20, 31, 0),
    ("26464-8", "Leukocytes [#/vol] in Blood", "10*3/uL", 3, 15, 1),
    ("48065-7", "D-Dimer FEU", "ug/mL{FEU}", 0.1, 3, 2),
    ("1751-7", "Albumin [Mass/vol]", "g/dL", 2.8, 5.2, 1),
    ("2157-6", "CK (Creatine Kinase)", "U/L", 30, 600, 0),
    ("30341-2", "ESR (Erythrocyte Sed Rate)", "mm/h", 2, 60, 0),
    ("71426-1", "CRP [Mass/vol] High Sensitivity", "mg/L", 0.2, 15, 1),
    ("14937-7", "Urea Nitrogen [Moles/vol]", "mmol/L", 2.5, 12, 1),
    ("2744-1", "Blood pH (arterial)", "[pH]", 7.25, 7.5, 2),
    ("33762-6", "NT-proBNP", "pg/mL", 20, 3000, 0),
]
LOINC_BY_CODE = {r[0]: r for r in LOINC}

ICD10 = [
    ("E11",   "Type 2 Diabetes Mellitus"),
    ("E11.9", "T2D without complications"),
    ("E11.65","T2D with hyperglycaemia"),
    ("E11.40","T2D with diabetic neuropathy"),
    ("I10",   "Essential Hypertension"),
    ("I25.10","Atherosclerotic Heart Disease"),
    ("I48.91","Atrial Fibrillation, unspecified"),
    ("I50.9", "Heart Failure, unspecified"),
    ("J45.20","Mild Intermittent Asthma"),
    ("J44.1", "COPD with Acute Exacerbation"),
    ("N18.3", "CKD Stage 3"),
    ("N18.4", "CKD Stage 4"),
    ("E03.9", "Hypothyroidism, unspecified"),
    ("F32.1", "Major Depressive Episode, moderate"),
    ("F41.1", "Generalised Anxiety Disorder"),
    ("D50.9", "Iron Deficiency Anaemia"),
    ("M17.11","Primary Osteoarthritis, Right Knee"),
    ("I21.3", "ST-elevation MI, unspecified"),
    ("I63.9", "Cerebral Infarction, unspecified"),
    ("C61",   "Malignant Neoplasm of Prostate"),
    ("C34.90","Non-small Cell Lung Cancer"),
    ("C18.9", "Colon Cancer, unspecified"),
    ("C50.911","Breast Cancer, Right, Female"),
    ("B18.2", "Chronic Hepatitis C"),
    ("B20",   "HIV"),
    ("K50.90","Crohn Disease, unspecified"),
    ("M05.79","Rheumatoid Arthritis"),
    ("L40.50","Psoriatic Arthritis"),
    ("E78.5", "Hyperlipidaemia, unspecified"),
    ("E66.01","Morbid Obesity, BMI ≥40"),
]

# Every RxCUI checked with RxNav (rxnav.nlm.nih.gov/REST/rxcui/<id>/properties)
# on 2026-11-24 (#1167): its name is the drug next to it. 27 of 30 used to name
# another drug (316672 is simvastatin, 197884 lisinopril 40 mg, 1861634 and
# 1245689 do not exist); a graph seeded before is corrected by
# neo4j/migrate-rxnorm-codes.cypher. 860975 is the extended-release tablet.
RXNORM = [
    (860975,  "Metformin 500 mg Oral Tab"),
    (314076,  "Lisinopril 10 mg Oral Tab"),
    (197361,  "Amlodipine 5 mg Oral Tab"),
    (617310,  "Atorvastatin 20 mg Oral Tab"),
    (198051,  "Omeprazole 20 mg Oral Cap"),
    (866436,  "Metoprolol Succinate 50 mg Tab"),
    (1545658, "Empagliflozin 10 mg Oral Tab"),
    (1488569, "Dapagliflozin 10 mg Oral Tab"),
    (859747,  "Rosuvastatin 10 mg Tab"),
    (309362,  "Clopidogrel 75 mg Tab"),
    (855332,  "Warfarin 5 mg Oral Tab"),
    (1364445, "Apixaban 5 mg Oral Tab"),
    (966221,  "Levothyroxine 50 mcg Tab"),
    (312941,  "Sertraline 50 mg Oral Tab"),
    (313988,  "Furosemide 40 mg Oral Tab"),
    (310798,  "Hydrochlorothiazide 25 mg Tab"),
    (198145,  "Prednisone 10 mg Oral Tab"),
    (310431,  "Gabapentin 300 mg Oral Cap"),
    (314200,  "Pantoprazole 40 mg Tab"),
    (310490,  "Glipizide 5 mg Oral Tab"),
    (311041,  "Insulin Glargine 100 U/mL"),
    (2553601, "Semaglutide 0.5 mg Inj"),
    (2601743, "Tirzepatide 5 mg Inj"),
    (979492,  "Losartan 50 mg Tab"),
    (312961,  "Simvastatin 20 mg Tab"),
    (198189,  "Ramipril 5 mg Cap"),
    (197805,  "Ibuprofen 400 mg Tab"),
    (198440,  "Acetaminophen 500 mg Tab"),
    (2123111, "Salbutamol 100 mcg Inhaler"),
    (1246304, "Budesonide/Formoterol Inhaler"),
]

# Procedures (SNOMED procedure codes)
PROCEDURES = [
    (103693007, "Diagnostic Procedure"),
    (71388002,  "Surgical Procedure"),
    (127786006, "Serum Creatinine Test"),
    (173160006, "Diabetic Eye Screening"),
    (252160004, "ECG Recording"),
    (241217004, "Coronary Angiography"),
    (232717009, "Coronary Artery Bypass Graft"),
    (18286008,  "Catheterisation"),
    (387713003, "Knee Replacement"),
    (105355006, "Hip Replacement"),
    (440383008, "MRI Brain"),
    (77477000,  "CT Scan"),
    (371572003, "Elective Cholecystectomy"),
    (80146002,  "Appendicectomy"),
    (174041007, "Lung Biopsy"),
    (176795006, "Breast Lumpectomy"),
    (116140006, "Total Colectomy"),
    (35025007,  "Manual Defibrillation"),
    (710824005, "Pulmonary Function Test"),
    (23426006,  "Dialysis"),
]

# ── Fictional patients (Synthea-inspired realistic names) ───────────────────
FIRST_NAMES_M = [
    "Lukas", "Stefan", "Markus", "Andreas", "Thomas", "Michael", "Daniel",
    "Florian", "Alexander", "Christian", "Jan", "Peter", "Matthias", "Felix",
    "Sebastian", "Tobias", "Patrick", "Benjamin", "Niklas", "Maximilian",
    "Erik", "Sven", "Olaf", "Hans", "Klaus", "Dirk", "Werner", "Uwe",
    "Friedrich", "Karl", "Georg", "Heinrich", "Wolfgang", "Helmut", "Gerhard",
    "Rainer", "Dieter", "Bernd", "Jürgen", "Manfred", "Hartmut", "Detlef",
    "Axel", "Volker", "Norbert", "Siegfried", "Günter", "Ernst", "Horst",
    "Otto",
]
FIRST_NAMES_F = [
    "Anna", "Maria", "Sophie", "Laura", "Katharina", "Julia", "Lena",
    "Sarah", "Lisa", "Eva", "Petra", "Monika", "Renate", "Ingrid",
    "Gabriela", "Heike", "Claudia", "Birgit", "Margit", "Ursula",
    "Hanna", "Charlotte", "Elisabeth", "Frieda", "Johanna", "Nina",
    "Nadine", "Simone", "Andrea", "Susanne", "Martina", "Sabine",
    "Christine", "Angela", "Brigitte", "Helga", "Gertrud", "Erika",
    "Ilse", "Doris", "Anneliese", "Hildegard", "Elfriede", "Margarete",
    "Rosa", "Karla", "Dagmar", "Gisela", "Waltraud", "Lieselotte",
]
LAST_NAMES = [
    "Müller", "Schmidt", "Schneider", "Fischer", "Weber", "Meyer", "Wagner",
    "Becker", "Schulz", "Hoffmann", "Koch", "Richter", "Wolf", "Schröder",
    "Neumann", "Schwarz", "Zimmermann", "Braun", "Krüger", "Hartmann",
    "Lange", "Schmitt", "Werner", "Krause", "Meier", "Lehmann", "Schmid",
    "Schulze", "Maier", "Köhler", "Herrmann", "König", "Walter", "Mayer",
    "Kaiser", "Fuchs", "Peters", "Lang", "Scholz", "Möller", "Gross",
    "Jung", "Hahn", "Frank", "Vogel", "Roth", "Schreiber", "Weiß",
    "Jansen", "Brandt",
]

# ── Condition-to-ontology mapping ───────────────────────────────────────────
# Each condition profile: (name, snomed_id, icd10, common_loinc_tests, common_rx)
CONDITION_PROFILES = [
    ("Type 2 Diabetes", 44054006, "E11", ["4548-4","2345-7","33914-3","2160-0"], [860975,1545658,310490,311041]),
    ("Essential Hypertension", 38341003, "I10", ["8480-6","8462-4","2160-0","2823-3"], [314076,197361,979492,310798]),
    ("Asthma", 195967001, "J45.20", ["71426-1","6690-2","718-7"], [2123111,1246304]),
    ("COPD", 13645005, "J44.1", ["2744-1","71426-1","718-7","2028-9"], [2123111,1246304,198145]),
    ("Heart Failure", 84114007, "I50.9", ["33762-6","2093-3","2823-3","2951-2"], [313988,866436,1364445]),
    ("CKD Stage 3", 433144002, "N18.3", ["2160-0","33914-3","14959-1","2823-3"], [314076,197361]),
    ("Atrial Fibrillation", 49436004, "I48.91", ["33762-6","5902-2","48065-7"], [855332,1364445,866436]),
    ("Hypothyroidism", 40930008, "E03.9", ["3016-3","3026-2","2093-3"], [966221]),
    ("Depression", 35489007, "F32.1", ["3016-3","718-7","2276-4"], [312941]),
    ("Anxiety Disorder", 197480006, "F41.1", ["3016-3","718-7"], [312941]),
    ("Iron Deficiency Anaemia", 87522002, "D50.9", ["718-7","4544-3","2276-4"], []),
    ("Osteoarthritis", 396275006, "M17.11", ["30341-2","71426-1"], [197805,310431]),
    ("Ischemic Heart Disease", 414545008, "I25.10", ["2093-3","2571-8","2085-9","13457-7"], [617310,309362,866436]),
    ("Hyperlipidaemia", 55822004, "E78.5", ["2093-3","2571-8","2085-9","13457-7"], [617310,859747,312961]),
    ("Obesity", 414916001, "E66.01", ["39156-5","4548-4","2093-3","2571-8"], [860975,2553601,2601743]),
    ("Prostate Cancer", 399068003, "C61", ["14937-7","718-7","1751-7","71426-1"], []),
    ("Breast Cancer", 254837009, "C50.911", ["718-7","777-3","6690-2","71426-1"], []),
    ("Colon Cancer", 93761005, "C18.9", ["718-7","777-3","48065-7","1751-7"], []),
    ("Rheumatoid Arthritis", 69896004, "M05.79", ["71426-1","30341-2","6690-2"], [198145,197805]),
    ("Hepatitis C", 50711007, "B18.2", ["1742-6","1920-8","1975-2","777-3"], []),
    ("Crohn Disease", 34000006, "K50.90", ["71426-1","718-7","1751-7","30341-2"], [198145]),
]

# ── Dataset specifications ──────────────────────────────────────────────────
# Titles and descriptions name no real agency, registry or programme.
EXTRA_DATASETS = [
    ("dataset:cardiac-outcomes-eu-2025",   "EU Cardiac Outcomes Registry 2025",         "Federated cardiac events registry, EHDS pilot.",           "Cardiology",           "CC-BY-SA-4.0",   45200,  "RegistryData"),
    ("dataset:lung-cancer-screening-nl",   "NL Lung Cancer Screening Cohort",           "Low-dose CT screening cohort with follow-up, FHIR R4.",           "Oncology",             "CC-BY-NC-4.0",   18700,  "ClinicalTrial"),
    ("dataset:geriatric-falls-de-2024",    "Geriatric Falls Prevention Study DE",       "Multicentre fall-risk assessment dataset in FHIR R4.",                 "Geriatrics",           "CC-BY-SA-4.0",   9800,   "ObservationalStudy"),
    ("dataset:rare-disease-compendium-2026",   "EU Rare Disease Compendium",                "Rare disease phenotype data from European reference centres.",                   "Rare Diseases",        "CC-BY-NC-ND-4.0",3400,   "RegistryData"),
    ("dataset:mental-health-eu-pilot",     "EU Mental Health Secondary Use Pilot",      "EHDS Art. 53 mental-health cohort across 5 Member States.",           "Psychiatry",           "CC-BY-SA-4.0",   22100,  "SecondaryUse"),
    ("dataset:antimicrobial-resist-eu-2025",  "EU Antimicrobial Resistance 2025",          "EU-wide AMR surveillance data, FHIR export.",                "Infectious Disease",   "CC-BY-4.0",      87000,  "SurveillanceData"),
    ("dataset:maternal-health-africa",   "African Maternal Health Dataset",           "Maternal-neonatal outcomes from 12 African countries.",                "Maternal Health",      "CC-BY-4.0",      134000, "ResourceData"),
    ("dataset:diabetes-retinopathy-uk",    "UK Diabetic Retinopathy Screening",         "Retinal image + FHIR Observation data from national screening.",           "Ophthalmology",        "OGL-UK-3.0",     56000,  "ImagingData"),
    ("dataset:covid-long-haulers-be",      "Belgian Long COVID Registry",               "Post-COVID symptom tracking, 18-month follow-up, FHIR R4.",          "Infectious Disease",   "CC-BY-SA-4.0",   11200,  "CohortStudy"),
    ("dataset:paediatric-asthma-scand",    "Scandinavian Paediatric Asthma Cohort",     "Birth-cohort study of childhood asthma in DK/SE/NO.",                 "Paediatrics",          "CC-BY-4.0",      27500,  "CohortStudy"),
    ("dataset:stroke-rehab-fr-2025",       "French Stroke Rehabilitation Outcomes",     "Post-stroke motor-recovery trajectories, FHIR + ICF.",               "Neurology",            "CC-BY-NC-4.0",   7600,   "OutcomeStudy"),
    ("dataset:organ-transplant-eu",    "European Organ Allocation Dataset",         "Post-transplant outcome data across 8 countries.",                    "Transplant Medicine",  "CC-BY-NC-ND-4.0",4200,   "RegistryData"),
    ("dataset:pharmacovigilance-eu",      "EU Pharmacovigilance Signal Data",          "Adverse drug reaction signal data from case safety reports.",              "Pharmacovigilance",    "EU-ODP-1.0",     290000, "SafetyData"),
    ("dataset:genomics-reference-cohort",        "Genomic Reference Cohort",                  "Genomic variants + phenotype, European reference cohort.",         "Genomics",             "CC-BY-NC-4.0",   105000, "GenomicData"),
    ("dataset:occupational-health-eu",     "EU Occupational Health Registry",           "Workplace exposure and health outcome data, FHIR + OMOP.",            "Occupational Health",  "CC-BY-SA-4.0",   41000,  "SurveillanceData"),
    ("dataset:dental-health-eu-2025",     "European Oral Health Survey 2025",          "Oral health examination data from 20 European countries.",            "Dentistry",            "CC-BY-4.0",      63000,  "SurveyData"),
]

# ── Extra EEHRxF profiles ───────────────────────────────────────────────────
EXTRA_PROFILES = [
    ("Condition (EU core)",      "Condition",       "HL7 Europe Base and Core"),
    ("Observation (EU core)",    "Observation",     "HL7 Europe Base and Core"),
    ("AllergyIntolerance (EU)",  "AllergyIntolerance","HL7 Europe Base and Core"),
    ("Procedure (EU core)",      "Procedure",       "HL7 Europe Base and Core"),
    ("MedicationStatement (EU)", "MedicationStatement","HL7 Europe Medication MPD"),
    ("Immunization (EU)",        "Immunization",    "HL7 Europe Base and Core"),
    ("CarePlan (EU)",            "CarePlan",        "HL7 Europe Base and Core"),
    ("ServiceRequest (EU Lab)",  "ServiceRequest",  "HL7 Europe Laboratory"),
    ("Specimen (EU Lab)",        "Specimen",        "HL7 Europe Laboratory"),
]

EXTRA_CATEGORIES = [
    ("Chronic Disease Management",  "Profiles for long-term condition monitoring", "Priority 2", "2027-03-01"),
    ("Emergency Care",              "Emergency department FHIR profiles",          "Priority 3", "2028-03-01"),
    ("Vaccination / Immunisation",  "Immunisation event and certificate profiles", "Priority 2", "2027-03-01"),
]


# ═══════════════════════════════════════════════════════════════════════════════
# GENERATOR
# ═══════════════════════════════════════════════════════════════════════════════

lines: list[str] = []

def emit(cypher: str):
    lines.append(textwrap.dedent(cypher).strip() + ";")


def esc(s: str) -> str:
    """Escape single quotes for Cypher string literals."""
    return s.replace("'", "\\'")



# ── L5: Ontology backbone ──────────────────────────────────────────────────

emit("// ═══ LARGE-SCALE SEED: Ontology backbone (SNOMED) ═══")
for cid, name in SNOMED:
    emit(f"""
        MERGE (s:SnomedConcept {{conceptId: '{cid}'}})
        SET s.name = '{esc(name)} (SNOMED)',
            s.active = true
    """)

emit("// ═══ LARGE-SCALE SEED: Ontology backbone (LOINC) ═══")
for code, name, *_ in LOINC:
    emit(f"""
        MERGE (l:LoincCode {{loincNumber: '{code}'}})
        SET l.code = '{code}',
            l.display = '{esc(name)}',
            l.system = 'http://loinc.org'
    """)

emit("// ═══ LARGE-SCALE SEED: Ontology backbone (ICD-10) ═══")
for code, name in ICD10:
    emit(f"""
        MERGE (i:ICD10Code {{code: '{code}'}})
        SET i.display = '{esc(name)}',
            i.system = 'http://hl7.org/fhir/sid/icd-10-cm'
    """)

emit("// ═══ LARGE-SCALE SEED: Ontology backbone (RxNorm) ═══")
for rxcui, name in RXNORM:
    emit(f"""
        MERGE (r:RxNormConcept {{rxcui: '{rxcui}'}})
        SET r.display = '{esc(name)}',
            r.system = 'http://www.nlm.nih.gov/research/umls/rxnorm'
    """)

emit("// ═══ Ontology IS_A hierarchy ═══")
# All disease SNOMED concepts → parent "Disease"
for cid, name in SNOMED:
    if cid != 64572001:
        emit(f"""
            MATCH (c:SnomedConcept {{conceptId: '{cid}'}}),
                  (parent:SnomedConcept {{conceptId: '64572001'}})
            MERGE (c)-[:IS_A]->(parent)
        """)

# SNOMED → ICD-10 cross-mapping
SNOMED_ICD_MAP = [
    (44054006,  "E11"), (38341003, "I10"), (195967001, "J45.20"),
    (13645005,  "J44.1"), (84114007, "I50.9"), (433144002, "N18.3"),
    (49436004,  "I48.91"), (40930008, "E03.9"), (35489007, "F32.1"),
    (197480006, "F41.1"), (87522002,  "D50.9"), (396275006, "M17.11"),
    (414545008, "I25.10"), (55822004,  "E78.5"), (414916001, "E66.01"),
    (399068003, "C61"), (254837009, "C50.911"), (93761005, "C18.9"),
    (69896004,  "M05.79"), (50711007,  "B18.2"), (34000006, "K50.90"),
]
emit("// ═══ SNOMED → ICD-10 STANDARD_CONCEPT mappings ═══")
for sid, icd in SNOMED_ICD_MAP:
    emit(f"""
        MATCH (s:SnomedConcept {{conceptId: '{sid}'}}),
              (i:ICD10Code {{code: '{icd}'}})
        MERGE (s)-[:STANDARD_CONCEPT]->(i)
    """)

emit("// ═══ Procedure codes ═══")
for pid, name in PROCEDURES:
    emit(f"""
        MERGE (p:SnomedConcept {{conceptId: '{pid}'}})
        SET p.name = '{esc(name)} (SNOMED)',
            p.active = true
    """)


# ── L3 + L4: Generate patients with clinical data ──────────────────────────

NUM_PATIENTS = 200

emit(f"// ═══ LARGE-SCALE SEED: {NUM_PATIENTS} patients + clinical data ═══")

datasets = [
    "urn:uuid:riverside:dataset:diab-001",
    "dataset:synthea-fhir-r4-mvd",
    "dataset:omop-cdm-v54-analytics",
    "dataset:prostate-cancer-registry",
] + [d[0] for d in EXTRA_DATASETS]

def year(age: int) -> int:
    return 2026 - age

node_count = 0

for i in range(NUM_PATIENTS):
    pid = 2000 + i
    is_male = i % 2 == 0
    first = random.choice(FIRST_NAMES_M if is_male else FIRST_NAMES_F)
    last = random.choice(LAST_NAMES)
    name = f"{first} {last}"
    age = random.randint(22, 88)
    birth_year = year(age)
    gender = "male" if is_male else "female"
    ds = random.choice(datasets)

    # Pick 1-3 conditions for this patient
    num_conditions = random.randint(1, 3)
    patient_conditions = random.sample(CONDITION_PROFILES, num_conditions)

    # Patient node
    emit(f"""
        MERGE (p:Patient {{id: 'patient-{pid}'}})
        SET p.resourceId = 'patient-{pid}',
            p.name = '{esc(name)}',
            p.birthDate = '{birth_year}-{random.randint(1,12):02d}-{random.randint(1,28):02d}',
            p.gender = '{gender}'
    """)
    node_count += 1

    # FROM_DATASET
    emit(f"""
        MATCH (p:Patient {{id: 'patient-{pid}'}})
        MATCH (d:HealthDataset {{datasetId: '{ds}'}})
        MERGE (p)-[:FROM_DATASET]->(d)
    """)

    # OMOP Person
    emit(f"""
        MERGE (op:OMOPPerson {{personId: {pid}}})
        SET op.name = 'OMOP Person {pid}',
            op.yearOfBirth = {birth_year},
            op.genderConceptId = {8507 if is_male else 8532}
        WITH op
        MATCH (p:Patient {{id: 'patient-{pid}'}})
        MERGE (p)-[:MAPPED_TO]->(op)
    """)
    node_count += 1

    # Encounters (2-4 per patient)
    num_enc = random.randint(2, 4)
    for e in range(num_enc):
        enc_id = f"enc-{pid}-{e}"
        enc_year = random.randint(max(2020, birth_year + 18), 2026)
        enc_month = random.randint(1, 12)
        enc_class = random.choice(["ambulatory", "inpatient", "emergency"])
        emit(f"""
            MERGE (enc:Encounter {{id: '{enc_id}'}})
            SET enc.resourceId = '{enc_id}',
                enc.name = '{enc_class.title()} Visit {enc_year}-{enc_month:02d}',
                enc.date = '{enc_year}-{enc_month:02d}-{random.randint(1,28):02d}',
                enc.class = '{enc_class}',
                enc.status = 'finished'
            WITH enc
            MATCH (p:Patient {{id: 'patient-{pid}'}})
            MERGE (p)-[:HAS_ENCOUNTER]->(enc)
        """)
        node_count += 1

        # OMOP Visit Occurrence, typed by the encounter's class (ADR-123). The
        # type used to be drawn at random; the draw stays, so that every later
        # record keeps its values and its id on a graph seeded before.
        random.choice([9201, 9202, 9203])
        emit(f"""
            MERGE (vo:OMOPVisitOccurrence {{visitOccurrenceId: {cdm_id('Encounter/' + enc_id)}}})
            SET vo.name = 'Visit {enc_id}',
                vo.personId = {pid},
                vo.visitStartDate = '{enc_year}-{enc_month:02d}-01',
                vo.visitConceptId = {VISIT_CONCEPTS[enc_class]},
                vo.visitSourceValue = '{enc_class}'
            WITH vo
            MATCH (op:OMOPPerson {{personId: {pid}}})
            MATCH (enc:Encounter {{id: '{enc_id}'}})
            MERGE (op)-[:HAS_VISIT_OCCURRENCE]->(vo)
            MERGE (enc)-[:MAPPED_TO]->(vo)
        """)
        node_count += 1

    # Conditions + linked observations/medications
    for cond_name, snomed_id, icd_code, loinc_tests, rx_list in patient_conditions:
        cond_id = f"cond-{pid}-{snomed_id}"
        onset_year = random.randint(max(2018, birth_year + 18), 2025)

        # Condition node
        emit(f"""
            MERGE (c:Condition {{id: '{cond_id}'}})
            SET c.resourceId = '{cond_id}',
                c.display = '{esc(cond_name)}',
                c.onsetDate = '{onset_year}-{random.randint(1,12):02d}-01',
                c.status = 'active',
                c.code = '{snomed_id}'
            WITH c
            MATCH (p:Patient {{id: 'patient-{pid}'}})
            MERGE (p)-[:HAS_CONDITION]->(c)
        """)
        node_count += 1

        # Code condition with SNOMED
        emit(f"""
            MATCH (c:Condition {{id: '{cond_id}'}})
            MATCH (s:SnomedConcept {{conceptId: '{snomed_id}'}})
            MERGE (c)-[:CODED_BY]->(s)
        """)

        # OMOP Condition Occurrence. The SNOMED code is the source value; the
        # standard concept id is set by neo4j/seed-omop-concept-ids.cypher, as
        # for the rows neo4j/fhir-to-omop-transform.cypher writes (#1167).
        emit(f"""
            MERGE (co:OMOPConditionOccurrence {{conditionOccurrenceId: {cdm_id('Condition/' + cond_id)}}})
            SET co.name = 'OMOP {esc(cond_name)}',
                co.personId = {pid},
                co.conditionSourceValue = '{snomed_id}',
                co.conditionConceptId = 0,
                co.conditionStartDate = '{onset_year}-01-01'
            WITH co
            MATCH (op:OMOPPerson {{personId: {pid}}})
            MATCH (c:Condition {{id: '{cond_id}'}})
            MERGE (op)-[:HAS_CONDITION_OCCURRENCE]->(co)
            MERGE (c)-[:MAPPED_TO]->(co)
        """)
        node_count += 1

        # Observations (from condition's LOINC tests)
        num_obs = min(len(loinc_tests), random.randint(1, 3))
        for loinc_code in random.sample(loinc_tests, num_obs):
            obs_id = f"obs-{pid}-{loinc_code}"
            obs_year = random.randint(onset_year, 2026)
            # A value in the test's unit and range. One draw, as the former
            # uniform(3, 200) took, so every later draw is the same as before.
            _, loinc_name, unit, low, high, decimals = LOINC_BY_CODE[loinc_code]
            value = round(low + (high - low) * random.random(), decimals)
            if decimals == 0:
                value = int(value)
            emit(f"""
                MERGE (o:Observation {{id: '{obs_id}'}})
                SET o.resourceId = '{obs_id}',
                    o.display = '{esc(loinc_name)}',
                    o.unit = '{unit}',
                    o.code = '{loinc_code}',
                    o.value = {value},
                    o.date = '{obs_year}-{random.randint(1,12):02d}-{random.randint(1,28):02d}',
                    o.status = 'final'
                WITH o
                MATCH (p:Patient {{id: 'patient-{pid}'}})
                MERGE (p)-[:HAS_OBSERVATION]->(o)
            """)
            node_count += 1

            # Code observation with LOINC
            emit(f"""
                MATCH (o:Observation {{id: '{obs_id}'}})
                MATCH (l:LoincCode {{loincNumber: '{loinc_code}'}})
                MERGE (o)-[:CODED_BY]->(l)
            """)

            # OMOP Measurement
            emit(f"""
                MERGE (m:OMOPMeasurement {{measurementId: {cdm_id('Observation/' + obs_id)}}})
                SET m.name = 'OMOP Meas {loinc_code}',
                    m.personId = {pid},
                    m.valueAsNumber = {value},
                    m.unit = '{unit}',
                    m.measurementDate = '{obs_year}-01-01'
                WITH m
                MATCH (op:OMOPPerson {{personId: {pid}}})
                MATCH (o:Observation {{id: '{obs_id}'}})
                MERGE (op)-[:HAS_MEASUREMENT]->(m)
                MERGE (o)-[:MAPPED_TO]->(m)
            """)
            node_count += 1

        # Medications
        if rx_list:
            num_rx = min(len(rx_list), random.randint(1, 2))
            for rxcui in random.sample(rx_list, num_rx):
                rx_id = f"rx-{pid}-{rxcui}"
                rx_name = next((n for r, n in RXNORM if r == rxcui), "Medication")
                emit(f"""
                    MERGE (mr:MedicationRequest {{id: '{rx_id}'}})
                    SET mr.resourceId = '{rx_id}',
                        mr.display = '{esc(rx_name)}',
                        mr.status = 'active',
                        mr.code = '{rxcui}'
                    WITH mr
                    MATCH (p:Patient {{id: 'patient-{pid}'}})
                    MERGE (p)-[:HAS_MEDICATION_REQUEST]->(mr)
                """)
                node_count += 1

                # Code with RxNorm
                emit(f"""
                    MATCH (mr:MedicationRequest {{id: '{rx_id}'}})
                    MATCH (r:RxNormConcept {{rxcui: '{rxcui}'}})
                    MERGE (mr)-[:CODED_BY]->(r)
                """)

                # OMOP Drug Exposure: the RxCUI as source value, the concept id
                # from neo4j/seed-omop-concept-ids.cypher (#1167).
                emit(f"""
                    MERGE (de:OMOPDrugExposure {{drugExposureId: {cdm_id('MedicationRequest/' + rx_id)}}})
                    SET de.name = 'OMOP {esc(rx_name)}',
                        de.personId = {pid},
                        de.drugSourceValue = '{rxcui}',
                        de.drugConceptId = 0
                    WITH de
                    MATCH (op:OMOPPerson {{personId: {pid}}})
                    MATCH (mr:MedicationRequest {{id: '{rx_id}'}})
                    MERGE (op)-[:HAS_DRUG_EXPOSURE]->(de)
                    MERGE (mr)-[:MAPPED_TO]->(de)
                """)
                node_count += 1

    # Procedures (0-1 per patient)
    if random.random() < 0.4:
        proc_code, proc_name = random.choice(PROCEDURES)
        proc_id = f"proc-{pid}-{proc_code}"
        emit(f"""
            MERGE (pr:Procedure {{id: '{proc_id}'}})
            SET pr.resourceId = '{proc_id}',
                pr.display = '{esc(proc_name)}',
                pr.code = '{proc_code}',
                pr.status = 'completed',
                pr.date = '{random.randint(2022,2026)}-{random.randint(1,12):02d}-{random.randint(1,28):02d}'
            WITH pr
            MATCH (p:Patient {{id: 'patient-{pid}'}})
            MERGE (p)-[:HAS_PROCEDURE]->(pr)
        """)
        node_count += 1

        # Code with SNOMED procedure
        emit(f"""
            MATCH (pr:Procedure {{id: '{proc_id}'}})
            MATCH (s:SnomedConcept {{conceptId: '{proc_code}'}})
            MERGE (pr)-[:CODED_BY]->(s)
        """)

        # OMOP Procedure Occurrence
        emit(f"""
            MERGE (po:OMOPProcedureOccurrence {{procedureOccurrenceId: {cdm_id('Procedure/' + proc_id)}}})
            SET po.name = 'OMOP {esc(proc_name)}',
                po.personId = {pid},
                po.procedureConceptId = {proc_code}
            WITH po
            MATCH (op:OMOPPerson {{personId: {pid}}})
            MATCH (pr:Procedure {{id: '{proc_id}'}})
            MERGE (op)-[:HAS_PROCEDURE_OCCURRENCE]->(po)
            MERGE (pr)-[:MAPPED_TO]->(po)
        """)
        node_count += 1


# ── L2: Extra HealthDCAT-AP datasets + distributions ───────────────────────

emit("// ═══ LARGE-SCALE SEED: Extra datasets + distributions ═══")
for ds_id, title, desc, theme, lic, records, ds_type in EXTRA_DATASETS:
    safe_title = esc(title)
    safe_desc = esc(desc)
    emit(f"""
        MERGE (d:HealthDataset {{datasetId: '{ds_id}'}})
        SET d.title = '{safe_title}',
            d.description = '{safe_desc}',
            d.license = '{lic}',
            d.theme = '{theme}',
            d.conformsTo = 'http://hl7.org/fhir/R4',
            d.hdcatapDatasetType = '{ds_type}',
            d.hdcatapLegalBasisForAccess = 'EHDS Article 53 Secondary Use',
            d.hdcatapNumberOfRecords = {records}
    """)
    node_count += 1

    # Distribution
    dist_id = ds_id.replace("dataset:", "dist:")
    emit(f"""
        MERGE (dist:Distribution {{distributionId: '{dist_id}'}})
        SET dist.title = '{safe_title} (FHIR R4 Bundle)',
            dist.mediaType = 'application/fhir+json',
            dist.format = 'FHIR R4 Bundle'
        WITH dist
        MATCH (d:HealthDataset {{datasetId: '{ds_id}'}})
        MERGE (d)-[:HAS_DISTRIBUTION]->(dist)
    """)
    node_count += 1

    # Link to catalog
    emit(f"""
        MATCH (cat:Catalog), (d:HealthDataset {{datasetId: '{ds_id}'}})
        MERGE (cat)-[:LISTS]->(d)
    """)

    # SUBJECT_TO_PURPOSE
    emit(f"""
        MATCH (ep:EhdsPurpose), (d:HealthDataset {{datasetId: '{ds_id}'}})
        MERGE (d)-[:SUBJECT_TO_PURPOSE]->(ep)
    """)

# ── Assign providers + HDABs to extra datasets ─────────────────────────────

emit("// ═══ PUBLISHED_BY + GOVERNS for extra datasets ═══")
_DS_HOLDER_MAP = {
    "dataset:cardiac-outcomes-eu-2025":   "did:web:betaklinik.fi:clinic",
    "dataset:lung-cancer-screening-nl":   "did:web:lmc.nl:clinic",
    "dataset:geriatric-falls-de-2024":    "did:web:alpha-klinik.de:participant",
    "dataset:rare-disease-compendium-2026":   "did:web:gammaklinik.pt:clinic",
    "dataset:mental-health-eu-pilot":     "did:web:deltaklinik.pl:clinic",
    "dataset:antimicrobial-resist-eu-2025":  "did:web:betaklinik.fi:clinic",
    "dataset:maternal-health-africa":   "did:web:gammaklinik.pt:clinic",
    "dataset:diabetes-retinopathy-uk":    "did:web:alpha-klinik.de:participant",
    "dataset:covid-long-haulers-be":      "did:web:lmc.nl:clinic",
    "dataset:paediatric-asthma-scand":    "did:web:betaklinik.fi:clinic",
    "dataset:stroke-rehab-fr-2025":       "did:web:gammaklinik.pt:clinic",
    "dataset:organ-transplant-eu":    "did:web:deltaklinik.pl:clinic",
    "dataset:pharmacovigilance-eu":      "did:web:alpha-klinik.de:participant",
    "dataset:genomics-reference-cohort":        "did:web:betaklinik.fi:clinic",
    "dataset:occupational-health-eu":     "did:web:deltaklinik.pl:clinic",
    "dataset:dental-health-eu-2025":     "did:web:lmc.nl:clinic",
}
_DS_HDAB_MAP = {
    "dataset:cardiac-outcomes-eu-2025":   "did:web:medreg.eu:authority",
    "dataset:lung-cancer-screening-nl":   "did:web:medreg.de:hdab",
    "dataset:geriatric-falls-de-2024":    "did:web:medreg.de:hdab",
    "dataset:rare-disease-compendium-2026":   "did:web:medreg.eu:authority",
    "dataset:mental-health-eu-pilot":     "did:web:irs.fr:hdab",
    "dataset:antimicrobial-resist-eu-2025":  "did:web:medreg.se:hdab",
    "dataset:maternal-health-africa":   "did:web:medreg.eu:authority",
    "dataset:diabetes-retinopathy-uk":    "did:web:medreg.de:hdab",
    "dataset:covid-long-haulers-be":      "did:web:irs.fr:hdab",
    "dataset:paediatric-asthma-scand":    "did:web:medreg.se:hdab",
    "dataset:stroke-rehab-fr-2025":       "did:web:irs.fr:hdab",
    "dataset:organ-transplant-eu":    "did:web:medreg.eu:authority",
    "dataset:pharmacovigilance-eu":      "did:web:medreg.eu:authority",
    "dataset:genomics-reference-cohort":        "did:web:medreg.se:hdab",
    "dataset:occupational-health-eu":     "did:web:medreg.de:hdab",
    "dataset:dental-health-eu-2025":     "did:web:medreg.se:hdab",
}
for ds_id, _, _, _, _, _, _ in EXTRA_DATASETS:
    holder = _DS_HOLDER_MAP[ds_id]
    hdab = _DS_HDAB_MAP[ds_id]
    # NOTE: emit moved after EXTRA_PARTICIPANTS creation (below) so MATCH can find them

# ── L2: Extra EEHRxF profiles + categories ──────────────────────────────────

emit("// ═══ LARGE-SCALE SEED: Extra EEHRxF profiles + categories ═══")
for pf_name, base_res, ig in EXTRA_PROFILES:
    safe_name = esc(pf_name)
    emit(f"""
        MERGE (p:EEHRxFProfile {{name: '{safe_name}'}})
        SET p.baseResource = '{base_res}',
            p.igName = '{ig}',
            p.fhirVersion = 'R4',
            p.status = 'active'
    """)
    node_count += 1

# Assign new profiles to categories
PROFILE_CATEGORY_MAP = [
    ("Condition (EU core)", "Chronic Disease Management"),
    ("Observation (EU core)", "Laboratory Results"),
    ("AllergyIntolerance (EU)", "Patient Summaries"),
    ("Procedure (EU core)", "Hospital Discharge Reports"),
    ("MedicationStatement (EU)", "ePrescription / eDispensation"),
    ("Immunization (EU)", "Vaccination / Immunisation"),
    ("CarePlan (EU)", "Chronic Disease Management"),
    ("ServiceRequest (EU Lab)", "Laboratory Results"),
    ("Specimen (EU Lab)", "Laboratory Results"),
]

for cat_name, cat_desc, ehds_group, deadline in EXTRA_CATEGORIES:
    safe_name = esc(cat_name)
    emit(f"""
        MERGE (c:EEHRxFCategory {{name: '{safe_name}'}})
        SET c.description = '{esc(cat_desc)}',
            c.ehdsGroup = '{ehds_group}',
            c.ehdsDeadline = '{deadline}',
            c.status = 'active'
    """)
    node_count += 1

for pf_name, cat_name in PROFILE_CATEGORY_MAP:
    emit(f"""
        MATCH (p:EEHRxFProfile {{name: '{esc(pf_name)}'}})
        MATCH (c:EEHRxFCategory {{name: '{esc(cat_name)}'}})
        MERGE (p)-[:PART_OF_CATEGORY]->(c)
    """)


# ── L1: Extra marketplace / governance nodes ────────────────────────────────

emit("// ═══ LARGE-SCALE SEED: Extra marketplace nodes ═══")

# Fictional organisations only (.claude/rules/code-style.md). Until 2026-11 this
# list held six real ones; neo4j/migrate-fictional-organisations.cypher renames
# them in a graph an earlier run loaded. ui/__tests__/unit/lib/
# fictional-organisations.test.ts fails on a real name in this file.
EXTRA_PARTICIPANTS = [
    ("BetaKlinik Helsinki",          "did:web:betaklinik.fi:clinic",   "DATA_HOLDER"),
    ("OmegaLab Research AB",         "did:web:omegalab.se:research",   "DATA_USER"),
    ("GammaKlinik Lisboa",           "did:web:gammaklinik.pt:clinic",  "DATA_HOLDER"),
    ("DeltaKlinik Warszawa",         "did:web:deltaklinik.pl:clinic",  "DATA_HOLDER"),
    ("MedReg EU",                    "did:web:medreg.eu:authority",    "HDAB"),
    ("MedReg SE",                    "did:web:medreg.se:hdab",         "HDAB"),
]

for pname, pdid, prole in EXTRA_PARTICIPANTS:
    safe_name = esc(pname)
    emit(f"""
        MERGE (p:Participant {{participantId: '{pdid}'}})
        SET p.name = '{safe_name}',
            p.role = '{prole}',
            p.status = 'active'
    """)
    node_count += 1

    # VCs for each new participant
    for vc_type in ["MembershipCredential", "EHDSParticipantCredential"]:
        vc_id = hashlib.md5(f"{pdid}-{vc_type}".encode()).hexdigest()[:12]
        emit(f"""
            MERGE (vc:VerifiableCredential {{credentialId: 'vc-{vc_id}'}})
            SET vc.credentialType = '{vc_type}',
                vc.subjectDid = '{pdid}',
                vc.issuerDid = 'did:web:issuerservice%3A10016:issuer',
                vc.status = 'active',
                vc.format = 'jwt_vc',
                vc.issuedAt = '2026-01-15T00:00:00Z',
                vc.expiresAt = '2027-01-15T00:00:00Z'
            WITH vc
            MATCH (part:Participant {{participantId: '{pdid}'}})
            MERGE (vc)-[:ISSUED_TO]->(part)
        """)
        node_count += 1

# ── PUBLISHED_BY + GOVERNS (must run AFTER participants are created) ────────
emit("// ═══ PUBLISHED_BY + GOVERNS for extra datasets ═══")
for ds_id, _, _, _, _, _, _ in EXTRA_DATASETS:
    holder = _DS_HOLDER_MAP[ds_id]
    hdab = _DS_HDAB_MAP[ds_id]
    emit(f"""
        MATCH (d:HealthDataset {{datasetId: '{ds_id}'}})
        MATCH (prov:Participant {{participantId: '{holder}'}})
        MERGE (d)-[:PUBLISHED_BY]->(prov)
    """)
    emit(f"""
        MATCH (d:HealthDataset {{datasetId: '{ds_id}'}})
        MATCH (auth:Participant {{participantId: '{hdab}'}})
        MERGE (auth)-[:GOVERNS]->(d)
    """)

# Extra DataProducts for ALL new datasets
emit("// ═══ Extra DataProducts ═══")
for ds_id, title, _, theme, _, _, _ in EXTRA_DATASETS:
    prod_id = ds_id.replace("dataset:", "product-")
    safe_title = esc(title)
    emit(f"""
        MERGE (dp:DataProduct {{productId: '{prod_id}'}})
        SET dp.name = '{safe_title} Product',
            dp.status = 'published'
        WITH dp
        MATCH (d:HealthDataset {{datasetId: '{ds_id}'}})
        MERGE (dp)-[:DESCRIBED_BY]->(d)
    """)
    node_count += 1

# OFFERS / CONSUMES — provider OFFERS the product, consumer CONSUMES it
emit("// ═══ OFFERS / CONSUMES ═══")
for ds_id, _, _, _, _, _, _ in EXTRA_DATASETS:
    prod_id = ds_id.replace("dataset:", "product-")
    holder = _DS_HOLDER_MAP[ds_id]
    # Pick a consumer that is different from the holder
    consumer = random.choice([
        "did:web:pharmaco.de:research",
        "did:web:omegalab.se:research",
    ])
    emit(f"""
        MATCH (dp:DataProduct {{productId: '{prod_id}'}})
        MATCH (prov:Participant {{participantId: '{holder}'}})
        MERGE (prov)-[:OFFERS]->(dp)
    """)
    emit(f"""
        MATCH (dp:DataProduct {{productId: '{prod_id}'}})
        MATCH (cons:Participant {{participantId: '{consumer}'}})
        MERGE (cons)-[:CONSUMES]->(dp)
    """)

# Contract Negotiations + Data Transfers for ALL new datasets
emit("// ═══ Extra ContractNegotiations + DataTransfers ═══")
for idx, (ds_id, title, _, _, _, _, _) in enumerate(EXTRA_DATASETS):
    neg_id = f"neg-extra-{idx+1}"
    safe_title = esc(title)
    holder = _DS_HOLDER_MAP[ds_id]
    consumer = random.choice([
        "did:web:pharmaco.de:research",
        "did:web:omegalab.se:research",
    ])
    status = random.choice(["FINALIZED", "AGREED", "REQUESTED"])
    emit(f"""
        MERGE (cn:ContractNegotiation {{negotiationId: '{neg_id}'}})
        SET cn.name = 'Negotiation: {safe_title}',
            cn.status = '{status}',
            cn.startDate = '2026-{random.randint(1,3):02d}-{random.randint(1,28):02d}'
    """)
    node_count += 1

    # FOR_ASSET → HealthDataset (not intermediate Contract)
    emit(f"""
        MATCH (cn:ContractNegotiation {{negotiationId: '{neg_id}'}})
        MATCH (d:HealthDataset {{datasetId: '{ds_id}'}})
        MERGE (cn)-[:FOR_ASSET]->(d)
    """)

    # INITIATED_BY → consumer who requested the data
    emit(f"""
        MATCH (cn:ContractNegotiation {{negotiationId: '{neg_id}'}})
        MATCH (cons:Participant {{participantId: '{consumer}'}})
        MERGE (cn)-[:INITIATED_BY]->(cons)
    """)

    # NEGOTIATED_BY → provider who owns the data
    emit(f"""
        MATCH (cn:ContractNegotiation {{negotiationId: '{neg_id}'}})
        MATCH (prov:Participant {{participantId: '{holder}'}})
        MERGE (cn)-[:NEGOTIATED_BY]->(prov)
    """)

    # Data transfer
    xfer_id = f"xfer-extra-{idx+1}"
    xfer_status = random.choice(["COMPLETED", "STARTED", "REQUESTED"])
    emit(f"""
        MERGE (dt:DataTransfer {{transferId: '{xfer_id}'}})
        SET dt.name = 'Transfer: {safe_title}',
            dt.status = '{xfer_status}',
            dt.transferDate = '2026-{random.randint(1,3):02d}-{random.randint(1,28):02d}'
        WITH dt
        MATCH (d:HealthDataset {{datasetId: '{ds_id}'}})
        MERGE (dt)-[:TRANSFERS]->(d)
    """)
    node_count += 1

    # FROM_PROVIDER → data holder who provides the data
    emit(f"""
        MATCH (dt:DataTransfer {{transferId: '{xfer_id}'}})
        MATCH (prov:Participant {{participantId: '{holder}'}})
        MERGE (dt)-[:FROM_PROVIDER]->(prov)
    """)

    # TO_CONSUMER → research org that receives the data
    emit(f"""
        MATCH (dt:DataTransfer {{transferId: '{xfer_id}'}})
        MATCH (cons:Participant {{participantId: '{consumer}'}})
        MERGE (dt)-[:TO_CONSUMER]->(cons)
    """)


# ── CONFORMS_TO for new datasets ────────────────────────────────────────────
emit("// ═══ CONFORMS_TO links for extra datasets ═══")
for ds_id, _, _, theme, _, _, _ in EXTRA_DATASETS:
    profiles_for_theme = ["Patient (EU core)"]
    if "Oncology" in theme or "Cancer" in theme:
        profiles_for_theme.extend(["Condition (EU core)", "Procedure (EU core)"])
    elif "Disease" in theme or "Diabetes" in theme or "Cardiac" in theme:
        profiles_for_theme.extend(["Condition (EU core)", "Observation (EU core)"])
    elif "Mental" in theme or "Psychiatry" in theme:
        profiles_for_theme.append("Condition (EU core)")
    else:
        profiles_for_theme.append("Observation (EU core)")

    for pf in profiles_for_theme:
        emit(f"""
            MATCH (d:HealthDataset {{datasetId: '{ds_id}'}})
            MATCH (p:EEHRxFProfile {{name: '{pf}'}})
            MERGE (d)-[:CONFORMS_TO]->(p)
        """)

# ── HAS_THEME for new datasets ─────────────────────────────────────────────
emit("// ═══ HAS_THEME links ═══")
THEME_MAP = {
    "Cardiology": "Hospital Discharge Reports",
    "Oncology": "Rare Disease Registration",
    "Geriatrics": "Hospital Discharge Reports",
    "Rare Diseases": "Rare Disease Registration",
    "Psychiatry": "Patient Summaries",
    "Infectious Disease": "Laboratory Results",
    "Maternal Health": "Patient Summaries",
    "Ophthalmology": "Medical Images / Reports",
    "Paediatrics": "Patient Summaries",
    "Neurology": "Hospital Discharge Reports",
    "Transplant Medicine": "Hospital Discharge Reports",
    "Pharmacovigilance": "Patient Summaries",
    "Genomics": "Laboratory Results",
    "Occupational Health": "Laboratory Results",
    "Dentistry": "Patient Summaries",
}
for ds_id, _, _, theme, _, _, _ in EXTRA_DATASETS:
    cat = THEME_MAP.get(theme)
    if cat:
        emit(f"""
            MATCH (d:HealthDataset {{datasetId: '{ds_id}'}})
            MATCH (c:EEHRxFCategory {{name: '{cat}'}})
            MERGE (d)-[:HAS_THEME]->(c)
        """)


# ── Where the records came from and when (#1581, ADR-140) ───────────────────

emit("""
    // Where these records came from and when (#1581, ADR-140).
    MATCH (p:Patient) WHERE p.id STARTS WITH 'patient-'
    OPTIONAL MATCH (p)-->(n:Encounter|Condition|Observation|MedicationRequest|MedicationStatement|Procedure|DiagnosticReport|Immunization)
    WITH collect(DISTINCT p) + collect(DISTINCT n) AS records
    UNWIND records AS r
    SET r.sourceSystem = coalesce(r.sourceSystem, 'demo-generator'),
        r.importedAt = coalesce(r.importedAt, datetime()),
        r.lastImportedAt = datetime()
""")


# ── Print everything ────────────────────────────────────────────────────────

print("\n".join(lines))

import sys
print(f"\n// Estimated new nodes generated: ~{node_count}", file=sys.stderr)
