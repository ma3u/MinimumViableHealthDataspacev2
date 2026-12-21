/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseLabReport } from "../src/parse-lab.js";
import { codeValues } from "../src/code-values.js";
import {
  EXT_OCR_CONFIDENCE,
  EXT_SOURCE_KIND,
  EXT_SOURCE_LINE,
  NCBI_TAXONOMY,
  buildBundle,
  isElectrocardiogram,
  isHolter,
  reportKind,
  observationCategory,
  statusForSource,
  uuidV5,
} from "../src/to-fhir.js";
import { LOINC_VERSION, lookupAnalyte } from "../src/analytes.js";
import {
  GOLDEN_ECG_VALUES,
  GOLDEN_EXERCISE_VALUES,
  GOLDEN_HOLTER_VALUES,
  GOLDEN_KIND_REPORTS,
  GOLDEN_VALUES,
  goldenKindBundle,
} from "../src/generate-fhir-golden.js";
import type { CodedLabValue, TextSource } from "../src/types.js";

const FIXTURE = readFileSync(
  join(__dirname, "fixtures/lab-report-de.txt"),
  "utf8",
);
const NOW = "2026-09-12T00:00:00.000Z";

const digitalSource: TextSource = {
  kind: "lab-issued-digital",
  sourceDocument: "befund.pdf",
  extractor: "pdf-text-layer",
};
const ocrSource: TextSource = {
  kind: "ocr-transcribed",
  sourceDocument: "scan-1.png",
  extractor: "tesseract",
  ocrConfidence: 0.87,
};

function build(source: TextSource) {
  const { coded } = codeValues(parseLabReport(FIXTURE).values);
  return buildBundle(coded, {
    meta: {
      patientId: "self",
      effectiveDateTime: "2026-08-14",
      performer: "AlphaKlinik Berlin CPC",
      title: "Kardiovaskulaeres Risikoprofil",
    },
    source,
    now: NOW,
  });
}

type Resource = Record<string, unknown> & { resourceType: string; id: string };
const resources = (bundle: ReturnType<typeof build>): Resource[] =>
  bundle.entry.map((e) => e.resource as Resource);
const ofType = (bundle: ReturnType<typeof build>, type: string) =>
  resources(bundle).filter((r) => r.resourceType === type);
/** The fullUrl of the one entry of a type: what a document's references name. */
const fullUrlOf = (bundle: ReturnType<typeof build>, type: string) =>
  bundle.entry.find((e) => e.resource.resourceType === type)?.fullUrl;

describe("statusForSource", () => {
  it("only calls a value final when the lab's own characters carried it", () => {
    expect(statusForSource("lab-issued-digital")).toBe("final");
    expect(statusForSource("ocr-transcribed")).toBe("preliminary");
    expect(statusForSource("self-tracked")).toBe("preliminary");
  });
});

