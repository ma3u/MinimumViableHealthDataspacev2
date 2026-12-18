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
 * The sample of what the FHIR facade serves (#1144), built from fixed graph
 * rows (scripts/eehrxf/samples/facade/graph-rows.json) by the mapper the
 * routes use. scripts/eehrxf/validate.py validates its entries as the source
 * `facade`; __tests__/fhir-facade-sample.test.ts keeps the committed sample
 * equal to what this builds, so a change to the mapper without a new
 * validation run fails a test.
 */
import { applyCareActors, type ActorLink } from "../src/care-actors.js";
import { applyMappedCodings, type MappedCoding } from "../src/code-mappings.js";
import { fhirIdOf, toFhirEntry, toFhirResource } from "../src/fhir-resource.js";

type Props = Record<string, unknown>;

export interface GraphRows {
  $comment?: string;
  patients: Array<{
    patient: Props;
    records: Array<{ type: string; properties: Props }>;
  }>;
  /** The CodeMappings the graph holds for these records' codes (#1219). */
  mappings?: MappedCoding[];
  /** The Practitioners, organisations and devices the records link to (#1217). */
  actors?: ActorLink[];
}

/** The base the data plane calls the facade at on compose. */
export const SAMPLE_BASE = "http://neo4j-proxy:9090/fhir";

/** A collection Bundle of every resource the rows give, patient by patient. */
export function facadeSample(rows: GraphRows) {
  const links = rows.actors ?? [];
  // A Bundle lists each fullUrl once (bdl-7): an organisation two patients'
  // records name is served with the first.
  const served = new Set<string>();
  const entry = rows.patients.flatMap(({ patient, records }) => {
    const pid = fhirIdOf(patient);
    const own = records.map((r) =>
      toFhirEntry(toFhirResource(r.type, r.properties, pid), SAMPLE_BASE),
    );
    // Who and what produced the records, as $everything serves them (ADR-104).
    const actors = applyCareActors(
      own.map((e) => e.resource),
      links,
      pid,
    )
      .map((a) => toFhirEntry(a, SAMPLE_BASE))
      .filter((e) => {
        if (served.has(e.fullUrl ?? "")) return false;
        served.add(e.fullUrl ?? "");
        return true;
      });
    return [
      toFhirEntry(toFhirResource("Patient", patient), SAMPLE_BASE),
      ...actors,
      ...own,
    ];
  });
  // The mapped codes beside the original, as $everything adds them (ADR-103).
  applyMappedCodings(
    entry.map((e) => e.resource),
    rows.mappings ?? [],
  );
  return {
    resourceType: "Bundle",
    type: "collection",
    entry,
  };
}

/** The file as written: two-space JSON with a final newline. */
export function sampleText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
