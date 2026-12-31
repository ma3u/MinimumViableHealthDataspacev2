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
import {
  app,
  generalLimiter,
  heavyLimiter,
  PULL_PATH,
  PUSH_SOURCE_PATH,
} from "../app.js";
import { logger } from "../logger.js";
import {
  DATASET_ROUTES,
  verifyDataspaceToken,
  type DataspaceGrant,
} from "../dataspace-token.js";
import {
  DataplaneNotConfiguredError,
  requireDataplane,
  verifyDatasetReadToken,
} from "../dataplane-token.js";
import {
  needsPseudonyms,
  pseudonymiseFhir,
  pseudonymKey,
} from "../pseudonymise.js";
import { markRedispatched } from "../redispatch.js";
import { providerLink } from "../registered-assets.js";

// ---- Pull transfers on EDC 1.0 (#881) --------------------------------------
// The endpoint siglet hands a consumer for an HttpData-PULL transfer
// (jad/siglet-edc1.toml). The token decides which dataset is served; a path
// after /dataspace/data is appended to that dataset's route, as the 0.18 data
// plane did with proxyPath (e.g. /dataspace/data/<id>/$everything).
//
// ---- The dataset a push carries (ADR-095) -----------------------------------
// /dataspace/push-source is the same thing for the push data plane's
// dataset:read token: same route table, same limits, same hand-on. Only the
// issuer differs, so only the verifier differs.
//
// ---- An asset a holder registered (ADR-141) ----------------------------------
// The link the token's provider made for the asset decides first: it names one
// of this proxy's own searches and the dataset whose patients it serves
// (registered-assets.ts). Without one, the route table decides. So a link
// counts for the holder that made it only, and a holder's asset never reaches
// a seeded route.

type DatasetRoute = (typeof DATASET_ROUTES)[string];

// The general limit, by caller, comes first and guards the token check. The
// token is read before the heavy limit: the consumer it names acts for its
// organisation, so a pull counts against that participant's budget rather than
// the address it came from (every pull from the hub comes from a UI replica).
function authorise(verify: (token: string) => Promise<DataspaceGrant>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const header = req.header("authorization") ?? "";
    const token = header.replace(/^Bearer\s+/i, "");
    if (!token) {
      res.status(401).json({ error: "A dataspace access token is required" });
      return;
    }
    let grant;
    try {
      grant = await verify(token);
    } catch (err) {
      if (err instanceof DataplaneNotConfiguredError) {
        res.status(503).json({ error: err.message });
        return;
      }
      logger.warn({ err: (err as Error).message }, "dataspace token refused");
      res
        .status(401)
        .json({ error: "The dataspace access token is not valid" });
      return;
    }
    let link;
    try {
      link = await providerLink(grant);
    } catch (err) {
      // Fail closed: without the links, the proxy cannot tell whose asset it is.
      logger.error(
        { err: (err as Error).message },
        "the links of a dataspace asset could not be read",
      );
      res
        .status(503)
        .json({ error: "The dataset catalogue could not be read" });
      return;
    }
    const route = link ? link.route : DATASET_ROUTES[grant.datasetId];
    if (!route) {
      res
        .status(404)
        .json({ error: `No data is served for dataset ${grant.datasetId}` });
      return;
    }
    if (req.method !== route.method) {
      res.status(405).json({
        error: `Dataset ${grant.datasetId} is read with ${route.method}`,
      });
      return;
    }
    // The consumer's rate budget and audit name.
    req.headers["x-participant"] = grant.consumer;
    res.locals.datasetRoute = route;
    // What the token grants, for a route that answers a pull only and decides
    // by the consumer (routes/programmes.ts). res.locals is the server's own:
    // no header a caller sends can set it.
    res.locals.dataspaceGrant = grant;
    // The dataset a registered asset releases: the searches serve its
    // patients only (routes/fhir.ts, datasetScope).
    if (link) res.locals.datasetScope = link.datasetId;
    next();
  };
}