describe("buildBundle", () => {
  const bundle = build(digitalSource);

  it("emits a laboratory report as an EU lab document: Composition first, then patient, document, report, observations, provenance and performer", () => {
    expect(bundle.resourceType).toBe("Bundle");
    expect(bundle.type).toBe("document");
    expect(bundle.entry[0].resource.resourceType).toBe("Composition");
    expect(ofType(bundle, "Composition")).toHaveLength(1);
    expect(ofType(bundle, "Patient")).toHaveLength(1);
    expect(ofType(bundle, "DocumentReference")).toHaveLength(1);
    expect(ofType(bundle, "DiagnosticReport")).toHaveLength(1);
    expect(ofType(bundle, "Provenance")).toHaveLength(1);
    expect(ofType(bundle, "Organization")).toHaveLength(1);
    expect(ofType(bundle, "Observation").length).toBeGreaterThan(10);
  });

  it("carries no identifying data about the patient, and says the name and birth date are withheld", () => {
    const [patient] = ofType(bundle, "Patient");
    const masked = {
      extension: [
        {
          url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason",
          valueCode: "masked",
        },
      ],
    };
    expect(patient.name).toEqual([masked]);
    expect(patient.birthDate).toBeUndefined();
    expect(patient._birthDate).toEqual(masked);
    expect(patient.identifier).toBeUndefined();
  });

  it("links the report and its Composition both ways, with one identifier and one type", () => {
    const [composition] = ofType(bundle, "Composition");
    const [report] = ofType(bundle, "DiagnosticReport");
    const ids = report.identifier as { system: string; value: string }[];
    expect(composition.identifier).toEqual({
      system: ids[0].system,
      value: ids[0].value,
    });
    expect((composition.type as { coding: unknown[] }).coding[0]).toEqual(
      (report.code as { coding: unknown[] }).coding[0],
    );
    expect(report.extension).toEqual([
      {
        url: "http://hl7.org/fhir/5.0/StructureDefinition/extension-DiagnosticReport.composition",
        valueReference: { reference: bundle.entry[0].fullUrl },
      },
    ]);
  });

  it("resolves every reference in the document to an entry's fullUrl", () => {
    const urls = new Set(bundle.entry.map((e) => e.fullUrl));
    const refs =
      JSON.stringify(bundle.entry).match(/"reference":"[^"]+"/g) ?? [];
    expect(refs.length).toBeGreaterThan(10);
    for (const r of refs) expect(urls.has(r.slice(13, -1)), r).toBe(true);
  });

  it("codes an observation with LOINC and UCUM and keeps the printed label", () => {
    const ldl = ofType(bundle, "Observation").find(
      (o) => (o.code as { text?: string }).text === "LDL-Cholesterin",
    );
    expect(ldl).toBeDefined();
    expect(ldl?.code).toMatchObject({
      coding: [{ system: "http://loinc.org", code: "2089-1" }],
    });
    expect(ldl?.valueQuantity).toMatchObject({
      value: 141,
      system: "http://unitsofmeasure.org",
      code: "mg/dL",
    });
    expect(ldl?.referenceRange).toMatchObject([{ high: { value: 116 } }]);
  });

  it("carries the printed reference range as its text (#186 criterion 4)", () => {
    const [ldl] = codeValues(
      parseLabReport("LDL-Cholesterin  141  mg/dl  < 116").values,
    ).coded;
    const [crp] = codeValues(
      parseLabReport("C-reaktives Protein  0,31  mg/dl  Erw. unter 0,5").values,
    ).coded;
    const observations = ofType(
      buildBundle([ldl, crp], {
        meta: { patientId: "p", effectiveDateTime: "2026-09-04" },
        source: ocrSource,
        now: NOW,
      }),
      "Observation",
    );
    expect(observations[0].referenceRange).toEqual([
      {
        high: expect.objectContaining({ value: 116 }),
        text: "< 116",
      },
    ]);
    // No number to read, so the text is the whole range, and it still travels.
    expect(observations[1].referenceRange).toEqual([
      { text: "Erw. unter 0,5" },
    ]);
  });

  it("carries a comparator onto the quantity", () => {
    const ferritin = ofType(bundle, "Observation").find(
      (o) => (o.code as { text?: string }).text === "Ferritin",
    );
    expect(ferritin?.valueQuantity).toMatchObject({
      comparator: "<",
      value: 10,
    });
  });

  it("stamps provenance and the source line on every observation", () => {
    for (const obs of ofType(bundle, "Observation")) {
      const ext = obs.extension as {
        url: string;
        valueCode?: string;
        valueString?: string;
      }[];
      const kind = ext.find((e) => e.url === EXT_SOURCE_KIND);
      const line = ext.find((e) => e.url === EXT_SOURCE_LINE);
      expect(kind?.valueCode).toBe("lab-issued-digital");
      expect(line?.valueString).toBeTruthy();
    }
  });

  it("points the provenance entity at the source document", () => {
    const [prov] = ofType(bundle, "Provenance");
    expect(prov.entity).toMatchObject([
      {
        role: "source",
        what: { reference: fullUrlOf(bundle, "DocumentReference") },
      },
    ]);
    expect((prov.target as { reference: string }[]).length).toBe(
      ofType(bundle, "Observation").length + 1,
    );
  });

  it("links every observation from the report", () => {
    const [report] = ofType(bundle, "DiagnosticReport");
    const results = report.result as { reference: string }[];
    expect(results).toHaveLength(ofType(bundle, "Observation").length);
  });

  it("is deterministic for a fixed timestamp", () => {
    expect(JSON.stringify(build(digitalSource))).toBe(JSON.stringify(bundle));
  });
});

