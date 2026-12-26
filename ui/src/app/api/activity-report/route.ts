/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { runQuery } from "@/lib/neo4j";
import { IS_ACCESS_BODY } from "@/lib/access-bodies";
import {
  buildActivityReport,
  reportPeriod,
  toMarkdown,
  type AccessRow,
  type ApplicationRow,
  type BodyRow,
  type LabelRow,
  type MeasureRow,
  type OptOutRow,
  type RequestRow,
  type ResultReportRow,
} from "@/lib/activity-report";
import {
  FIRST_PERIOD_START_YEAR,
  biennialPeriod,
  periodBounds,
  submissionWindow,
  toBiennialReport,
} from "@/lib/biennial-report";

export const dynamic = "force-dynamic";

/**
 * GET /api/activity-report[?from=YYYY-MM-DD&to=YYYY-MM-DD&format=md]
 * GET /api/activity-report?format=biennial[&period=YYYY-YYYY]
 *
 * The activity report of the health data access body, Regulation (EU)
 * 2025/327 Art. 59(1)(a) to (k), generated from the graph for the period
 * (default: the last 24 months). The regulation wants the report published
 * on the body's website; Every API route needs a session since #404 (ADR-044), so it is
 * served to any signed-in participant. Nothing personal leaves this route:
 * organisations, counts, dates and reasons. Issue #206, M6.
 *
 * format=biennial is the same report for one biennial period (default: the
 * one today falls in), in the JSON DG SANTE's Biennial Reporting Assistant
 * takes (lib/biennial-report.ts), as a draft to complete there. Discussion
 * #1480, step 5.
 */
