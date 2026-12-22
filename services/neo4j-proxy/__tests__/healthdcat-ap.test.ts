/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * HealthDCAT-AP Release 9 serialisation (#700, ADR-063).
 *
 * toCatalog() of the fixture records must equal the golden JSON-LD, which CI
 * validates with the official SHACL (scripts/healthdcat-ap/validate.py). A
 * change to the serialiser shows up here; regenerate the golden on purpose:
 *
 *   UPDATE_GOLDEN=1 npx vitest run __tests__/healthdcat-ap.test.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import neo4j from "neo4j-driver";
import { describe, it, expect } from "vitest";
import {
  toCatalog,
  toDataset,
  CATALOG_CYPHER,
  EHDS_ELI,
  type DatasetRecord,
  REAL_WORLD_DATA,
} from "../src/healthdcat-ap.js";

const RECORDS = new URL(
  "./fixtures/healthdcat-ap-records.json",
  import.meta.url,
);
const GOLDEN = new URL("./fixtures/healthdcat-ap-r9.jsonld", import.meta.url);
const { records } = JSON.parse(readFileSync(RECORDS, "utf8")) as {
  records: DatasetRecord[];
};

describe("toCatalog", () => {
  it("is the golden Release 9 catalogue the SHACL check validates", () => {
    const catalog = JSON.parse(JSON.stringify(toCatalog(records)));
    if (process.env.UPDATE_GOLDEN) {
      writeFileSync(GOLDEN, JSON.stringify(catalog, null, 2) + "\n");
    }
    expect(catalog).toEqual(JSON.parse(readFileSync(GOLDEN, "utf8")));
  });
});

describe("toDataset", () => {
  const [fhir, omop] = records;

  it("carries every mandatory Release 9 property", () => {
    const d = toDataset(fhir);
    for (const p of [
      "dct:identifier",
      "dct:title",
      "dct:description",
      "dct:accessRights",
      "dcatap:applicableLegislation",
      "healthdcatap:healthCategory",
      "healthdcatap:hdab",
      "healthdcatap:hasStructuredData",
      "healthdcatap:hasVariables",
      "dcat:distribution",
    ]) {
      expect(d, p).toHaveProperty([p]);
    }
  });

  it("carries what TEHDAS2 D5.1 makes mandatory for sensitive data (#1033)", () => {
    const d = toDataset(fhir) as Record<string, any>;
    for (const p of [
      "dct:spatial",
      "dct:language",
      "dpv:hasPurpose",
      "dct:publisher",
    ]) {
      expect(d, p).toHaveProperty([p]);
    }
    expect(d["dct:publisher"]["dct:type"]["@id"]).toMatch(
      /publisher-type\/healthcare-providers$/,
    );
  });

  it("names the coverage by EU country and continent concepts", () => {
    const at = (spatial: unknown) =>
      (
        toDataset({
          ds: { datasetId: "s", title: "S", dctSpatial: spatial },
          distributions: [],
          publisher: null,
          contact: null,
          hdab: null,
          variables: [],
        }) as Record<string, any>
      )["dct:spatial"];
    expect(at(["DE"])[0]).toEqual({
      "@id": "http://publications.europa.eu/resource/authority/country/DEU",
      "@type": "dct:Location",
      "skos:prefLabel": { "@value": "Germany", "@language": "en" },
    });
    // A subdivision is its country; a continent is a continent.
    expect(at("US-MA")[0]["@id"]).toMatch(/country\/USA$/);
    expect(at(["EUROPE"])[0]["@id"]).toMatch(/continent\/EUROPE$/);
    expect(at(["DK", "NO", "SE"]).map((p: any) => p["@id"].slice(-3))).toEqual([
      "DNK",
      "NOR",
      "SWE",
    ]);
    // A code the vocabulary map does not know is left out, never guessed.
    expect(at(["Atlantis"])).toBeUndefined();
    expect(at(undefined)).toBeUndefined();
  });

  it("names every language the dataset is in, English when none is stored", () => {
    const d = toDataset(fhir) as Record<string, any>;
    expect(d["dct:language"].map((l: any) => l["@id"].slice(-3))).toEqual([
      "ENG",
      "DEU",
    ]);
    const o = toDataset(omop) as Record<string, any>;
    expect(o["dct:language"].map((l: any) => l["@id"].slice(-3))).toEqual([
      "ENG",
    ]);
  });

  it("states the holder's purposes next to the research the offer is for", () => {
    const d = toDataset(fhir) as Record<string, any>;
    expect(d["dpv:hasPurpose"]).toEqual([
      {
        "@id": "https://w3id.org/dpv#ScientificResearch",
        "@type": "dpv:Purpose",
      },
      {
        "@type": "dpv:Purpose",
        "rdfs:label": { "@value": "Statistics", "@language": "en" },
      },
      {
        "@type": "dpv:Purpose",
        "rdfs:label": { "@value": "Policy analysis", "@language": "en" },
      },
    ]);
  });

  it("takes the publisher type from the participant, then from the dataset", () => {
    const o = toDataset(omop) as Record<string, any>;
    expect(o["dct:publisher"]["dct:type"]["@id"]).toMatch(
      /healthcare-providers$/,
    );
    const hdab = toDataset({
      ...omop,
      publisher: { name: "MedReg DE", participantType: "HDAB" },
    }) as Record<string, any>;
    expect(hdab["dct:publisher"]["dct:type"]["skos:prefLabel"]["@value"]).toBe(
      "National authority",
    );
    const none = toDataset({
      ...omop,
      ds: { ...omop.ds, hdcatapPublisherType: undefined },
    }) as Record<string, any>;
    expect(none["dct:publisher"]["dct:type"]).toBeUndefined();
  });

  it("names controlled values by their vocabulary IRIs", () => {
    const d = toDataset(fhir) as Record<string, any>;
    expect(d["dct:accessRights"]["@id"]).toBe(
      "http://publications.europa.eu/resource/authority/access-right/NON_PUBLIC",
    );
    expect(d["healthdcatap:healthCategory"].map((c: any) => c["@id"])).toEqual([
      "https://hdeu-dcat.data.health.europa.eu/resource/authority/healthcategories/EHRS",
      "https://hdeu-dcat.data.health.europa.eu/resource/authority/healthcategories/MRMR",
    ]);
    expect(d["dcat:distribution"][0]["dct:format"]["@id"]).toBe(
      "http://publications.europa.eu/resource/authority/file-type/JSON",
    );
    expect(d["dct:conformsTo"]["@id"]).toMatch(/standard\/FHIR$/);
    expect(toDataset(omop)["dct:conformsTo"]).toMatchObject({
      "@id": expect.stringMatching(/standard\/OMOP-CDM$/),
    });
  });

  it("types the counts as non-negative integers", () => {
    const d = toDataset(fhir) as Record<string, any>;
    expect(d["healthdcatap:numberOfRecords"]).toEqual({
      "@value": "4200",
      "@type": "xsd:nonNegativeInteger",
    });
  });

  it("states the recommended properties the dataset has, typed as the ranges ask", () => {
    const ds = toDataset(fhir) as Record<string, any>;
    expect(ds["healthdcatap:populationCoverage"]).toEqual({
      "@value": "Synthetic adults after an acute coronary syndrome, Berlin",
      "@language": "en",
    });
    expect(ds["healthdcatap:hasCodeValues"]).toEqual([
      "ICD-10:I21",
      "ICD-10:I50",
    ]);
    expect(ds["dct:accrualPeriodicity"]["@type"]).toEqual([
      "skos:Concept",
      "dct:Frequency",
    ]);
    expect(ds["dcat:temporalResolution"]).toEqual({
      "@value": "P1D",
      "@type": "xsd:duration",
    });
    expect(ds["healthdcatap:retentionPeriod"]["@type"]).toBe(
      "dct:PeriodOfTime",
    );
    expect(ds["dct:license"]["@type"]).toBe("dct:LicenseDocument");
    expect(ds["healthdcatap:analytics"]["@type"]).toBe("dcat:Distribution");
    expect(ds["foaf:page"]["@id"]).toMatch(/^https:\/\/ma3u\.github\.io\//);
  });

  it("tags title, description and keywords with their language (#782)", () => {
    const d = toDataset(fhir) as Record<string, any>;
    expect(d["dct:title"]).toEqual([
      { "@value": "AlphaKlinik Berlin Cardiac Registry", "@language": "en" },
      {
        "@value": "Kardiologisches Register der AlphaKlinik Berlin",
        "@language": "de",
      },
    ]);
    expect(d["dct:description"].map((v: any) => v["@language"])).toEqual([
      "en",
      "de",
    ]);
    expect(d["dcat:keyword"]).toContainEqual({
      "@value": "Kardiologie",
      "@language": "de",
    });
    expect(d["dcat:keyword"]).toContainEqual({
      "@value": "Cardiology",
      "@language": "en",
    });
  });

  it("keeps a dataset with English only as one tagged value", () => {
    const d = toDataset(omop) as Record<string, any>;
    expect(d["dct:title"]).toEqual({
      "@value": "Limburg Medical Centre OMOP Analytics",
      "@language": "en",
    });
  });

  it("describes a dataset by its title in a language that has no description", () => {
    const d = toDataset({
      ds: { datasetId: "x", title: "X", titleFr: "X en français" },
      distributions: [],
      publisher: null,
      contact: null,
      hdab: null,
      variables: [],
    }) as Record<string, any>;
    expect(d["dct:description"]).toEqual([
      { "@value": "X", "@language": "en" },
      { "@value": "X en français", "@language": "fr" },
    ]);
  });

  it("leaves out what it cannot state rather than guessing", () => {
    const ds = toDataset(omop) as Record<string, any>;
    // A licence with no stable IRI, no analytics, no population text.
    expect(ds["dct:license"]).toBeUndefined();
    expect(ds["healthdcatap:analytics"]).toBeUndefined();
    expect(ds["healthdcatap:populationCoverage"]).toBeUndefined();
  });

  it("gives a real-world source the hub's own dataset type (ADR-114)", () => {
    const base = {
      distributions: [],
      publisher: null,
      contact: null,
      hdab: null,
      variables: [],
    };
    const typeOf = (hdcatapDctType?: string) =>
      (
        toDataset({
          ...base,
          ds: { datasetId: "n", title: "N", hdcatapDctType },
        }) as Record<string, any>
      )["dct:type"];
    // The non-public profile requires a dct:type; the EU list has none for
    // real-world data, so it is the hub's, and "NONE" from a graph seeded
    // under ADR-094 reads the same.
    for (const code of ["REAL_WORLD_DATA", "NONE"]) {
      expect(typeOf(code)["@id"]).toBe(REAL_WORLD_DATA);
      expect(typeOf(code)["skos:prefLabel"]["@value"]).toBe("Real-world data");
    }
    expect(REAL_WORLD_DATA).toMatch(/\/ns\/dataset-type#REAL_WORLD_DATA$/);
    expect(typeOf(undefined)["@id"]).toBe(
      "http://publications.europa.eu/resource/authority/dataset-type/SYNTHETIC_DATA",
    );
  });

  it("writes a date the driver returns as a literal (DCAT-AP)", () => {
    const ds = toDataset({
      ds: {
        datasetId: "d",
        title: "D",
        // What Cypher's date('2026-11-15') reaches the serialiser as.
        issued: new neo4j.types.Date(2026, 11, 15),
        modified: "2026-11-24",
      },
      distributions: [],
      publisher: null,
      contact: null,
      hdab: null,
      variables: [],
    }) as Record<string, any>;
    expect(ds["dct:issued"]).toBe("2026-11-15");
    expect(ds["dct:modified"]).toBe("2026-11-24");
    const bare = toDataset({
      ds: { datasetId: "b", title: "B" },
      distributions: [],
      publisher: null,
      contact: null,
      hdab: null,
      variables: [],
    }) as Record<string, any>;
    expect(bare["dct:issued"]).toBeUndefined();
  });

  it("falls back to the Regulation and to non-public access", () => {
    const bare = toDataset({
      ds: { datasetId: "x", title: "X" },
      distributions: [],
      publisher: null,
      contact: null,
      hdab: null,
      variables: [],
    }) as Record<string, any>;
    expect(bare["dct:accessRights"]["@id"]).toMatch(/NON_PUBLIC$/);
    expect(bare["dcatap:applicableLegislation"][0]["@id"]).toBe(EHDS_ELI);
  });

  it("gives a shared agent one contact point, so many datasets name the same one", () => {
    const a = toDataset(fhir) as Record<string, any>;
    expect(a["healthdcatap:hdab"]["cv:contactPoint"]["@id"]).toBe(
      "did:web:medreg.de:hdab#contact-point",
    );
  });
});

// #1261: the German profiles (MII Kerndatensatz) a distribution's resources
// passed. Release 9 holds a Dataset's dct:conformsTo to the EU standard
// vocabulary (a Violation otherwise), not a Distribution's.
describe("German profiles on a distribution (#1261)", () => {
  const KDS =
    "https://www.medizininformatik-initiative.de/fhir/core/modul-person/StructureDefinition/Patient";
  const EU_FHIR =
    "https://hdeu-dcat.data.health.europa.eu/resource/authority/standard/FHIR";
  const dist = (d: Record<string, unknown>) =>
    (
      toDataset({
        ds: {
          datasetId: "g",
          title: "G",
          conformsTo: "http://hl7.org/fhir/R4",
        },
        distributions: [d],
        publisher: null,
        contact: null,
        hdab: null,
        variables: [],
      }) as Record<string, any>
    )["dcat:distribution"][0];

  it("names them after the EU standard, as dct:Standard", () => {
    expect(
      dist({ conformsTo: "http://hl7.org/fhir/R4", nationalProfiles: [KDS] })[
        "dct:conformsTo"
      ],
    ).toEqual([
      { "@id": EU_FHIR, "@type": "dct:Standard" },
      { "@id": KDS, "@type": "dct:Standard" },
    ]);
  });

  it("keeps the EU standard alone when there are none", () => {
    for (const nationalProfiles of [undefined, []]) {
      expect(
        dist({ conformsTo: "http://hl7.org/fhir/R4", nationalProfiles })[
          "dct:conformsTo"
        ],
      ).toEqual({ "@id": EU_FHIR, "@type": "dct:Standard" });
    }
  });

  it("never puts them on the dataset", () => {
    const [fhir] = records;
    const conformsTo = JSON.stringify(toDataset(fhir)["dct:conformsTo"]);
    expect(conformsTo).not.toContain("medizininformatik-initiative.de");
  });

  it("reads them from the distribution's CONFORMS_TO links", () => {
    expect(CATALOG_CYPHER).toContain(
      "[(dist)-[:CONFORMS_TO]->(np:NationalProfile) | np.canonical]",
    );
  });
});

describe("a dataset from an openEHR CDR (#1386 A6)", () => {
  const STD =
    "https://hdeu-dcat.data.health.europa.eu/resource/authority/standard/";
  const EPS =
    "https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/services/openehr/templates/EPS%20Patient%20Summary.opt";
  const described = (
    ds: Record<string, unknown>,
    distributions: Record<string, unknown>[] = [],
  ) =>
    toDataset({
      ds: { datasetId: "o", title: "O", ...ds },
      distributions,
      publisher: null,
      contact: null,
      hdab: null,
      variables: [],
    }) as Record<string, any>;

  it("names openEHR from the EU standard vocabulary", () => {
    expect(described({ conformsTo: "openEHR" })["dct:conformsTo"]).toEqual({
      "@id": STD + "OPENEHR",
      "@type": "dct:Standard",
    });
  });

  it("names every standard the data is in, once each, in order", () => {
    expect(
      described({
        conformsTo: "openEHR",
        conformsToStandards: ["openEHR", "FHIR R4", "OMOP CDM 5.4", "HL7 FHIR"],
      })["dct:conformsTo"],
    ).toEqual([
      { "@id": STD + "OPENEHR", "@type": "dct:Standard" },
      { "@id": STD + "FHIR", "@type": "dct:Standard" },
      { "@id": STD + "OMOP-CDM", "@type": "dct:Standard" },
    ]);
  });

  it("leaves out a standard the vocabulary has no term for", () => {
    expect(
      described({ conformsToStandards: ["openEHR", "a local format"] })[
        "dct:conformsTo"
      ],
    ).toEqual({ "@id": STD + "OPENEHR", "@type": "dct:Standard" });
  });

  it("names the templates on the distribution, after the standard", () => {
    expect(
      described({ conformsTo: "openEHR" }, [
        { conformsTo: "openEHR", templates: [EPS] },
      ])["dcat:distribution"][0]["dct:conformsTo"],
    ).toEqual([
      { "@id": STD + "OPENEHR", "@type": "dct:Standard" },
      { "@id": EPS, "@type": "dct:Standard" },
    ]);
  });

  it("reads the templates from the distribution's CONFORMS_TO links", () => {
    expect(CATALOG_CYPHER).toContain(
      "[(dist)-[:CONFORMS_TO]->(t:OpenEhrTemplate) | t.canonical]",
    );
  });
});
