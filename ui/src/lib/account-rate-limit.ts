/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { BlockList, isIPv4 } from "node:net";
import { createRateLimiter } from "@/lib/rate-limit";

/**
 * The one limit on creating sandbox accounts, per address and in all, per
 * hour (ADR-054). The Klarbefund app's route and the PID register route of
 * ADR-067 draw on the same budget, so a second way in is not a second
 * allowance.
 *
 * Anchored on globalThis: Next.js compiles each route on its own, and a
 * module-level instance would give each route its own count.
 */
const g = globalThis as unknown as {
  __accountLimiter?: ReturnType<typeof createRateLimiter>;
};

export const accountLimiter =
  g.__accountLimiter ??
  (g.__accountLimiter = createRateLimiter({
    windowMs: 60 * 60_000,
    perKey: 5,
    inTotal: 100,
  }));

/** Addresses no visitor from the internet has. */
const internal = new BlockList();
internal.addSubnet("10.0.0.0", 8);
internal.addSubnet("100.64.0.0", 10);
internal.addSubnet("127.0.0.0", 8);
internal.addSubnet("172.16.0.0", 12);
internal.addSubnet("192.168.0.0", 16);

/**
 * The caller's address, or null when nobody knows it.
 *
 * The Container Apps ingress appends the address it was called from, so only
 * the last entry of X-Forwarded-For is true; the sender can make up the rest.
 *
 * Our TLS proxy (ADR-115) runs on Azure Container Instances, which hands it an
 * internal address instead of the visitor's. A call through it reads
 * "10.92.0.11,<the proxy's own address>". Counting that by address would count
 * every visitor as one person, so it has no address here and only the limit
 * in all applies. A direct caller can send such an entry and give up nothing
 * but the limit per address.
 */
export function clientAddress(request: Request): string | null {
  const hops = (request.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((hop) => hop.trim())
    .filter(Boolean);
  const before = hops.at(-2);
  if (before && isIPv4(before) && internal.check(before)) return null;
  return hops.at(-1) ?? "unknown";
}
