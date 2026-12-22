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
 * The activity report of Art. 59 in the shape DG SANTE's Biennial Reporting
 * Assistant takes (HealthData@EU Release 9, DG SANTE Test Portal). The
 * Assistant's report has eleven sections, every field required and no field
 * more; the field names, the six purposes and the four data categories are
 * the Assistant's own. Reporting periods are fixed two-year blocks from
 * 2025-2026, and a period's report is submitted from 1 January to 30 June of
 * the following year.
 *
 * What the hub does not record is a zero, and the section's text says so: the
 * export is a draft for the access body to complete in the Assistant, never a
 * report to submit as it is. Discussion #1480, step 5.
 */
import {
  inPeriod,
  type ActivityReport,
  type ReportInput,
} from "@/lib/activity-report";
import { parseGraphTime } from "@/lib/permits";

/** The first biennial block; the Assistant counts every period from it. */
export const FIRST_PERIOD_START_YEAR = 2025;

/** The six purposes of Art. 53(1), as the Assistant names them. */
const PURPOSES = {
  PUBLIC_HEALTH: "publicHealth",
  POLICY_MAKING: "policyRegulatory",
  STATISTICS: "statistics",
  EDUCATION: "education",
  SCIENTIFIC_RESEARCH: "scientific",
  CARE_IMPROVEMENT: "deliveryOfCare",
} as const;
type Purpose = (typeof PURPOSES)[keyof typeof PURPOSES];

/**
 * The four categories of Art. 51(1) the Assistant counts, and the
 * HealthDCAT-AP health-category code of each. Other categories have no
 * place in the Assistant and are not counted.
 */
const CATEGORIES = {
  IDHP: "professionalStatus",
  EHRS: "ehr",
  PHDR: "registries",
  DIOH: "healthFactors",
} as const;
type Category = (typeof CATEGORIES)[keyof typeof CATEGORIES];

/** Data holders; every other participant type that applies is a data user. */
const HOLDER_TYPES = ["CLINIC", "DATA_HOLDER", "HOSPITAL"];

export interface BiennialReport {
  overviewOfHealthData: {
    dataAccess: {
      applicationsSubmitted: number;
      applicationsAssessed: number;
      permitsIssued: number;
      applicationsRefused: number;
      explanationRefused: string;
    };
    dataRequest: {
      applicationsSubmitted: number;
      applicationsAssessed: number;
      applicationsRefused: number;
      explanationRefused: string;
      commentsOnApplication: string;
      numberOfDataAccessApplicationsTransformed: number;
    };
    applicantType: { legalHealthData: number; naturalHealthData: number };
    perDataPurposeDataAccess: { purpose: Purpose; number: number }[];
    perDataPurposeDataRequest: { purpose: Purpose; number: number }[];
    perCategoryDataAccess: { category: Category; number: number }[];
    perCategoryDataRequest: { category: Category; number: number }[];
    summaryOfResults: string;
    commentsOnDataRequest: string;
  };
  regulatoryCompliance: {
    adminFinesUsersCount: number;
    adminFinesUsersAmount: number;
    excludedDataUsersCount: number;
    revokedPermitsCount: number;
    adminFinesHoldersCount: number;
    adminFinesHoldersAmount: number;
    complianceSummary: string;
    monitoringActionsCount: number;
    monitoringSummary: string;
    breachesFoundCount: number;
    breachesSummary: string;
    correctiveMeasuresCount: number;
    correctiveMeasuresSummary: string;
    legalIssuesCount: number;
    legalIssuesSummary: string;
  };
  auditsOnHealthDataUsers: {
    numberOfAudits: number;
    auditAreas: string;
    numberOfNonComplianceIssues: number;
    nonComplianceTypology: string;
    auditSummary: string;
    numberOfCorrectiveActions: number;
  };
  auditsSecureEnvironments: {
    speAuditsTotalCount: number;
    speInternalAuditsCount: number;
    speThirdPartyAuditsCount: number;
  };
  exerciseOfRights: {
    personalHealthDataOptOutsCount: number;
    complaintsReportedCount: number;
  };
  stakeholderEngagement: {
    trainingProgrammesCount: number;
    awarenessCampaignsCount: number;
    engagementActivitiesSummary: string;
    stakeholderTypesEngaged: string;
  };
  revenuesFromPermits: {
    dataRequestProcessingFeesAmount: number;
    dataAccessProcessingFeesAmount: number;
    dataPermitsRevenueAmount: number;
  };
  timelinessFulfilment: {
    avgProcessingTimeAccessAppDays: number;
    avgProcessingTimeRequestAppDays: number;
    timelinessExplanation: string;
    fastTrackApplicationsCount: number;
    longestProcessingTimeRecorded: number;
  };
  dataQualityLabels: { numberOfLabelsPublished: number };
  policyOutputs: {
    peerReviewedPublicationsCount: number;
    policyDocumentsCount: number;
    regulatoryProceduresCount: number;
    researchPolicySummary: string;
  };
  digitalSolutions: {
    digitalHealthAiProductsDevelopedCount: number;
    digitalHealthProductsDevelopedCount: number;
    digitalHealthProductsSummary: string;
  };
}

