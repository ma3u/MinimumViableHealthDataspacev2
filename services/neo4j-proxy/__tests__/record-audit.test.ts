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
 * Writes to a person's record are on the audit trail (ADR-045 plane 2,
 * #1173): the hub records every FHIR document import, taken or refused, as a
 * FHIR AuditEvent on the "record" chain, with no name and no health data.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { canonicalJson } from "../src/audit-chain.js";
import {
  buildRecordAuditEvent,
  dedupeKey,
  recordAuditInput,
  type RecordAuditInput,
} from "../src/record-audit.js";

const appendRecordAudit = vi.fn();
vi.mock("../src/record-audit.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/record-audit.js")>()),
  appendRecordAudit: (...args: unknown[]) => appendRecordAudit(...args),
}));
vi.mock("neo4j-driver", () => ({
  default: {
    driver: vi.fn(),
    auth: { basic: vi.fn() },
    int: vi.fn((n: number) => n),
    isInt: vi.fn(() => false),
  },
}));

const { app } = await import("../src/index.js");
import supertest from "supertest";
const request = supertest(app);

const IMPORT = {
  event: "document-import",
  outcome: "success",
  patientId: "P1",
  actorId: "did:web:alpha-klinik.de:participant",
  actorRole: "DATA_HOLDER",
  documentId: "urn:ietf:rfc:3986|urn:uuid:0c9f3a52-1111-4c55-9d0e-8f1b2a7c4e19",
  documentType: "11502-2",
};

describe("record audit events", () => {
  it("name the record, the document and who imported it, nothing else", () => {
    const input = recordAuditInput({
      ...IMPORT,
      name: "Maria Schmidt",
      content: "{...}",
    });
    expect(input).toEqual(IMPORT);
    const event = buildRecordAuditEvent(input!, {
      id: "a1",
      recorded: "2026-11-20T09:00:00.000Z",
    });
    expect(event).toMatchObject({
      resourceType: "AuditEvent",
      action: "C",
      outcome: "0",
      subtype: [
        { system: "http://hl7.org/fhir/restful-interaction", code: "create" },
        { code: "document-import" },
      ],
      agent: [
        {
          who: { identifier: { value: "did:web:alpha-klinik.de:participant" } },
          role: [{ text: "DATA_HOLDER" }],
        },
        { who: { display: "mvhd-neo4j-proxy" } },
      ],
    });
    const entities = event.entity as { what: { identifier: unknown } }[];
    expect(entities.map((e) => e.what.identifier)).toEqual([
      { system: "https://ehds.mabu.red/fhir/sid/patient-record", value: "P1" },
      {
        system: "urn:ietf:rfc:3986",
        value: "urn:uuid:0c9f3a52-1111-4c55-9d0e-8f1b2a7c4e19",
      },
    ]);
    expect(JSON.stringify(event)).not.toContain("Maria");
  });

  it("record a refusal with its reason", () => {
    const event = buildRecordAuditEvent(
      {
        ...recordAuditInput(IMPORT)!,
        outcome: "refused",
        reason: "no Composition",
      },
      { id: "a2", recorded: "2026-11-20T09:00:00.000Z" },
    );
    expect(event.outcome).toBe("4");
    expect(event.outcomeDesc).toBe("no Composition");
  });

  it("refuse an event, role or record they do not know", () => {
    expect(
      recordAuditInput({ ...IMPORT, event: "delete-everything" }),
    ).toBeNull();
    expect(recordAuditInput({ ...IMPORT, actorRole: "DATA_USER" })).toBeNull();
    expect(recordAuditInput({ ...IMPORT, patientId: "" })).toBeNull();
    expect(recordAuditInput({ ...IMPORT, outcome: "maybe" })).toBeNull();
  });
});

const COMMIT = {
  event: "cdr-commit",
  outcome: "success",
  patientId: "patient-2000",
  actorId: "ehrbase-user",
  actorRole: "DATA_HOLDER",
  documentId:
    "openehr|cd73ea0b-ae2f-4a05-baa5-33f373191049::ehrbase.alpha-klinik.local::1",
  documentType: "MVHD Lab Report",
  occurred: "2026-12-22T13:33:41.692478Z",
  changeType: "249",
  sourceSystem: "ehrbase.alpha-klinik.local",
};

