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
 * The check an id passes before it goes into a connector path
 * (lib/edc/path-id.ts). The routes that use it are in
 * __tests__/unit/api/connector-path-ids.test.ts.
 */
import { describe, it, expect } from "vitest";
import { isPlainId, refuseNonPlainIds } from "@/lib/edc/path-id";
import { isPlainId as fromTransferData } from "@/lib/transfer-data";

describe("isPlainId", () => {
  it.each([
    ["a context id on the compose stack", "24be78bf13fc4873b503844d908fcbd2"],
    ["a UUID", "6c1f2b8e-1d6a-4f1e-9a51-3e0f1b2c4d5e"],
    ["a demo record id", "demo-transfer:agreement-fhir-patient-001"],
    ["a graph DID", "did:web:alpha-klinik.de:participant"],
    ["a policy id", "policy_research-only.v2"],
    ["the other characters siglet takes", "user@host~1"],
    ["dots that are not a dot segment", "..."],
    ["the longest id", "a".repeat(256)],
  ])("takes %s", (_what, id) => {
    expect(isPlainId(id)).toBe(true);
  });

  it.each([
    ["a fragment, which ends the path", "ctx#"],
    ["a query, which ends the path", "ctx?x=1"],
    ["a slash, which adds a segment", "ctx/config"],
    ["a parent segment", ".."],
    ["a dot segment", "."],
    ["a climb out of the context", "../participants"],
    ["a percent-encoded climb, which fetch decodes", "%2e%2e"],
    ["a backslash, which fetch reads as a slash", "ctx\\config"],
    ["a space", "ctx 1"],
    ["a DID with an encoded port", "did:web:identityhub%3A7083:pharmaco"],
    ["an empty string", ""],
    ["an id longer than 256 characters", "a".repeat(257)],
  ])("refuses %s", (_what, id) => {
    expect(isPlainId(id)).toBe(false);
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a number", 42],
    ["an object", { "@id": "ctx" }],
    ["an array of one plain id", ["ctx"]],
  ])("refuses %s, which a JSON body can carry", (_what, value) => {
    expect(isPlainId(value)).toBe(false);
  });

  it("is the same check lib/transfer-data.ts gives its routes", () => {
    expect(fromTransferData).toBe(isPlainId);
  });
});

describe("refuseNonPlainIds", () => {
  it("lets plain ids through", () => {
    expect(refuseNonPlainIds({ participantId: "ctx-1", id: "t-1" })).toBe(null);
  });

  it("answers 400 and names the first id that is not plain", async () => {
    const res = refuseNonPlainIds({ participantId: "ctx-1", id: "../x" });
    expect(res?.status).toBe(400);
    const body = await res!.json();
    expect(body.error).toMatch(/^id must be a plain id/);
  });

  it("does not repeat the value it refused", async () => {
    const res = refuseNonPlainIds({ participantId: "ctx#<script>" });
    const body = await res!.json();
    expect(body.error).toMatch(/^participantId /);
    expect(JSON.stringify(body)).not.toContain("<script>");
  });
});
