/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ENCOUNTER_DIAGNOSIS,
  allergyResource,
  conditionResource,
  medicationRequestResource,
  procedureResource,
  section,
  type AllergyRow,
  type ConditionRow,
  type MedicationRow,
  type ProcedureRow,
} from "./patient-summary";
import { labResultResource, resultLine, type LabResultRow } from "./lab-report";
import {
  HUB_ORGANIZATION_NAME,
  LOINC,
  SNOMED,
  codeable,
  datePart,
  documentUuid,
  entry,
  fhirDateTime,
  graphIdentifier,
  organizationResource,
  patientResource,
  ref,
  type DocumentBundle,
  type DocumentPatient,
  type FhirResource,
  type IdentityView,
} from "./shared";

/**
 * A hospital stay as an HL7 Europe Hospital Discharge Report 1.0.0 document
 * (#1386, EHDS Art. 14(1)(f)): Composition, Patient, the inpatient Encounter,
 * the diagnoses recorded, the procedures performed and the laboratory results
 * taken during it, the medication prescribed on discharge, the patient's
 * allergies, and the hospital.
 *
 * Built from the graph like the Patient Summary (#1171), so it is the same
 * whether the stay came from a FHIR bundle or from an openEHR record. The
 * hospital course is free text a clinician wrote. The graph does not keep it
 * (ADR-138), and its section says so.
 */

export const HDR_PROFILES = {
  bundle: "http://hl7.eu/fhir/hdr/StructureDefinition/bundle-eu-hdr",
  composition: "http://hl7.eu/fhir/hdr/StructureDefinition/composition-eu-hdr",
  encounter: "http://hl7.eu/fhir/hdr/StructureDefinition/encounter-eu-hdr",
  patient: "http://hl7.eu/fhir/base/StructureDefinition/patient-eu-core",
  condition: "http://hl7.eu/fhir/base/StructureDefinition/condition-eu-core",
  procedure: "http://hl7.eu/fhir/base/StructureDefinition/procedure-eu-core",
  medicationRequest:
    "http://hl7.eu/fhir/base/StructureDefinition/medicationRequest-eu-core",
  allergy:
    "http://hl7.eu/fhir/base/StructureDefinition/allergyIntolerance-eu-core",
  result:
    "http://hl7.eu/fhir/base/StructureDefinition/medicalTestResult-eu-core",
  organization:
    "http://hl7.eu/fhir/base/StructureDefinition/organization-eu-core",
} as const;

/** The identifier system of a discharge report in the hub. */
const DISCHARGE_REPORT_SYSTEM =
  "https://ehds.mabu.red/fhir/sid/discharge-report";
const LANGUAGE = "en";
const V3_ACT_CODE = "http://terminology.hl7.org/CodeSystem/v3-ActCode";

/** What makes a prescription discharge medication (ADR-139). */
const DISCHARGE_CATEGORY = {
  system: "http://terminology.hl7.org/CodeSystem/medicationrequest-category",
  code: "discharge",
  display: "Discharge",
};

/** The inpatient classes, in the seeds' words and FHIR's codes (v3-ActCode). */
const INPATIENT: Record<string, [code: string, display: string]> = {
  IMP: ["IMP", "inpatient encounter"],
  INPATIENT: ["IMP", "inpatient encounter"],
  ACUTE: ["ACUTE", "inpatient acute"],
  NONAC: ["NONAC", "inpatient non-acute"],
};
/** What `loadHospitalStays` asks the graph for. */
export const INPATIENT_CLASSES = Object.keys(INPATIENT);

/** One finished inpatient stay, with what was recorded and done during it. */
export interface HospitalStay {
  /** The Encounter node's `resourceId` */
  id: string;
  class: string;
  type: string | null;
  start: string | null;
  /** The day of discharge: a stay without one has no discharge report. */
  end: string;
  reasonCode: string | null;
  reasonSystem: string | null;
  reason: string | null;
  admitSource: string | null;
  admitSourceSystem: string | null;
  admitSourceDisplay: string | null;
  dischargeDisposition: string | null;
  dischargeDispositionSystem: string | null;
  dischargeDispositionDisplay: string | null;
  hospital: string | null;
  conditions: ConditionRow[];
  procedures: ProcedureRow[];
  /** Laboratory results taken during the stay, all of them: which one is
   *  significant is a clinician's judgement the hub does not make. */
  results: LabResultRow[];
  /** Prescriptions the source marks as discharge medication (ADR-139), and no
   *  other: an order on the ward is not what the patient goes home with. */
  medications: MedicationRow[];
  /** The patient's, not the stay's: known when the document is written. */
  allergies: AllergyRow[];
}

