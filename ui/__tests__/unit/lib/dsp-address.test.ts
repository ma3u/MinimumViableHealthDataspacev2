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
 * The DSP address the connector may call (ADR-137): this deployment's DSP
 * base and a participant context the hub knows, rebuilt on the server.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/edc/context-lookup", () => ({
  identityOfContext: vi.fn(async (id: string) =>
    id === "alpha-ctx" ? "did:web:identityhub%3A7083:alpha-klinik" : null,
  ),
  contextIdForDid: vi.fn(),
  forgetContexts: vi.fn(),
}));

import { knownDspAddress } from "@/lib/edc/dsp-address";

const BASE = "http://controlplane:8082/api/dsp";
const ALPHA = `${BASE}/alpha-ctx/http-dsp-profile-2025-1`;

describe("knownDspAddress", () => {
  it.each([
    ["the base and a counterparty id", BASE, "alpha-ctx"],
    ["no address and a counterparty id", undefined, "alpha-ctx"],
    ["the full address", ALPHA, undefined],
    ["the address before EDC 0.18", `${BASE}/alpha-ctx/2025-1`, undefined],
    ["the address without a profile", `${BASE}/alpha-ctx`, "other"],
    ["trailing slashes", `${BASE}///`, "alpha-ctx"],
    ["an upper case host", "HTTP://ControlPlane:8082/api/dsp/alpha-ctx", ""],
  ])("takes %s", async (_what, address, counterPartyId) => {
    expect(await knownDspAddress(address, counterPartyId)).toBe(ALPHA);
  });

  it.each([
    ["another host", "http://elsewhere.example/api/dsp/alpha-ctx"],
    ["another port", "http://controlplane:8081/api/dsp/alpha-ctx"],
    ["https for an http base", "https://controlplane:8082/api/dsp/alpha-ctx"],
    ["credentials", "http://a:b@controlplane:8082/api/dsp/alpha-ctx"],
    ["a query", `${ALPHA}?next=http://elsewhere.example`],
    ["a fragment", `${ALPHA}#x`],
    ["a path out of the base", `${BASE}/../v5/participants`],
    ["an encoded path out of the base", `${BASE}/%2e%2e/v5/participants`],
    ["another path under the host", "http://controlplane:8082/api/management"],
    ["a segment after the profile", `${ALPHA}/catalog/request`],
    ["an unknown profile", `${BASE}/alpha-ctx/http-dsp-profile-2099`],
    ["a context the hub does not know", `${BASE}/unknown-ctx`],
    ["an id that is no plain segment", `${BASE}/alpha%2Fctx`],
    ["not a URL", "controlplane:8082/api/dsp/alpha-ctx"],
  ])("refuses %s", async (_what, address) => {
    expect(await knownDspAddress(address, "alpha-ctx")).toBeNull();
  });

  it("refuses the base without a counterparty, and a value that is not text", async () => {
    expect(await knownDspAddress(BASE)).toBeNull();
    expect(await knownDspAddress(undefined, undefined)).toBeNull();
    expect(await knownDspAddress({ href: ALPHA }, "alpha-ctx")).toBeNull();
    expect(await knownDspAddress(BASE, "..")).toBeNull();
  });
});
