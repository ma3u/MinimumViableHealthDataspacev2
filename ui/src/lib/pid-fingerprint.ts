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
 * The secure hash that links a PID to an account (ADR-067, ADR-132, #708).
 *
 * `HMAC-SHA256(key, given names, family name, birth date, place of birth)`,
 * prefixed with the key id so a rotation is visible. Issuer and issue date
 * are not in it: the first is the same for everyone, the second changes with
 * every renewal of the PID and would cost the person their account.
 *
 * The hub stores this value on the Keycloak account and nothing else of the
 * PID, whose attributes exist only in memory while it is computed. Without
 * the key the value can
 * be neither computed nor checked against a guess; the key lives in Key
 * Vault (`pid-fingerprint-key`), apart from Keycloak.
 *
 * Under the GDPR the value is pseudonymised personal data (Art. 4(5),
 * Recital 26): it recognises one person, but reveals nothing about them.
 */
import { createHmac } from "crypto";
import { normalise, type VerifiedPid } from "@/lib/eudi-patient-map";

/** At least 256 bits, base64. Without it the link is switched off. */
const MIN_KEY_BYTES = 32;

function key(): { id: string; bytes: Buffer } | null {
  const raw = process.env.PID_FINGERPRINT_KEY;
  if (!raw) return null;
  const bytes = Buffer.from(raw, "base64");
  if (bytes.length < MIN_KEY_BYTES) return null;
  return { id: process.env.PID_FINGERPRINT_KEY_ID || "k1", bytes };
}

/** Whether this deployment can link a PID to an account at all. */
export function pidLinkEnabled(): boolean {
  return key() !== null;
}

/**
 * Whether the hub asks for the place of birth and hashes it (ADR-132). Only a
 * deployment whose registration certificate names it sets this (eIDAS
 * Art. 5b(3)).
 */
export function asksBirthPlace(): boolean {
  return process.env.EUDI_PID_BIRTHPLACE === "true";
}

export interface PidFingerprints {
  /** The hash a link is written with. */
  current: string;
  /**
   * The hash of ADR-067, without the place of birth: only to find a link
   * written before ADR-132 and replace it. Never written while `current`
   * differs from it.
   */
  previous?: string;
}

/** Case, accents and spaces as in ADR-065, and `ß` as `ss` (GROSS, Groß). */
const fold = (s: string) => normalise(s).replaceAll("ß", "ss");

/**
 * The secure hashes of a PID, each `<key id>:<64 hex>`, or null when the PID
 * lacks a name or a birth date, or the deployment has no key.
 *
 * Where the hub asks for the place of birth, a PID that does not share it has
 * no hash either: falling back to the hash without it would let two people of
 * one name and birth date into one account, which the place is there to stop.
 * A document that says it has no place of birth is hashed with an empty one.
 */
export function pidFingerprints(pid: VerifiedPid): PidFingerprints | null {
  const k = key();
  if (!k || !pid.givenName || !pid.familyName || !pid.birthDate) return null;
  const hash = (input: string) =>
    `${k.id}:${createHmac("sha256", k.bytes).update(input).digest("hex")}`;
  const v1 = hash(
    [
      normalise(pid.givenName),
      normalise(pid.familyName),
      pid.birthDate.trim(),
    ].join("|"),
  );
  if (!asksBirthPlace()) return { current: v1 };
  if (pid.birthPlace === undefined) return null;
  // JSON keeps the fields apart, "pid-v2" keeps this input apart from v1's.
  const v2 = hash(
    JSON.stringify([
      "pid-v2",
      fold(pid.givenName),
      fold(pid.familyName),
      pid.birthDate.trim(),
      fold(pid.birthPlace),
    ]),
  );
  return { current: v2, previous: v1 };
}
