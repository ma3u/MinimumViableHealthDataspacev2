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
 * The data source of an asset the share page registers with the field left
 * empty (ADR-137: no baseUrl means the neo4j-proxy itself).
 *
 * It was the compose stack's name for the proxy on every stack. On Azure that
 * name does not resolve: the proxy is mvhd-neo4j-proxy, which the UI reaches
 * as NEO4J_PROXY_URL (scripts/azure/05-ui.sh) and every seeded asset names
 * (scripts/azure/run-seed-job.sh). An address on the UI's own machine, as
 * when the UI runs on a laptop or in the E2E runs, is one no data plane
 * reaches, so there the compose name stays.
 */
import { describe, it, expect, vi, afterEach } from "vitest";

const COMPOSE = "http://neo4j-proxy:9090";

/** asset-address.ts as a UI started with this NEO4J_PROXY_URL loads it. */
async function withProxyUrl(value: string | undefined) {
  vi.resetModules();
  vi.stubEnv("NEO4J_PROXY_URL", value);
  return import("@/lib/edc/asset-address");
}

function address(baseUrl: string) {
  return {
    address: { "@type": "DataAddress", type: "HttpData", baseUrl },
  };
}

describe("the data source of an asset registered without one", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([undefined, null, "", "   "])(
    "is the proxy as Azure names it, for a base URL of %j",
    async (empty) => {
      const { assetDataAddress } = await withProxyUrl(
        "http://mvhd-neo4j-proxy",
      );

      expect(assetDataAddress(empty)).toEqual(
        address("http://mvhd-neo4j-proxy"),
      );
    },
  );

  it("names the proxy without a trailing slash, as the seeded assets do", async () => {
    const { assetDataAddress } = await withProxyUrl("http://mvhd-neo4j-proxy/");

    expect(assetDataAddress("")).toEqual(address("http://mvhd-neo4j-proxy"));
  });

  it("is the compose name where compose names the proxy", async () => {
    const { assetDataAddress } = await withProxyUrl(COMPOSE);

    expect(assetDataAddress(undefined)).toEqual(address(COMPOSE));
  });

  it.each([
    "http://localhost:19090",
    "http://localhost:9090",
    "http://127.0.0.1:9090",
    "http://[::1]:9090",
    "http://proxy.localhost",
  ])(
    "stays the compose name when NEO4J_PROXY_URL is the UI's own machine (%s)",
    async (own) => {
      const { assetDataAddress } = await withProxyUrl(own);

      expect(assetDataAddress(undefined)).toEqual(address(COMPOSE));
    },
  );

  it("stays the compose name without NEO4J_PROXY_URL", async () => {
    const { assetDataAddress } = await withProxyUrl(undefined);

    expect(assetDataAddress(undefined)).toEqual(address(COMPOSE));
  });

  it("never copies credentials from NEO4J_PROXY_URL into a data address", async () => {
    const { assetDataAddress } = await withProxyUrl(
      "http://user:secret@mvhd-neo4j-proxy",
    );

    expect(assetDataAddress(undefined)).toEqual(address(COMPOSE));
  });

  it("is a source the hub also accepts when the form names it", async () => {
    const { assetDataAddress } = await withProxyUrl("http://mvhd-neo4j-proxy");

    expect(assetDataAddress("http://mvhd-neo4j-proxy/fhir/Patient")).toEqual(
      address("http://mvhd-neo4j-proxy/fhir/Patient"),
    );
  });
});
