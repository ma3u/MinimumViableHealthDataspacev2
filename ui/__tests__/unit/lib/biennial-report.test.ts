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
 * The activity report in the shape of DG SANTE's Biennial Reporting
 * Assistant (#1480 step 5). The field lists below are the Assistant's: every
 * field required, no field more.
 */
import { describe, it, expect } from "vitest";
import {
  buildActivityReport,
  type ApplicationRow,
  type ReportInput,
} from "@/lib/activity-report";
import {
  biennialPeriod,
  periodBounds,
  submissionWindow,
  toBiennialReport,
} from "@/lib/biennial-report";

const SECTIONS: Record<string, string[]> = {
  overviewOfHealthData: [
    "dataAccess",
    "dataRequest",
    "applicantType",
    "perDataPurposeDataAccess",
    "perDataPurposeDataRequest",
    "perCategoryDataAccess",
    "perCategoryDataRequest",
    "summaryOfResults",
    "commentsOnDataRequest",
  ],
  regulatoryCompliance: [
    "adminFinesUsersCount",
    "adminFinesUsersAmount",
    "excludedDataUsersCount",
    "revokedPermitsCount",
    "adminFinesHoldersCount",
    "adminFinesHoldersAmount",
    "complianceSummary",
    "monitoringActionsCount",
    "monitoringSummary",
    "breachesFoundCount",
    "breachesSummary",
    "correctiveMeasuresCount",
    "correctiveMeasuresSummary",
    "legalIssuesCount",
    "legalIssuesSummary",
  ],
  auditsOnHealthDataUsers: [
    "numberOfAudits",
    "auditAreas",
    "numberOfNonComplianceIssues",
    "nonComplianceTypology",
    "auditSummary",
    "numberOfCorrectiveActions",
  ],
  auditsSecureEnvironments: [
    "speAuditsTotalCount",
    "speInternalAuditsCount",
    "speThirdPartyAuditsCount",
  ],
  exerciseOfRights: [
    "personalHealthDataOptOutsCount",
    "complaintsReportedCount",
  ],
  stakeholderEngagement: [
    "trainingProgrammesCount",
    "awarenessCampaignsCount",
    "engagementActivitiesSummary",
    "stakeholderTypesEngaged",
  ],
  revenuesFromPermits: [
    "dataRequestProcessingFeesAmount",
    "dataAccessProcessingFeesAmount",
    "dataPermitsRevenueAmount",
  ],
  timelinessFulfilment: [
    "avgProcessingTimeAccessAppDays",
    "avgProcessingTimeRequestAppDays",
    "timelinessExplanation",
    "fastTrackApplicationsCount",
    "longestProcessingTimeRecorded",
  ],
  dataQualityLabels: ["numberOfLabelsPublished"],
  policyOutputs: [
    "peerReviewedPublicationsCount",
    "policyDocumentsCount",
    "regulatoryProceduresCount",
    "researchPolicySummary",
  ],
  digitalSolutions: [
    "digitalHealthProductsDevelopedCount",
    "digitalHealthAiProductsDevelopedCount",
    "digitalHealthProductsSummary",
  ],
};

const { from: FROM, to: TO } = periodBounds("2025-2026")!;

function app(over: Partial<ApplicationRow> = {}): ApplicationRow {
  return {
    applicationId: "app-1",
    applicant: "PharmaCo Research AG",
    applicantType: "CRO",
    purpose: "SCIENTIFIC_RESEARCH",
    submittedAt: "2026-02-01T08:30:00Z",
    permitId: "permit-app-1",
    permitStatus: "APPROVED",
    decidedAt: "2026-02-21T08:30:00Z",
    revokedAt: null,
    revocationReason: null,
    datasetId: "dataset:synthea-fhir-r4-mvd",
    datasetTitle: "Synthea cohort",
    firstAccessAt: "2026-02-25T09:30:00Z",
    healthCategories: ["EHRS", "DIOH", "HGPD"],
    ...over,
  };
}

function biennial(over: Partial<ReportInput> = {}) {
  const input: ReportInput = {
    bodies: [],
    applications: [
      app(),
      app({
        applicationId: "app-2",
        purpose: "PUBLIC_HEALTH",
        permitStatus: "REJECTED",
        decidedAt: "2026-03-13T08:30:00Z",
        healthCategories: ["PHDR"],
        statisticalAlternativeOffered: true,
        assessmentFeeEur: 750,
      }),
      // Outside the period: not counted.
      app({ applicationId: "app-old", submittedAt: "2024-06-01T00:00:00Z" }),
    ],
    requests: [
      {
        requestId: "req-1",
        status: "APPROVED",
        purpose: "STATISTICS",
        submittedAt: "2026-04-01T00:00:00Z",
        decidedAt: "2026-04-11T00:00:00Z",
        feeEur: 300,
      },
      {
        requestId: "req-2",
        status: "PENDING",
        purpose: "STATISTICS",
        submittedAt: "2026-05-01T00:00:00Z",
      },
    ],
    access: [],
    labels: [],
    measures: [
      {
        findingId: "f-1",
        party: "PharmaCo Research AG",
        partyType: "CRO",
        measure: "FINE",
        note: null,
        fineEur: 5000,
        closedAt: "2026-06-01T00:00:00Z",
      },
      {
        findingId: "f-2",
        party: "AlphaKlinik Berlin",
        partyType: "CLINIC",
        measure: "FINE",
        note: null,
        fineEur: 2000,
        closedAt: "2026-06-02T00:00:00Z",
      },
      {
        findingId: "f-3",
        party: "PharmaCo Research AG",
        partyType: "CRO",
        measure: "NONE",
        note: null,
        fineEur: null,
        closedAt: "2026-06-03T00:00:00Z",
      },
    ],
    from: FROM,
    to: TO,
    now: new Date("2026-12-22T00:00:00Z"),
    ...over,
  };
  return toBiennialReport(input, buildActivityReport(input));
}

describe("the biennial periods of the Assistant", () => {
  it("counts fixed two-year blocks from 2025", () => {
    expect(biennialPeriod(new Date("2025-03-01"))).toBe("2025-2026");
    expect(biennialPeriod(new Date("2026-12-22"))).toBe("2025-2026");
    expect(biennialPeriod(new Date("2027-01-01"))).toBe("2027-2028");
  });

  it("accepts only those blocks", () => {
    expect(periodBounds("2025-2026")?.from.toISOString()).toBe(
      "2025-01-01T00:00:00.000Z",
    );
    expect(periodBounds("2025-2026")?.to.toISOString()).toBe(
      "2026-12-31T23:59:59.999Z",
    );
    expect(periodBounds("2026-2027")).toBeNull();
    expect(periodBounds("2023-2024")).toBeNull();
    expect(periodBounds("2025")).toBeNull();
  });

  it("opens the submission on 1 January and closes it on 30 June after", () => {
    expect(submissionWindow("2025-2026")).toEqual({
      opens: "2027-01-01",
      closes: "2027-06-30",
    });
  });
});

describe("toBiennialReport", () => {
  it("has exactly the Assistant's sections and fields", () => {
    const r = biennial() as unknown as Record<string, Record<string, unknown>>;
    expect(Object.keys(r).sort()).toEqual(Object.keys(SECTIONS).sort());
    for (const [section, fields] of Object.entries(SECTIONS)) {
      expect(Object.keys(r[section]).sort(), section).toEqual(
        [...fields].sort(),
      );
    }
  });

  it("counts applications, permits and refusals in the period", () => {
    const { dataAccess, dataRequest, applicantType } =
      biennial().overviewOfHealthData;
    expect(dataAccess).toMatchObject({
      applicationsSubmitted: 2,
      applicationsAssessed: 2,
      permitsIssued: 1,
      applicationsRefused: 1,
    });
    expect(dataRequest).toMatchObject({
      applicationsSubmitted: 2,
      applicationsAssessed: 1,
      applicationsRefused: 0,
      numberOfDataAccessApplicationsTransformed: 1,
    });
    expect(applicantType).toEqual({ legalHealthData: 2, naturalHealthData: 0 });
  });

  it("names all six purposes of Art. 53(1)", () => {
    const o = biennial().overviewOfHealthData;
    expect(o.perDataPurposeDataAccess).toEqual([
      { purpose: "publicHealth", number: 1 },
      { purpose: "policyRegulatory", number: 0 },
      { purpose: "statistics", number: 0 },
      { purpose: "education", number: 0 },
      { purpose: "scientific", number: 1 },
      { purpose: "deliveryOfCare", number: 0 },
    ]);
    expect(
      o.perDataPurposeDataRequest.find((p) => p.purpose === "statistics")
        ?.number,
    ).toBe(2);
  });

  it("counts the categories of the datasets a permit grants", () => {
    // Only the granted app counts; HGPD has no place in the Assistant.
    expect(biennial().overviewOfHealthData.perCategoryDataAccess).toEqual([
      { category: "professionalStatus", number: 0 },
      { category: "ehr", number: 1 },
      { category: "registries", number: 0 },
      { category: "healthFactors", number: 1 },
    ]);
  });

  it("splits fines between data users and data holders", () => {
    const rc = biennial().regulatoryCompliance;
    expect(rc).toMatchObject({
      adminFinesUsersCount: 1,
      adminFinesUsersAmount: 5000,
      adminFinesHoldersCount: 1,
      adminFinesHoldersAmount: 2000,
      monitoringActionsCount: 3,
      breachesFoundCount: 2,
      correctiveMeasuresSummary: "fine: 2",
    });
  });

  it("reports fees and the time from application to decision", () => {
    const r = biennial();
    expect(r.revenuesFromPermits).toEqual({
      dataRequestProcessingFeesAmount: 300,
      dataAccessProcessingFeesAmount: 750,
      dataPermitsRevenueAmount: 0,
    });
    expect(r.timelinessFulfilment).toMatchObject({
      avgProcessingTimeAccessAppDays: 30,
      avgProcessingTimeRequestAppDays: 10,
      longestProcessingTimeRecorded: 40,
    });
  });

  it("keeps every text within the Assistant's limits and no number below zero", () => {
    const long = "x".repeat(5000);
    const r = biennial({
      results: Array.from({ length: 5 }, (_, n) => ({
        resultId: `r-${n}`,
        permitId: "permit-app-1",
        applicant: "PharmaCo Research AG",
        kind: "PUBLICATION",
        title: long,
        url: null,
        communicatedAt: "2026-07-01T00:00:00Z",
        onTime: true,
      })),
    });
    expect(r.overviewOfHealthData.summaryOfResults.length).toBeLessThanOrEqual(
      3000,
    );
    expect(r.policyOutputs.researchPolicySummary.length).toBeLessThanOrEqual(
      4000,
    );
    expect(r.policyOutputs.peerReviewedPublicationsCount).toBe(5);
    const numbers = JSON.stringify(r).match(/:-\d/g);
    expect(numbers).toBeNull();
  });
});
