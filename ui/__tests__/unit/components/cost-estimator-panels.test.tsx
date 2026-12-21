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
import { render, screen, fireEvent } from "@testing-library/react";
import { AzureCostEstimatorPanel } from "@/app/admin/components/_components/AzureCostEstimatorPanel";
import { CostEstimatorPanel } from "@/app/admin/components/_components/CostEstimatorPanel";

describe("AzureCostEstimatorPanel", () => {
  it("shows the Flexible Server, the schedule and the bill", () => {
    render(
      <AzureCostEstimatorPanel liveComponents={[]} participantCount={5} />,
    );
    expect(screen.getByText("PostgreSQL Flexible Server")).toBeInTheDocument();
    expect(screen.getByText(/Standard_B1ms/)).toBeInTheDocument();
    expect(screen.getByText("282 h/mo")).toBeInTheDocument();
    expect(
      screen.getByText(/billed 2026-09-03 to 2026-10-02/),
    ).toBeInTheDocument();
    // ADR-053: nothing stays up overnight, so nothing bills the idle rate
    expect(screen.queryAllByText(/^idle €/)).toHaveLength(0);
    expect(screen.queryByText(/mvhd-postgres/)).not.toBeInTheDocument();
  });

  it("takes the live memory reservation over the fallback", () => {
    render(
      <AzureCostEstimatorPanel
        liveComponents={[
          {
            container: "mvhd-neo4j",
            mem: { limitMB: 6144 },
          } as never,
        ]}
        participantCount={5}
      />,
    );
    expect(screen.getByText(/2 vCPU · 6 GiB RAM/)).toBeInTheDocument();
  });
});

describe("CostEstimatorPanel (STACKIT)", () => {
  it("prices PostgreSQL Flex and the servers, and moves with the slider", () => {
    render(<CostEstimatorPanel participantCount={5} />);
    expect(screen.getByText(/2.4 Single · 32 GB/)).toBeInTheDocument();
    expect(screen.getAllByText(/g2i\.\d · \d vCPU/)).toHaveLength(4);
    expect(screen.getByText("5 participants")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("slider"), { target: { value: "50" } });
    expect(screen.getByText("50 participants")).toBeInTheDocument();
  });

  it("follows the live participant count until the slider is moved", () => {
    const { rerender } = render(<CostEstimatorPanel participantCount={5} />);
    rerender(<CostEstimatorPanel participantCount={7} />);
    expect(screen.getByText("7 participants")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("slider"), { target: { value: "40" } });
    rerender(<CostEstimatorPanel participantCount={8} />);
    expect(screen.getByText("40 participants")).toBeInTheDocument();
  });
});
