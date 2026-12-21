/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { type Request, type Response, type NextFunction } from "express";
import { MIN_COHORT_SIZE } from "../config.js";
import { getSpeDrivers } from "../db.js";
import { app, heavyLimiter } from "../app.js";
import { auditContext, logTransferEvent } from "../audit.js";
import {
  OdrlScope,
  checkOdrlTemporal,
  checkReIdentification,
} from "../nlq/engine.js";
import {
  type AuditPermit,
  appendQueryAudit,
  auditPermits,
  auditUnavailable,
} from "../audit-chain.js";
import {
  patientIdentityRead,
  refusedAnswer,
  refusedCypher,
} from "@health-dataspace/query-rules";
import { logger } from "../logger.js";
import {
  combineCounts,
  suppressSmallCells,
  federatedAnswer,
  isRowLevelAboutPersons,
  withheldRowLevel,
} from "@health-dataspace/query-rules";
import { noteSpeQueried } from "../spe-status.js";
import {
  logDispatch,
  newFederationQueryId,
  tagFederatedResponse,
} from "../federation-query.js";
import { askSpe, permitIdOf } from "../spe-dispatch.js";

/** A refused federated query is recorded before the refusal goes out. */
async function auditFederatedRefusal(
  callerId: string | undefined,
  cypher: string,
  reason: string,
  permits: AuditPermit[] | undefined,
  federationQueryId: string,
): Promise<void> {
  try {
    await appendQueryAudit({
      federationQueryId,
      participantId: callerId,
      permits,
      question: "(federated)",
      cypher,
      method: "federated",
      resultCount: 0,
      odrlEnforced: true,
      outcome: "refused",
      reason,
      federated: {
        contributors: [],
        aggregateSuppressed: false,
        suppressionReason: null,
      },
    });
  } catch (err) {
    logger.error({ err }, "audit of a refused query failed");
  }
}

// ---- Phase 5: Federated Query Endpoints ------------------------------------

/**
 * POST /federated/query
 * Dispatches a read-only Cypher query to all connected SPEs in parallel,
 * merges results, and optionally applies k-anonymity filtering.
 *
 * Body: { cypher: string, params?: object, minK?: number }
 * - cypher: Read-only Cypher (must start with MATCH/RETURN/CALL/WITH/UNWIND)
 * - params: Optional query parameters
 * - minK:  Minimum group size for k-anonymity (default: 0 = no filtering)
 *
 * Returns: { results: Record[], sources: string[], totalRows: number, filtered: number }
 */
