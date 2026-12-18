/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect } from "vitest";
import { STACKIT_SERVERS, stackitCost } from "@/lib/stackit-pricing";
import { ACA_APP_SPECS } from "@/app/admin/components/_components/constants";

describe("stackitCost", () => {
  it("prices the four servers from the price list", () => {
    const cost = stackitCost(5);
    // g2i.2 + g2i.4 + g2i.4 + g2i.2 at 730 h
    expect(cost.serversEur).toBeCloseTo(448.04, 1);
  });

  it("places every deployed Container App on a server", () => {
    // One line per app in the catalogue, by the words its server lists it with.
    const placed = STACKIT_SERVERS.flatMap((s) => s.components).join(" | ");
    for (const word of [
      "Neo4j",
      "Catalog Enricher",
      "siglet",
      "Push data plane",
      "Identity Hub",
      "Issuer",
      "NATS",
      "CFM",
      "Keycloak",
      "Vault",
      "EUDI verifier",
      "UI",
      "Grafana",
      "Trustee",
      "Claude Federation",
    ]) {
      expect(placed).toContain(word);
    }
  });

  it("prices PostgreSQL Flex 2.4 with storage class, capacity and backup", () => {
    // 91.97 flavor + 14.70 perf2 + 2.12 capacity + 0.86 backup
    expect(stackitCost(5).pgFlexEur).toBeCloseTo(109.65, 1);
  });

  it("adds data and logs per participant, not servers", () => {
    const five = stackitCost(5);
    const fifty = stackitCost(50);
    expect(fifty.sharedEur).toBe(five.sharedEur);
    expect(fifty.participantsEur).toBeGreaterThan(five.participantsEur);
    expect(fifty.participantsEur / 50).toBeLessThan(2);
  });

  it("gives the Azure apps (without the container Postgres) enough memory", () => {
    const azureGiB = ACA_APP_SPECS.filter(
      (a) => a.name !== "mvhd-postgres",
    ).reduce((s, a) => s + a.memGiB, 0);
    const stackitGb = STACKIT_SERVERS.reduce((s, n) => s + n.ramGb, 0);
    expect(stackitGb).toBeGreaterThan(azureGiB);
  });
});
