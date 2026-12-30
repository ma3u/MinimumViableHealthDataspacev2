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
 * Write the documents the hub serves (GET /api/patient/documents/
 * patient-summary, lab-report and discharge-report, #1171) for each patient named, from
 * whatever graph NEO4J_URI points at, with the same loaders and builders as
 * the routes: `<patientId>.json` is the Patient Summary, and every laboratory
 * report of the record is `<patientId>.<reportId>.json`, every hospital
 * discharge report `<patientId>.stay-<encounterId>.json`.
 * scripts/openehr/export.py uses it on a throwaway graph that holds only
 * records path 1 imported from an openEHR CDR (#1386 A5, #718). Run from ui/:
 *
 *   NEO4J_URI=bolt://127.0.0.1:32770 npx --yes tsx \
 *     scripts/export-patient-documents.ts <out dir> <patientId>...
 *
 * Read-only on the graph. The timestamp is the samples' fixed one, so the
 * same graph gives the same files.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildLabReportDocument } from "../src/lib/fhir-documents/lab-report";
import { buildDischargeReportDocument } from "../src/lib/fhir-documents/discharge-report";
import {
  loadDocumentPatient,
  loadHospitalStays,
  loadLabReports,
  loadPatientSummaryInput,
} from "../src/lib/fhir-documents/load";
import { buildPatientSummaryDocument } from "../src/lib/fhir-documents/patient-summary";
import { SAMPLE_TIMESTAMP } from "../src/lib/fhir-documents/samples";
import { getDriver } from "../src/lib/neo4j";

async function main() {
  const [out, ...ids] = process.argv.slice(2);
  if (!out || ids.length === 0) {
    throw new Error(
      "usage: export-patient-documents.ts <out dir> <patientId>...",
    );
  }
  mkdirSync(out, { recursive: true });
  for (const id of ids) {
    const patient = await loadDocumentPatient(id);
    if (!patient) throw new Error(`patient ${id} is not in the graph`);
    const options = {
      timestamp: SAMPLE_TIMESTAMP,
      identity: { kind: "identified" as const },
    };
    const write = (name: string, document: { entry: unknown }) => {
      writeFileSync(join(out, name), JSON.stringify(document, null, 2) + "\n");
      process.stdout.write(
        `${name}: ${(document.entry as unknown[]).length} entries\n`,
      );
    };
    write(
      `${id}.json`,
      buildPatientSummaryDocument(
        patient,
        await loadPatientSummaryInput(id),
        options,
      ),
    );
    for (const report of await loadLabReports(id)) {
      write(
        `${id}.${report.reportId}.json`,
        buildLabReportDocument(patient, report, options),
      );
    }
    for (const stay of await loadHospitalStays(id)) {
      write(
        `${id}.stay-${stay.id}.json`,
        buildDischargeReportDocument(patient, stay, options),
      );
    }
  }
}

main()
  .then(() => getDriver().close())
  .catch(async (err) => {
    console.error(err);
    await getDriver().close();
    process.exit(1);
  });
