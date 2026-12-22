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
import { getSession } from "../db.js";
import { app } from "../app.js";
import { auditContext, logTransferEvent } from "../audit.js";
import {
  CATALOG_CYPHER,
  HEALTHDCAT_AP_CONTEXT,
  toCatalog,
  toDataset,
  type DatasetRecord,
} from "../healthdcat-ap.js";
import {
  SUMMARY_IMPROVEMENTS,
  evaluateDataset,
  mqaEvaluatorUrl,
} from "../mqa.js";

// ---- Catalog Endpoints (HealthDCAT-AP Release 9 JSON-LD, #700) -------------

function record(r: { get: (k: string) => unknown }): DatasetRecord {
  return {
    ds: (r.get("ds") ?? {}) as DatasetRecord["ds"],
    distributions: (r.get("distributions") ??
      []) as DatasetRecord["distributions"],
    publisher: (r.get("publisher") ?? null) as DatasetRecord["publisher"],
    contact: (r.get("contact") ?? null) as DatasetRecord["contact"],
    hdab: (r.get("hdab") ?? null) as DatasetRecord["hdab"],
    variables: (r.get("variables") ?? []) as DatasetRecord["variables"],
  };
}

/**
 * GET /catalog/datasets
 * Every dataset as a dcat:Catalog in HealthDCAT-AP Release 9 JSON-LD.
 */
app.get(
  "/catalog/datasets",
  async (req: Request, res: Response, next: NextFunction) => {
    const session = getSession();
    try {
      const result = await session.run(CATALOG_CYPHER, { datasetId: null });
      const catalog = toCatalog(result.records.map(record));

      res.setHeader("Content-Type", "application/ld+json");
      res.json(catalog);
      logTransferEvent(
        "/catalog/datasets",
        "GET",
        req.headers["x-participant"] as string,
        200,
        result.records.length,
        auditContext(req, res),
      );
    } catch (err) {
      next(err);
    } finally {
      await session.close();
    }
  },
);

/**
 * GET /catalog/datasets/:id
 * One dataset in HealthDCAT-AP Release 9 JSON-LD.
 */
app.get(
  "/catalog/datasets/:id",
  async (req: Request, res: Response, next: NextFunction) => {
    const session = getSession();
    try {
      const datasetId = req.params.id;
      const result = await session.run(CATALOG_CYPHER, { datasetId });

      if (result.records.length === 0) {
        res.status(404).json({ error: `Dataset ${datasetId} not found` });
        return;
      }

      res.setHeader("Content-Type", "application/ld+json");
      res.json({
        "@context": HEALTHDCAT_AP_CONTEXT,
        ...toDataset(record(result.records[0])),
      });
      logTransferEvent(
        `/catalog/datasets/${datasetId}`,
        "GET",
        req.headers["x-participant"] as string,
        200,
        1,
        auditContext(req, res),
      );
    } catch (err) {
      next(err);
    } finally {
      await session.close();
    }
  },
);

// ---- Metadata quality, as the EU Dataset Catalogue scores it (ADR-118) -----

/** A dataset alone, with the inline context the evaluator needs. */
function described(rec: DatasetRecord): {
  id: string;
  /** Every id the hub knows the dataset by, so the UI can match its own. */
  aliases: string[];
  iri: string;
  title: string;
  doc: Record<string, unknown>;
} {
  const dataset = toDataset(rec);
  const id = String(dataset["dct:identifier"]);
  const titles = dataset["dct:title"];
  const first = Array.isArray(titles) ? titles[0] : titles;
  const title =
    typeof first === "object" && first !== null && "@value" in first
      ? String((first as { "@value": unknown })["@value"])
      : String(rec.ds.title ?? id);
  const aliases = [
    ...new Set(
      [id, rec.ds.id, rec.ds.datasetId, rec.ds.dctIdentifier]
        .filter((v) => v !== undefined && v !== null && v !== "")
        .map(String),
    ),
  ];
  return {
    id,
    aliases,
    iri: String(dataset["@id"]),
    title,
    doc: { "@context": HEALTHDCAT_AP_CONTEXT, ...dataset },
  };
}

/** Runs `work` over `items`, at most `limit` at a time, in order. */
async function inBatches<T, R>(
  items: T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += limit) {
    out.push(...(await Promise.all(items.slice(i, i + limit).map(work))));
  }
  return out;
}

/**
 * GET /catalog/quality
 * Every dataset's metadata quality score from DG SANTE's evaluator, with the
 * three improvements worth most points. `available: false` when no evaluator
 * is configured, so the catalogue page shows that rather than a number.
 */
app.get(
  "/catalog/quality",
  async (req: Request, res: Response, next: NextFunction) => {
    if (!mqaEvaluatorUrl()) {
      res.json({
        available: false,
        reason:
          "No quality evaluator is configured (MQA_EVALUATOR_URL); see docker-compose.mqa.yml",
        datasets: [],
      });
      return;
    }
    const session = getSession();
    try {
      const result = await session.run(CATALOG_CYPHER, { datasetId: null });
      const datasets = result.records.map((r) => described(record(r)));
      const scored = await inBatches(datasets, 4, async (d) => {
        const r = await evaluateDataset(d.doc, d.iri);
        if (!r.ok) {
          return {
            id: d.id,
            aliases: d.aliases,
            title: d.title,
            error: r.error,
          };
        }
        const { improvements, ...rest } = r.score;
        return {
          id: d.id,
          aliases: d.aliases,
          title: d.title,
          ...rest,
          improvements: improvements.slice(0, SUMMARY_IMPROVEMENTS),
        };
      });
      const methodology = scored.find(
        (s): s is typeof s & { methodology: unknown } => "methodology" in s,
      )?.methodology;
      res.json({ available: true, methodology, datasets: scored });
      logTransferEvent(
        "/catalog/quality",
        "GET",
        req.headers["x-participant"] as string,
        200,
        scored.length,
        auditContext(req, res),
      );
    } catch (err) {
      next(err);
    } finally {
      await session.close();
    }
  },
);

/**
 * GET /catalog/datasets/:id/quality
 * One dataset's score with every improvement and every missing precondition.
 */
app.get(
  "/catalog/datasets/:id/quality",
  async (req: Request, res: Response, next: NextFunction) => {
    const session = getSession();
    try {
      const datasetId = req.params.id;
      const result = await session.run(CATALOG_CYPHER, { datasetId });
      if (result.records.length === 0) {
        res.status(404).json({ error: `Dataset ${datasetId} not found` });
        return;
      }
      if (!mqaEvaluatorUrl()) {
        res.json({
          available: false,
          reason:
            "No quality evaluator is configured (MQA_EVALUATOR_URL); see docker-compose.mqa.yml",
        });
        return;
      }
      const d = described(record(result.records[0]));
      const r = await evaluateDataset(d.doc, d.iri);
      if (!r.ok) {
        res.status(r.status).json({ error: r.error });
        return;
      }
      res.json({
        available: true,
        id: d.id,
        aliases: d.aliases,
        title: d.title,
        ...r.score,
      });
    } catch (err) {
      next(err);
    } finally {
      await session.close();
    }
  },
);
