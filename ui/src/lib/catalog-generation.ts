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
 * How a catalogue dataset was generated from another one (#1432): the OMOP
 * CDM extracts scripts/fhir-omop/catalog.py describes carry the
 * transformation and what was measured on the result, as properties
 * neo4j/register-omop-ig-catalogue.cypher writes. The proxy serialises the
 * same properties as prov:wasGeneratedBy and dqv:hasQualityMeasurement.
 */

export interface GeneratedBy {
  software: string;
  standard: string;
  standardUrl?: string | null;
  maps: string[];
  adapted: string[];
  sourceDatasets: string[];
}

export interface TableQuality {
  table: string;
  rows: number;
  rowsWithoutPerson: number;
  agreementWithHub: number | null;
}

/** The provenance properties neo4j/register-omop-ig-catalogue.cypher writes. */
export type GenerationProps = {
  provSoftware?: string | null;
  provStandard?: string | null;
  provStandardUrl?: string | null;
  provMaps?: string[] | null;
  provAdapted?: string[] | null;
  provSourceDatasets?: string[] | null;
  omopIgQuality?: string | null;
};

/** generatedBy and quality from the dataset's provenance properties, or nothing. */
export function generationOf(gen: GenerationProps | null | undefined): {
  generatedBy?: GeneratedBy;
  quality?: TableQuality[];
} {
  if (!gen?.provStandard) return {};
  let quality: TableQuality[] = [];
  try {
    const parsed: unknown = JSON.parse(gen.omopIgQuality ?? "[]");
    if (Array.isArray(parsed)) quality = parsed as TableQuality[];
  } catch {
    quality = [];
  }
  return {
    generatedBy: {
      software: gen.provSoftware ?? "",
      standard: gen.provStandard,
      standardUrl: gen.provStandardUrl ?? null,
      maps: gen.provMaps ?? [],
      adapted: gen.provAdapted ?? [],
      sourceDatasets: gen.provSourceDatasets ?? [],
    },
    quality,
  };
}
