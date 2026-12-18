// Copyright (c) 2026 Sopra Steria SE and others
//
// This program and the accompanying materials are made available under the
// terms of the Apache License, Version 2.0 which is available at
// https://www.apache.org/licenses/LICENSE-2.0.
//
// SPDX-License-Identifier: Apache-2.0

// ==============================================================================
// Dataset descriptions in more than one language (#782, phase 1)
//
// English stays the source: title, description and hdcatapKeywords. A
// translation is a property with the language as suffix (titleDe,
// descriptionDe, hdcatapKeywordsDe; Fr, Nl, Es likewise). The proxy's
// serialiser (services/neo4j-proxy/src/healthdcat-ap.ts) writes each as a
// value tagged with its language, which is what DCAT-AP asks for and what the
// central catalogue reads; /api/catalog hands them to the catalogue page,
// which shows the language the visitor chose and falls back to English.
//
// Every dataset gets German and Spanish, the languages of the hub's two
// national access bodies besides France (MedReg DE, MedReg ES). French and
// Dutch are given where the dataset comes from a country that speaks them:
// the Belgian registry in both, the French ones in French, the Dutch ones in
// Dutch. Legal terms follow ui/src/lib/i18n/ehds-terminology.json; French
// and Spanish abbreviate the Regulation EEDS, German and Dutch EHDS.
//
// Runs after register-healthdcat-ap-r8.cypher, which sets the English
// keywords the German ones are made from. SET, not coalesce: this file is the
// source of the translations, and a corrected one should reach the graph.
// A dataset that is not in the graph (the federated ones before the enricher
// ran) is skipped by the MATCH. Idempotent.
// ==============================================================================

