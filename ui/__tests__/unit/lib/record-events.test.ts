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
 * The overview reads the audit events the neo4j-proxy writes (#1386 A5). The
 * fixture holds them as the chain stores them, and the proxy's
 * record-audit.test.ts pins it to the proxy's own builder: a change to the
 * stored shape breaks there first.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  RECORD_EVENTS_CYPHER,
  toRecordEvent,
} from "@/lib/overview/record-events";

const { meta, events } = JSON.parse(
  readFileSync(
    path.resolve(
      __dirname,
      "../../../../services/neo4j-proxy/__tests__/fixtures/record-audit-events.json",
    ),
    "utf8",
  ),
) as {
  meta: { recorded: string };
  events: Record<
    "commit" | "commitOfP10" | "read" | "refusedImport",
    { stored: string }
  >;
};

describe("toRecordEvent", () => {
  it("reads a write copied from the CDR, at the time it happened there in UTC", () => {
    expect(toRecordEvent(events.commit.stored)).toEqual({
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
    expect(toRecordEvent(events.read.stored)).toMatchObject({
      event: "cdr-read",
      action: "R",
      actorId: "hub",
    });
    expect(toRecordEvent(events.refusedImport.stored)).toMatchObject({
      event: "document-import",
      at: meta.recorded,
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
    expect(events.commit.stored).toContain(marker("P1"));
    expect(events.commitOfP10.stored).not.toContain(marker("P1"));
  });
});
