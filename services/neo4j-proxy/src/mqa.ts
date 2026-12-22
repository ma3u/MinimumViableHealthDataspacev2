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
 * The metadata quality score of a dataset, as the EU Dataset Catalogue
 * computes it (HealthData@EU Release 9, ADR-118, discussion #1480 step 2).
 *
 * The score is never computed here. The proxy posts a dataset's HealthDCAT-AP
 * Release 9 JSON-LD to DG SANTE's own evaluator, hdeu-mqa-evaluator
 * (`POST /evaluations`), and passes on what it answers, trimmed to what the
 * catalogue page and the editor show. So the score the hub shows is the score
 * the EU catalogue will show, not an approximation of it.
 *
 * The evaluator holds no state; its answer depends only on the description and
 * the methodology it loaded. The proxy keeps the answers in memory, keyed by a
 * hash of the description, so an unchanged dataset is not evaluated twice.
 */

import { createHash } from "node:crypto";
import { logger } from "./logger.js";

/**
 * The evaluator's base URL. Locally docker-compose.mqa.yml
 * (http://health-dataspace-mqa-evaluator:8080). Read per request, so a test can
 * set it. Unset, the quality routes answer `available: false`.
 */
export function mqaEvaluatorUrl(): string {
  return (process.env.MQA_EVALUATOR_URL ?? "").replace(/\/+$/, "");
}

/** An evaluation without URL tests takes well under a second; allow a cold JVM. */
export const MQA_TIMEOUT_MS = parseInt(
  process.env.MQA_TIMEOUT_MS ?? "30000",
  10,
);

/** How many improvements a summary carries; the full list is per dataset. */
export const SUMMARY_IMPROVEMENTS = 3;

export interface Improvement {
  indicator: string;
  label: string;
  entity: string;
  property: string;
  pointsLost: number;
}

export interface MissingProperty {
  indicator?: string;
  entity?: string;
  property: string;
}

/** What the hub shows of one assessment. */
export interface QualityScore {
  dataset: string;
  profile: string;
  score: number;
  display: string;
  rating: "excellent" | "good" | "sufficient";
  /** False while a URL the score depends on has not been tested. */
  isFinal: boolean;
  /** The groups the final score is the mean of: dataset, distribution, variables. */
  groups: Record<string, number>;
  /** Properties the central catalogue requires before it accepts the record. */
  preconditions: { met: boolean; missing: MissingProperty[] };
  improvements: Improvement[];
  improvementsTotal: number;
  methodology: { version: string; iri: string; hash: string };
  assessedAt: string;
}

export type EvaluationResult =
  | { ok: true; score: QualityScore }
  | { ok: false; status: number; error: string };

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** Trims the evaluator's assessment to what the hub shows. Exported for tests. */
export function summarise(assessment: unknown): QualityScore | null {
  if (!isObject(assessment) || !isObject(assessment.final)) return null;
  const final = assessment.final;
  const rating = str(final.rating);
  if (!["excellent", "good", "sufficient"].includes(rating)) return null;
  const improvements = Array.isArray(assessment.improvements)
    ? assessment.improvements.filter(isObject).map((i) => ({
        indicator: str(i.indicator),
        label: str(i.label),
        entity: str(i.entity),
        property: str(i.property),
        pointsLost: num(i.pointsLost),
      }))
    : [];
  const pre = isObject(assessment.preconditions)
    ? assessment.preconditions
    : {};
  const groups: Record<string, number> = {};
  if (isObject(assessment.groups)) {
    for (const [k, v] of Object.entries(assessment.groups)) {
      if (typeof v === "number") groups[k] = v;
    }
  }
  const m = isObject(assessment.methodology) ? assessment.methodology : {};
  return {
    dataset: str(assessment.dataset),
    profile: str(assessment.profile),
    score: num(final.score),
    display: str(final.display),
    rating: rating as QualityScore["rating"],
    isFinal: assessment.isFinal === true,
    groups,
    preconditions: {
      met: pre.met !== false,
      missing: Array.isArray(pre.missing)
        ? pre.missing.filter(isObject).map((p) => ({
            indicator: str(p.indicator) || undefined,
            entity: str(p.entity) || undefined,
            property: str(p.property),
          }))
        : [],
    },
    improvements,
    improvementsTotal:
      improvements.length + num(assessment.improvementsOmitted),
    methodology: {
      version: str(m.version),
      iri: str(m.iri),
      hash: str(m.hash),
    },
    assessedAt: str(assessment.assessedAt),
  };
}

const cache = new Map<string, QualityScore>();
const CACHE_LIMIT = 500;

/** For tests: forget every cached assessment. */
export function clearQualityCache(): void {
  cache.clear();
}

/**
 * Evaluates one dataset. `description` is a JSON-LD document with an inline
 * context (the evaluator never fetches a remote one) and `datasetIri` names the
 * dataset in it.
 */
export async function evaluateDataset(
  description: Json,
  datasetIri: string,
  fetchImpl: typeof fetch = fetch,
): Promise<EvaluationResult> {
  const base = mqaEvaluatorUrl();
  if (!base) {
    return {
      ok: false,
      status: 503,
      error:
        "No quality evaluator is configured on this proxy (MQA_EVALUATOR_URL); start it with docker-compose.mqa.yml",
    };
  }
  const body = JSON.stringify(description);
  const key = createHash("sha256")
    .update(base)
    .update("\n")
    .update(datasetIri)
    .update("\n")
    .update(body)
    .digest("hex");
  const hit = cache.get(key);
  if (hit) return { ok: true, score: hit };

  let response: Response;
  try {
    response = await fetchImpl(
      `${base}/evaluations?dataset=${encodeURIComponent(datasetIri)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/ld+json",
          Accept: "application/json",
        },
        body,
        signal: AbortSignal.timeout(MQA_TIMEOUT_MS),
      },
    );
  } catch (err) {
    logger.warn(
      { reason: (err as Error).message },
      "mqa evaluator unreachable",
    );
    return {
      ok: false,
      status: 503,
      error: "The quality evaluator did not answer",
    };
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = undefined;
  }
  if (!response.ok) {
    const detail = isObject(payload) ? str(payload.message) : "";
    logger.warn(
      { status: response.status, detail },
      "mqa evaluator refused the description",
    );
    return {
      ok: false,
      status: 502,
      error: `The quality evaluator answered ${response.status}${
        detail ? `: ${detail}` : ""
      }`,
    };
  }
  const score = summarise(payload);
  if (!score) {
    return {
      ok: false,
      status: 502,
      error: "The quality evaluator did not answer with an assessment",
    };
  }
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, score);
  return { ok: true, score };
}