// ── 1. Titles and descriptions ──
UNWIND [
  {id: 'dataset:antimicrobial-resist-eu-2025',
   de: ['EU-Antibiotikaresistenz 2025', 'EU-weite Surveillance-Daten zu antimikrobiellen Resistenzen, Export in FHIR.'],
   es: ['Resistencia a los antimicrobianos en la UE 2025', 'Datos de vigilancia de la resistencia a los antimicrobianos en toda la UE, exportación en FHIR.']},
  {id: 'dataset:cardiac-outcomes-eu-2025',
   de: ['EU-Register kardialer Behandlungsergebnisse 2025', 'Föderiertes Register kardialer Ereignisse, EHDS-Pilot.'],
   es: ['Registro europeo de resultados cardíacos 2025', 'Registro federado de episodios cardíacos, piloto del EEDS.']},
  {id: 'dataset:covid-long-haulers-be',
   de: ['Belgisches Long-COVID-Register', 'Erfassung von Post-COVID-Symptomen, 18 Monate Nachbeobachtung, FHIR R4.'],
   fr: ['Registre belge du COVID long', 'Suivi des symptômes post-COVID, 18 mois de suivi, FHIR R4.'],
   nl: ['Belgisch register voor long covid', 'Opvolging van post-covidklachten, 18 maanden follow-up, FHIR R4.'],
   es: ['Registro belga de COVID persistente', 'Seguimiento de síntomas tras la COVID-19, 18 meses de seguimiento, FHIR R4.']},
  {id: 'dataset:dental-health-eu-2025',
   de: ['Europäische Studie zur Mundgesundheit 2025', 'Zahnärztliche Untersuchungsdaten aus 20 europäischen Ländern.'],
   es: ['Encuesta europea de salud bucodental 2025', 'Datos de exploraciones de salud bucodental de 20 países europeos.']},
  {id: 'dataset:diabetes-retinopathy-uk',
   de: ['Britisches Screening auf diabetische Retinopathie', 'Netzhautbilder und FHIR-Observations aus dem nationalen Screening.'],
   es: ['Cribado de retinopatía diabética del Reino Unido', 'Imágenes de retina y observaciones FHIR del cribado nacional.']},
  {id: 'dataset:genomics-reference-cohort',
   de: ['Genomische Referenzkohorte', 'Genomische Varianten und Phänotypen, europäische Referenzkohorte.'],
   es: ['Cohorte genómica de referencia', 'Variantes genómicas y fenotipos, cohorte europea de referencia.']},
  {id: 'dataset:geriatric-falls-de-2024',
   de: ['Studie zur Sturzprävention in der Geriatrie DE', 'Multizentrischer Datensatz zur Bewertung des Sturzrisikos in FHIR R4.'],
   es: ['Estudio de prevención de caídas en geriatría DE', 'Conjunto de datos multicéntrico de evaluación del riesgo de caídas en FHIR R4.']},
  {id: 'dataset:lung-cancer-screening-nl',
   de: ['NL-Kohorte Lungenkrebs-Screening', 'Screening-Kohorte mit Niedrigdosis-CT und Nachbeobachtung, FHIR R4.'],
   nl: ['Nederlands cohort longkankerscreening', 'Screeningcohort met lagedosis-CT en follow-up, FHIR R4.'],
   es: ['Cohorte neerlandesa de cribado de cáncer de pulmón', 'Cohorte de cribado con TC de baja dosis con seguimiento, FHIR R4.']},
  {id: 'dataset:maternal-health-africa',
   de: ['Afrikanischer Datensatz Müttergesundheit', 'Behandlungsergebnisse von Müttern und Neugeborenen aus 12 afrikanischen Ländern.'],
   es: ['Conjunto de datos africano de salud materna', 'Resultados maternos y neonatales de 12 países africanos.']},
  {id: 'dataset:mental-health-eu-pilot',
   de: ['EU-Pilot zur Sekundärnutzung, psychische Gesundheit', 'Kohorte zur psychischen Gesundheit nach EHDS Art. 53 aus 5 Mitgliedstaaten.'],
   es: ['Piloto europeo de uso secundario en salud mental', 'Cohorte de salud mental según el art. 53 del EEDS en 5 Estados miembros.']},
  {id: 'dataset:occupational-health-eu',
   de: ['EU-Register Arbeitsmedizin', 'Daten zu Expositionen am Arbeitsplatz und ihren gesundheitlichen Folgen, FHIR und OMOP.'],
   es: ['Registro europeo de salud laboral', 'Datos de exposición en el lugar de trabajo y sus efectos en la salud, FHIR y OMOP.']},
  {id: 'dataset:omop-cdm-v54-analytics',
   de: ['Analysedatenbank OMOP CDM v5.4', 'Analysedatenbank nach OMOP CDM v5.4 mit standardisierten klinischen Daten aus FHIR R4.'],
   es: ['Almacén analítico OMOP CDM v5.4', 'Almacén analítico según OMOP CDM v5.4 con datos clínicos normalizados a partir de FHIR R4.']},
  {id: 'dataset:organ-transplant-eu',
   de: ['Europäischer Datensatz zur Organzuteilung', 'Daten zu Behandlungsergebnissen nach Transplantation aus 8 Ländern.'],
   es: ['Conjunto de datos europeo de asignación de órganos', 'Datos de resultados tras el trasplante de 8 países.']},
  {id: 'dataset:paediatric-asthma-scand',
   de: ['Skandinavische Kohorte Asthma bei Kindern', 'Geburtskohortenstudie zu Asthma im Kindesalter in DK, SE und NO.'],
   es: ['Cohorte escandinava de asma infantil', 'Estudio de cohorte de nacimiento sobre el asma infantil en DK, SE y NO.']},
  {id: 'dataset:pharmacovigilance-eu',
   de: ['EU-Signaldaten Pharmakovigilanz', 'Signaldaten zu Nebenwirkungen von Arzneimitteln aus Einzelfallberichten.'],
   es: ['Datos de señales de farmacovigilancia de la UE', 'Datos de señales de reacciones adversas a medicamentos a partir de notificaciones de casos.']},
  {id: 'dataset:prostate-cancer-registry',
   de: ['Multizentrisches Prostatakrebsregister', 'Föderiertes Register zu Behandlungsergebnissen bei Prostatakrebs mit TNM-Stadien und Gleason-Scores in FHIR R4.'],
   es: ['Registro multicéntrico de cáncer de próstata', 'Registro federado de resultados del cáncer de próstata con estadificación TNM y puntuaciones de Gleason en FHIR R4.']},
  {id: 'dataset:rare-disease-compendium-2026',
   de: ['EU-Kompendium seltene Erkrankungen', 'Phänotypdaten seltener Erkrankungen aus europäischen Referenzzentren.'],
   es: ['Compendio europeo de enfermedades raras', 'Datos fenotípicos de enfermedades raras de centros europeos de referencia.']},
  {id: 'dataset:stroke-rehab-fr-2025',
   de: ['Französische Ergebnisse der Schlaganfall-Rehabilitation', 'Verläufe der motorischen Erholung nach einem Schlaganfall, FHIR und ICF.'],
   fr: ['Résultats de la rééducation après AVC en France', 'Trajectoires de récupération motrice après un AVC, FHIR et CIF.'],
   es: ['Resultados de la rehabilitación tras un ictus en Francia', 'Trayectorias de recuperación motora tras un ictus, FHIR y CIF.']},
  // English has no description for these two; the title stands in, in
  // every language (the serialiser does the same).
  {id: 'dataset:synthea-fhir-r4-mvd',
   de: ['Synthetische FHIR-R4-Patientenkohorte (Synthea)', null],
   es: ['Cohorte sintética de pacientes FHIR R4 (Synthea)', null]},
  {id: 'urn:uuid:riverside:dataset:diab-001',
   de: ['Synthetischer Patientenverlauf Typ-2-Diabetes', null],
   es: ['Trayectoria sintética de pacientes con diabetes tipo 2', null]},
  // The federated datasets, which the catalogue enricher writes from the
  // participants' DSP catalogues (ui/src/app/api/mock-dsp).
  {id: 'dataset:alpha:t2dm-registry-2026',
   de: ['Typ-2-Diabetes-Register Berlin 2026', 'Längsschnittregister mit 2.400 Patientinnen und Patienten mit Typ-2-Diabetes: HbA1c, BMI, Behandlungsarm und 5 Jahre Nachbeobachtung. Auf OMOP abgebildet.'],
   es: ['Registro de diabetes tipo 2 Berlín 2026', 'Registro longitudinal de 2.400 pacientes con diabetes tipo 2: HbA1c, IMC, brazo de tratamiento y 5 años de seguimiento. Mapeado a OMOP.']},
  {id: 'dataset:alpha:cv-icu-2025',
   de: ['Kardiovaskuläre Intensivverläufe AlphaKlinik 2025', 'De-identifizierte Intensivaufnahmen mit kardiovaskulärer Hauptdiagnose, 30-Tage-Mortalität und Verweildauer.'],
   es: ['Resultados cardiovasculares en UCI AlphaKlinik 2025', 'Ingresos en UCI desidentificados con diagnóstico cardiovascular principal, mortalidad a 30 días y duración de la estancia.']},
  {id: 'dataset:lmc:t2dm-crossborder-2026',
   de: ['Grenzüberschreitende T2DM-Kohorte Limburg 2026', 'Patientinnen und Patienten mit Typ-2-Diabetes, versorgt in der Grenzregion NL/DE/BE, mit Unterlagen zur gemeinsamen Versorgung.'],
   nl: ['Grensoverschrijdend T2DM-cohort Limburg 2026', 'Patiënten met diabetes type 2, behandeld in de grensregio NL/DE/BE, met gegevens over gedeelde zorg.'],
   es: ['Cohorte transfronteriza de DM2 Limburg 2026', 'Pacientes con diabetes tipo 2 atendidos en la región fronteriza NL/DE/BE, con registros de atención compartida.']},
  {id: 'dataset:pharmaco:oncology-phase2-2025',
   de: ['Onkologische Phase-II-Studie, Immuntherapie-Kohorte', 'Daten einer klinischen Phase-II-Studie zu einem PD-L1-Inhibitor, 180 Teilnehmende, 18 Monate Nachbeobachtung, Endpunkte nach RECIST 1.1.'],
   es: ['Ensayo oncológico de fase II, cohorte de inmunoterapia', 'Datos de un ensayo clínico de fase II con un inhibidor de PD-L1, 180 participantes, 18 meses de seguimiento, criterios de valoración RECIST 1.1.']},
  {id: 'dataset:irs:rare-diseases-fr-2026',
   de: ['Auszug aus dem französischen nationalen Register seltener Erkrankungen', 'Pseudonymisierte Kohorte von 4.200 Patientinnen und Patienten mit seltenen Erkrankungen, mit ICD-10- und Orphanet-Codes und Behandlungsverläufen.'],
   fr: ['Extrait du registre national français des maladies rares', 'Cohorte pseudonymisée de 4 200 patients atteints de maladies rares, avec codes CIM-10 et Orphanet et parcours de soins longitudinaux.'],
   es: ['Extracto del registro nacional francés de enfermedades raras', 'Cohorte seudonimizada de 4.200 pacientes con enfermedades raras, con códigos CIE-10 y Orphanet y trayectorias asistenciales.']}
] AS row
MATCH (d:HealthDataset {datasetId: row.id})
SET d.titleDe = row.de[0],
    d.descriptionDe = row.de[1],
    d.titleFr = row.fr[0],
    d.descriptionFr = row.fr[1],
    d.titleNl = row.nl[0],
    d.descriptionNl = row.nl[1],
    d.titleEs = row.es[0],
    d.descriptionEs = row.es[1];