describe("what the German lab profiles ask of the writer (#1172)", () => {
  const bundle = build(ocrSource);
  const lab = (resource: Resource) => resource as Record<string, any>;
  const codings = (concept: { coding?: { system: string }[] }) =>
    concept.coding ?? [];

  it("names the LOINC release on every LOINC coding", () => {
    expect(LOINC_VERSION).toMatch(/^2\.\d{2}$/);
    const loinc = [
      ...ofType(bundle, "Observation").flatMap((o) => codings(lab(o).code)),
      ...ofType(bundle, "DiagnosticReport").flatMap((r) =>
        codings(lab(r).code),
      ),
    ].filter((c) => c.system === "http://loinc.org");
    expect(loinc.length).toBeGreaterThan(10);
    for (const c of loinc) expect(c).toHaveProperty("version", LOINC_VERSION);
  });

  it("says when each value was documented, with the report", () => {
    const [report] = ofType(bundle, "DiagnosticReport");
    expect(report.issued).toBe(NOW);
    for (const o of ofType(bundle, "Observation")) expect(o.issued).toBe(NOW);
  });

  it("makes the printed performer an Organization the results reference", () => {
    const [organization] = ofType(bundle, "Organization");
    expect(organization).toEqual({
      resourceType: "Organization",
      id: "performer-1",
      name: "AlphaKlinik Berlin CPC",
    });
    const performer = [
      {
        reference: fullUrlOf(bundle, "Organization"),
        display: "AlphaKlinik Berlin CPC",
      },
    ];
    for (const r of [
      ...ofType(bundle, "Observation"),
      ...ofType(bundle, "DiagnosticReport"),
    ]) {
      expect(r.performer).toEqual(performer);
    }
    // Last, so every other entry keeps its position and fullUrl.
    expect(bundle.entry.at(-1)?.resource.resourceType).toBe("Organization");
  });

  it("invents no performer when the report names none", () => {
    const { coded } = codeValues(parseLabReport(FIXTURE).values);
    const anonymous = buildBundle(coded, {
      meta: { patientId: "self", effectiveDateTime: "2026-08-14" },
      source: ocrSource,
      now: NOW,
    });
    expect(ofType(anonymous, "Organization")).toHaveLength(0);
    for (const r of [
      ...ofType(anonymous, "Observation"),
      ...ofType(anonymous, "DiagnosticReport"),
    ]) {
      expect(r.performer).toBeUndefined();
    }
  });

  it("gives the bundle an identifier named like its entries", () => {
    expect(bundle.identifier.system).toBe("urn:ietf:rfc:3986");
    expect(bundle.identifier.value).toBe(
      `urn:uuid:${uuidV5(`${NOW}|${ocrSource.sourceDocument}|bundle`)}`,
    );
    expect(bundle.entry.map((e) => e.fullUrl)).not.toContain(
      bundle.identifier.value,
    );
  });

  it("leaves the reference range's type unset: what was printed does not say", () => {
    const ranges = ofType(bundle, "Observation").flatMap(
      (o) => (lab(o).referenceRange ?? []) as object[],
    );
    expect(ranges.length).toBeGreaterThan(0);
    for (const range of ranges) expect(range).not.toHaveProperty("type");
  });
});

describe("buildBundle with OCR provenance", () => {
  const bundle = build(ocrSource);

  it("marks every observation preliminary, not final", () => {
    const statuses = new Set(
      ofType(bundle, "Observation").map((o) => o.status),
    );
    expect([...statuses]).toEqual(["preliminary"]);
    expect(ofType(bundle, "DiagnosticReport")[0].status).toBe("preliminary");
  });

  it("records the OCR confidence on each observation", () => {
    const [obs] = ofType(bundle, "Observation");
    const ext = obs.extension as { url: string; valueDecimal?: number }[];
    expect(ext.find((e) => e.url === EXT_OCR_CONFIDENCE)?.valueDecimal).toBe(
      0.87,
    );
  });

  it("says in the provenance that a machine read the pixels", () => {
    const [prov] = ofType(bundle, "Provenance");
    expect((prov.activity as { text: string }).text).toMatch(/OCR/i);
  });
});

