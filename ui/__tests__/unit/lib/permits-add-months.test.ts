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
 * A period in months ends on the month's last day when the same day does not
 * exist (Regulation 1182/71, Art. 3(2)(c)). The Art. 68(4) clock filed on
 * 29 November was due on 1 March.
 */
import { describe, it, expect } from "vitest";
import { addMonths } from "@/lib/permits";

const iso = (d: Date) => d.toISOString().slice(0, 10);

describe("addMonths", () => {
  it("keeps the day of the month when it exists", () => {
    expect(iso(addMonths(new Date("2026-08-15T10:00:00Z"), 3))).toBe(
      "2026-11-15",
    );
  });

  it("ends on the last day of a shorter month", () => {
    expect(iso(addMonths(new Date("2026-11-29T10:00:00Z"), 3))).toBe(
      "2027-02-28",
    );
    expect(iso(addMonths(new Date("2026-11-30T10:00:00Z"), 3))).toBe(
      "2027-02-28",
    );
    expect(iso(addMonths(new Date("2027-11-30T10:00:00Z"), 3))).toBe(
      "2028-02-29",
    );
    expect(iso(addMonths(new Date("2026-08-31T10:00:00Z"), 1))).toBe(
      "2026-09-30",
    );
  });

  it("crosses the year and keeps the time of day", () => {
    const r = addMonths(new Date("2026-12-31T23:30:00Z"), 14);
    expect(r.toISOString()).toBe("2028-02-29T23:30:00.000Z");
  });
});