/** The Assistant's longest texts: 4000, 3000 or 1000 characters. */
function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

const DAY = 86_400_000;

/** The biennial block a date falls in, e.g. "2025-2026". */
export function biennialPeriod(date: Date): string {
  const offset = date.getUTCFullYear() - FIRST_PERIOD_START_YEAR;
  const start = FIRST_PERIOD_START_YEAR + 2 * Math.floor(offset / 2);
  return `${start}-${start + 1}`;
}

/**
 * A period "YYYY-YYYY" as the first and the last instant it covers, or null
 * when it is not one of the Assistant's blocks (2026-2027 is not).
 */
export function periodBounds(period: string): { from: Date; to: Date } | null {
  const m = /^(\d{4})-(\d{4})$/.exec(period);
  if (!m) return null;
  const start = Number(m[1]);
  const end = Number(m[2]);
  if (
    end !== start + 1 ||
    start < FIRST_PERIOD_START_YEAR ||
    (start - FIRST_PERIOD_START_YEAR) % 2 !== 0
  ) {
    return null;
  }
  return {
    from: new Date(Date.UTC(start, 0, 1)),
    to: new Date(Date.UTC(end, 11, 31, 23, 59, 59, 999)),
  };
}

/** When the Assistant accepts a period's report: 1 January to 30 June after it. */
export function submissionWindow(period: string): {
  opens: string;
  closes: string;
} {
  const end = Number(period.slice(5, 9));
  return { opens: `${end + 1}-01-01`, closes: `${end + 1}-06-30` };
}

