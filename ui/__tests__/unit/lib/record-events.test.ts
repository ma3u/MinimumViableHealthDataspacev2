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
 * The overview reads the audit events the neo4j-proxy writes (#1386 A5), so
 * these are built by the proxy's own builder, not by hand: a change to the
 * stored shape breaks here.
 */
import { describe, expect, it } from "vitest";
import {
  RECORD_EVENTS_CYPHER,
  toRecordEvent,
} from "@/lib/overview/record-events";
import {
  buildRecordAuditEvent,
  type RecordAuditInput,
} from "../../../../services/neo4j-proxy/src/record-audit";
import { canonicalJson } from "../../../../services/neo4j-proxy/src/audit-chain";

const META = { id: "e-1", recorded: "2026-12-20T10:00:00.000Z" };
const stored = (over: Partial<RecordAuditInput>) =>
  canonicalJson(
    buildRecordAuditEvent(
      {
        event: "cdr-commit",
        outcome: "success",
        patientId: "P1",
        actorId: "dr-weber",
        actorRole: "DATA_HOLDER",
        documentId: "https://ehds.mabu.red/fhir/sid/openehr-version|u::s::1",
        documentType: "EPS Patient Summary",
        occurred: "2026-12-01T00:30:00+01:00",
        changeType: "249",
        sourceSystem: "cdr.alpha-klinik",
        ...over,
      },
      META,
    ),
  );

describe("toRecordEvent", () => {
  it("reads a write copied from the CDR, at the time it happened there in UTC", () => {
    expect(toRecordEvent(stored({}))).toEqual({
      event: "cdr-commit",
      at: "2026-11-30T23:30:00.000Z",
      outcome: "success",
      action: "C",
      actorId: "dr-weber",
      actorRole: "DATA_HOLDER",
      system: "cdr.alpha-klinik",
      documentType: "EPS Patient Summary",
    });
  });

  it("reads the hub's read, and a refused import at the time it was recorded", () => {
    expect(
      toRecordEvent(
        stored({ event: "cdr-read", actorId: "hub", changeType: undefined }),
      ),
    ).toMatchObject({ event: "cdr-read", action: "R", actorId: "hub" });
    expect(
      toRecordEvent(
        stored({
          event: "document-import",
          outcome: "refused",
          actorRole: "PATIENT",
          occurred: undefined,
          sourceSystem: undefined,
        }),
      ),
    ).toMatchObject({
      event: "document-import",
      at: META.recorded,
      outcome: "refused",
      system: null,
    });
  });

  it("leaves out what is not a record event", () => {
    expect(toRecordEvent("not json")).toBeNull();
    expect(toRecordEvent(JSON.stringify({ subtype: [] }))).toBeNull();
  });
});

describe("the query", () => {
  it("finds a person by the identifier as the chain stores it, and no longer id", () => {
    const mark = /'("system":[^']+)' \+ id \+ '([^']+)'/.exec(
      RECORD_EVENTS_CYPHER,
    )!;
    const marker = (id: string) => mark[1] + id + mark[2];
    expect(stored({})).toContain(marker("P1"));
    expect(stored({ patientId: "P10" })).not.toContain(marker("P1"));
  });
});
