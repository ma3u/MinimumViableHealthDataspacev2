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
 * POST /api/assets, as the share page (/data/share) calls it.
 *
 * The page sent no assetId and the route never read the page's baseUrl, so
 * registering an asset from the form answered 400 on every live stack; the
 * static export hid it, because fetchApi() answers a mutation there with a
 * synthetic 200. These tests send what the page sends now.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/edc", () => ({
  edcClient: { management: vi.fn() },
  EDC_CONTEXT: "https://w3id.org/edc/connector/management/v2",
}));

import { edcClient } from "@/lib/edc";
import { EdcApiError } from "@/lib/edc/client";
import { POST } from "@/app/api/assets/route";

const mockManagement = vi.mocked(edcClient.management);

/** The body the share page posts for "Cardiology Cohort 2026". */
const FROM_THE_FORM = {
  participantId: "ctx-alpha",
  assetId: "cardiology-cohort-2026",
  name: "Cardiology Cohort 2026",
  description: "Synthetic cardiology cohort",
  contentType: "application/fhir+json",
  baseUrl: "http://neo4j-proxy:9090/fhir/Patient",
};

function post(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/assets", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

/** The asset the route handed to the Management API. */
function sentAsset() {
  expect(mockManagement).toHaveBeenCalledTimes(1);
  const [path, method, payload] = mockManagement.mock.calls[0];
  return { path, method, payload: payload as Record<string, unknown> };
}

describe("POST /api/assets from the share page", () => {
  beforeEach(() => {
    mockManagement.mockReset();
  });

  it("registers the asset, its base URL an HttpData data address", async () => {
    mockManagement.mockResolvedValue({ "@id": "cardiology-cohort-2026" });

    const res = await post(FROM_THE_FORM);

    expect(res.status).toBe(201);
    expect((await res.json())["@id"]).toBe("cardiology-cohort-2026");
    const { path, method, payload } = sentAsset();
    expect(path).toBe("/v5/participants/ctx-alpha/assets");
    expect(method).toBe("POST");
    expect(payload["@id"]).toBe("cardiology-cohort-2026");
    expect(payload.properties).toMatchObject({
      name: "Cardiology Cohort 2026",
      description: "Synthetic cardiology cohort",
      contenttype: "application/fhir+json",
    });
    expect(payload.dataAddress).toEqual({
      "@type": "DataAddress",
      type: "HttpData",
      baseUrl: "http://neo4j-proxy:9090/fhir/Patient",
    });
  });

  it("takes a whole dataAddress over a baseUrl", async () => {
    mockManagement.mockResolvedValue({ "@id": "cardiology-cohort-2026" });
    const dataAddress = {
      "@type": "DataAddress",
      type: "HttpData",
      baseUrl: "http://neo4j-proxy:9090/omop/cohort",
      method: "POST",
      proxyBody: "true",
    };

    const res = await post({ ...FROM_THE_FORM, dataAddress });

    expect(res.status).toBe(201);
    expect(sentAsset().payload.dataAddress).toEqual(dataAddress);
  });

  it("keeps the default data address when the form leaves the URL empty", async () => {
    mockManagement.mockResolvedValue({ "@id": "cardiology-cohort-2026" });

    const res = await post({ ...FROM_THE_FORM, baseUrl: "  " });

    expect(res.status).toBe(201);
    expect(sentAsset().payload.dataAddress).toEqual({
      "@type": "DataAddress",
      type: "HttpData",
      baseUrl: "http://neo4j-proxy:9090",
    });
  });

  it.each(["file:///etc/passwd", "javascript:alert(1)", "not a url"])(
    "refuses %s as a base URL before the connector sees it",
    async (baseUrl) => {
      const res = await post({ ...FROM_THE_FORM, baseUrl });

      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain("baseUrl");
      expect(mockManagement).not.toHaveBeenCalled();
    },
  );

  it("still refuses a body without an assetId, naming it", async () => {
    // The contract bruno/MVHDv2/02 Data Holder/16 pins: the caller names
    // the asset. The page makes the id from the name (lib/asset-id.ts).
    const { assetId: _assetId, ...withoutId } = FROM_THE_FORM;

    const res = await post(withoutId);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("assetId");
    expect(mockManagement).not.toHaveBeenCalled();
  });

  it("answers 409 naming the id when the connector already holds it", async () => {
    mockManagement.mockRejectedValue(
      new EdcApiError(
        "EDC API error [management] POST /v5/participants/ctx-alpha/assets: 409 Conflict",
        409,
      ),
    );

    const res = await post(FROM_THE_FORM);

    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(
      'An asset with the id "cardiology-cohort-2026" already exists',
    );
  });

  it("answers 502 when the connector fails otherwise", async () => {
    mockManagement.mockRejectedValue(new Error("ECONNREFUSED"));

    const res = await post(FROM_THE_FORM);

    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("Failed to create asset");
  });

  it("answers 400 to a body that is not JSON", async () => {
    const res = await post("{not json");

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Invalid JSON body");
    expect(mockManagement).not.toHaveBeenCalled();
  });
});