// Runs the request through the app again at the dataset's route. The log line
// and the rate limits counted it on this pass, so the second one skips them
// (finding 15).
function handOn(prefix: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const route = res.locals.datasetRoute as DatasetRoute;
    const suffix = req.path.slice(prefix.length);
    // A registered asset is read as a search. A path after the endpoint would
    // reach a read by id, which knows nothing of the dataset's patients.
    if (res.locals.datasetScope !== undefined && suffix !== "") {
      const grant = res.locals.dataspaceGrant as DataspaceGrant;
      res.status(400).json({
        error: `Dataset ${grant.datasetId} is read as a search, with no path after its endpoint`,
      });
      return;
    }
    let query = req.originalUrl.includes("?")
      ? req.originalUrl.slice(req.originalUrl.indexOf("?"))
      : "";
    // A dataset that fixes parameters of its route: added when absent,
    // refused when the caller asks for another value. Without them the query
    // goes on exactly as it came.
    if (route.query) {
      const params = new URLSearchParams(query);
      for (const [name, value] of Object.entries(route.query)) {
        const asked = params.get(name);
        if (asked !== null && asked !== value) {
          const grant = res.locals.dataspaceGrant as DataspaceGrant;
          res.status(400).json({
            error: `Dataset ${grant.datasetId} is read with ${name}=${value}`,
          });
          return;
        }
        params.set(name, value);
      }
      query = `?${params.toString()}`;
    }
    req.url = route.path + suffix + query;
    delete req.headers.authorization;
    markRedispatched(res);
    (
      app as unknown as {
        handle: (q: Request, s: Response, n: NextFunction) => void;
      }
    ).handle(req, res, next);
  };
}

// Unset DATAPLANE_JWKS_URL answers 503 before any token is read
// (requireDataplane). A push is secondary use into an SPE whoever the
// consumer is, so what push-source answers is always pseudonymised here, on
// the holder's side (pseudonymise.ts, the UI's rule ported); the SPE inbox's
// identity refusal (spe-inbox.ts) stays as the second line. A pull is
// pseudonymised here only for a dataset that says so (DATASET_ROUTES), and by
// the UI, by role, otherwise.

/** In production without PATIENT_PSEUDONYM_KEY nothing is served (fail closed). */
function requirePseudonymKey(_req: Request, res: Response, next: NextFunction) {
  if (!pseudonymKey()) {
    res.status(503).json({ error: "no pseudonym key configured" });
    return;
  }
  next();
}

/**
 * Pseudonymises the dataset route's JSON answer before it leaves: every
 * Patient, and a Patient's id wherever it stands (a reference, an absolute
 * fullUrl, a link, a patient parameter), a window without the Patient too,
 * and the id of every other record with the references to it. An answer
 * without a FHIR record or a Patient's id goes out as the route made it; one
 * that is not JSON (res.send) is not touched. The routes write their links at the
 * path the caller asked on, so they already lead back to push-source.
 */
function pseudonymiseAnswer(_req: Request, res: Response, next: NextFunction) {
  const json = res.json.bind(res);
  res.json = ((body: unknown) =>
    json(
      needsPseudonyms(body)
        ? pseudonymiseFhir(body, { everywhere: true })
        : body,
    )) as typeof res.json;
  next();
}

/** The two steps above, for a pull of a dataset whose route asks for them. */
function whenPseudonymised(
  step: (req: Request, res: Response, next: NextFunction) => void,
) {
  return (req: Request, res: Response, next: NextFunction) =>
    (res.locals.datasetRoute as DatasetRoute).pseudonymise
      ? step(req, res, next)
      : next();
}

app.all(
  PULL_PATH,
  generalLimiter,
  authorise((token) => verifyDataspaceToken(token)),
  heavyLimiter,
  whenPseudonymised(requirePseudonymKey),
  whenPseudonymised(pseudonymiseAnswer),
  handOn("/dataspace/data"),
);

app.all(
  PUSH_SOURCE_PATH,
  generalLimiter,
  requireDataplane,
  requirePseudonymKey,
  authorise((token) => verifyDatasetReadToken(token)),
  heavyLimiter,
  pseudonymiseAnswer,
  handOn("/dataspace/push-source"),
);