describe("an organism from a stool report", () => {
  const value = (): CodedLabValue => {
    const hit = lookupAnalyte("Akkermansia muciniphila", "%");
    if (hit.status !== "ok") throw new Error(hit.status);
    return {
      label: "Akkermansia muciniphila",
      value: 3.2,
      unitRaw: "%",
      line: "Akkermansia muciniphila  3,2  %",
      lineNumber: 14,
      analyteKey: hit.analyteKey,
      coding: hit.coding,
    };
  };
  const observation = () => {
    const bundle = buildBundle([value()], {
      meta: { patientId: "self", effectiveDateTime: "2026-08-14" },
      source: digitalSource,
      now: NOW,
    });
    return ofType(bundle, "Observation")[0] as Record<string, any>;
  };

  it("has a code with text, no LOINC coding, and the reason why", () => {
    const code = observation().code;
    expect(code.coding).toBeUndefined();
    expect(code.text).toBe("Akkermansia muciniphila");
    expect(code.extension[0].url).toBe(
      "http://hl7.org/fhir/StructureDefinition/data-absent-reason",
    );
    expect(code.extension[0].valueCode).toBe("not-applicable");
    expect(code.extension[0]._valueCode.extension[0].valueString).toMatch(
      /NCBI Taxonomy/,
    );
  });

  it("names the organism by its NCBI Taxonomy id in a component", () => {
    const [component] = observation().component;
    expect(component.code.coding[0]).toEqual({
      system: "http://loinc.org",
      version: LOINC_VERSION,
      code: "41852-5",
      display: "Microorganism or agent identified in Specimen",
    });
    expect(component.valueCodeableConcept).toEqual({
      coding: [
        {
          system: NCBI_TAXONOMY,
          code: "239935",
          display: "Akkermansia muciniphila",
        },
      ],
      text: "Akkermansia muciniphila",
    });
  });

  it("gives a coded analyte no component and no absent reason", () => {
    const bundle = build(digitalSource);
    for (const obs of ofType(bundle, "Observation") as Record<string, any>[]) {
      expect(obs.component).toBeUndefined();
      expect(obs.code.extension).toBeUndefined();
    }
  });
});

describe("observation and report category", () => {
  const ecg = goldenEcgValues();
  const now = "2026-09-13T12:00:00.000Z";
  const meta = { patientId: "p", effectiveDateTime: "2026-08-26" };
  const source: TextSource = {
    kind: "ocr-transcribed",
    sourceDocument: "ekg.pdf",
    extractor: "vision",
  };
  type R = {
    resourceType: string;
    category?: { coding: { code: string }[] }[];
    code?: { coding?: { code: string }[] };
  };
  const resources = (values: CodedLabValue[]): R[] =>
    (
      buildBundle(values, { meta, source, now }) as {
        entry: { resource: R }[];
      }
    ).entry.map((e) => e.resource);

  it("files ECG measurements under procedure and the report as an ECG", () => {
    const all = resources(ecg);
    const report = all.find((r) => r.resourceType === "DiagnosticReport")!;
    expect(report.category?.[0].coding[0].code).toBe("EC");
    expect(report.code?.coding?.[0].code).toBe("11524-6");
    const categories = all
      .filter((r) => r.resourceType === "Observation")
      .map((r) => r.category?.[0].coding[0].code);
    expect(new Set(categories)).toEqual(new Set(["procedure"]));
  });

  it("files a vital sign as vital-signs and keeps a mixed report a lab report", () => {
    expect(observationCategory("29463-7")).toBe("vital-signs");
    expect(observationCategory("8490-5")).toBe("vital-signs");
    expect(observationCategory("2089-1")).toBe("laboratory");
    expect(observationCategory(null)).toBe("laboratory");
    expect(isElectrocardiogram([])).toBe(false);
  });
});

function goldenEcgValues(): CodedLabValue[] {
  return GOLDEN_ECG_VALUES;
}

describe("Holter study", () => {
  it("files a Holter summary as a Holter study, an uncoded count as a procedure", () => {
    const values = GOLDEN_HOLTER_VALUES;
    expect(isHolter(values)).toBe(true);
    const bundle = buildBundle(values, {
      meta: { patientId: "p", effectiveDateTime: "2026-08-26" },
      source: {
        kind: "ocr-transcribed",
        sourceDocument: "holter.pdf",
        extractor: "vision",
      },
      now: "2026-09-13T12:00:00.000Z",
    }) as {
      entry: {
        resource: {
          resourceType: string;
          code?: { coding?: { code: string }[] };
          category?: { coding: { code: string }[] }[];
        };
      }[];
    };
    const report = bundle.entry.find(
      (e) => e.resource.resourceType === "DiagnosticReport",
    )!;
    expect(report.resource.code?.coding?.[0].code).toBe("18754-2");
    const categories = bundle.entry
      .filter((e) => e.resource.resourceType === "Observation")
      .map((e) => e.resource.category?.[0].coding[0].code);
    expect(categories).toEqual(["procedure", "vital-signs", "procedure"]);
  });
});

