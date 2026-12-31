/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { HDR_PROFILES, type HospitalStay } from "./discharge-report";
import { LAB_PROFILES, type LabReportInput } from "./lab-report";
import { EPS_PROFILES } from "./patient-summary";
import { datePart } from "./shared";

/** One document a record yields, and where to fetch it. */
export interface DocumentIndexEntry {
  type: "patient-summary" | "lab-report" | "discharge-report";
  title: string;
  profile: string;
  href: string;
  reportId?: string;
  encounterId?: string;
  date?: string;
  performer?: string | null;
  results?: number;
}

export interface DocumentIndex {
  patientId: string;
  documents: DocumentIndexEntry[];
}

/** What `GET /api/patient/documents` answers for one record (#1171). */
export function documentIndex(
  patientId: string,
  reports: LabReportInput[],
  stays: HospitalStay[],
): DocumentIndex {
  const id = encodeURIComponent(patientId);
  return {
    patientId,
    documents: [
      {
        type: "patient-summary",
        title: "Patient Summary",
        profile: EPS_PROFILES.bundle,
        href: `/api/patient/documents/patient-summary?patientId=${id}`,
      },
      ...reports.map(
        (r): DocumentIndexEntry => ({
          type: "lab-report",
          reportId: r.reportId,
          title: r.title,
          date: r.effective,
          performer: r.performer,
          results: r.results.length,
          profile: LAB_PROFILES.bundle,
          href: `/api/patient/documents/lab-report?patientId=${id}&reportId=${encodeURIComponent(
            r.reportId,
          )}`,
        }),
      ),
      ...stays.map(
        (s): DocumentIndexEntry => ({
          type: "discharge-report",
          encounterId: s.id,
          title: `Hospital discharge report ${datePart(s.end) ?? s.end}`,
          date: s.end,
          performer: s.hospital,
          profile: HDR_PROFILES.bundle,
          href: `/api/patient/documents/discharge-report?patientId=${id}&encounterId=${encodeURIComponent(
            s.id,
          )}`,
        }),
      ),
    ],
  };
}