export async function GET(request: NextRequest) {
  const auth = await requireAuth();
  if (isAuthError(auth)) return auth;
  const params = request.nextUrl.searchParams;
  const biennial = params.get("format") === "biennial";
  const period = biennial
    ? params.get("period") ?? biennialPeriod(new Date())
    : null;
  const bounds = period ? periodBounds(period) : null;
  if (biennial && !bounds) {
    return NextResponse.json(
      {
        error: `period must be a biennial block from ${FIRST_PERIOD_START_YEAR}, e.g. ${FIRST_PERIOD_START_YEAR}-${
          FIRST_PERIOD_START_YEAR + 1
        }`,
      },
      { status: 400 },
    );
  }
  const { from, to } =
    bounds ?? reportPeriod(params.get("from"), params.get("to"));
  const window = { from: from.toISOString(), to: to.toISOString() };

  try {
    const [
      bodies,
      applications,
      requests,
      access,
      labels,
      results,
      measures,
      optOuts,
    ] = await Promise.all([
      runQuery<BodyRow>(
        `MATCH (h:Participant)
           WHERE ${IS_ACCESS_BODY}
           RETURN h.name AS name,
                  coalesce(h.participantId, h.id) AS did,
                  h.country AS country
           ORDER BY h.name`,
      ),
      runQuery<ApplicationRow>(
        `MATCH (app:AccessApplication)
           OPTIONAL MATCH (p:Participant)-[:SUBMITTED]->(app)
           OPTIONAL MATCH (permit:HDABApproval)-[:APPROVES]->(app)
           OPTIONAL MATCH (permit)-[:GRANTS_ACCESS_TO]->(granted:HealthDataset)
           OPTIONAL MATCH (requested:HealthDataset)
             WHERE coalesce(requested.datasetId, requested.id) = app.datasetId
           OPTIONAL MATCH (t:DataTransfer)-[:UNDER_PERMIT]->(permit)
           OPTIONAL MATCH (te:TransferEvent)-[:UNDER_PERMIT]->(permit)
           WITH app, p, permit, granted, requested,
                collect(DISTINCT toString(t.timestamp)) + collect(DISTINCT toString(te.timestamp)) AS accessTimes
           RETURN app.applicationId AS applicationId,
                  p.name AS applicant,
                  p.participantType AS applicantType,
                  coalesce(permit.permittedPurpose, app.requestedPurpose) AS purpose,
                  toString(app.submittedAt) AS submittedAt,
                  permit.approvalId AS permitId,
                  permit.status AS permitStatus,
                  toString(coalesce(permit.decidedAt, permit.approvedAt)) AS decidedAt,
                  toString(permit.revokedAt) AS revokedAt,
                  permit.revocationReason AS revocationReason,
                  coalesce(granted.datasetId, granted.id, app.datasetId) AS datasetId,
                  coalesce(granted.title, requested.title, granted.name, requested.name) AS datasetTitle,
                  permit.feeEur AS feeEur,
                  coalesce(granted.hdcatapHealthCategories, requested.hdcatapHealthCategories) AS healthCategories,
                  permit.statisticalAlternativeOffered AS statisticalAlternativeOffered,
                  app.assessmentFeeEur AS assessmentFeeEur,
                  reduce(m = null, x IN accessTimes |
                    CASE WHEN x IS NULL OR x = 'null' THEN m
                         WHEN m IS NULL OR x < m THEN x ELSE m END) AS firstAccessAt
           ORDER BY app.submittedAt`,
      ),
      runQuery<RequestRow>(
        `MATCH (r:HealthDataRequest)
           RETURN r.requestId AS requestId,
                  r.status AS status,
                  r.purpose AS purpose,
                  toString(r.submittedAt) AS submittedAt,
                  toString(coalesce(r.decidedAt, r.answeredAt)) AS decidedAt,
                  r.feeEur AS feeEur`,
      ),
      runQuery<AccessRow>(
        `MATCH (te:TransferEvent)
           WHERE te.timestamp IS NULL
              OR (datetime(toString(te.timestamp)) >= datetime($from)
                  AND datetime(toString(te.timestamp)) <= datetime($to))
           WITH coalesce(te.consumerDid, te.participant, 'unknown') AS consumer, te
           OPTIONAL MATCH (c:Participant)
             WHERE coalesce(c.participantId, c.id) = consumer
           RETURN consumer,
                  head(collect(DISTINCT c.name)) AS consumerName,
                  count(te) AS events,
                  count(te.permitId) AS underPermit,
                  count(CASE WHEN toInteger(te.statusCode) = 403 THEN 1 END) AS refused,
                  count(DISTINCT te.permitId) AS permits
           ORDER BY events DESC`,
        window,
      ),
      runQuery<LabelRow>(
        `MATCH (vc:VerifiableCredential {credentialType: 'DataQualityLabelCredential'})
           OPTIONAL MATCH (holder:Participant)-[:HOLDS_CREDENTIAL]->(vc)
           RETURN vc.credentialId AS credentialId,
                  vc.datasetId AS datasetId,
                  head(collect(DISTINCT holder.name)) AS holder,
                  vc.completeness AS completeness,
                  vc.conformance AS conformance,
                  vc.timeliness AS timeliness,
                  vc.eehrxfCoverage AS coverage,
                  toString(vc.assessmentDate) AS assessmentDate,
                  vc.status AS status
           ORDER BY vc.credentialId`,
      ),
      // Art. 61(4): results communicated by data users, for (a), (j) and (k)
      runQuery<ResultReportRow>(
        `MATCH (rc:ResultCommunication)
           OPTIONAL MATCH (p:Participant)
             WHERE coalesce(p.participantId, p.id) = rc.applicantId
           RETURN rc.resultId AS resultId, rc.permitId AS permitId,
                  p.name AS applicant, rc.kind AS kind, rc.title AS title,
                  rc.url AS url, toString(rc.communicatedAt) AS communicatedAt,
                  rc.onTime AS onTime
           ORDER BY rc.communicatedAt`,
      ),
      // Art. 63(3), Art. 64: measures on closed findings, for (b)
      runQuery<MeasureRow>(
        `MATCH (f:NonComplianceFinding)
           WHERE toUpper(coalesce(f.status, '')) = 'CLOSED'
           OPTIONAL MATCH (f)-[:AGAINST]->(party:Participant)
           RETURN f.findingId AS findingId, party.name AS party,
                  party.participantType AS partyType,
                  f.measure AS measure, f.measureNote AS note,
                  f.fineEur AS fineEur, toString(f.closedAt) AS closedAt
           ORDER BY f.closedAt`,
      ),
      // Art. 71: opt-outs and their reversals, for (e) (ADR-062)
      runQuery<OptOutRow>(
        `MATCH (o:OptOutRecord)
           RETURN toString(o.optedOutAt) AS optedOutAt,
                  toString(o.reversedAt) AS reversedAt`,
      ),
    ]);

    const input = {
      bodies,
      applications,
      requests,
      access,
      labels,
      results,
      measures,
      optOuts,
      from,
      to,
    };
    const report = buildActivityReport(input);

    if (biennial && period) {
      const submit = submissionWindow(period);
      // The body the Assistant's backend takes: the period and the report.
      const body = {
        reportingPeriod: period,
        biennialReport: toBiennialReport(input, report),
      };
      return NextResponse.json(body, {
        status: 200,
        headers: {
          "Content-Disposition": `attachment; filename="biennial-report-${period}.json"`,
          "X-Reporting-Period": period,
          "X-Submission-Window": `${submit.opens}/${submit.closes}`,
        },
      });
    }

    if (params.get("format") === "md") {
      return new NextResponse(toMarkdown(report), {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `inline; filename="activity-report-${report.period.to.slice(
            0,
            10,
          )}.md"`,
        },
      });
    }
    return NextResponse.json(report);
  } catch (err) {
    console.error("GET /api/activity-report error:", err);
    return NextResponse.json(
      {
        error: "Neo4j unavailable",
        detail: err instanceof Error ? err.message : String(err),
      },
      { status: 502 },
    );
  }
}
