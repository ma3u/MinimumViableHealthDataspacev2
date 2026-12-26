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
import { app } from "../app.js";
import { auditContext, logTransferEvent } from "../audit.js";
import {
  OPENEHR_DATASET,
  PERMITS_CYPHER,
  permitFor,
  RECORD_TYPES,
  RECORDS_CYPHER,
} from "../dataset-records.js";
import type { DataspaceGrant } from "../dataspace-token.js";
import { getSession } from "../db.js";
import { FHIR_JSON, sendOutcome } from "../fhir-outcome.js";
import { fhirIdOf, toFhirEntry, toFhirResource } from "../fhir-resource.js";
import { releasable, secondaryUseSession } from "../opt-out.js";
import { recordPseudonym } from "../pseudonymise.js";

/**
 * GET /openehr/records
 *
 * The openEHR dataset as one FHIR R4 collection Bundle: its patients and the
 * records that came from the CDR (#1386 A7, ADR-128). It answers a dataspace
 * transfer only, as /programmes/answers does, and only while the consumer
 * holds a data permit for this dataset (EHDS Art. 68): a contract and a
 * running transfer outlive a revoked permit, the data must not. Persons who
 * opted out are left out (Art. 71). The records' ids are pseudonyms already
 * here; routes/dataspace.ts pseudonymises the patients before the answer
 * leaves.
 */
app.get(
  "/openehr/records",
  async (req: Request, res: Response, next: NextFunction) => {
    const grant = res.locals.dataspaceGrant as DataspaceGrant | undefined;
    if (!grant || grant.datasetId !== OPENEHR_DATASET) {
      sendOutcome(
        res,
        403,
        "forbidden",
        "The openEHR records are read over a dataspace transfer of their agreement only",
      );
      return;
    }
    const audit = {
      ...auditContext(req, res),
      datasetId: OPENEHR_DATASET,
      contractId: grant.agreementId,
    };
    const session = secondaryUseSession(getSession());
    try {
      const permits = await session.run(PERMITS_CYPHER, {
        datasetId: OPENEHR_DATASET,
      });
      const permit = permitFor(grant, permits.records);
      if (!permit) {
        sendOutcome(
          res,
          403,
          "forbidden",
          `${grant.consumer} holds no data permit in force for ${OPENEHR_DATASET} (Regulation (EU) 2025/327, Art. 68)`,
        );
        void logTransferEvent(
          "/openehr/records",
          "GET",
          grant.consumer,
          403,
          0,
          audit,
        );
        return;
      }

      const result = await session.run(RECORDS_CYPHER, {
        datasetId: OPENEHR_DATASET,
      });
      const base = `${req.protocol}://${req.get("host")}/fhir`;
      const entry = result.records.flatMap((r) => {
        const p = r.get("p");
        if (!releasable(p)) return [];
        const pid = fhirIdOf(p.properties);
        const records = (r.get("records") as (typeof p)[]).filter(releasable);
        return [
          toFhirEntry(toFhirResource("Patient", p.properties), base),
          ...records.flatMap((n) => {
            const type = RECORD_TYPES.find((t) => n.labels.includes(t));
            const id = fhirIdOf(n.properties);
            if (!type || !id) return [];
            const props = { ...n.properties, fhirId: recordPseudonym(id) };
            return [toFhirEntry(toFhirResource(type, props, pid), base)];
          }),
        ];
      });

      res.setHeader("Content-Type", FHIR_JSON);
      res.json({ resourceType: "Bundle", type: "collection", entry });
      void logTransferEvent(
        "/openehr/records",
        "GET",
        grant.consumer,
        200,
        entry.length,
        { ...audit, permitId: permit.permitId, purpose: permit.purpose },
      );
    } catch (err) {
      next(err);
    } finally {
      await session.close();
    }
  },
);
