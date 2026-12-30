/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockFetchApi = vi.fn();
vi.mock("@/lib/api", () => ({
  fetchApi: (...args: unknown[]) => mockFetchApi(...args),
}));

import AssetDatasetLink from "@/components/AssetDatasetLink";

const CARDIO = { datasetId: "dataset:cardiology", title: "Cardiology" };
const answer = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

function serve(link: unknown, own: unknown = [CARDIO], put = () => answer({})) {
  mockFetchApi.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === "PUT") return put();
    return url.startsWith("/api/assets/datasets?") ? answer(own) : answer(link);
  });
}
const show = () =>
  render(<AssetDatasetLink participantId="ctx-alpha" assetId="cohort" />);

describe("AssetDatasetLink", () => {
  beforeEach(() => {
    mockFetchApi.mockReset();
  });

  it("names the dataset a linked asset releases, without a picker", async () => {
    serve({ datasets: [CARDIO], linkable: false });
    show();
    await screen.findByText("Cardiology (dataset:cardiology)");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(mockFetchApi).toHaveBeenCalledTimes(1);
  });

  it("links an asset that has none", async () => {
    serve({ datasets: [], linkable: true });
    const user = userEvent.setup();
    show();
    const button = await screen.findByRole("button", { name: "Link dataset" });
    expect(button).toBeDisabled();
    expect(
      screen.getByText(/An offer without a dataset cannot be transferred/),
    ).toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText("Dataset"),
      "dataset:cardiology",
    );
    await user.click(button);

    await screen.findByText(/A transfer of this offer needs a data permit/);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    const [url, init] = mockFetchApi.mock.calls.at(-1)!;
    expect(url).toBe("/api/assets/cohort/dataset");
    expect(JSON.parse(init.body)).toEqual({
      participantId: "ctx-alpha",
      datasetId: "dataset:cardiology",
    });
  });

  // Linking offers an asset served from a search of the hub (ADR-141).
  it.each([
    [
      { offer: { contractDefinitionId: "offer-cohort" } },
      "Offered in the dataspace catalogue.",
    ],
    [
      { offer: null, notOffered: "source-not-served" },
      "Its data source is not a search of the hub, so it is not offered.",
    ],
  ])("says what linking did to the offer: %j", async (linked, text) => {
    serve({ datasets: [], linkable: true }, [CARDIO], () =>
      answer({ assetId: "cohort", datasetId: CARDIO.datasetId, ...linked }),
    );
    const user = userEvent.setup();
    show();
    await user.selectOptions(await screen.findByRole("combobox"), [
      "dataset:cardiology",
    ]);
    await user.click(screen.getByRole("button", { name: "Link dataset" }));

    expect(await screen.findByTestId("asset-offer-state")).toHaveTextContent(
      text,
    );
  });

  it("shows why a link was refused and keeps the picker", async () => {
    serve({ datasets: [], linkable: true }, [CARDIO], () =>
      answer({ error: "already linked to another dataset" }, 409),
    );
    const user = userEvent.setup();
    show();
    await user.selectOptions(await screen.findByRole("combobox"), [
      "dataset:cardiology",
    ]);
    await user.click(screen.getByRole("button", { name: "Link dataset" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "already linked to another dataset",
    );
    expect(screen.getByRole("combobox")).toBeInTheDocument();
  });

  it.each([
    [{ datasets: [], linkable: false }, /cannot be linked to one/],
    [{ error: "down" }, /could not be loaded/],
  ])("offers no picker for %j", async (link, text) => {
    serve(link);
    show();
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("says when the participant publishes nothing to link to", async () => {
    serve({ datasets: [], linkable: true }, []);
    show();
    expect(
      await screen.findByText(/publishes no dataset in the catalogue yet/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });
});
