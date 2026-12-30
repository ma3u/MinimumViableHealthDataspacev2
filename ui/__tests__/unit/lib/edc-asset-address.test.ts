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

/**
 * A path names a search of the neo4j-proxy, the source the share page offers
 * (ADR-141). The hub resolves it, and the asset is offered only when its
 * address names a search the proxy shares.
 */
describe("a data source the share page names by its path", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["http://mvhd-neo4j-proxy", "http://mvhd-neo4j-proxy/fhir/Patient"],
    ["http://localhost:9090", `${COMPOSE}/fhir/Patient`],
  ])(
    "is resolved against the proxy's address, with NEO4J_PROXY_URL %s",
    async (proxy, resolved) => {
      const { assetDataAddress } = await withProxyUrl(proxy);

      expect(assetDataAddress("/fhir/Patient")).toEqual(address(resolved));
    },
  );

  it.each(["//evil.example/fhir/Patient", "/\\evil.example/fhir/Patient"])(
    "refuses %s, which a URL parser reads as another host",
    async (path) => {
      const { assetDataAddress } = await withProxyUrl(undefined);

      expect(assetDataAddress(path)).toEqual({
        error: "baseUrl must point at a data source this hub is configured for",
      });
    },
  );

  it("refuses credentials a path puts on the proxy's own origin", async () => {
    const { assetDataAddress } = await withProxyUrl(undefined);

    expect(
      assetDataAddress("//user:secret@neo4j-proxy:9090/fhir/Patient"),
    ).toEqual({ error: "baseUrl must not carry credentials" });
  });

  it.each([
    [`${COMPOSE}/fhir/Patient`, "/fhir/Patient"],
    [`${COMPOSE}/fhir/Observation/`, "/fhir/Observation"],
    ["http://mvhd-neo4j-proxy/fhir/Patient", "/fhir/Patient"],
  ])("serves %s from the search %s", async (baseUrl, search) => {
    const { servedSource } = await withProxyUrl("http://mvhd-neo4j-proxy");

    expect(servedSource(baseUrl)).toBe(search);
  });

  it.each([
    [`${COMPOSE}/fhir/Patient?gender=female`, "a query"],
    [`${COMPOSE}/fhir/Patient#x`, "a fragment"],
    [`${COMPOSE}/omop/cohort`, "a route the proxy does not share"],
    [`${COMPOSE}/fhir/Patient/P1`, "a read by id"],
    [`${COMPOSE}/fhir/%50atient`, "an encoded path"],
    [COMPOSE, "the proxy without a search"],
    ["https://data.example/fhir/Patient", "another origin"],
    ["http://u:p@neo4j-proxy:9090/fhir/Patient", "credentials"],
    ["not a url", "no URL"],
    [undefined, "nothing"],
  ])("serves nothing for %s (%s)", async (baseUrl, _why) => {
    const { servedSource } = await withProxyUrl("http://mvhd-neo4j-proxy");

    expect(servedSource(baseUrl)).toBeNull();
  });
});
