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
 * Unit tests for EDC-V / CFM API Client (ui/src/lib/edc/client.ts)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// We need to mock fetch globally
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

describe("EDC Client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    // Clear cached token between tests
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /**
   * Helper: set up mock for Keycloak token + subsequent API call
   */
  function mockTokenAndApi(apiResponse: unknown, apiStatus = 200) {
    let callCount = 0;
    mockFetch.mockImplementation(async (url: string | URL) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      if (urlStr.includes("/openid-connect/token")) {
        return {
          ok: true,
          json: async () => ({
            access_token: "test-token-" + callCount++,
            expires_in: 3600,
            token_type: "Bearer",
          }),
        };
      }
      // API call
      return {
        ok: apiStatus >= 200 && apiStatus < 300,
        status: apiStatus,
        statusText: apiStatus === 200 ? "OK" : "Error",
        json: async () => apiResponse,
        text: async () => JSON.stringify(apiResponse),
      };
    });
  }

  describe("edcClient.management", () => {
    it("should make authenticated requests to the management API", async () => {
      mockTokenAndApi([{ "@id": "asset-1" }]);

      const { edcClient } = await import("@/lib/edc/client");
      const result = await edcClient.management("/v3/assets/request", "POST", {
        "@type": "QuerySpec",
      });

      expect(result).toEqual([{ "@id": "asset-1" }]);
      // Should have called fetch twice: once for token, once for API
      expect(mockFetch).toHaveBeenCalledTimes(2);

      // Verify the API call included Authorization header
      const apiCall = mockFetch.mock.calls[1];
      expect(apiCall[1].headers["Authorization"]).toMatch(/^Bearer test-token/);
    });

    it("should include Content-Type and Accept JSON headers", async () => {
      mockTokenAndApi({ data: "ok" });

      const { edcClient } = await import("@/lib/edc/client");
      await edcClient.management("/v3/assets");

      const apiCall = mockFetch.mock.calls[1];
      expect(apiCall[1].headers["Content-Type"]).toBe("application/json");
      expect(apiCall[1].headers["Accept"]).toBe("application/json");
    });

    it("should throw on non-OK API response", async () => {
      mockTokenAndApi({ error: "not found" }, 404);

      const { edcClient } = await import("@/lib/edc/client");
      await expect(edcClient.management("/v3/assets/missing")).rejects.toThrow(
        "EDC API error",
      );
    });
  });

  describe("edcClient (other APIs)", () => {
    it("should expose identity, issuer, tenant, and provision facades", async () => {
      mockTokenAndApi({ ok: true });

      const { edcClient } = await import("@/lib/edc/client");
      expect(typeof edcClient.identity).toBe("function");
      expect(typeof edcClient.issuer).toBe("function");
      expect(typeof edcClient.tenant).toBe("function");
      expect(typeof edcClient.provision).toBe("function");
    });
  });

  describe("EDC_CONTEXT", () => {
    it("should export the EDC management v2 context URI", async () => {
      const { EDC_CONTEXT } = await import("@/lib/edc/client");
      expect(EDC_CONTEXT).toBe("https://w3id.org/edc/connector/management/v2");
    });
  });

  describe("Keycloak token caching", () => {
    it("should reuse cached token within expiry window", async () => {
      mockTokenAndApi({ data: "first" });

      const { edcClient } = await import("@/lib/edc/client");

      await edcClient.management("/v3/test1");
      await edcClient.management("/v3/test2");

      // Token endpoint should only be called once (cached)
      const tokenCalls = mockFetch.mock.calls.filter(
        (c) =>
          typeof c[0] === "string" && c[0].includes("/openid-connect/token"),
      );
      expect(tokenCalls.length).toBe(1);
    });

    // A page that opens with several calls on a cold cache asked Keycloak
    // once per call; the calls now wait for the one request in flight.
    it("asks Keycloak once for calls that need a token at the same time", async () => {
      let release: () => void = () => {};
      const keycloakAnswers = new Promise<void>((resolve) => {
        release = resolve;
      });
      let tokenRequests = 0;
      mockFetch.mockImplementation(async (url: string | URL) => {
        if (String(url).includes("/openid-connect/token")) {
          tokenRequests += 1;
          await keycloakAnswers;
          return {
            ok: true,
            json: async () => ({
              access_token: "shared",
              expires_in: 300,
              token_type: "Bearer",
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      });

      const { edcClient } = await import("@/lib/edc/client");
      const calls = [
        edcClient.management("/v5/participants"),
        edcClient.identity("/v1alpha/participants"),
        edcClient.issuer("/v1alpha/participants"),
      ];
      release();
      await Promise.all(calls);

      expect(tokenRequests).toBe(1);
      const serviceCalls = mockFetch.mock.calls.filter(
        (c) => !String(c[0]).includes("/openid-connect/token"),
      );
      expect(serviceCalls).toHaveLength(3);
      for (const call of serviceCalls) {
        expect(call[1].headers["Authorization"]).toBe("Bearer shared");
      }
    });
  });

  // A call without the token can only be refused with a 401, and that 401 is
  // what a route reported: on 2026-12-22 a token request that took longer
  // than 5 s made Register Asset read as the connector refusing the hub.
  describe("No service token", () => {
    /** Keycloak answers every token request with `answer`; a service with 200. */
    function keycloakAnswers(answer: () => Promise<unknown>) {
      mockFetch.mockImplementation(async (url: string | URL) => {
        if (String(url).includes("/openid-connect/token")) return answer();
        return { ok: true, status: 200, json: async () => ({ called: true }) };
      });
    }

    /** The calls that went to a JAD service rather than to Keycloak. */
    const serviceCalls = () =>
      mockFetch.mock.calls.filter(
        (c) => !String(c[0]).includes("/openid-connect/token"),
      );

    it("makes no call when Keycloak refuses the token request", async () => {
      keycloakAnswers(async () => ({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
      }));

      const { edcClient } = await import("@/lib/edc/client");
      await expect(edcClient.management("/v5/participants")).rejects.toThrow(
        "The hub got no service token: Keycloak answered 401 Unauthorized",
      );
      expect(serviceCalls()).toHaveLength(0);
    });

    it("makes no call when Keycloak does not answer in time", async () => {
      keycloakAnswers(async () => {
        throw Object.assign(
          new Error("The operation was aborted due to timeout"),
          { name: "TimeoutError" },
        );
      });

      const { edcClient } = await import("@/lib/edc/client");
      await expect(edcClient.identity("/v1alpha/participants")).rejects.toThrow(
        "The hub got no service token: Keycloak did not answer within 5 s",
      );
      expect(serviceCalls()).toHaveLength(0);
    });

    it("makes no call when Keycloak cannot be reached", async () => {
      keycloakAnswers(async () => {
        throw new TypeError("fetch failed");
      });

      const { edcClient } = await import("@/lib/edc/client");
      await expect(edcClient.issuer("/v1alpha/participants")).rejects.toThrow(
        "The hub got no service token: Keycloak could not be reached: fetch failed",
      );
      expect(serviceCalls()).toHaveLength(0);
    });

    it("makes no call when Keycloak's answer carries no access token", async () => {
      keycloakAnswers(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ token_type: "Bearer", expires_in: 300 }),
      }));

      const { edcClient } = await import("@/lib/edc/client");
      await expect(edcClient.management("/v5/participants")).rejects.toThrow(
        "Keycloak's answer carried no access_token",
      );
      expect(serviceCalls()).toHaveLength(0);
    });

    // Routes tell "the connector answered" (EdcApiError) from "nothing was
    // asked", and provisioning reads the "EDC API error" prefix the same way.
    // A missing token belongs with the second, as a connector nobody reaches.
    it("throws an EdcTokenError that no route reads as the service's answer", async () => {
      keycloakAnswers(async () => ({
        ok: false,
        status: 503,
        statusText: "Service Unavailable",
      }));

      const { edcClient, EdcApiError, EdcTokenError, isEdcNotFound } =
        await import("@/lib/edc/client");
      const err = await edcClient
        .management("/v5/participants")
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(EdcTokenError);
      expect(err).not.toBeInstanceOf(EdcApiError);
      expect(isEdcNotFound(err)).toBe(false);
      expect((err as Error).name).toBe("EdcTokenError");
      expect((err as Error).message.startsWith("EDC API error")).toBe(false);
      expect((err as Error).cause).toBeInstanceOf(Error);
    });

    it("asks Keycloak again on the next call after a failed token request", async () => {
      let tokenRequests = 0;
      keycloakAnswers(async () => {
        tokenRequests += 1;
        return tokenRequests === 1
          ? { ok: false, status: 503, statusText: "Service Unavailable" }
          : {
              ok: true,
              json: async () => ({
                access_token: "second",
                expires_in: 300,
                token_type: "Bearer",
              }),
            };
      });

      const { edcClient } = await import("@/lib/edc/client");
      await expect(edcClient.management("/v5/a")).rejects.toThrow("503");
      await expect(edcClient.management("/v5/b")).resolves.toEqual({
        called: true,
      });
      expect(tokenRequests).toBe(2);
      expect(serviceCalls()).toHaveLength(1);
      expect(serviceCalls()[0][1].headers["Authorization"]).toBe(
        "Bearer second",
      );
    });

    it("still calls a public endpoint without asking Keycloak", async () => {
      keycloakAnswers(async () => {
        throw new TypeError("fetch failed");
      });

      const { edcClient } = await import("@/lib/edc/client");
      await expect(
        edcClient.management("/v5/check/health", "GET", undefined, {
          noAuth: true,
        }),
      ).resolves.toEqual({ called: true });
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(serviceCalls()[0][1].headers["Authorization"]).toBeUndefined();
    });
  });
});
