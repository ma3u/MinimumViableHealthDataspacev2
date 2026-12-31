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
 * What a holder chooses when it registers an asset to offer (ADR-141). The
 * Share Data page and the hub's routes read the same lists, so this module
 * imports nothing.
 */

/**
 * The neo4j-proxy searches an asset can be served from. The proxy serves a
 * registered asset only from these (SHARED_ROUTES in
 * services/neo4j-proxy/src/registered-assets.ts), both read with GET as the
 * hub's pull reads.
 */
export const SHARED_SOURCES = ["/fhir/Patient", "/fhir/Observation"] as const;
export type SharedSource = (typeof SHARED_SOURCES)[number];

/**
 * The standard policies (ADR-077) for record-level data under a data permit,
 * which is what a shared search releases. The first is the default.
 */
const OFFER_TERMS = ["mvhd-ehds-permit-spe", "mvhd-ehds-ai-training"] as const;
export type OfferTerms = (typeof OFFER_TERMS)[number];
export const DEFAULT_OFFER_TERMS: OfferTerms = OFFER_TERMS[0];

/** Why a registered asset is not offered. */
export type NotOffered = "no-dataset" | "source-not-served";

export function isSharedSource(value: unknown): value is SharedSource {
  return (SHARED_SOURCES as readonly unknown[]).includes(value);
}

export function isOfferTerms(value: unknown): value is OfferTerms {
  return (OFFER_TERMS as readonly unknown[]).includes(value);
}

/** The terms a request names, the default when it names none, or why not. */
export function offerTermsOf(
  policyId: unknown,
): { terms: OfferTerms } | { error: string } {
  if (policyId === undefined || policyId === null || policyId === "") {
    return { terms: DEFAULT_OFFER_TERMS };
  }
  return isOfferTerms(policyId)
    ? { terms: policyId }
    : { error: `policyId must be one of ${OFFER_TERMS.join(", ")}` };
}