describe("exercise testing and DXA", () => {
  it("keeps an ergometry that counted ectopic beats out of the ECG studies", () => {
    expect(isElectrocardiogram(GOLDEN_EXERCISE_VALUES)).toBe(false);
    // The count alone, or beside a vital sign, is still an ECG.
    expect(isElectrocardiogram([GOLDEN_EXERCISE_VALUES[1]])).toBe(true);
    expect(
      GOLDEN_EXERCISE_VALUES.map((v) =>
        observationCategory(v.coding.loincNumber, v.analyteKey),
      ),
    ).toEqual(["procedure", "procedure", "procedure"]);
  });

  it("files a DXA scan's own values as imaging", () => {
    expect(observationCategory(null, "lean-soft-tissue")).toBe("imaging");
    expect(observationCategory(null, "bmd-total-body")).toBe("imaging");
    // Body fat is the code a scale's reading carries too.
    expect(observationCategory("41982-0", "body-fat")).toBe("laboratory");
  });
});

describe("the kind of report", () => {
  const kindOf = (name: string) =>
    reportKind(GOLDEN_KIND_REPORTS.find((r) => r.name === name)!.values);

  it("files each kind under its department and study code", () => {
    expect(kindOf("cpet")).toMatchObject({ section: "PF", loinc: "18752-6" });
    expect(kindOf("spirometry")).toMatchObject({
      section: "PF",
      loinc: "18759-1",
    });
    expect(kindOf("lactate")).toMatchObject({
      section: "OTH",
      loinc: "18752-6",
    });
    expect(kindOf("dxa")).toMatchObject({ section: "RAD", loinc: "38269-7" });
    expect(kindOf("cgm")).toMatchObject({ section: "LAB", loinc: "107930-0" });
    expect(reportKind(GOLDEN_EXERCISE_VALUES)).toMatchObject({
      section: "EC",
      loinc: "18752-6",
    });
  });

  it("keeps a laboratory report with one stray value a laboratory report", () => {
    const fvc = GOLDEN_KIND_REPORTS.find((r) => r.name === "spirometry")!
      .values[0];
    expect(reportKind([...GOLDEN_VALUES, fvc])).toBeUndefined();
    expect(reportKind(GOLDEN_VALUES)).toBeUndefined();
    expect(reportKind([])).toBeUndefined();
  });
});

describe("a radiology report (HL7 Europe imaging)", () => {
  const reportOf = (name: string) =>
    (
      JSON.parse(goldenKindBundle(name)) as {
        bundle: { entry: { resource: Record<string, unknown> }[] };
      }
    ).bundle.entry
      .map((e) => e.resource)
      .find((r) => r.resourceType === "DiagnosticReport")!;

  it("carries the two EU imaging categories next to RAD, and no unknown order", () => {
    const dxa = reportOf("dxa");
    const codes = (dxa.category as { coding: { code: string }[] }[]).map((c) =>
      c.coding.map((x) => x.code),
    );
    expect(codes).toEqual([["RAD"], ["85430-7"], ["Medical-Imaging"]]);
    expect(dxa).not.toHaveProperty("basedOn");
  });

  it("leaves every other report as it was", () => {
    const spirometry = reportOf("spirometry");
    expect(spirometry.category).toHaveLength(1);
    expect(spirometry).toHaveProperty("basedOn");
  });
});

describe("bundle entry fullUrls (#1144)", () => {
  it("computes RFC 9562's version 5 example", () => {
    expect(
      uuidV5("www.example.com", "6ba7b810-9dad-11d1-80b4-00c04fd430c8"),
    ).toBe("2ed6657d-e927-568b-95e1-2665a8aea6a2");
  });

  it("gives every entry a distinct, valid urn:uuid, the same for the same report", () => {
    const golden = JSON.parse(
      readFileSync(
        join(
          __dirname,
          "../../../clients/ios/Tests/SharedTests/Fixtures/fhir-golden-bundle.json",
        ),
        "utf8",
      ),
    ) as { bundle: { entry: { fullUrl: string }[] } };
    const urls = golden.bundle.entry.map((e) => e.fullUrl);
    for (const u of urls) {
      expect(u).toMatch(
        /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    }
    expect(new Set(urls).size).toBe(urls.length);
  });
});
