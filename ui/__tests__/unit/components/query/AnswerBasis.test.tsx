/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/** What the page says an answer rests on (#1581). */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AnswerBasis } from "@/components/query/AnswerBasis";

const text = () => screen.getByTestId("answer-basis").textContent;

describe("AnswerBasis", () => {
  it("shows how recent and how coded the records are, and what was left out", () => {
    render(
      <AnswerBasis
        basis={{
          scope: "hub",
          records: [
            {
              kind: "MedicationRequest",
              newest: "2026-12",
              imported: "2026-12-30",
              codedPct: 64.2,
            },
            { kind: "OMOPDrugExposure", newest: "2026-11", codedPct: 0 },
            { kind: "Encounter", newest: null, codedPct: null },
            {
              kind: "Procedure",
              newest: null,
              codedPct: null,
              withheldBelow: 5,
            },
          ],
          leftOut: { optedOut: "<5", ownUse: 0, notRealised: 12 },
        }}
      />,
    );
    expect(text()).toContain(
      "Prescriptions: up to December 2026, 64.2% carry a code, last read in on December 30, 2026",
    );
    expect(text()).toContain(
      "Drug exposures (OMOP): up to November 2026, 0% mapped to a standard concept",
    );
    expect(text()).toContain("Visits: without a date");
    expect(text()).toContain("Procedures: fewer than 5 people have one");
    expect(text()).toContain("People who opted out (Art. 71): <5");
    expect(text()).toContain("App accounts, kept for their owner only: 0");
    expect(text()).toContain("did not happen or were not confirmed: 12");
  });

  it("says when a permit includes the people who opted out", () => {
    render(
      <AnswerBasis
        basis={{
          scope: "hub",
          records: [],
          leftOut: { optedOut: null, ownUse: 0, notRealised: 0 },
        }}
      />,
    );
    expect(text()).toContain("this permit includes them (Art. 71(4))");
    expect(text()).not.toContain("did not happen");
  });

  it("does not guess for the workspaces or for a catalogue question", () => {
    const { rerender } = render(
      <AnswerBasis basis={{ scope: "workspaces" }} />,
    );
    expect(text()).toContain("is not reported yet");
    rerender(<AnswerBasis basis={{ scope: "none" }} />);
    expect(text()).toContain("reads no patient records");
  });
});
