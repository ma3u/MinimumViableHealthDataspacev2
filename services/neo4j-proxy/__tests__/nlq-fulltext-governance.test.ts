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
 * A question about the governance layer must not be answered by the fulltext
 * step. No fulltext index holds contracts, permits or approvals, and a fuzzy
 * match turned "contracts" into "Contact dermatitis": on ehds.mabu.red
 * (2026-12-22) "Which agreements govern which offerings, and who consumes
 * each one?" came back as conditions, before the LLM was asked.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Driver } from "neo4j-driver";
import { setDriver } from "../src/db.js";
import { asksAboutGovernance, fulltextSearch } from "../src/nlq/engine.js";

const run = vi.fn();
const fakeDriver = {
  session: () => ({ run, close: vi.fn() }),
} as unknown as Driver;

beforeEach(() => {
  run.mockReset();
  run.mockResolvedValue({ records: [] });
  setDriver(fakeDriver);
});

const GOVERNANCE = [
  "Which contracts govern which data products?",
  "Which agreements govern which offerings, and who consumes each one?",
  "Which approvals approved which agreements?",
  "List each Contract with its PROVIDER and CONSUMER",
  "Which data permits did the HDAB issue?",
  "Which ODRL policy applies to the diabetes cohort?",
  "Which participants are in the dataspace?",
  "Show the contract negotiations that are still open",
  "How many transfers ran today?",
];

const CLINICAL = [
  "How many patients have contact dermatitis?",
  "Is tendon rupture frequently observed in patients treated with ciprofloxacin diagnosed with UTI?",
  "Patients with diabetis",
  "Show me the abscess cases",
  "Which medications do patients with hypertension take?",
];

describe("asksAboutGovernance", () => {
  it.each(GOVERNANCE)("names the governance layer: %s", (q) => {
    expect(asksAboutGovernance(q)).toBe(true);
  });

  it.each(CLINICAL)("is a clinical question: %s", (q) => {
    expect(asksAboutGovernance(q)).toBe(false);
  });
});

describe("fulltextSearch", () => {
  it.each(GOVERNANCE)("does not search the indexes for: %s", async (q) => {
    expect(await fulltextSearch(q)).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it("still searches for a clinical question, typo included", async () => {
    await fulltextSearch("Patients with diabetis");
    expect(run).toHaveBeenCalled();
    expect(run.mock.calls[0][1].term).toBe("+(diabetis* diabetis~1)");
  });
});