app.post(
  "/federated/query",
  heavyLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      // Callers may request stricter k-anonymity but never below the server minimum
      const requestedMinK = req.body.minK ?? MIN_COHORT_SIZE;
      const { cypher, params = {} } = req.body;
      const minK = Math.max(requestedMinK, MIN_COHORT_SIZE);
      const callerId = req.headers["x-participant"] as string | undefined;
      // One id for this query in every log it touches (ADR-100 decision 4).
      const federationQueryId = newFederationQueryId();
      tagFederatedResponse(res, federationQueryId);

      if (!cypher || typeof cypher !== "string") {
        res.status(400).json({ error: "Missing 'cypher' in request body" });
        return;
      }

      // Phase 26e (issue #8): caller-side ODRL — the caller's own odrlScope
      // is evaluated against the query before any contributor is contacted.
      const scope = req.body.odrlScope as OdrlScope | undefined;
      if (scope) {
        const temporalViolation = checkOdrlTemporal(scope);
        if (temporalViolation) {
          await auditFederatedRefusal(
            callerId,
            cypher,
            "ODRL temporal limit",
            auditPermits(scope),
            federationQueryId,
          );
          res
            .status(403)
            .json({ error: temporalViolation, odrlEnforced: true });
          return;
        }
        if (checkReIdentification(cypher, scope)) {
          await auditFederatedRefusal(
            callerId,
            cypher,
            "ODRL re-identification prohibition",
            auditPermits(scope),
            federationQueryId,
          );
          res.status(403).json({
            error:
              "Query blocked: potential re-identification prohibited by ODRL policy",
            odrlEnforced: true,
            policyIds: scope.policyIds,
          });
          return;
        }
      }

      // Safety (#779, src/cypher-guard.ts): writes meet a read-only session
      // anyway; reads outside the graph (LOAD CSV, apoc.load.*) are refused
      // only here.
      const refused = refusedCypher(cypher);
      if (refused === "outside") {
        await auditFederatedRefusal(
          callerId,
          cypher,
          "reads outside the graph (#779)",
          auditPermits(scope),
          federationQueryId,
        );
        res.status(403).json({
          error:
            "Reads outside the graph (LOAD CSV, apoc.load.*, dbms.*) are not permitted on the federated endpoint",
        });
        return;
      }
      if (refused === "write") {
        res.status(403).json({
          error: "Write operations not permitted on federated endpoint",
        });
        return;
      }

      // A count in a form the mask cannot see (#1236, answer-shape.ts).
      const disguised = refusedAnswer(cypher);
      if (disguised) {
        await auditFederatedRefusal(
          callerId,
          cypher,
          `disguised count (#1236): ${disguised}`,
          auditPermits(scope),
          federationQueryId,
        );
        res.status(403).json({ error: `Query blocked: ${disguised}` });
        return;
      }
      // Who a patient is never leaves a federation (#475, #1236): a count
      // masks a small group, not the name it groups by. A workspace holds
      // patients, so a node with no label counts as one.
      const identity = patientIdentityRead(cypher, {
        unlabelledAsPerson: true,
      });
      if (identity) {
        await auditFederatedRefusal(
          callerId,
          cypher,
          `patient identity (#475): ${identity}`,
          auditPermits(scope),
          federationQueryId,
        );
        res.status(403).json({
          error: `Query blocked: ${identity}. Research questions are answered with counts and clinical values, not with who a patient is.`,
        });
        return;
      }

      const spes = getSpeDrivers();
      // A list of records about persons is never asked for (#1236, draft
      // Art. 18(2)(g)): it would be source data leaving the SPEs.
      if (isRowLevelAboutPersons(cypher)) {
        const withheld = withheldRowLevel(minK);
        try {
          await appendQueryAudit({
            federationQueryId,
            participantId: callerId,
            question: "(federated)",
            cypher,
            method: "federated",
            resultCount: 0,
            odrlEnforced: Boolean(scope),
            outcome: "success",
            permits: auditPermits(scope),
            federated: {
              contributors: [],
              aggregateSuppressed: true,
              suppressionReason: withheld.suppressionReason,
            },
          });
        } catch (err) {
          auditUnavailable(res, err);
          return;
        }
        res.json({
          federationQueryId,
          results: [],
          sources: [],
          totalRows: 0,
          filtered: 0,
          speCount: spes.length,
          minKApplied: minK,
          aggregateSuppressed: true,
          suppressionReason: withheld.suppressionReason,
        });
        return;
      }
      // When each workspace was last asked, for the idle stop (ADR-072).
      noteSpeQueried(spes.map((s) => s.label));
      const allResults: Array<{ source: string; records: any[] }> = [];

      // Dispatch to all SPEs in parallel: each workspace through its gateway,
      // which records the query and masks its own counts (ADR-100 decision
      // 2), or over Bolt where the compose stack has no gateway.
      const permitId = permitIdOf(scope);
      await Promise.all(
        spes.map(async (spe) => {
          const { label } = spe;
          const started = Date.now();
          try {
            const { rows: records, via } = await askSpe(spe, {
              federationQueryId,
              cypher,
              params,
              minK,
              permitId,
              scope,
            });
            allResults.push({ source: label, records });
            logDispatch({
              federationQueryId,
              route: "/federated/query",
              spe: label,
              via,
              outcome: "answered",
              rows: records.length,
              ms: Date.now() - started,
            });
          } catch (err) {
            // The caller learns which SPE failed, not why: a driver error
            // quotes the query and the address it failed on (#1029).
            logger.error(
              { err, spe: label, federationQueryId },
              "federated SPE query failed",
            );
            logDispatch({
              federationQueryId,
              route: "/federated/query",
              spe: label,
              outcome: "failed",
              rows: 0,
              ms: Date.now() - started,
            });
            allResults.push({
              source: label,
              records: [{ _source: label, _error: "SPE query failed" }],
            });
          }
        }),
      );

      // Only aggregates leave the federation (#1236, draft Art. 18(2)(g)):
      // a list of records about persons is withheld, and each SPE's counts
      // are masked on their own before they are put side by side.
      const totalRows = allResults.reduce((n, r) => n + r.records.length, 0);
      allResults.sort((a, b) => a.source.localeCompare(b.source));
      const {
        rows: merged,
        filtered,
        aggregateSuppressed,
        suppressionReason,
      } = federatedAnswer(cypher, allResults, minK);

      const sources = allResults.map((r) => r.source);

      // Fail closed (ADR-045, #418): no record, no answer.
      try {
        await appendQueryAudit({
          federationQueryId,
          participantId: callerId,
          question: "(federated)",
          cypher,
          method: "federated",
          resultCount: merged.length,
          odrlEnforced: Boolean(scope),
          outcome: "success",
          permits: auditPermits(scope),
          federated: {
            contributors: sources,
            aggregateSuppressed,
            suppressionReason,
          },
        });
      } catch (err) {
        auditUnavailable(res, err);
        return;
      }

      res.json({
        federationQueryId,
        results: merged,
        sources,
        totalRows,
        filtered,
        speCount: spes.length,
        minKApplied: minK,
        aggregateSuppressed,
        suppressionReason,
      });

      logTransferEvent(
        "/federated/query",
        "POST",
        req.headers["x-participant"] as string,
        200,
        merged.length,
        auditContext(req, res),
      );
    } catch (err) {
      next(err);
    }
  },
);

