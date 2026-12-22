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
 * The id an EDC asset gets from its name on the share page (/data/share).
 *
 * POST /api/assets takes the id from its caller and refuses a body without
 * one: the API collection pins that (bruno/MVHDv2/02 Data Holder/16), and a
 * partner rehearsing against the hub chooses its own ids. The share page sent
 * none from its first commit, so every registration from the form answered
 * 400. The page now makes the id from the name and shows it before anything
 * is registered, because the connector keeps an asset's id for good.
 *
 * The shape is the seeded assets' (jad/seed-data-assets.sh): lower case, no
 * accents, words joined by single hyphens, so "FHIR Patient Search" becomes
 * fhir-patient-search.
 */

/** Long enough for a descriptive name, short enough to read in a list. */
export const ASSET_ID_MAX_LENGTH = 64;

/**
 * A name with nothing to keep (Greek or Cyrillic script, say) still needs an
 * id. FNV-1a of the name gives one that is the same for the same name, so the
 * id the page shows is the id it sends.
 */
function fallbackId(name: string): string {
  let hash = 0x811c9dc5;
  for (const ch of name) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return `asset-${(hash >>> 0).toString(36)}`;
}

/** The asset id for `name`, or an empty string when the name is blank. */
export function assetIdFromName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "";
  const slug = trimmed
    .replace(/ß/g, "ss")
    .replace(/ẞ/g, "SS")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, ASSET_ID_MAX_LENGTH)
    .replace(/-+$/, "");
  return slug || fallbackId(trimmed);
}