// ── 2. Keywords ──
// Made from the English ones (register-healthdcat-ap-r8.cypher section 1).
// A keyword with no entry here is left out of that language rather than
// tagged with a language it is not in.
WITH {
  `Infectious Disease`: 'Infektionskrankheiten', Cardiology: 'Kardiologie',
  Dentistry: 'Zahnmedizin', Ophthalmology: 'Augenheilkunde', Genomics: 'Genomik',
  Geriatrics: 'Geriatrie', Oncology: 'Onkologie', `Maternal Health`: 'Müttergesundheit',
  Psychiatry: 'Psychiatrie', `Occupational Health`: 'Arbeitsmedizin',
  `Clinical Research`: 'Klinische Forschung', `Transplant Medicine`: 'Transplantationsmedizin',
  Paediatrics: 'Pädiatrie', Pharmacovigilance: 'Pharmakovigilanz',
  `Rare Diseases`: 'Seltene Erkrankungen', Neurology: 'Neurologie',
  SurveillanceData: 'Surveillance-Daten', RegistryData: 'Registerdaten',
  CohortStudy: 'Kohortenstudie', SurveyData: 'Befragungsdaten', ImagingData: 'Bilddaten',
  GenomicData: 'Genomdaten', ObservationalStudy: 'Beobachtungsstudie',
  ClinicalTrial: 'Klinische Studie', ResourceData: 'Ressourcendaten',
  SecondaryUse: 'Sekundärnutzung', AnalyticsData: 'Analysedaten',
  OutcomeStudy: 'Ergebnisstudie', SafetyData: 'Sicherheitsdaten',
  `synthetic data`: 'synthetische Daten', `EHDS secondary use`: 'EHDS-Sekundärnutzung'
} AS de, {
  `Infectious Disease`: 'Maladies infectieuses', Neurology: 'Neurologie',
  `Rare Diseases`: 'Maladies rares', CohortStudy: 'Étude de cohorte',
  OutcomeStudy: 'Étude de résultats', RegistryData: 'Données de registre',
  // The French and Spanish versions abbreviate the Regulation EEDS.
  `synthetic data`: 'données synthétiques', `EHDS secondary use`: 'utilisation secondaire EEDS'
} AS fr, {
  `Infectious Disease`: 'Infectieziekten', Oncology: 'Oncologie',
  CohortStudy: 'Cohortonderzoek', ClinicalTrial: 'Klinische studie',
  RegistryData: 'Registergegevens',
  `synthetic data`: 'synthetische gegevens', `EHDS secondary use`: 'secundair gebruik EHDS'
} AS nl, {
  `Infectious Disease`: 'Enfermedades infecciosas', Cardiology: 'Cardiología',
  Dentistry: 'Odontología', Ophthalmology: 'Oftalmología', Genomics: 'Genómica',
  Geriatrics: 'Geriatría', Oncology: 'Oncología', `Maternal Health`: 'Salud materna',
  Psychiatry: 'Psiquiatría', `Occupational Health`: 'Salud laboral',
  `Clinical Research`: 'Investigación clínica', `Transplant Medicine`: 'Medicina de trasplantes',
  Paediatrics: 'Pediatría', Pharmacovigilance: 'Farmacovigilancia',
  `Rare Diseases`: 'Enfermedades raras', Neurology: 'Neurología',
  SurveillanceData: 'Datos de vigilancia', RegistryData: 'Datos de registro',
  CohortStudy: 'Estudio de cohortes', SurveyData: 'Datos de encuesta', ImagingData: 'Datos de imagen',
  GenomicData: 'Datos genómicos', ObservationalStudy: 'Estudio observacional',
  ClinicalTrial: 'Ensayo clínico', ResourceData: 'Datos de recursos',
  SecondaryUse: 'Uso secundario', AnalyticsData: 'Datos analíticos',
  OutcomeStudy: 'Estudio de resultados', SafetyData: 'Datos de seguridad',
  `synthetic data`: 'datos sintéticos', `EHDS secondary use`: 'uso secundario EEDS'
} AS es
MATCH (d:HealthDataset)
WHERE d.titleDe IS NOT NULL
WITH d, de, fr, nl, es, coalesce(d.hdcatapKeywords, []) AS en
SET d.hdcatapKeywordsDe = [k IN en WHERE de[k] IS NOT NULL | de[k]],
    d.hdcatapKeywordsFr = CASE WHEN d.titleFr IS NULL THEN null
                               ELSE [k IN en WHERE fr[k] IS NOT NULL | fr[k]] END,
    d.hdcatapKeywordsNl = CASE WHEN d.titleNl IS NULL THEN null
                               ELSE [k IN en WHERE nl[k] IS NOT NULL | nl[k]] END,
    d.hdcatapKeywordsEs = CASE WHEN d.titleEs IS NULL THEN null
                               ELSE [k IN en WHERE es[k] IS NOT NULL | es[k]] END;