/**
 * GET /federated/stats
 * Returns aggregate statistics across all connected SPEs — patient counts,
 * condition distribution, gender breakdown — suitable for a federated
 * analytics dashboard without exposing individual patient data.
 *
 * Feasibility counts (ADR-094, #1123): every count below k leaves as "<k",
 * per SPE and in the totals, and a total never gives a suppressed SPE count
 * back (combineCounts). k is the server minimum (MIN_COHORT_SIZE) unless the
 * caller asks for more with ?minK=, as on /federated/query; never less.
 */
app.get(
  "/federated/stats",
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const requestedMinK = Number(_req.query.minK);
      const minK = Math.max(
        Number.isFinite(requestedMinK) ? requestedMinK : MIN_COHORT_SIZE,
        MIN_COHORT_SIZE,
      );
      const spes = getSpeDrivers();
      noteSpeQueried(spes.map((s) => s.label));
      // One id for this query in every log it touches (ADR-100 decision 4).
      const federationQueryId = newFederationQueryId();
      tagFederatedResponse(res, federationQueryId);
      // A count as an SPE released it: a number, or "<k" when its gateway
      // masked it (ADR-100 decision 2); the coordinator never sees that one.
      type Count = number | string;
      const count = (v: unknown): Count =>
        typeof v === "number" || typeof v === "string" ? v : 0;
      const stats: Array<{
        source: string;
        patients: Count;
        encounters: Count;
        conditions: Count;
        observations: Count;
        topConditions: Array<{ name: string; count: Count }>;
        genderBreakdown: Array<{ gender: string; count: Count }>;
      }> = [];

      await Promise.all(
        spes.map(async (spe) => {
          const { label } = spe;
          // Art. 71 (ADR-062): the statistics leave out the persons who
          // opted out, in askSpe on the Bolt path and in the gateway.
          const ask = async (cypher: string) =>
            (
              await askSpe(spe, {
                federationQueryId,
                cypher,
                params: {},
                minK,
                permitId: null,
              })
            ).rows;
          const started = Date.now();
          try {
            // Get counts
            const [row] = await ask(`
              MATCH (p:Patient) WITH count(p) AS patients
              MATCH (e:Encounter) WITH patients, count(e) AS encounters
              MATCH (c:Condition) WITH patients, encounters, count(c) AS conditions
              MATCH (o:Observation) WITH patients, encounters, conditions, count(o) AS observations
              RETURN patients, encounters, conditions, observations
            `);

            // Top conditions
            const topConditions = (
              await ask(`
              MATCH (c:Condition)
              RETURN c.name AS name, count(*) AS cnt
              ORDER BY cnt DESC LIMIT 10
            `)
            ).map((r) => ({ name: r.name, count: count(r.cnt) }));

            // Gender breakdown
            const genderBreakdown = (
              await ask(`
              MATCH (p:Patient)
              RETURN p.gender AS gender, count(*) AS cnt
            `)
            ).map((r) => ({ gender: r.gender, count: count(r.cnt) }));

            stats.push({
              source: label,
              patients: count(row?.patients),
              encounters: count(row?.encounters),
              conditions: count(row?.conditions),
              observations: count(row?.observations),
              topConditions,
              genderBreakdown,
            });
            logDispatch({
              federationQueryId,
              route: "/federated/stats",
              spe: label,
              outcome: "answered",
              rows: 1,
              ms: Date.now() - started,
            });
          } catch (err) {
            logDispatch({
              federationQueryId,
              route: "/federated/stats",
              spe: label,
              outcome: "failed",
              rows: 0,
              ms: Date.now() - started,
            });
            throw err;
          }
        }),
      );

      // Each SPE's counts as it may release them: a count below k is "<k".
      let filtered = 0;
      const cells = (rows: Array<Record<string, unknown>>) => {
        const out = suppressSmallCells(rows, minK);
        filtered += out.filtered;
        return out.rows;
      };
      const perSpe = stats.map((s) => ({
        source: s.source,
        ...cells([
          {
            patients: s.patients,
            encounters: s.encounters,
            conditions: s.conditions,
            observations: s.observations,
          },
        ])[0],
        topConditions: cells(s.topConditions),
        genderBreakdown: cells(s.genderBreakdown),
      }));

      // The totals across SPEs, which must not give a suppressed count back.
      const combine = (counts: Count[]) => {
        const c = combineCounts(counts, minK);
        const plain = counts.every((v) => typeof v === "number")
          ? (counts as number[]).reduce((n, v) => n + v, 0)
          : null;
        if (c !== plain) filtered += 1;
        return c;
      };
      const totals = {
        patients: combine(stats.map((s) => s.patients)),
        encounters: combine(stats.map((s) => s.encounters)),
        conditions: combine(stats.map((s) => s.conditions)),
        observations: combine(stats.map((s) => s.observations)),
      };

      // Merge top conditions across SPEs
      const condMap = new Map<string, Count[]>();
      stats.forEach((s) =>
        s.topConditions.forEach(({ name, count }) =>
          condMap.set(name, [...(condMap.get(name) ?? []), count]),
        ),
      );
      const ranked = (c: number | string) => (typeof c === "number" ? c : 0);
      const aggregatedConditions = Array.from(condMap.entries())
        .map(([name, counts]) => ({ name, count: combine(counts) }))
        .sort((a, b) => ranked(b.count) - ranked(a.count))
        .slice(0, 10);

      // Merge gender breakdown
      const genderMap = new Map<string, Count[]>();
      stats.forEach((s) =>
        s.genderBreakdown.forEach(({ gender, count }) =>
          genderMap.set(gender, [...(genderMap.get(gender) ?? []), count]),
        ),
      );
      const aggregatedGenders = Array.from(genderMap.entries()).map(
        ([gender, counts]) => ({ gender, count: combine(counts) }),
      );

      // Recorded before the answer goes out, like every federated query
      // (ADR-100 decision 1; fail closed, ADR-045).
      try {
        await appendQueryAudit({
          federationQueryId,
          participantId: _req.headers["x-participant"] as string | undefined,
          question: "(federated statistics)",
          cypher: null,
          method: "federated-stats",
          resultCount: stats.length,
          odrlEnforced: false,
          outcome: "success",
          federated: {
            contributors: stats.map((s) => s.source).sort(),
            aggregateSuppressed: false,
            suppressionReason: filtered > 0 ? "small_cells" : null,
          },
        });
      } catch (err) {
        auditUnavailable(res, err);
        return;
      }

      res.json({
        federationQueryId,
        speCount: spes.length,
        totals,
        aggregatedConditions,
        aggregatedGenders,
        perSpe,
        minKApplied: minK,
        filtered,
        suppressionReason: filtered > 0 ? "small_cells" : null,
      });

      logTransferEvent(
        "/federated/stats",
        "GET",
        _req.headers["x-participant"] as string,
        200,
        stats.length,
        auditContext(_req, res),
      );
    } catch (err) {
      next(err);
    }
  },
);