describe("record audit events from an openEHR CDR (#1386 A5)", () => {
  const meta = { id: "c1", recorded: "2026-12-22T14:00:00.000Z" };

  it("copy a commit as the CDR recorded it: who, when, and what it did", () => {
    const input = recordAuditInput(COMMIT);
    expect(input).toEqual(COMMIT);
    expect(buildRecordAuditEvent(input!, meta)).toMatchObject({
      action: "C",
      period: {
        start: "2026-12-22T13:33:41.692478Z",
        end: "2026-12-22T13:33:41.692478Z",
      },
      recorded: "2026-12-22T14:00:00.000Z",
      subtype: [{ code: "create" }, { code: "cdr-commit" }],
      agent: [
        { who: { identifier: { value: "ehrbase-user" } }, requestor: true },
        { who: { display: "ehrbase.alpha-klinik.local" }, requestor: false },
      ],
      source: { observer: { display: "ehrbase.alpha-klinik.local" } },
    });
  });

  it.each([
    ["251", "U", "update"],
    ["523", "D", "delete"],
  ])("map change type %s to action %s", (changeType, action, code) => {
    const event = buildRecordAuditEvent(
      recordAuditInput({ ...COMMIT, changeType })!,
      meta,
    );
    expect(event.action).toBe(action);
    expect((event.subtype as { code: string }[])[0].code).toBe(code);
  });

  it("call an attestation an execution, with no RESTful interaction", () => {
    const event = buildRecordAuditEvent(
      recordAuditInput({ ...COMMIT, changeType: "666" })!,
      meta,
    );
    expect(event.action).toBe("E");
    expect(event.subtype).toEqual([
      expect.objectContaining({ code: "cdr-commit" }),
    ]);
  });

  it("record the hub's own read, observed by the hub", () => {
    const event = buildRecordAuditEvent(
      recordAuditInput({
        ...COMMIT,
        event: "cdr-read",
        actorId: "mvhd-openehr-path1",
        actorRole: "SYSTEM",
        changeType: undefined,
      })!,
      meta,
    );
    expect(event).toMatchObject({
      action: "R",
      subtype: [{ code: "read" }, { code: "cdr-read" }],
      agent: [
        { role: [{ text: "SYSTEM" }] },
        { who: { display: "ehrbase.alpha-klinik.local" } },
      ],
      source: { observer: { display: "mvhd-neo4j-proxy" } },
    });
  });

  it("key a commit on its version, a read on its version and time", () => {
    expect(dedupeKey(recordAuditInput(COMMIT)!)).toBe(
      `cdr-commit:${COMMIT.documentId}`,
    );
    expect(
      dedupeKey(
        recordAuditInput({
          ...COMMIT,
          event: "cdr-read",
          changeType: undefined,
        })!,
      ),
    ).toBe(`cdr-read:${COMMIT.documentId}:${COMMIT.occurred}`);
    expect(dedupeKey(recordAuditInput(IMPORT)!)).toBeUndefined();
  });

  it("refuse a CDR event without its version, time or change type", () => {
    expect(recordAuditInput({ ...COMMIT, documentId: undefined })).toBeNull();
    expect(recordAuditInput({ ...COMMIT, occurred: undefined })).toBeNull();
    expect(recordAuditInput({ ...COMMIT, occurred: "yesterday" })).toBeNull();
    expect(recordAuditInput({ ...COMMIT, changeType: undefined })).toBeNull();
    expect(recordAuditInput({ ...COMMIT, changeType: "x" })).toBeNull();
  });
});

describe("POST /audit/record", () => {
  beforeEach(() => {
    appendRecordAudit.mockReset();
  });

  it("appends the event and answers with its place in the chain", async () => {
    appendRecordAudit.mockResolvedValue({
      chain: "record",
      seq: 4,
      hash: "ab",
    });
    const res = await request.post("/audit/record").send(IMPORT);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ chain: "record", seq: 4, hash: "ab" });
    expect(appendRecordAudit).toHaveBeenCalledWith(IMPORT);
  });

  it("refuses what is not a record event", async () => {
    const res = await request.post("/audit/record").send({ event: "x" });
    expect(res.status).toBe(400);
    expect(appendRecordAudit).not.toHaveBeenCalled();
  });

  it("answers 503 when the record cannot be written, so the hub does not write", async () => {
    appendRecordAudit.mockRejectedValue(new Error("neo4j down"));
    const res = await request.post("/audit/record").send(IMPORT);
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/ADR-045/);
  });
});

describe("the events the UI's tests read (record-audit-events.json)", () => {
  const { meta, events } = JSON.parse(
    readFileSync(
      new URL("./fixtures/record-audit-events.json", import.meta.url),
      "utf8",
    ),
  ) as {
    meta: { id: string; recorded: string };
    events: Record<string, { input: RecordAuditInput; stored: string }>;
  };
  it.each(Object.entries(events))("%s is what the chain stores", (_, e) => {
    expect(canonicalJson(buildRecordAuditEvent(e.input, meta))).toBe(e.stored);
  });
});