function byKey<K extends string, V extends string>(
  keys: Record<K, V>,
  values: (string | null | undefined)[],
): Map<V, number> {
  const counts = new Map<V, number>(
    Object.values<V>(keys).map((v) => [v, 0] as [V, number]),
  );
  for (const value of values) {
    const key = keys[(value ?? "").toUpperCase() as K];
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function average(days: number[]): number {
  return days.length === 0
    ? 0
    : Math.round((days.reduce((n, d) => n + d, 0) / days.length) * 10) / 10;
}

/**
 * The report for the Assistant, from the rows the activity report was built
 * from and the report itself; both must cover the same biennial period.
 */
export function toBiennialReport(
  input: ReportInput,
  report: ActivityReport,
): BiennialReport {
  const { from, to } = input;
  const { a, b, c, d, e, g, h, i } = report.items;
  const apps = input.applications.filter((x) =>
    inPeriod(x.submittedAt, from, to),
  );
  const requests = input.requests.filter((r) =>
    inPeriod(r.submittedAt, from, to),
  );
  const granted = apps.filter((x) =>
    ["APPROVED", "REVOKED"].includes((x.permitStatus ?? "").toUpperCase()),
  );

  // Requests: decided once they leave the queue; refused when rejected.
  const requestStatus = (r: { status: string | null }) =>
    (r.status ?? "").toUpperCase();
  const requestsAssessed = requests.filter(
    (r) => !["", "PENDING", "SUBMITTED"].includes(requestStatus(r)),
  );
  const requestsRefused = requests.filter((r) =>
    ["REJECTED", "REFUSED"].includes(requestStatus(r)),
  ).length;

  // Categories of the datasets each permit grants.
  const categories = new Map<Category, number>(
    Object.values(CATEGORIES).map((v) => [v, 0] as [Category, number]),
  );
  for (const app of granted) {
    const seen = new Set<Category>();
    for (const code of app.healthCategories ?? []) {
      const cat = CATEGORIES[code.toUpperCase() as keyof typeof CATEGORIES];
      if (cat) seen.add(cat);
    }
    for (const cat of seen) categories.set(cat, (categories.get(cat) ?? 0) + 1);
  }

  // Measures closed in the period, split by who they were against.
  const measures = (input.measures ?? []).filter((m) =>
    inPeriod(m.closedAt, from, to),
  );
  const isHolder = (m: { partyType?: string | null }) =>
    HOLDER_TYPES.includes((m.partyType ?? "").toUpperCase());
  const fines = measures.filter((m) => m.measure === "FINE");
  const sum = (rows: { fineEur: number | null }[]) =>
    rows.reduce((n, m) => n + Number(m.fineEur ?? 0), 0);
  const holderFines = fines.filter(isHolder);
  const userFines = fines.filter((m) => !isHolder(m));
  const acted = measures.filter((m) => m.measure && m.measure !== "NONE");
  const measureCounts = acted.reduce<Record<string, number>>((acc, m) => {
    const k = (m.measure ?? "").toLowerCase();
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});

  // Processing time: from the application to the decision.
  const decisionDays = apps
    .map((x) => {
      const s = parseGraphTime(x.submittedAt);
      const dd = parseGraphTime(x.decidedAt);
      return s !== null && dd !== null && dd >= s
        ? Math.round((dd - s) / DAY)
        : null;
    })
    .filter((n): n is number => n !== null);
  const requestDays = requestsAssessed
    .map((r) => {
      const s = parseGraphTime(r.submittedAt);
      const dd = parseGraphTime(r.decidedAt ?? null);
      return s !== null && dd !== null && dd >= s
        ? Math.round((dd - s) / DAY)
        : null;
    })
    .filter((n): n is number => n !== null);

  const results = (input.results ?? []).filter((r) =>
    inPeriod(r.communicatedAt, from, to),
  );
  const resultsOf = (kind: string) =>
    results.filter((r) => r.kind === kind).length;

  const assessmentFees = apps.reduce(
    (n, x) => n + Number(x.assessmentFeeEur ?? 0),
    0,
  );

  return {
    overviewOfHealthData: {
      dataAccess: {
        applicationsSubmitted: a.applications,
        applicationsAssessed: a.permitsIssued + a.refused,
        permitsIssued: a.permitsIssued,
        applicationsRefused: a.refused,
        explanationRefused: clip(
          a.refused === 0
            ? "No application was refused in the period."
            : `Applications refused: ${a.refused}. Each refusal and its reasons are published in the access body's register (Art. 57(1)(j)).`,
          1000,
        ),
      },
      dataRequest: {
        applicationsSubmitted: requests.length,
        applicationsAssessed: requestsAssessed.length,
        applicationsRefused: requestsRefused,
        explanationRefused:
          requestsRefused === 0
            ? "No health data request was refused in the period."
            : `Health data requests refused: ${requestsRefused}. The reasons are recorded with each request.`,
        commentsOnApplication: "",
        numberOfDataAccessApplicationsTransformed: apps.filter(
          (x) => x.statisticalAlternativeOffered === true,
        ).length,
      },
      // Every applicant in the hub is an organisation, a legal person.
      applicantType: { legalHealthData: apps.length, naturalHealthData: 0 },
      perDataPurposeDataAccess: [
        ...byKey(
          PURPOSES,
          apps.map((x) => x.purpose),
        ),
      ].map(([purpose, number]) => ({ purpose, number })),
      perDataPurposeDataRequest: [
        ...byKey(
          PURPOSES,
          requests.map((r) => r.purpose),
        ),
      ].map(([purpose, number]) => ({ purpose, number })),
      perCategoryDataAccess: [...categories].map(([category, number]) => ({
        category,
        number,
      })),
      perCategoryDataRequest: Object.values(CATEGORIES).map((category) => ({
        category,
        number: 0,
      })),
      summaryOfResults: clip(
        [a.note, ...report.items.j.entries, ...report.items.k.entries].join(
          "\n",
        ),
        3000,
      ),
      commentsOnDataRequest: clip(
        "A health data request in the hub names no dataset, so requests are not counted per data category. Data categories of permits count the Art. 51(1) categories the granted dataset declares in HealthDCAT-AP; categories the Assistant does not list are left out.",
        1000,
      ),
    },
    regulatoryCompliance: {
      adminFinesUsersCount: userFines.length,
      adminFinesUsersAmount: sum(userFines),
      excludedDataUsersCount: measures.filter((m) => m.measure === "EXCLUSION")
        .length,
      revokedPermitsCount: a.revoked,
      adminFinesHoldersCount: holderFines.length,
      adminFinesHoldersAmount: sum(holderFines),
      complianceSummary: clip(b.note, 3000),
      monitoringActionsCount: measures.length,
      monitoringSummary: clip(
        `Supervision findings (Art. 63) closed in the period: ${measures.length}.`,
        1000,
      ),
      breachesFoundCount: acted.length,
      breachesSummary: clip(
        acted.length === 0
          ? "No finding ended in a measure."
          : `Findings that ended in a measure: ${acted.length}.`,
        1000,
      ),
      correctiveMeasuresCount: acted.length,
      correctiveMeasuresSummary: clip(
        Object.keys(measureCounts).length === 0
          ? "None."
          : Object.entries(measureCounts)
              .map(([k, n]) => `${k}: ${n}`)
              .join("; "),
        1000,
      ),
      legalIssuesCount: 0,
      legalIssuesSummary: "The hub records no legal proceedings.",
    },
    auditsOnHealthDataUsers: {
      numberOfAudits: 0,
      auditAreas: clip(
        "Access to the data in the secure processing environment, from its access log (Art. 73).",
        1000,
      ),
      numberOfNonComplianceIssues: 0,
      nonComplianceTypology: clip(
        c.refused === 0
          ? "No access outside a permit was attempted."
          : `Attempts to access data outside a permit, refused by the environment: ${c.refused}.`,
        1000,
      ),
      auditSummary: clip(
        `No audit of data users is recorded; the access log holds ${c.accessEvents} access events, ${c.underPermit} of them under a permit.`,
        1000,
      ),
      numberOfCorrectiveActions: 0,
    },
    auditsSecureEnvironments: {
      speAuditsTotalCount: d.audits.length,
      speInternalAuditsCount: 0,
      speThirdPartyAuditsCount: 0,
    },
    exerciseOfRights: {
      personalHealthDataOptOutsCount: e.optOuts,
      complaintsReportedCount: 0,
    },
    stakeholderEngagement: {
      trainingProgrammesCount: 0,
      awarenessCampaignsCount: 0,
      engagementActivitiesSummary: clip(
        report.items.f.activities.length > 0
          ? report.items.f.activities.join("\n")
          : report.items.f.note,
        4000,
      ),
      stakeholderTypesEngaged: "",
    },
    revenuesFromPermits: {
      dataRequestProcessingFeesAmount: g.requestsEur,
      dataAccessProcessingFeesAmount: assessmentFees,
      dataPermitsRevenueAmount: g.permitsEur,
    },
    timelinessFulfilment: {
      avgProcessingTimeAccessAppDays: average(decisionDays),
      avgProcessingTimeRequestAppDays: average(requestDays),
      timelinessExplanation: clip(
        `Days from the application to the decision, over ${
          decisionDays.length
        } decided applications. From the application to the first access to the data: ${
          h.averageDays === null
            ? "no access recorded"
            : `${h.averageDays} days on average over ${h.basis} permits`
        } (Art. 59(1)(h)).`,
        3000,
      ),
      fastTrackApplicationsCount: 0,
      longestProcessingTimeRecorded:
        decisionDays.length === 0 ? 0 : Math.max(...decisionDays),
    },
    dataQualityLabels: { numberOfLabelsPublished: i.total },
    policyOutputs: {
      peerReviewedPublicationsCount: resultsOf("PUBLICATION"),
      policyDocumentsCount: resultsOf("POLICY_DOCUMENT"),
      regulatoryProceduresCount: resultsOf("REGULATORY_PROCEDURE"),
      researchPolicySummary: clip(
        report.items.j.entries.length > 0
          ? report.items.j.entries.join("\n")
          : report.items.j.note,
        4000,
      ),
    },
    digitalSolutions: {
      digitalHealthAiProductsDevelopedCount: 0,
      digitalHealthProductsDevelopedCount: resultsOf("IT_PRODUCT"),
      digitalHealthProductsSummary: clip(
        report.items.k.entries.length > 0
          ? report.items.k.entries.join("\n")
          : report.items.k.note,
        3000,
      ),
    },
  };
}
