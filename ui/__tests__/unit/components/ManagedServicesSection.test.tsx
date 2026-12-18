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
 * The Backups line of the managed services (ADR-107): the graph's newest
 * dump, its size, its audit events and whether its restore check passed,
 * rendered from the static mock the GitHub Pages build serves.
 */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ManagedServicesSection } from "@/app/admin/components/_components/ManagedServicesSection";
import type { ManagedServicesResponse } from "@/lib/managed-services";
import { formatBytes } from "@/lib/managed-services";

const MOCK = JSON.parse(
  readFileSync(
    path.resolve("public/mock/admin_components_managed.json"),
    "utf8",
  ),
) as ManagedServicesResponse;

const neo4jLine = () =>
  within(screen.getByTestId("managed-backups"))
    .getByText("Neo4j (mvhd-neo4j)")
    .closest("li")!;

describe("ManagedServicesSection, the graph's backup", () => {
  it("shows the newest dump, its size, its events and its check", () => {
    render(<ManagedServicesSection data={MOCK} />);
    const line = neo4jLine().textContent ?? "";
    expect(line).toContain("newest dump 2026-11-27 19:21");
    expect(line).toContain("182 MB");
    expect(line).toContain("4211 audit events");
    expect(line).toContain("restore and chain checked");
    expect(line).toContain("●");
  });

  it("marks a dump whose check failed", () => {
    const failed = {
      ...MOCK,
      backups: MOCK.backups.map((b) =>
        b.target.startsWith("Neo4j") ? { ...b, verified: false } : b,
      ),
    };
    render(<ManagedServicesSection data={failed} />);
    const line = neo4jLine().textContent ?? "";
    expect(line).toContain("restore or chain check failed");
    expect(line).toContain("▲");
  });
});

describe("formatBytes", () => {
  it("uses decimal units, one decimal below ten", () => {
    expect(formatBytes(912)).toBe("912 B");
    expect(formatBytes(3_400_000)).toBe("3.4 MB");
    expect(formatBytes(182_417_920)).toBe("182 MB");
    expect(formatBytes(1_200_000_000)).toBe("1.2 GB");
  });
});
