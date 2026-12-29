/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHmac } from "node:crypto";
import { pidFingerprints, pidLinkEnabled } from "@/lib/pid-fingerprint";

const pidFingerprint = (p: Parameters<typeof pidFingerprints>[0]) =>
  pidFingerprints(p)?.current ?? null;

const KEY = Buffer.alloc(32, 7).toString("base64");
const OTHER = Buffer.alloc(32, 9).toString("base64");
const pid = {
  givenName: "Erika",
  familyName: "Mustermann",
  birthDate: "1964-08-12",
};

afterEach(() => vi.unstubAllEnvs());

describe("pidFingerprint (ADR-067)", () => {
  it("is a keyed hash that contains nothing of the PID", () => {
    vi.stubEnv("PID_FINGERPRINT_KEY", KEY);
    const fp = pidFingerprint(pid);
    expect(fp).toMatch(/^k1:[0-9a-f]{64}$/);
    expect(fp).not.toMatch(/erika|mustermann|1964/i);
  });

  it("is the same for the same person, whatever the case, accents or spaces", () => {
    vi.stubEnv("PID_FINGERPRINT_KEY", KEY);
    expect(
      pidFingerprint({
        givenName: " ERIKA ",
        familyName: "MUSTERMANN",
        birthDate: "1964-08-12",
      }),
    ).toBe(pidFingerprint(pid));
    expect(
      pidFingerprint({
        givenName: "José",
        familyName: "Núñez",
        birthDate: "1970-01-01",
      }),
    ).toBe(
      pidFingerprint({
        givenName: "JOSE",
        familyName: "NUNEZ",
        birthDate: "1970-01-01",
      }),
    );
  });

  it("tells apart two people with the same name and another birth date", () => {
    vi.stubEnv("PID_FINGERPRINT_KEY", KEY);
    expect(pidFingerprint({ ...pid, birthDate: "1964-08-13" })).not.toBe(
      pidFingerprint(pid),
    );
  });

  it("depends on the key, and names the key it used", () => {
    vi.stubEnv("PID_FINGERPRINT_KEY", KEY);
    const a = pidFingerprint(pid);
    vi.stubEnv("PID_FINGERPRINT_KEY", OTHER);
    vi.stubEnv("PID_FINGERPRINT_KEY_ID", "k2");
    const b = pidFingerprint(pid);
    expect(b).toMatch(/^k2:/);
    expect(b?.slice(3)).not.toBe(a?.slice(3));
  });

  it("is null without a birth date, a name or a key", () => {
    vi.stubEnv("PID_FINGERPRINT_KEY", KEY);
    expect(pidFingerprint({ ...pid, birthDate: undefined })).toBeNull();
    expect(pidFingerprint({ ...pid, givenName: undefined })).toBeNull();
    vi.stubEnv("PID_FINGERPRINT_KEY", "");
    expect(pidFingerprint(pid)).toBeNull();
    expect(pidLinkEnabled()).toBe(false);
  });

  it("refuses a key shorter than 256 bits", () => {
    vi.stubEnv("PID_FINGERPRINT_KEY", Buffer.alloc(16, 1).toString("base64"));
    expect(pidLinkEnabled()).toBe(false);
    expect(pidFingerprint(pid)).toBeNull();
  });
});

describe("pidFingerprints with the place of birth (ADR-132)", () => {
  const born = { ...pid, birthPlace: "Berlin" };
  beforeEach(() => {
    vi.stubEnv("PID_FINGERPRINT_KEY", KEY);
    vi.stubEnv("EUDI_PID_BIRTHPLACE", "true");
  });

  it("changes nothing while the switch is off, whatever the wallet sends", () => {
    vi.stubEnv("EUDI_PID_BIRTHPLACE", "");
    // the value ADR-067 wrote, computed here without the code under test
    const v1 = `k1:${createHmac("sha256", Buffer.from(KEY, "base64"))
      .update("erika|mustermann|1964-08-12")
      .digest("hex")}`;
    expect(pidFingerprints(born)).toEqual({ current: v1 });
    vi.stubEnv("EUDI_PID_BIRTHPLACE", "true");
    expect(pidFingerprints(born)?.previous).toBe(v1);
  });

  it("tells apart two people of one name and birth date by their place", () => {
    const a = pidFingerprints(born)!;
    const b = pidFingerprints({ ...born, birthPlace: "Limburg" })!;
    expect(a.current).toMatch(/^k1:[0-9a-f]{64}$/);
    expect(a.current).not.toBe(b.current);
    expect(a.current).not.toBe(a.previous);
    expect(a.previous).toBe(b.previous);
  });

  it("is the same for a renewed PID written in capitals, ß as SS", () => {
    expect(
      pidFingerprint({
        givenName: "Jürgen",
        familyName: "Groß",
        birthDate: "1970-01-01",
        birthPlace: "Gießen",
      }),
    ).toBe(
      pidFingerprint({
        givenName: "JÜRGEN",
        familyName: "GROSS",
        birthDate: "1970-01-01",
        birthPlace: " GIESSEN ",
      }),
    );
  });

  it("has no hash when the place was not shared, and one when there is none", () => {
    expect(pidFingerprints(pid)).toBeNull();
    expect(pidFingerprint({ ...pid, birthPlace: "" })).toMatch(/^k1:/);
  });

  it("keeps the fields apart", () => {
    expect(
      pidFingerprint({ ...born, givenName: "Erika|Anna", familyName: "M" }),
    ).not.toBe(
      pidFingerprint({ ...born, givenName: "Erika", familyName: "Anna|M" }),
    );
  });
});