const concept = (
  code: string | null,
  system: string | null,
  display: string | null,
) => (code || display ? codeable(code, system, display ?? "") : null);

const withProfile = (resource: FhirResource, profile: string) => ({
  ...resource,
  meta: { profile: [profile] },
});

export function buildDischargeReportDocument(
  patient: DocumentPatient,
  stay: HospitalStay,
  options: { timestamp: string; identity: IdentityView },
): DocumentBundle {
  const key = `discharge-report|${patient.id}|${stay.id}`;
  const uuid = (part: string) => documentUuid(`${key}|${part}`);
  const patientEntry = patientResource(
    uuid("patient"),
    patient,
    options.identity,
    HDR_PROFILES.patient,
  );
  const subject = ref(patientEntry);
  const hub = organizationResource(
    uuid("author"),
    HUB_ORGANIZATION_NAME,
    HDR_PROFILES.organization,
  );
  const hospital = stay.hospital
    ? organizationResource(
        uuid("hospital"),
        stay.hospital,
        HDR_PROFILES.organization,
      )
    : null;
  const encounterId = uuid("encounter");
  const encounterRef = { reference: `urn:uuid:${encounterId}` };

  const conditions = stay.conditions.map((c) => ({
    ...withProfile(
      conditionResource(
        c,
        uuid(`condition|${c.id}`),
        subject,
        ENCOUNTER_DIAGNOSIS,
      ),
      HDR_PROFILES.condition,
    ),
    encounter: encounterRef,
  }));
  const procedures = stay.procedures.map((p) => ({
    ...withProfile(
      procedureResource(p, uuid(`procedure|${p.id}`), subject),
      HDR_PROFILES.procedure,
    ),
    encounter: encounterRef,
  }));

  const medications = stay.medications.map((m) => ({
    ...withProfile(
      medicationRequestResource(m, uuid(`medication|${m.id}`), subject),
      HDR_PROFILES.medicationRequest,
    ),
    category: [{ coding: [DISCHARGE_CATEGORY] }],
    encounter: encounterRef,
  }));
  const results = stay.results.map((r) => ({
    ...withProfile(
      labResultResource(r, uuid(`observation|${r.id}`), subject, {
        issued: options.timestamp,
        performer: { display: r.performer ?? "Laboratory not named" },
      }),
      HDR_PROFILES.result,
    ),
    encounter: encounterRef,
  }));
  const allergies = stay.allergies.map((a) =>
    withProfile(
      allergyResource(a, uuid(`allergy|${a.id}`), subject),
      HDR_PROFILES.allergy,
    ),
  );

  const [classCode, classDisplay] =
    INPATIENT[stay.class.toUpperCase()] ?? INPATIENT.IMP;
  const reason = concept(
    stay.reasonCode,
    stay.reasonSystem ?? SNOMED,
    stay.reason,
  );
  const admitSource = concept(
    stay.admitSource,
    stay.admitSourceSystem,
    stay.admitSourceDisplay,
  );
  const dischargeDisposition = concept(
    stay.dischargeDisposition,
    stay.dischargeDispositionSystem,
    stay.dischargeDispositionDisplay,
  );
  const encounter: FhirResource = {
    resourceType: "Encounter",
    id: encounterId,
    meta: { profile: [HDR_PROFILES.encounter] },
    identifier: [graphIdentifier(stay.id)],
    status: "finished",
    class: { system: V3_ACT_CODE, code: classCode, display: classDisplay },
    ...(stay.type ? { type: [{ text: stay.type }] } : {}),
    subject,
    period: {
      ...(stay.start ? { start: fhirDateTime(stay.start) } : {}),
      end: fhirDateTime(stay.end),
    },
    ...(reason ? { reasonCode: [reason] } : {}),
    ...(conditions.length
      ? {
          diagnosis: conditions.map((c) => ({
            condition: ref(c),
            use: {
              coding: [
                {
                  system:
                    "http://terminology.hl7.org/CodeSystem/diagnosis-role",
                  code: "DD",
                  display: "Discharge diagnosis",
                },
              ],
            },
          })),
        }
      : {}),
    ...(admitSource || dischargeDisposition
      ? {
          hospitalization: {
            ...(admitSource ? { admitSource } : {}),
            ...(dischargeDisposition ? { dischargeDisposition } : {}),
          },
        }
      : {}),
    ...(hospital ? { serviceProvider: ref(hospital, stay.hospital!) } : {}),
  };

  const on = (d: string | null) => (datePart(d) ? `, ${datePart(d)}` : "");
  const composition: FhirResource = {
    resourceType: "Composition",
    id: uuid("composition"),
    meta: { profile: [HDR_PROFILES.composition] },
    language: LANGUAGE,
    identifier: { system: DISCHARGE_REPORT_SYSTEM, value: stay.id },
    status: "final",
    type: {
      coding: [
        {
          system: LOINC,
          code: "34105-7",
          display: "Hospital Discharge summary",
        },
      ],
    },
    subject,
    encounter: encounterRef,
    date: options.timestamp,
    author: [ref(hub, HUB_ORGANIZATION_NAME)],
    title: "Hospital discharge report",
    custodian: ref(hub, HUB_ORGANIZATION_NAME),
    section: [
      section({
        title: "Hospital discharge diagnoses",
        code: "11535-2",
        display: "Hospital discharge Dx Narrative",
        resources: conditions,
        lines: stay.conditions.map((c) => `${c.display}${on(c.onset)}`),
        empty:
          "This record links no diagnosis to the stay; that is not a statement that there was none.",
      }),
      section({
        title: "Significant procedures",
        code: "10185-7",
        display: "Hospital discharge procedures Narrative",
        resources: procedures,
        lines: stay.procedures.map((p) => `${p.display}${on(p.performed)}`),
        empty:
          "This record links no procedure to the stay; that is not a statement that there was none.",
      }),
      section({
        title: "Laboratory results",
        code: "30954-2",
        display: "Relevant diagnostic tests/laboratory data note",
        resources: results,
        lines: stay.results.map((r) => `${resultLine(r)}${on(r.effective)}`),
        empty:
          "This record links no laboratory result to the stay; that is not a statement that there was none.",
      }),
      section({
        title: "Discharge medication",
        code: "75311-1",
        display: "Discharge medications Narrative",
        resources: medications,
        lines: stay.medications.map((m) => `${m.display}${on(m.date)}`),
        empty:
          "This record marks no prescription as discharge medication; that is not a statement that there was none.",
      }),
      section({
        title: "Allergies and intolerances",
        code: "48765-2",
        display: "Allergies and adverse reactions Document",
        resources: allergies,
        lines: stay.allergies.map((a) => a.display),
        empty:
          "This record holds no information on allergies or intolerances; that is not a statement that there are none.",
      }),
      section({
        title: "Hospital course",
        code: "8648-8",
        display: "Hospital course Narrative",
        resources: [],
        lines: [],
        empty:
          "The hub does not keep the clinician's text about the stay; the hospital's own report has it.",
      }),
    ],
  };

  const resources: FhirResource[] = [
    composition,
    patientEntry,
    encounter,
    hub,
    ...(hospital ? [hospital] : []),
    ...conditions,
    ...procedures,
    ...results,
    ...medications,
    ...allergies,
  ];
  return {
    resourceType: "Bundle",
    meta: { profile: [HDR_PROFILES.bundle] },
    language: LANGUAGE,
    identifier: {
      system: "urn:ietf:rfc:3986",
      value: `urn:uuid:${documentUuid(`${key}|${options.timestamp}`)}`,
    },
    type: "document",
    timestamp: options.timestamp,
    entry: resources.map(entry),
  };
}
