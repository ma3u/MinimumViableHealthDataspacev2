/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// @vitest-environment node
/**
 * FHIR documents from the graph (#1171): the Patient Summary (HL7 Europe
 * Patient Summary 1.0.0-ballot) and the laboratory report (HL7 Europe
 * Laboratory Report 2.1.0) as `document` Bundles.
 *
 * Whether they conform is the HL7 validator's call (scripts/eehrxf/validate.py
 * over scripts/eehrxf/samples/documents/). This test keeps those samples
 * equal to what the builders produce, so the validated files are the ones
 * the routes serve, and checks the document shape every one of them must
 * have: Composition first, every reference resolvable inside the Bundle.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "fs";
import path from "path";
import {
  buildSample,
  sampleText,
  type SampleSet,
} from "@/lib/fhir-documents/samples";
import {
  documentProblems,
  unreachableEntries,
} from "@/lib/fhir-documents/document-shape";
import { buildDischargeReportDocument } from "@/lib/fhir-documents/discharge-report";
import {
  buildLabReportDocument,
  groupLabReports,
  type LabObservationRow,
} from "@/lib/fhir-documents/lab-report";
import { buildPatientSummaryDocument } from "@/lib/fhir-documents/patient-summary";
import { fhirDateTime } from "@/lib/fhir-documents/shared";
import {
  documentUuid,
  type DocumentBundle,
  type FhirResource,
} from "@/lib/fhir-documents/shared";
import { medicationConcept } from "@/lib/fhir-medication";

const SAMPLES = path.resolve(
  __dirname,
  "../../../../scripts/eehrxf/samples/documents",
);
const set: SampleSet = JSON.parse(
  readFileSync(path.join(SAMPLES, "graph-rows.json"), "utf8"),
);

const resources = (b: DocumentBundle, type: string) =>
  b.entry.map((e) => e.resource).filter((r) => r.resourceType === type);
const composition = (b: DocumentBundle) =>
  b.entry[0].resource as FhirResource & {
    section: {
      code: { coding: { code: string }[] };
      entry?: unknown[];
      emptyReason?: unknown;
    }[];
  };
const sectionByCode = (b: DocumentBundle, code: string) =>
  composition(b).section.find((s) => s.code.coding[0].code === code);

const PATIENT = {
  id: "P9",
  name: "Erika Beispiel",
  gender: "female",
  birthDate: "1971-02-03",
};
const T = "2026-11-20T09:00:00Z";

function labRow(over: Partial<LabObservationRow> = {}): LabObservationRow {
  return {
    id: "obs-1",
    code: "4548-4",
    display: "HbA1c",
    value: 6.1,
    unit: "%",
    low: 4,
    high: 6,
    rangeText: "4.0 - 6.0 %",
    effective: "2026-03-01T08:30:00Z",
    status: "final",
    performer: "AlphaKlinik Berlin, Zentrallabor (fictional)",
    sourceKind: null,
    sourceLine: null,
    sourceRegion: null,
    reportNodeId: null,
    reportTitle: null,
    reportIssued: null,
    reportConclusion: null,
    sourceReport: null,
    ...over,
  };
}

describe("the validated samples are what the builders produce", () => {
  it("holds Patient Summaries and lab reports, a patient's own copy among them", () => {
    const kinds = set.samples.map((s) => s.kind);
    expect(kinds).toContain("patient-summary");
    expect(kinds).toContain("lab-report");
    expect(set.samples.some((s) => s.identity.kind === "pseudonymous")).toBe(
      true,
    );
  });

  it.each(set.samples.map((s) => [s.file, s] as const))(
    "%s is current",
    (file, sample) => {
      const committed = readFileSync(path.join(SAMPLES, file), "utf8");
      // A difference means: run ui/scripts/export-fhir-document-samples.ts,
      // then scripts/eehrxf/validate.py and build.py.
      expect(sampleText(buildSample(sample, set.timestamp))).toBe(committed);
    },
  );

  it("has no document file that no sample writes", () => {
    const files = readdirSync(SAMPLES).filter((f) => f !== "graph-rows.json");
    expect(files.sort()).toEqual(set.samples.map((s) => s.file).sort());
  });
});

describe("document shape", () => {
  it.each(set.samples.map((s) => [s.file, s] as const))(
    "%s: Composition first, every reference resolves, nothing unreachable",
    (_file, sample) => {
      const doc = buildSample(sample, set.timestamp);
      expect(documentProblems(doc)).toEqual([]);
      expect(unreachableEntries(doc)).toEqual([]);
      expect(doc.type).toBe("document");
      expect(doc.identifier.value).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
      expect(doc.timestamp).toBe(set.timestamp);
      expect(doc.entry[0].resource.resourceType).toBe("Composition");
      for (const e of doc.entry) {
        expect(e.fullUrl).toBe(`urn:uuid:${e.resource.id}`);
      }
    },
  );

  it("finds what a broken document gets wrong", () => {
    const doc = buildSample(set.samples[0], T);
    const broken = {
      ...doc,
      type: "collection",
      entry: [...doc.entry.slice(1), doc.entry[0]].filter(
        (e) => e.resource.resourceType !== "Organization",
      ),
    };
    const problems = documentProblems(broken);
    expect(problems).toContain("Bundle.type is collection, not document");
    expect(problems).toContain("the first entry is not a Composition");
    expect(problems.some((p) => p.includes("which is not in the Bundle"))).toBe(
      true,
    );
  });

  it("names the same document the same way and a new export differently", () => {
    expect(documentUuid("a")).toBe(documentUuid("a"));
    expect(documentUuid("a")).not.toBe(documentUuid("b"));
    expect(documentUuid("a")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    const sample = set.samples[0];
    const a = buildSample(sample, "2026-01-01T00:00:00Z");
    const b = buildSample(sample, "2026-01-02T00:00:00Z");
    expect(a.identifier.value).not.toBe(b.identifier.value);
    expect(a.entry.map((e) => e.fullUrl)).toEqual(
      b.entry.map((e) => e.fullUrl),
    );
  });
});

describe("Patient Summary", () => {
  const input = {
    conditions: [
      {
        id: "cond-1",
        code: "44054006",
        system: null,
        display: "Diabetes mellitus type 2",
        clinicalStatus: "active",
        onset: "2018-04-10",
      },
    ],
    medications: [
      {
        id: "ms-1",
        kind: "statement" as const,
        code: "A10BA02",
        system: "http://www.whocc.no/atc",
        display: "Metformin 500 mg",
        status: "active",
        date: "2018-04-10",
        dosage: "1-0-1",
        reason: "Diabetes mellitus type 2",
      },
      {
        id: "rx-1",
        kind: "request" as const,
        code: "197381",
        system: null,
        display: "Levothyroxine 50 mcg Tab",
        status: "active",
        date: null,
        dosage: null,
        reason: null,
      },
    ],
    immunizations: [],
    procedures: [],
  };
  const doc = buildPatientSummaryDocument(PATIENT, input, {
    timestamp: T,
    identity: { kind: "identified" },
  });

  it("is a Patient Summary with the required sections", () => {
    expect(doc.meta?.profile).toEqual([
      "http://hl7.eu/fhir/eps/StructureDefinition/bundle-eu-eps",
    ]);
    expect(composition(doc).type).toEqual({
      coding: [
        {
          system: "http://loinc.org",
          code: "60591-5",
          display: "Patient summary Document",
        },
      ],
    });
    for (const code of [
      "11450-4",
      "48765-2",
      "10160-0",
      "47519-4",
      "46264-8",
    ]) {
      expect(sectionByCode(doc, code), code).toBeDefined();
    }
  });

  it("says allergies are unknown to the record, not absent", () => {
    const allergies = sectionByCode(doc, "48765-2");
    expect(allergies?.entry).toBeUndefined();
    expect(allergies?.emptyReason).toEqual({
      coding: [
        {
          system: "http://terminology.hl7.org/CodeSystem/list-empty-reason",
          code: "unavailable",
          display: "Unavailable",
        },
      ],
    });
  });

  it("lists an allergy the record holds instead of the empty reason", () => {
    const withAllergy = buildPatientSummaryDocument(
      PATIENT,
      {
        ...input,
        allergies: [
          {
            id: "allergy-1",
            code: "91936005",
            system: null,
            display: "Allergy to penicillin",
            clinicalStatus: "active",
            verificationStatus: "confirmed",
            type: "allergy",
            category: "medication",
            criticality: "high",
            onset: "2002-07-01",
          },
        ],
      },
      { timestamp: T, identity: { kind: "identified" } },
    );
    const section = sectionByCode(withAllergy, "48765-2");
    expect(section?.entry).toHaveLength(1);
    expect(section?.emptyReason).toBeUndefined();
    const [allergy] = resources(withAllergy, "AllergyIntolerance");
    expect(allergy).toMatchObject({
      type: "allergy",
      category: ["medication"],
      criticality: "high",
      onsetDateTime: "2002-07-01",
    });
    expect(documentProblems(withAllergy)).toEqual([]);
  });

  it("lists problems and both kinds of medication, each naming its graph node", () => {
    expect(sectionByCode(doc, "11450-4")?.entry).toHaveLength(1);
    expect(sectionByCode(doc, "10160-0")?.entry).toHaveLength(2);
    const [condition] = resources(doc, "Condition");
    expect(condition.code).toEqual({
      coding: [
        {
          system: "http://snomed.info/sct",
          code: "44054006",
          display: "Diabetes mellitus type 2",
        },
      ],
      text: "Diabetes mellitus type 2",
    });
    expect(condition.identifier).toEqual([
      { system: "https://ehds.mabu.red/fhir/sid/graph-node", value: "cond-1" },
    ]);
    const [request] = resources(doc, "MedicationRequest");
    // The medication by reference to a contained Medication, which carries
    // the code (the gematik ePA medication profile requires a reference).
    expect(request.medicationReference).toMatchObject({
      reference: "#medication",
    });
    expect(medicationConcept(request)?.coding?.[0]?.system).toBe(
      "http://www.nlm.nih.gov/research/umls/rxnorm",
    );
    expect(resources(doc, "MedicationStatement")[0].dosage).toEqual([
      { text: "1-0-1" },
    ]);
  });

  it("names the patient for a role that sees identity", () => {
    const [patient] = resources(doc, "Patient");
    expect(patient.name).toEqual([{ text: "Erika Beispiel" }]);
    expect(patient.birthDate).toBe("1971-02-03");
    expect(patient.identifier).toEqual([
      { system: "https://ehds.mabu.red/fhir/sid/patient-record", value: "P9" },
    ]);
  });

  it("gives the patient's own copy the pseudonym and masks the birth date", () => {
    const own = buildPatientSummaryDocument(PATIENT, input, {
      timestamp: T,
      identity: { kind: "pseudonymous", pseudonym: "Patient 1234abcd" },
    });
    const [patient] = resources(own, "Patient");
    expect(patient.name).toEqual([{ text: "Patient 1234abcd" }]);
    expect(patient.birthDate).toBeUndefined();
    expect(patient.identifier).toBeUndefined();
    expect(patient._birthDate).toEqual({
      extension: [
        {
          url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason",
          valueCode: "masked",
        },
      ],
    });
    expect(JSON.stringify(own)).not.toContain("Erika");
    expect(JSON.stringify(own)).not.toContain("1971-02-03");
  });

  it("escapes what the graph says before it goes into the narrative", () => {
    const odd = buildPatientSummaryDocument(
      PATIENT,
      {
        ...input,
        conditions: [{ ...input.conditions[0], display: "<b>&x</b>" }],
      },
      { timestamp: T, identity: { kind: "identified" } },
    );
    const text = (
      composition(odd).section[0] as unknown as { text: { div: string } }
    ).text.div;
    expect(text).toContain("&lt;b&gt;&amp;x&lt;/b&gt;");
  });
});

describe("dates from openFHIR (#1386 A5)", () => {
  it("keep a date, and a time with its zone, as they are", () => {
    expect(fhirDateTime("2009-02-27")).toBe("2009-02-27");
    expect(fhirDateTime("2009-02")).toBe("2009-02");
    expect(fhirDateTime("2009-02-27T08:30:00Z")).toBe("2009-02-27T08:30:00Z");
    expect(fhirDateTime("2009-02-27T08:30:00+01:00")).toBe(
      "2009-02-27T08:30:00+01:00",
    );
    expect(fhirDateTime(null)).toBeNull();
  });

  it("keep only the day of a time without a zone, which no zone can be invented for", () => {
    expect(fhirDateTime("2009-02-27T00:00:00")).toBe("2009-02-27");
    expect(fhirDateTime("2009-02-27T08:30:00.000")).toBe("2009-02-27");
  });

  it("put no zoneless time into a Patient Summary", () => {
    const doc = buildPatientSummaryDocument(
      PATIENT,
      {
        conditions: [
          {
            id: "openehr-1",
            code: "195967001",
            system: "http://snomed.info/sct",
            display: "Asthma",
            clinicalStatus: "active",
            onset: "2009-02-27T00:00:00",
          },
        ],
        medications: [],
        immunizations: [],
        procedures: [
          {
            id: "openehr-2",
            code: "80146002",
            system: "http://snomed.info/sct",
            display: "Appendectomy",
            status: "completed",
            performed: "2024-06-20T00:00:00",
          },
        ],
      },
      { timestamp: T, identity: { kind: "identified" } },
    );
    const text = JSON.stringify(doc);
    expect(text).toContain('"onsetDateTime":"2009-02-27"');
    expect(text).toContain('"performedDateTime":"2024-06-20"');
    expect(text).not.toMatch(/T\d{2}:\d{2}:\d{2}"/);
  });
});

describe("hospital discharge report (#1386)", () => {
  const sample = set.samples.find(
    (s) => s.file === "P1-discharge-report.json",
  )!;
  if (sample.kind !== "discharge-report") throw new Error("wrong sample");
  const build = (over: Partial<typeof sample.stay> = {}) =>
    buildDischargeReportDocument(
      PATIENT,
      { ...sample.stay, ...over },
      { timestamp: T, identity: { kind: "identified" } },
    );

  it("has what openFHIR leaves out: patient, author and language", () => {
    const doc = build();
    expect(doc.language).toBe("en");
    const c = composition(doc);
    const patient = resources(doc, "Patient")[0];
    expect(c.subject).toEqual({ reference: `urn:uuid:${patient.id}` });
    expect(c.author).toHaveLength(1);
    for (const type of ["Encounter", "Condition", "Procedure"]) {
      expect(resources(doc, type)[0].subject).toEqual(c.subject);
    }
  });

  it("puts each diagnosis and procedure in the stay", () => {
    const doc = build();
    const stay = { reference: `urn:uuid:${resources(doc, "Encounter")[0].id}` };
    expect(resources(doc, "Condition")[0].encounter).toEqual(stay);
    expect(resources(doc, "Procedure")[0].encounter).toEqual(stay);
    expect(sectionByCode(doc, "11535-2")?.entry).toHaveLength(1);
    expect(sectionByCode(doc, "10185-7")?.entry).toHaveLength(1);
  });

  it("keeps the day of a time without a zone", () => {
    const period = resources(
      build({ end: "2026-03-09T11:00:00" }),
      "Encounter",
    )[0].period as { end: string };
    expect(period.end).toBe("2026-03-09");
  });

  it("fills results, discharge medication and allergies from the stay (ADR-139)", () => {
    const full = set.samples.find(
      (s) => s.file === "sandbox-discharge-report.json",
    )!;
    if (full.kind !== "discharge-report") throw new Error("wrong sample");
    const doc = buildDischargeReportDocument(full.patient, full.stay, {
      timestamp: T,
      identity: { kind: "identified" },
    });
    const stay = { reference: `urn:uuid:${resources(doc, "Encounter")[0].id}` };
    for (const [type, code] of [
      ["Observation", "30954-2"],
      ["MedicationRequest", "75311-1"],
      ["AllergyIntolerance", "48765-2"],
    ]) {
      const [resource, ...others] = resources(doc, type);
      expect(others).toEqual([]);
      expect(sectionByCode(doc, code)?.entry).toEqual([
        { reference: `urn:uuid:${resource.id}` },
      ]);
      if (type !== "AllergyIntolerance") {
        expect(resource.encounter).toEqual(stay);
      }
    }
    expect(
      JSON.stringify(resources(doc, "MedicationRequest")[0].category),
    ).toContain('"discharge"');
  });

  it("says a missing prescription is not a statement that there was none", () => {
    for (const code of ["30954-2", "75311-1", "48765-2"]) {
      const empty = sectionByCode(build(), code);
      expect(empty?.emptyReason).toBeDefined();
      expect(JSON.stringify(empty)).toContain("not a statement that there");
    }
  });

  it("says that the hospital course is not kept (ADR-138)", () => {
    const course = sectionByCode(build(), "8648-8");
    expect(course?.emptyReason).toBeDefined();
    expect(JSON.stringify(course)).toContain("does not keep the clinician");
  });

  it("does not turn missing links into a statement that there was nothing", () => {
    const doc = build({ conditions: [], procedures: [], hospital: null });
    expect(JSON.stringify(sectionByCode(doc, "11535-2"))).toContain(
      "not a statement that there was none",
    );
    const stay = resources(doc, "Encounter")[0];
    expect(stay).not.toHaveProperty("diagnosis");
    expect(stay).not.toHaveProperty("serviceProvider");
    expect(documentProblems(doc)).toEqual([]);
  });
});

describe("laboratory report", () => {
  it("groups values by their report node, their Klarbefund report, or the lab and day", () => {
    const reports = groupLabReports(
      [
        labRow({
          id: "a",
          reportNodeId: "dr-lab-1",
          reportTitle: "Lipid panel",
        }),
        labRow({ id: "b", sourceReport: "1f0e" }),
        labRow({ id: "c" }),
        labRow({ id: "d", code: "2093-3" }),
        labRow({ id: "e", effective: "2026-03-02" }),
      ],
      "P9",
    );
    expect(
      reports.map((r) => [r.reportId, r.results.map((x) => x.id)]),
    ).toEqual([
      ["lab-p9-2026-03-02-alphaklinik-berlin-zentrallabor-fictional", ["e"]],
      ["dr-lab-1", ["a"]],
      ["klarbefund-1f0e", ["b"]],
      [
        "lab-p9-2026-03-01-alphaklinik-berlin-zentrallabor-fictional",
        ["d", "c"],
      ],
    ]);
    expect(reports[1].title).toBe("Lipid panel");
  });

  const [report] = groupLabReports(
    [
      labRow({
        id: "kb-1",
        status: "preliminary",
        sourceKind: "ocr-transcribed",
        sourceLine: "HbA1c 6,1 % 4,0 - 6,0",
        sourceRegion: "1@0.1,0.4,0.8,0.02",
        sourceReport: "1f0e",
      }),
    ],
    "P9",
  );
  const doc = buildLabReportDocument(PATIENT, report, {
    timestamp: T,
    identity: { kind: "identified" },
  });

  it("is one DiagnosticReport whose identifier is the Composition's", () => {
    const [dr] = resources(doc, "DiagnosticReport");
    expect(resources(doc, "DiagnosticReport")).toHaveLength(1);
    // Same system and value as the Composition (dr-comp-identifier), typed
    // as the filler's number with the hub as assigner (MII Laborbefund).
    expect(dr.identifier).toEqual([
      {
        ...composition(doc).identifier,
        type: {
          coding: [
            {
              system: "http://terminology.hl7.org/CodeSystem/v2-0203",
              code: "FILL",
              display: "Filler Identifier",
            },
          ],
        },
        assigner: { display: "EHDS Integration Hub (demo)" },
      },
    ]);
    expect(dr.extension).toEqual([
      {
        url: "http://hl7.org/fhir/5.0/StructureDefinition/extension-DiagnosticReport.composition",
        valueReference: { reference: `urn:uuid:${composition(doc).id}` },
      },
    ]);
    expect(dr.status).toBe("preliminary");
  });

  it("keeps where on the paper a Klarbefund value was read, and says so in the Provenance", () => {
    const [obs] = resources(doc, "Observation");
    expect(obs.status).toBe("preliminary");
    expect(obs.extension).toEqual([
      {
        url: "https://ehds.mabu.red/fhir/StructureDefinition/epa-ingest-source-kind",
        valueCode: "ocr-transcribed",
      },
      {
        url: "https://ehds.mabu.red/fhir/StructureDefinition/epa-ingest-source-line",
        valueString: "HbA1c 6,1 % 4,0 - 6,0",
      },
      {
        url: "https://ehds.mabu.red/fhir/StructureDefinition/epa-ingest-source-region",
        valueString: "1@0.1,0.4,0.8,0.02",
      },
    ]);
    const [provenance] = resources(doc, "Provenance");
    expect((provenance.target as unknown[]).length).toBe(2);
    expect(provenance.entity).toEqual([
      expect.objectContaining({
        role: "source",
        what: expect.objectContaining({
          identifier: {
            system: "https://ehds.mabu.red/fhir/sid/klarbefund-report",
            value: "1f0e",
          },
        }),
      }),
    ]);
  });

  it("names the performing laboratory on every result", () => {
    for (const obs of resources(doc, "Observation")) {
      expect(obs.performer).toEqual([
        expect.objectContaining({
          display: "AlphaKlinik Berlin, Zentrallabor (fictional)",
        }),
      ]);
    }
  });

  it("says when every result was documented: the report's issue time (#1172)", () => {
    const [dr] = resources(doc, "DiagnosticReport");
    expect(dr.issued).toBeTruthy();
    for (const obs of resources(doc, "Observation")) {
      expect(obs.issued).toBe(dr.issued);
    }
  });

  it("refuses a report with no results", () => {
    expect(() =>
      buildLabReportDocument(
        PATIENT,
        { ...report, results: [] },
        {
          timestamp: T,
          identity: { kind: "identified" },
        },
      ),
    ).toThrow(/no results/);
  });
});

describe("laboratory report units (#1214)", () => {
  const UCUM = "http://unitsofmeasure.org";
  const units: [printed: string, ucum: string | null][] = [
    ["mg/dl", "mg/dL"],
    ["mg/dL", "mg/dL"],
    ["g/L", "g/L"],
    ["g/l", "g/L"],
    ["%", "%"],
    ["mmol/mol", "mmol/mol"],
    ["mmol/mol Hb", "mmol/mol"],
    ["Tsd/µl", "10*3/uL"],
    ["10*3/uL", "10*3/uL"],
    ["G/l", "10*9/L"],
    ["mmHg", "mm[Hg]"],
    ["Einheiten", null],
  ];
  const [labReport] = groupLabReports(
    units.map(([unit], i) =>
      labRow({ id: `u-${i}`, unit, rangeText: null, low: 1, high: 2 }),
    ),
    "P9",
  );
  const doc = buildLabReportDocument(PATIENT, labReport, {
    timestamp: T,
    identity: { kind: "identified" },
  });
  const observations = resources(doc, "Observation") as (FhirResource & {
    identifier: { value: string }[];
    valueQuantity: Record<string, unknown>;
    referenceRange: { low: unknown; high: unknown }[];
  })[];
  const byRow = (i: number) =>
    observations.find((o) => o.identifier[0].value === `u-${i}`)!;

  it.each(units.map(([printed, ucum], i) => [printed, ucum, i] as const))(
    "%s: the printed unit as text, UCUM %s as the code",
    (printed, ucum, i) => {
      const obs = byRow(i);
      const expected =
        ucum === null
          ? { value: 6.1, unit: printed }
          : { value: 6.1, unit: printed, system: UCUM, code: ucum };
      expect(obs.valueQuantity).toEqual(expected);
      const { value: _value, ...unitPart } = expected;
      expect(obs.referenceRange[0].low).toEqual({ value: 1, ...unitPart });
      expect(obs.referenceRange[0].high).toEqual({ value: 2, ...unitPart });
    },
  );

  it("never claims UCUM for a code the table does not hold", () => {
    for (const obs of observations) {
      const q = obs.valueQuantity;
      if (q.system === undefined) expect(q).not.toHaveProperty("code");
      else expect(units.map(([, u]) => u)).toContain(q.code);
    }
  });
});
