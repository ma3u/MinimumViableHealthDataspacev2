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
 * HealthDCAT-AP Release 9 JSON-LD for the catalogue (#700, ADR-063, ADR-117).
 *
 * https://data.health.europa.eu/healthdcat-ap/releases/release-9/ extends
 * DCAT-AP 3.0 for the EHDS; Implementing Regulation (EU) 2026/2098 makes it the
 * form of every dataset description (Art. 77(4)). The values come from the
 * graph (neo4j/register-healthdcat-ap-r9.cypher writes them as vocabulary
 * codes); this module turns them into the vocabularies' IRIs and types every
 * object the way the official SHACL ranges expect. Every dataset the hub
 * serves is non-public, health data reached through an access body, and is
 * checked against the non-public shapes (scripts/healthdcat-ap/validate.py).
 */

/** Release 9 namespaces; healthdcatap is the official one since Release 9 (ADR-117). */
export const HEALTHDCAT_AP_CONTEXT = {
  adms: "http://www.w3.org/ns/adms#",
  csvw: "http://www.w3.org/ns/csvw#",
  cv: "http://data.europa.eu/m8g/",
  dcat: "http://www.w3.org/ns/dcat#",
  dcatap: "http://data.europa.eu/r5r/",
  dct: "http://purl.org/dc/terms/",
  dpv: "https://w3id.org/dpv#",
  dqv: "http://www.w3.org/ns/dqv#",
  eli: "http://data.europa.eu/eli/ontology#",
  foaf: "http://xmlns.com/foaf/0.1/",
  geodcatap: "http://data.europa.eu/930/",
  healthdcatap: "https://data.health.europa.eu/healthdcat-ap/ns/health/",
  prov: "http://www.w3.org/ns/prov#",
  rdfs: "http://www.w3.org/2000/01/rdf-schema#",
  skos: "http://www.w3.org/2004/02/skos/core#",
  vcard: "http://www.w3.org/2006/vcard/ns#",
  xsd: "http://www.w3.org/2001/XMLSchema#",
} as const;

export const RELEASE = "HealthDCAT-AP Release 9";

/**
 * The languages a description can carry besides English, the source language
 * (#782). A translation sits on the dataset as a property named with the
 * language as suffix: titleDe, descriptionDe, hdcatapKeywordsDe. DCAT-AP asks
 * for one value per language, each tagged with it.
 */
export const METADATA_LANGUAGES = ["de", "fr", "nl", "es"] as const;

/** The Regulation every description and distribution names. */
export const EHDS_ELI = "http://data.europa.eu/eli/reg/2025/327/oj";

const NAL = {
  healthCategory:
    "https://hdeu-dcat.data.health.europa.eu/resource/authority/healthcategories/",
  codingSystem:
    "https://hdeu-dcat.data.health.europa.eu/resource/authority/coding-system/",
  accessRight: "http://publications.europa.eu/resource/authority/access-right/",
  datasetType: "http://publications.europa.eu/resource/authority/dataset-type/",
  dataTheme: "http://publications.europa.eu/resource/authority/data-theme/",
  fileType: "http://publications.europa.eu/resource/authority/file-type/",
  healthTheme:
    "https://hdeu-dcat.data.health.europa.eu/resource/authority/health-theme/",
  language: "http://publications.europa.eu/resource/authority/language/",
  country: "http://publications.europa.eu/resource/authority/country/",
  continent: "http://publications.europa.eu/resource/authority/continent/",
  publisherType:
    "https://hdeu-dcat.data.health.europa.eu/resource/authority/publisher-type/",
  standard:
    "https://hdeu-dcat.data.health.europa.eu/resource/authority/standard/",
  mediaType: "https://www.iana.org/assignments/media-types/",
  frequency: "http://publications.europa.eu/resource/authority/frequency/",
  availability:
    "http://publications.europa.eu/resource/authority/planned-availability/",
};

/**
 * English labels of the HealthDCAT-AP concepts the hub uses. DCAT-AP wants a
 * skos:prefLabel on every concept a description names, and the published
 * scheme documents of these two vocabularies carry none (only each concept's
 * own document does), so the description states them.
 */
const HEALTH_CATEGORY_LABELS: Record<string, string> = {
  EHRS: "Electronic health data from EHRs",
  DIOH: "Data on factors impacting on health, including socio-economic, environmental and behavioural determinants of health",
  NRPE: "Aggregated data on healthcare needs, resources allocated to healthcare, the provision of and access to healthcare, healthcare expenditure and financing",
  RPDG: "Data on pathogens that impact human health",
  HRAD: "Healthcare-related administrative data, including on dispensations, reimbursement claims and reimbursements",
  HGPD: "Human genetic, epigenomic and genomic data",
  HPML: "Other human molecular data such as proteomic, transcriptomic, metabolomic, lipidomic and other omic data",
  PGEH: "Personal electronic health data automatically generated through medical devices",
  WELA: "Data from wellness applications",
  IDHP: "Data on professional status, and on the specialisation and institution of health professionals involved in the treatment of a natural person",
  PHDR: "Data from population-based health data registries such as public health registries",
  MRMR: "Data from medical registries and mortality registries",
  EHCT: "Data from clinical trials, clinical studies, clinical investigations and performance studies",
  EMRD: "Other health data from medical devices",
  RMMD: "Data from registries for medicinal products and medical devices",
  RQSH: "Data from research cohorts, questionnaires and surveys related to health, after the first publication of the related results",
  EINS: "Health data from biobanks and associated databases",
};
const HEALTH_THEME_LABELS: Record<string, string> = {
  ANTIMICROBIAL_CONTROL: "Antimicrobial resistance & infection control",
  CANCER_DISEASE: "Cancer",
  ENVIRONMENTAL_HEALTH:
    "Environmental, occupational & radiation health (incl. WASH & urban)",
  HEALTH_PRODUCTS: "Health products, technologies, data & research",
  HEALTH_SYSTEMS: "Health systems, quality, care models & determinants",
  LIFECOURSE_HEALTH:
    "Life-course health: maternal, newborn, child, adolescent & ageing",
  MENTAL_HEALTH: "Mental, neurological & substance use",
  NONCOMMUNICABLE_DISEASES:
    "Noncommunicable diseases – metabolic & cardiopulmonary",
  RESPIRATORY_DISEASES: "Respiratory infectious diseases",
  SENSORY_HEALTH: "Oral, eye & sensory health",
};

/** The EU vocabulary concepts every description names. */
const EU_LABELS: Record<string, string> = {
  HEAL: "Health",
  SYNTHETIC_DATA: "Synthetic data",
  STABLE: "stable",
};
const FREQUENCY_LABELS: Record<string, string> = {
  ANNUAL: "annual",
  DAILY: "daily",
  IRREG: "irregular",
  MONTHLY: "monthly",
  QUARTERLY: "quarterly",
  WEEKLY: "weekly",
};

/**
 * Geographical coverage, mandatory in TEHDAS2 D5.1 for sensitive data (#1033).
 * The graph and the editor store ISO 3166-1 alpha-2 codes, a subdivision such
 * as US-MA (its country is what the EU vocabulary has), or a continent; the
 * EU country vocabulary is keyed by alpha-3. Only the places the hub's
 * datasets cover are listed; scripts/healthdcat-ap/release-9/vocabularies.ttl
 * holds the same concepts for the SHACL check. A code not listed is left out.
 */
const COUNTRIES: Record<string, [string, string]> = {
  BE: ["BEL", "Belgium"],
  DE: ["DEU", "Germany"],
  DK: ["DNK", "Denmark"],
  ES: ["ESP", "Spain"],
  FI: ["FIN", "Finland"],
  FR: ["FRA", "France"],
  GB: ["GBR", "United Kingdom"],
  UK: ["GBR", "United Kingdom"],
  NL: ["NLD", "Netherlands"],
  NO: ["NOR", "Norway"],
  PT: ["PRT", "Portugal"],
  SE: ["SWE", "Sweden"],
  US: ["USA", "United States"],
};
const CONTINENTS: Record<string, string> = {
  EUROPE: "Europe",
  AFRICA: "Africa",
};

/** ISO 639-1, as the editor asks for it, to the EU language vocabulary. */
const LANGUAGES: Record<string, string> = {
  bg: "BUL",
  cs: "CES",
  da: "DAN",
  de: "DEU",
  el: "ELL",
  en: "ENG",
  es: "SPA",
  et: "EST",
  fi: "FIN",
  fr: "FRA",
  ga: "GLE",
  hr: "HRV",
  hu: "HUN",
  it: "ITA",
  lt: "LIT",
  lv: "LAV",
  mt: "MLT",
  nl: "NLD",
  pl: "POL",
  pt: "POR",
  ro: "RON",
  sk: "SLK",
  sl: "SLV",
  sv: "SWE",
};

/**
 * The publisher type (D5.1), from the HealthDCAT-AP publisher-type
 * vocabulary. The participant's own type decides, so an agent many datasets
 * name has one type; the dataset's stated type stands in when the
 * participant has none.
 */
const PUBLISHER_TYPES: Record<string, string> = {
  CLINIC: "healthcare-providers",
  DATA_HOLDER: "healthcare-providers",
  DATAHOLDER: "healthcare-providers",
  HDAB: "national-authority",
  HEALTHDATAACCESSBODY: "national-authority",
  CRO: "research-institute-org",
  DATA_USER: "research-institute-org",
  DATAUSER: "research-institute-org",
  RESEARCHER: "research-institute-org",
  INSURER: "health-insurance-company-org",
};
const PUBLISHER_TYPE_LABELS: Record<string, string> = {
  "healthcare-providers": "Healthcare Providers",
  "national-authority": "National authority",
  "research-institute-org": "Research institute/organisation",
  "health-insurance-company-org": "Health insurance company/organisation",
};

/** The licences the seeds name, as the IRIs of their texts. */
const LICENCES: Record<string, string> = {
  "CC-BY-4.0": "https://creativecommons.org/licenses/by/4.0/",
  "CC-BY-SA-4.0": "https://creativecommons.org/licenses/by-sa/4.0/",
  "CC-BY-NC-4.0": "https://creativecommons.org/licenses/by-nc/4.0/",
  "CC-BY-NC-SA-4.0": "https://creativecommons.org/licenses/by-nc-sa/4.0/",
  "CC-BY-NC-ND-4.0": "https://creativecommons.org/licenses/by-nc-nd/4.0/",
  "CC0-1.0": "https://creativecommons.org/publicdomain/zero/1.0/",
  "OGL-UK-3.0":
    "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
};

/** A concept of a vocabulary, typed and labelled as DCAT-AP expects. */
function concept(base: string, code: string, labels?: Record<string, string>) {
  return {
    "@id": base + code,
    "@type": "skos:Concept",
    ...(labels?.[code]
      ? { "skos:prefLabel": { "@value": labels[code], "@language": "en" } }
      : {}),
  };
}

/** A format as the graph writes it, to the EU file-type vocabulary. */
const FILE_TYPES: [RegExp, string][] = [
  [/json-ld|ld\+json/i, "JSON_LD"],
  [/parquet/i, "PARQUET"],
  [/turtle/i, "RDF_TURTLE"],
  [/csv/i, "CSV"],
  [/json|fhir/i, "JSON"],
];

/** A standard as the graph writes it, to the HealthDCAT-AP Standard vocabulary. */
const STANDARDS: [RegExp, string][] = [
  [/openehr/i, "OPENEHR"],
  [/omop|ohdsi/i, "OMOP-CDM"],
  [/fhir/i, "FHIR"],
];

function fromList(table: [RegExp, string][], v: unknown): string | undefined {
  if (v == null || v === "") return undefined;
  return table.find(([re]) => re.test(String(v)))?.[1];
}

/** dct:format: the file-type IRI, or nothing for a format the vocabulary lacks. */
function fileType(...values: unknown[]) {
  for (const v of values) {
    const code = fromList(FILE_TYPES, v);
    if (code)
      return { "@id": NAL.fileType + code, "@type": "dct:MediaTypeOrExtent" };
  }
  return undefined;
}

/** dct:conformsTo: the Standard IRI, typed as the range asks. */
function standard(v: unknown) {
  const code = fromList(STANDARDS, v);
  return code
    ? { "@id": NAL.standard + code, "@type": "dct:Standard" }
    : undefined;
}

/**
 * A dataset's dct:conformsTo: its `conformsToStandards` when it names more
 * than one (a dataset from an openEHR CDR is openEHR at the source, FHIR R4
 * in the graph and OMOP CDM after the transform, #1386 A6), else its
 * `conformsTo`. Each a Standard from the EU vocabulary, once.
 */
function datasetStandards(ds: Props) {
  const many = list(ds.conformsToStandards);
  if (!many.length) return standard(ds.conformsTo);
  const seen = new Set<string>();
  const out = many
    .map(standard)
    .filter((s): s is { "@id": string; "@type": string } => {
      if (!s || seen.has(s["@id"])) return false;
      seen.add(s["@id"]);
      return true;
    });
  return out.length > 1 ? out : out[0];
}

/**
 * A distribution's dct:conformsTo: the EU standard, and the German profiles
 * (MII Kerndatensatz) its resources passed (#1261). Release 9 restricts a
 * Dataset's dct:conformsTo to the EU standard vocabulary, not a
 * Distribution's, and DCAT-AP puts a schema or profile there.
 * neo4j/register-national-profiles.cypher writes the CONFORMS_TO links.
 */
function distributionStandards(d: Props) {
  // The German profiles its resources passed, and the openEHR templates a
  // distribution of a CDR's data is in (#1386 A6): both via CONFORMS_TO.
  const profiles = [...list(d.nationalProfiles), ...list(d.templates)]
    .map(String)
    .sort()
    .map((c) => ({ "@id": c, "@type": "dct:Standard" }));
  const eu = standard(d.conformsTo);
  if (!profiles.length) return eu;
  return eu ? [eu, ...profiles] : profiles;
}

/** dcat:mediaType: an IANA media type as its registry IRI. */
function mediaType(...values: unknown[]) {
  const mt = values
    .map((v) => String(v ?? ""))
    .find((v) => /^[a-z]+\/[\w.+-]+$/i.test(v));
  return mt
    ? { "@id": NAL.mediaType + mt, "@type": "dct:MediaType" }
    : undefined;
}

/** Where a dataset's description lives; the IRI of the dcat:Dataset. */
const BASE = process.env.CATALOG_BASE_URL ?? "https://ehds.mabu.red";
/** Where the public information of the access body is (Art. 58). */
const HDAB_PAGE = `${BASE}/information`;
/** What the hub implements of the Regulation, on the static documentation. */
const DOCS_PAGE =
  "https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/ehds";

type Props = Record<string, unknown>;

export interface VariablesColumn {
  name: string;
  title: string;
  description: string;
  datatype: string;
}
export interface VariablesTable {
  tableId: string;
  name: string;
  title: string;
  columns: VariablesColumn[];
}
export interface VariablesGroup {
  groupId: string;
  title: string;
  tables: VariablesTable[];
}

/** One dataset as the catalogue query returns it. */
export interface DatasetRecord {
  ds: Props;
  distributions: Props[];
  publisher: Props | null;
  contact: Props | null;
  hdab: Props | null;
  variables: VariablesGroup[];
}

const iri = (id: string) => ({ "@id": id });
const DPV = "https://w3id.org/dpv#";
const nonNegative = (v: unknown) => {
  const n = Number((v as { toNumber?: () => number })?.toNumber?.() ?? v);
  return Number.isFinite(n) && n >= 0
    ? { "@value": String(Math.trunc(n)), "@type": "xsd:nonNegativeInteger" }
    : undefined;
};
const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(String) : v == null || v === "" ? [] : [String(v)];
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const suffix = (lang: string) => lang[0].toUpperCase() + lang.slice(1);

type Tagged = { "@value": string; "@language": string };

/**
 * A text in English and in every language the dataset has it in, each value
 * tagged with its language; one value stays a single object. `fallback` is
 * the property that stands in for a missing one, in the same language (a
 * description falls back to the title).
 */
function inLanguages(ds: Props, key: string, fallback?: string) {
  const values: Tagged[] = [];
  for (const lang of ["en", ...METADATA_LANGUAGES]) {
    const name = (k: string) => (lang === "en" ? k : k + suffix(lang));
    const v = ds[name(key)] ?? (fallback ? ds[name(fallback)] : undefined);
    if (v != null && v !== "") {
      values.push({ "@value": String(v), "@language": lang });
    }
  }
  return values.length === 1 ? values[0] : values;
}

/** The keywords in English and in every language the dataset has them in. */
function keywords(ds: Props): Tagged[] {
  return ["en", ...METADATA_LANGUAGES].flatMap((lang) =>
    list(
      ds[lang === "en" ? "hdcatapKeywords" : "hdcatapKeywords" + suffix(lang)],
    ).map((k) => ({ "@value": k, "@language": lang })),
  );
}

/** One table's figures in an extract the FHIR to OMOP IG's maps made (#1432). */
interface TableQuality {
  table: string;
  rows: number;
  rowsWithoutPerson: number;
  agreementWithHub: number | null;
}

/** The metrics a researcher reads about such an extract, as dqv:Metric IRIs. */
export const OMOP_IG_METRICS = {
  agreementWithHub: `${BASE}/ns/omop-ig#agreementWithHubTransform`,
  rowsWithoutPerson: `${BASE}/ns/omop-ig#rowsWithoutPerson`,
} as const;

function tableQuality(value: unknown): TableQuality[] {
  if (typeof value !== "string" || !value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? (parsed as TableQuality[]) : [];
  } catch {
    return [];
  }
}

/**
 * How a dataset was made from another one: the transformation
 * (prov:wasGeneratedBy), which used the source dataset and the IG, and what
 * was measured on the result (dqv:hasQualityMeasurement). Not dct:source:
 * DCAT-AP wants its object described as a full dcat:Dataset, and the source
 * has its own entry in the catalogue. Only datasets generated by
 * scripts/fhir-omop/catalog.py carry it; the Art. 78 quality label
 * (dqv:hasQualityAnnotation, #697) stays out.
 */
function generation(ds: Props): Record<string, unknown> {
  if (!ds.provStandard) return {};
  const sources = list(ds.provSourceDatasets).map((s) => ({
    "@id": datasetIri(s),
  }));
  const maps = list(ds.provMaps);
  const adapted = list(ds.provAdapted);
  const measurements = tableQuality(ds.omopIgQuality).flatMap((q) => [
    ...(q.agreementWithHub === null || q.agreementWithHub === undefined
      ? []
      : [
          {
            "@type": "dqv:QualityMeasurement",
            "dqv:isMeasurementOf": {
              "@id": OMOP_IG_METRICS.agreementWithHub,
              "@type": "dqv:Metric",
            },
            "dqv:value": {
              "@value": String(q.agreementWithHub),
              "@type": "xsd:decimal",
            },
            "rdfs:label": {
              "@value": `${q.table}: share of rows equal to the hub's own FHIR to OMOP transform`,
              "@language": "en",
            },
          },
        ]),
    {
      "@type": "dqv:QualityMeasurement",
      "dqv:isMeasurementOf": {
        "@id": OMOP_IG_METRICS.rowsWithoutPerson,
        "@type": "dqv:Metric",
      },
      "dqv:value": {
        "@value": String(q.rowsWithoutPerson),
        "@type": "xsd:integer",
      },
      "rdfs:label": {
        "@value": `${q.table}: rows without a person, of ${q.rows}`,
        "@language": "en",
      },
    },
  ]);
  return {
    "prov:wasGeneratedBy": {
      "@type": "prov:Activity",
      "rdfs:label": {
        "@value": `Transformed from FHIR R4 to OMOP CDM 5.4 with the StructureMaps of ${String(
          ds.provStandard,
        )}`,
        "@language": "en",
      },
      "rdfs:comment": {
        "@value":
          `Maps that gave rows: ${maps.join(", ") || "none"}.` +
          (adapted.length
            ? ` Run on a copy of the FHIR adapted for the maps: ${adapted.join(
                ", ",
              )}.`
            : ""),
        "@language": "en",
      },
      "prov:used": [
        ...sources,
        ...(ds.provStandardUrl ? [iri(String(ds.provStandardUrl))] : []),
      ],
      "prov:wasAssociatedWith": {
        "@type": "prov:SoftwareAgent",
        "rdfs:label": String(ds.provSoftware ?? "unknown"),
      },
    },
    "dqv:hasQualityMeasurement": measurements.length ? measurements : undefined,
  };
}

/** The IRI of a dataset's description. */
export function datasetIri(id: string): string {
  return `${BASE}/catalog/datasets/${encodeURIComponent(id)}`;
}

function agent(p: Props, role: string) {
  const name = String(p.name ?? p.legalName ?? role);
  const id = String(p.participantId ?? p.did ?? `${BASE}/agents/${slug(name)}`);
  return {
    "@id":
      id.startsWith("http") || id.startsWith("did:")
        ? id
        : `${BASE}/agents/${slug(id)}`,
    "@type": "foaf:Agent",
    "foaf:name": name,
  };
}

function variablesGroup(g: VariablesGroup) {
  return {
    "@id": `${BASE}/catalog/variables/${encodeURIComponent(g.groupId)}`,
    "@type": "csvw:TableGroup",
    "dct:title": g.title,
    "csvw:table": g.tables.map((t) => {
      const table = `${BASE}/catalog/variables/${encodeURIComponent(
        t.tableId,
      )}`;
      return {
        "@id": table,
        "@type": "csvw:Table",
        "dct:title": t.title,
        // Datasets share a table, so its columns are named: a blank node
        // would be a new column for every dataset that names the table.
        "csvw:column": t.columns.map((c) => ({
          "@id": `${table}#${encodeURIComponent(c.name)}`,
          "@type": "csvw:Column",
          "csvw:name": c.name,
          "csvw:title": c.title,
          "dct:description": c.description,
          "csvw:datatype": c.datatype,
        })),
      };
    }),
  };
}

/** dct:spatial: the EU country or continent concepts of the stored codes. */
function spatial(v: unknown) {
  const places = new Map<string, Record<string, unknown>>();
  for (const raw of list(v)) {
    const code = raw.trim().toUpperCase();
    const country = COUNTRIES[code.split("-")[0]];
    const [id, label] = CONTINENTS[code]
      ? [NAL.continent + code, CONTINENTS[code]]
      : country
        ? [NAL.country + country[0], country[1]]
        : [undefined, undefined];
    if (id)
      places.set(id, {
        "@id": id,
        "@type": "dct:Location",
        "skos:prefLabel": { "@value": label, "@language": "en" },
      });
  }
  return places.size ? [...places.values()] : undefined;
}

/** dct:language: the stored ISO 639-1 codes, English when none is known. */
function languages(v: unknown) {
  const codes = [
    ...new Set(
      list(v)
        .map((l) => LANGUAGES[l.trim().toLowerCase().slice(0, 2)])
        .filter(Boolean),
    ),
  ];
  return (codes.length ? codes : ["ENG"]).map((c) => ({
    "@id": NAL.language + c,
    "@type": "dct:LinguisticSystem",
  }));
}

/** The purposes the holder states, besides the scientific research the offer is for. */
function purposes(v: unknown) {
  const stated = list(v)
    .flatMap((p) => p.split(/\s*[·;,]\s*/))
    .map((p) => p.trim())
    .filter((p) => p && !/^scientific research$/i.test(p));
  return [
    { "@id": `${DPV}ScientificResearch`, "@type": "dpv:Purpose" },
    ...[...new Set(stated)].map((p) => ({
      "@type": "dpv:Purpose",
      "rdfs:label": { "@value": p, "@language": "en" },
    })),
  ];
}

/** dct:type of the publisher, or nothing when neither side states one. */
function publisherType(participant: Props, ds: Props) {
  const key = (v: unknown) =>
    String(v ?? "")
      .toUpperCase()
      .replace(/[\s-]+/g, "");
  const code =
    PUBLISHER_TYPES[key(participant.participantType)] ??
    PUBLISHER_TYPES[key(participant.role)] ??
    PUBLISHER_TYPES[key(ds.hdcatapPublisherType)];
  return code
    ? concept(NAL.publisherType, code, PUBLISHER_TYPE_LABELS)
    : undefined;
}

/** A dct:PeriodOfTime, when both ends are known. */
function period(start: unknown, end: unknown) {
  return start && end
    ? {
        "@type": "dct:PeriodOfTime",
        "dcat:startDate": { "@value": String(start), "@type": "xsd:date" },
        "dcat:endDate": { "@value": String(end), "@type": "xsd:date" },
      }
    : undefined;
}

/**
 * ADR-114: the EU dataset-type list has no concept for a real-world source,
 * and the non-public profile requires a dct:type, so such a source has the
 * hub's own (a SHACL Warning, not a Violation). "NONE" is what graphs seeded
 * under ADR-094 decision 2.1 still say.
 */
export const REAL_WORLD_DATA = `${BASE}/ns/dataset-type#REAL_WORLD_DATA`;

function datasetType(code: unknown) {
  const c = String(code ?? "SYNTHETIC_DATA");
  return c === "REAL_WORLD_DATA" || c === "NONE"
    ? {
        "@id": REAL_WORLD_DATA,
        "@type": "skos:Concept",
        "skos:prefLabel": { "@value": "Real-world data", "@language": "en" },
      }
    : concept(NAL.datasetType, c, EU_LABELS);
}

/**
 * A date as the literal DCAT-AP wants. The seeds write some with Cypher's
 * date(), which the driver returns as an object of { low, high } integers;
 * String() gives its ISO form, and leaves a date stored as text as it is.
 */
function dateLiteral(value: unknown): string | undefined {
  return value === null || value === undefined ? undefined : String(value);
}

/** A dcat:Dataset in Release 9, for the non-public profile. */
export function toDataset(r: DatasetRecord): Record<string, unknown> {
  const ds = r.ds;
  const id = String(ds.dctIdentifier ?? ds.datasetId);
  const legislation = list(ds.hdcatapApplicableLegislation);
  const structured = ds.hdcatapHasStructuredData !== false;
  const out: Record<string, unknown> = {
    "@id": datasetIri(id),
    "@type": "dcat:Dataset",
    "dct:identifier": id,
    "dct:title": inLanguages(ds, "title"),
    "dct:description": inLanguages(ds, "description", "title"),
    "dct:accessRights": {
      "@id": NAL.accessRight + String(ds.hdcatapAccessRights ?? "NON_PUBLIC"),
      "@type": "dct:RightsStatement",
    },
    "dcatap:applicableLegislation": (legislation.length
      ? legislation
      : [EHDS_ELI]
    ).map((l) => ({ "@id": l, "@type": "eli:LegalResource" })),
    "dct:type": datasetType(ds.hdcatapDctType),
    "dcat:theme": concept(NAL.dataTheme, "HEAL", EU_LABELS),
    "dcat:keyword": keywords(ds),
    "dct:provenance": {
      "@type": "dct:ProvenanceStatement",
      "rdfs:label": String(ds.hdcatapProvenance ?? "Synthetic data"),
    },
    "healthdcatap:healthCategory": list(ds.hdcatapHealthCategories).map((c) =>
      concept(NAL.healthCategory, c, HEALTH_CATEGORY_LABELS),
    ),
    "healthdcatap:healthTheme": list(ds.hdcatapHealthThemes).map((c) =>
      concept(NAL.healthTheme, c, HEALTH_THEME_LABELS),
    ),
    "dct:language": languages(ds.language),
    "dct:spatial": spatial(ds.dctSpatial),
    "dcat:landingPage": {
      "@id": `${BASE}/data/discover?dataset=${encodeURIComponent(id)}`,
      "@type": "foaf:Document",
    },
    // Offered for secondary use under an Art. 68 data permit, for research,
    // and the further purposes the holder states (D5.1, #1033).
    "dpv:hasPurpose": purposes(ds.hdcatapPurpose),
    "dpv:hasLegalBasis": {
      "@id": `${BASE}/legal-basis/ehds-data-permit`,
      "@type": "dpv:LegalBasis",
      "rdfs:label":
        "Data permit of a health data access body, Regulation (EU) 2025/327, Art. 68",
      "dct:source": iri(EHDS_ELI),
    },
    "healthdcatap:hasCodingSystem": list(ds.hdcatapCodingSystems).map((c) => ({
      "@id": NAL.codingSystem + c,
      "@type": "dct:Standard",
    })),
    "healthdcatap:hasStructuredData": {
      "@value": String(structured),
      "@type": "xsd:boolean",
    },
    "healthdcatap:numberOfRecords": nonNegative(ds.hdcatapNumberOfRecords),
    "healthdcatap:numberOfUniqueIndividuals": nonNegative(
      ds.hdcatapNumberOfUniqueIndividuals,
    ),
    "healthdcatap:minTypicalAge": nonNegative(ds.hdcatapMinTypicalAge),
    "healthdcatap:maxTypicalAge": nonNegative(ds.hdcatapMaxTypicalAge),
    "dct:temporal": period(ds.dctTemporalStart, ds.dctTemporalEnd),
    "healthdcatap:retentionPeriod": period(
      ds.hdcatapRetentionStart,
      ds.hdcatapRetentionEnd,
    ),
    "healthdcatap:populationCoverage": ds.hdcatapPopulationCoverage
      ? { "@value": String(ds.hdcatapPopulationCoverage), "@language": "en" }
      : undefined,
    "healthdcatap:hasCodeValues": list(ds.hdcatapCodeValues),
    "dct:accrualPeriodicity": ds.hdcatapAccrualPeriodicity
      ? {
          ...concept(
            NAL.frequency,
            String(ds.hdcatapAccrualPeriodicity),
            FREQUENCY_LABELS,
          ),
          "@type": ["skos:Concept", "dct:Frequency"],
        }
      : undefined,
    "dcat:temporalResolution": ds.hdcatapTemporalResolution
      ? {
          "@value": String(ds.hdcatapTemporalResolution),
          "@type": "xsd:duration",
        }
      : undefined,
    "dct:license": LICENCES[String(ds.license)]
      ? { "@id": LICENCES[String(ds.license)], "@type": "dct:LicenseDocument" }
      : undefined,
    "foaf:page": { "@id": DOCS_PAGE, "@type": "foaf:Document" },
    "dct:issued": dateLiteral(ds.issued),
    "dct:modified": dateLiteral(ds.modified),
    "dct:conformsTo": datasetStandards(ds),
  };
  // Aggregate statistics, where the dataset's patients are in the graph and
  // so in the hub's OMOP CDM analytics (neo4j/register-healthdcat-ap-r9.cypher).
  if (ds.hdcatapAnalyticsURL) {
    out["healthdcatap:analytics"] = {
      "@type": "dcat:Distribution",
      "dct:title":
        "Aggregate statistics of the hub's OMOP CDM data, which include this dataset",
      "dcat:accessURL": iri(String(ds.hdcatapAnalyticsURL)),
      "dcatap:applicableLegislation": {
        "@id": EHDS_ELI,
        "@type": "eli:LegalResource",
      },
    };
  }
  Object.assign(out, generation(ds));
  if (structured && r.variables.length) {
    out["healthdcatap:hasVariables"] = r.variables.map(variablesGroup);
  }
  // An agent is shared by many datasets: its contact point has its own IRI,
  // so every dataset that names the agent names the same single contact point
  // (the shapes allow exactly one per agent).
  if (r.hdab) {
    const a = agent(r.hdab, "Health data access body");
    out["healthdcatap:hdab"] = {
      ...a,
      "cv:contactPoint": {
        "@id": `${a["@id"]}#contact-point`,
        "@type": "cv:ContactPoint",
        "cv:contactPage": iri(HDAB_PAGE),
      },
    };
  }
  if (r.publisher) {
    const a = agent(r.publisher, "Health data holder");
    // The holder keeps the data: it is also the custodian (geodcatap:custodian).
    // Release 9 makes the custodian state, exactly once, whether it is a
    // trusted health data holder (Art. 72(2), 72(7)). The hub's Art. 72
    // designation (neo4j/seed-compliance-matrix.cypher) sets trustedHolder on
    // the participant; anyone else is not one, which is the default (ADR-117).
    out["geodcatap:custodian"] = {
      "@id": a["@id"],
      "healthdcatap:trustedHealthDataHolder":
        r.publisher.trustedHolder === true,
    };
    out["dct:publisher"] = {
      ...a,
      "dct:type": publisherType(r.publisher, ds),
      "cv:contactPoint": {
        "@id": `${a["@id"]}#contact-point`,
        "@type": "cv:ContactPoint",
        ...(r.contact?.email
          ? { "cv:email": String(r.contact.email) }
          : { "cv:contactPage": iri(HDAB_PAGE) }),
      },
    };
  }
  if (r.contact) {
    out["dcat:contactPoint"] = {
      "@type": "vcard:Kind",
      "vcard:fn": r.contact.name,
      ...(r.contact.email
        ? { "vcard:hasEmail": iri(`mailto:${r.contact.email}`) }
        : { "vcard:hasURL": iri(HDAB_PAGE) }),
    };
  }
  out["dcat:distribution"] = r.distributions.map((d) => {
    const dl = list(d.hdcatapApplicableLegislation);
    return {
      "@type": "dcat:Distribution",
      "dcat:accessURL": d.accessURL ? iri(String(d.accessURL)) : undefined,
      "dcat:downloadURL": d.downloadURL
        ? iri(String(d.downloadURL))
        : undefined,
      "dcatap:applicableLegislation": (dl.length ? dl : [EHDS_ELI]).map(
        (l) => ({
          "@id": l,
          "@type": "eli:LegalResource",
        }),
      ),
      "dcat:mediaType": mediaType(d.mediaType, d.format),
      "dct:format": fileType(d.format, d.mediaType),
      "dct:conformsTo": distributionStandards(d),
      "dct:title": d.title ?? d.name,
      "dct:description":
        "Reached through the health data access body, under a data permit (Regulation (EU) 2025/327, Art. 68)",
      "dcatap:availability": concept(NAL.availability, "STABLE", EU_LABELS),
    };
  });
  return out;
}

/** The dcat:Catalog with its datasets. */
export function toCatalog(records: DatasetRecord[]): Record<string, unknown> {
  return {
    "@context": HEALTHDCAT_AP_CONTEXT,
    "@id": `${BASE}/catalog`,
    "@type": "dcat:Catalog",
    "dct:title": [
      {
        "@value": "EHDS integration hub, HealthDCAT-AP catalogue",
        "@language": "en",
      },
      {
        "@value": "EHDS-Integrationshub, HealthDCAT-AP-Katalog",
        "@language": "de",
      },
    ],
    "dct:description": [
      {
        "@value": `Health datasets of the hub, described in ${RELEASE}. All are synthetic.`,
        "@language": "en",
      },
      {
        "@value": `Gesundheitsdatensätze des Hubs, beschrieben in ${RELEASE}. Alle sind synthetisch.`,
        "@language": "de",
      },
    ],
    "dcatap:applicableLegislation": {
      "@id": EHDS_ELI,
      "@type": "eli:LegalResource",
    },
    // DCAT-AP: a catalogue has a publisher, the operator of the hub.
    "dct:publisher": {
      "@id": `${BASE}/agents/operator`,
      "@type": "foaf:Agent",
      "foaf:name": "EHDS integration hub operator",
    },
    "dct:conformsTo": iri(
      "https://data.health.europa.eu/healthdcat-ap/releases/release-9/",
    ),
    "dcat:themeTaxonomy": iri(
      "http://publications.europa.eu/resource/authority/data-theme",
    ),
    "dcat:dataset": records.map(toDataset),
  };
}

/** The query that reads what toDataset needs, for all datasets or one. */
export const CATALOG_CYPHER = `
  MATCH (ds:HealthDataset)
  WHERE $datasetId IS NULL OR ds.dctIdentifier = $datasetId OR ds.datasetId = $datasetId
  OPTIONAL MATCH (ds)-[:HAS_DISTRIBUTION]->(dist:Distribution)
  WITH ds, collect(DISTINCT dist {.*, nationalProfiles:
    [(dist)-[:CONFORMS_TO]->(np:NationalProfile) | np.canonical],
    templates: [(dist)-[:CONFORMS_TO]->(t:OpenEhrTemplate) | t.canonical]}) AS distributions
  OPTIONAL MATCH (ds)-[:PUBLISHED_BY]->(pub)
  WITH ds, distributions, head(collect(properties(pub))) AS publisher
  OPTIONAL MATCH (ds)-[:HAS_CONTACT_POINT]->(cp:ContactPoint)
  WITH ds, distributions, publisher, head(collect(properties(cp))) AS contact
  OPTIONAL MATCH (hdab:Participant)-[:GOVERNS]->(ds)
  WITH ds, distributions, publisher, contact, head(collect(properties(hdab))) AS hdab
  OPTIONAL MATCH (ds)-[:HAS_VARIABLES]->(tg:VariablesTableGroup)
  OPTIONAL MATCH (tg)-[:HAS_TABLE]->(tb:VariablesTable)
  OPTIONAL MATCH (tb)-[:HAS_COLUMN]->(col:VariablesColumn)
  WITH ds, distributions, publisher, contact, hdab, tg, tb,
       collect(col {.name, .title, .description, .datatype}) AS columns
  WITH ds, distributions, publisher, contact, hdab, tg,
       collect(CASE WHEN tb IS NULL THEN NULL ELSE
         {tableId: tb.tableId, name: tb.name, title: tb.title, columns: columns} END) AS tables
  WITH ds, distributions, publisher, contact, hdab,
       collect(CASE WHEN tg IS NULL THEN NULL ELSE
         {groupId: tg.groupId, title: tg.title, tables: tables} END) AS variables
  RETURN properties(ds) AS ds, distributions, publisher, contact, hdab, variables
  ORDER BY coalesce(ds.datasetId, ds.dctIdentifier)`;
