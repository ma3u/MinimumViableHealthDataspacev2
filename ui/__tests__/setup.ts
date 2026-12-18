/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// Node ≥22 ships its own globalThis.localStorage/sessionStorage (backed by
// --localstorage-file) whose getters shadow jsdom's and throw SecurityError
// on access. Replace both with an in-memory Storage polyfill.
class MemoryStorage implements Storage {
  private store = new Map<string, string>();
  get length() {
    return this.store.size;
  }
  clear() {
    this.store.clear();
  }
  getItem(key: string) {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  key(index: number) {
    return [...this.store.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  setItem(key: string, value: string) {
    this.store.set(key, String(value));
  }
}
for (const name of ["localStorage", "sessionStorage"] as const) {
  const storage = new MemoryStorage();
  Object.defineProperty(globalThis, name, {
    value: storage,
    configurable: true,
    writable: true,
  });
  if (typeof window !== "undefined" && window !== (globalThis as unknown)) {
    Object.defineProperty(window, name, {
      value: storage,
      configurable: true,
      writable: true,
    });
  }
}

// Cleanup after each test
afterEach(() => {
  cleanup();
});

// Mock next/navigation
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

// Mock next-auth (client-side hooks)
vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: {
      user: { name: "Test User", email: "test@example.com" },
      roles: ["EDC_ADMIN"],
    },
    status: "authenticated",
  }),
  signIn: vi.fn(),
  signOut: vi.fn(),
  SessionProvider: ({ children }: { children: React.ReactNode }) => children,
}));

// Mock next-auth/next (server-side getServerSession used by API route guards).
// Default: authenticated EDC_ADMIN session so API route tests exercise business
// logic rather than the auth guard. Override per-test with vi.mocked().
vi.mock("next-auth/next", () => ({
  getServerSession: vi.fn().mockResolvedValue({
    user: { name: "Test Admin", email: "admin@test.example" },
    roles: ["EDC_ADMIN"],
  }),
}));

// Mock auth-guard — Phase 24 added requireAuth() to all API routes.
// The contract and transfer audit client writes to the neo4j-proxy. Route
// tests run without one, so the writes resolve by default; a test that pins
// the fail-closed behaviour makes recordDspEvent reject, and the client's own
// test calls vi.unmock("@/lib/dsp-audit") (ADR-045, #418).
vi.mock("@/lib/dsp-audit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dsp-audit")>()),
  recordDspEvent: vi.fn().mockResolvedValue(undefined),
  recordDspEventAfter: vi.fn().mockResolvedValue(undefined),
}));

// Default: returns authenticated EDC_ADMIN session so route tests exercise
// business logic. Override per-test with vi.mocked(requireAuth).
vi.mock("@/lib/auth-guard", () => ({
  requireAuth: vi.fn().mockResolvedValue({
    session: {
      user: {
        id: "test-admin",
        name: "Test Admin",
        email: "admin@test.example",
      },
      roles: ["EDC_ADMIN"],
      accessToken: "test-token",
    },
  }),
  isAuthError: vi.fn().mockReturnValue(false),
}));
