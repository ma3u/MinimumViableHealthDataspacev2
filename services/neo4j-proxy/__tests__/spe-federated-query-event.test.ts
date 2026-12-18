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
 * ADR-100 decision 4 (#1236): the SpeEvent a workspace's gateway writes for
 * each federated query reaches the hub's audit chain `spe` with the query's
 * federationQueryId, so one query leads from the hub's entry to every
 * workspace's. The sync copies an event once, so a query still "started" is
 * left for the next run, and one that never got an outcome goes on as
 * failed once it is old enough.
 */
import { describe, expect, it } from "vitest";
import {
  FEDERATED_QUERY_UNFINISHED_MS,
  buildSpeAuditEvent,
  settledEvents,
  type SpeEvent,
} from "../src/spe-status.js";

const ID = "6f1c2d3e-4a5b-4c6d-8e7f-901a2b3c4d5e";
const AT = "2026-11-29T10:00:00.000Z";

function event(over: Partial<SpeEvent> = {}): SpeEvent {
  return {
    eventId: "ev-1",
    type: "spe.federated_query",
    at: AT,
    outcome: "success",
    speId: "SPE-2",
    permitId: "permit-medreg-42",
    policyHash: "sha256:" + "a".repeat(64),
    teeType: "sev-snp",
    attestationScope: "workload",
    simulated: false,
    loadId: "load-1",
    detail: { federationQueryId: ID, rows: 2, filtered: 1 },
    ...over,
  };
}

describe("settledEvents", () => {
  const now = new Date(Date.parse(AT) + 60_000);

  it("copies a finished query and every other kind of event at once", () => {
    const attest = event({ eventId: "ev-a", type: "spe.attestation" });
    expect(settledEvents([event(), attest], now)).toEqual([event(), attest]);
  });

  it("leaves a query that is still running for the next sync", () => {
    const started = event({ outcome: "started" as SpeEvent["outcome"] });
    expect(settledEvents([started], now)).toEqual([]);
  });

  it("takes a query without an outcome for too long as failed", () => {
    const started = event({ outcome: "started" as SpeEvent["outcome"] });
    const later = new Date(Date.parse(AT) + FEDERATED_QUERY_UNFINISHED_MS + 1);
    const [e] = settledEvents([started], later);
    expect(e.outcome).toBe("failure");
    expect(e.detail).toMatchObject({ federationQueryId: ID, unfinished: true });
  });
});

describe("buildSpeAuditEvent for a gateway's query", () => {
  it("names the coordinator as requestor and carries the federationQueryId", () => {
    const ae = buildSpeAuditEvent(event(), { recorded: AT }) as {
      subtype: Array<{ code: string }>;
      agent: Array<{ who: { display: string }; requestor: boolean }>;
      entity: Array<{ detail?: Array<{ type: string; valueString: string }> }>;
    };
    expect(ae.subtype[0].code).toBe("spe.federated_query");
    expect(ae.agent).toEqual([
      { who: { display: "mvhd-neo4j-proxy" }, requestor: true },
      { who: { display: "SPE-2 workspace (gateway)" }, requestor: false },
    ]);
    const details = ae.entity.flatMap((x) => x.detail ?? []);
    expect(details).toContainEqual({
      type: "federationQueryId",
      valueString: ID,
    });
    expect(details).toContainEqual({
      type: "source",
      valueString: "spe-gateway",
    });
  });
});
