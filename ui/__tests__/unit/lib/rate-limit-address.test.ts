/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as challenge } from "@/app/api/app-accounts/challenge/route";
import { clientAddress } from "@/lib/account-rate-limit";
import { createRateLimiter } from "@/lib/rate-limit";

const from = (forwarded?: string) =>
  new Request("https://hub.test/api/app-accounts/challenge", {
    method: "POST",
    headers: forwarded ? { "x-forwarded-for": forwarded } : {},
  });

describe("clientAddress", () => {
  it("reads the address the ingress reports", () => {
    expect(clientAddress(from("203.0.113.9"))).toBe("203.0.113.9");
  });

  it("ignores the addresses a caller makes up", () => {
    expect(clientAddress(from("198.51.100.7,203.0.113.9"))).toBe("203.0.113.9");
    expect(clientAddress(from("10.0.0.1, 198.51.100.7, 203.0.113.9"))).toBe(
      "203.0.113.9",
    );
  });

  it("knows no address for a call through the TLS proxy", () => {
    expect(clientAddress(from("10.92.0.11,20.82.0.1"))).toBeNull();
    expect(clientAddress(from("100.100.0.7, 20.82.0.1"))).toBeNull();
  });

  it("keeps an internal address that called the ingress itself", () => {
    expect(clientAddress(from("10.92.0.11"))).toBe("10.92.0.11");
  });

  it("counts callers without the header as one", () => {
    expect(clientAddress(from())).toBe("unknown");
    expect(clientAddress(from(" , "))).toBe("unknown");
  });
});

describe("createRateLimiter with an unknown caller", () => {
  it("applies the limit in all, not the one per key", () => {
    const limiter = createRateLimiter({
      windowMs: 1000,
      perKey: 1,
      inTotal: 3,
    });
    expect(limiter.allow(null, 0)).toBe(true);
    expect(limiter.allow(null, 1)).toBe(true);
    expect(limiter.allow("203.0.113.9", 2)).toBe(true);
    expect(limiter.allow(null, 3)).toBe(false);
    expect(limiter.allow("203.0.113.10", 4)).toBe(false);
    expect(limiter.allow(null, 1001)).toBe(true);
  });
});

describe("POST /api/app-accounts/challenge", () => {
  beforeAll(() => vi.stubEnv("APP_ATTEST_SECRET", "for-this-test-only"));
  afterAll(() => vi.unstubAllEnvs());

  it("stops one address after ten, whatever it puts before its own", async () => {
    const codes: number[] = [];
    for (let i = 1; i <= 11; i++) {
      codes.push(
        (await challenge(from(`198.51.100.${i},203.0.113.20`))).status,
      );
    }
    expect(codes).toEqual([...Array(10).fill(200), 429]);
  });

  it("does not stop visitors who come through the TLS proxy", async () => {
    for (let i = 0; i < 30; i++) {
      expect((await challenge(from("10.92.0.11,20.82.0.1"))).status).toBe(200);
    }
  });
});
