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
 * Write the Patient Summary the hub serves (GET
 * /api/patient/documents/patient-summary, #1171) for each patient named,
 * from whatever graph NEO4J_URI points at, with the same loaders and builder
 * as the route. scripts/openehr/export.py uses it on a throwaway graph that
 * holds only records path 1 imported from an openEHR CDR (#1386 A5, #718).
 * Run from ui/:
 *
 *   NEO4J_URI=bolt://127.0.0.1:32770 npx --yes tsx \
 *     scripts/export-patient-summaries.ts <out dir> <patientId>...
 *
 * Read-only on the graph. The timestamp is the samples' fixed one, so the
 * same graph gives the same files.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  loadDocumentPatient,
  loadPatientSummaryInput,
} from "../src/lib/fhir-documents/load";
import { buildPatientSummaryDocument } from "../src/lib/fhir-documents/patient-summary";
import { SAMPLE_TIMESTAMP } from "../src/lib/fhir-documents/samples";
import { getDriver } from "../src/lib/neo4j";

async function main() {
  const [out, ...ids] = process.argv.slice(2);
  if (!out || ids.length === 0) {
    throw new Error(
      "usage: export-patient-summaries.ts <out dir> <patientId>...",
    );
  }
  mkdirSync(out, { recursive: true });
  for (const id of ids) {
    const patient = await loadDocumentPatient(id);
    if (!patient) throw new Error(`patient ${id} is not in the graph`);
    const document = buildPatientSummaryDocument(
      patient,
      await loadPatientSummaryInput(id),
      { timestamp: SAMPLE_TIMESTAMP, identity: { kind: "identified" } },
    );
    writeFileSync(
      join(out, `${id}.json`),
      JSON.stringify(document, null, 2) + "\n",
    );
    process.stdout.write(
      `${id}: ${(document.entry as unknown[]).length} entries\n`,
    );
  }
}

main()
  .then(() => getDriver().close())
  .catch(async (err) => {
    console.error(err);
    await getDriver().close();
    process.exit(1);
  });
