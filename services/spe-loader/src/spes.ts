/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// ---------------------------------------------------------------------------
// The two secure processing environments and what each one holds (ADR-069)
// ---------------------------------------------------------------------------
//
// Each workspace is loaded with the patients of the permit's datasets that
// its holder holds (ADR-121, assignPatients in hub.ts). A dataset both
// holders hold is shared out patient by patient: the SHA-256 of a patient's
// own id says which SPE holds them (speOfPatient, ADR-125). The two never
// share a patient.

import { createHash } from "node:crypto";

export type SpeNumber = 1 | 2;
export type SpeId = "SPE-1" | "SPE-2";

export interface SpeDefinition {
  n: SpeNumber;
  id: SpeId;
  holder: string;
  holderDid: string;
  /** HealthDCAT-AP registration applied to the workspace after the load. */
  registration: string;
}

export const SPES: Record<SpeNumber, SpeDefinition> = {
  1: {
    n: 1,
    id: "SPE-1",
    holder: "AlphaKlinik Berlin",
    holderDid: "did:web:alpha-klinik.de:participant",
    registration: "neo4j/register-fhir-dataset-hdcatap-spe1.cypher",
  },
  2: {
    n: 2,
    id: "SPE-2",
    holder: "Limburg Medical Centre",
    holderDid: "did:web:lmc.nl:clinic",
    registration: "neo4j/register-fhir-dataset-hdcatap-spe2.cypher",
  },
};

export function speByNumber(value: string | number): SpeDefinition {
  const n = Number(String(value).replace(/^spe-?/i, ""));
  if (n !== 1 && n !== 2) throw new Error(`unknown SPE '${value}' (1 or 2)`);
  return SPES[n];
}

/** The Trustee resource that holds an SPE's extract key. */
export function keyPath(n: SpeNumber): string {
  return `default/spe-${n}/extract-key`;
}

/**
 * The Trustee resource that holds an SPE's Bolt server key (ADR-100
 * decision 3), released under the extract key's rule
 * (trustee/policies/resource-azure.rego.tmpl), so only an attested workspace
 * of the permit can present the workspace's certificate.
 */
export function tlsKeyPath(n: SpeNumber): string {
  return `default/spe-${n}/tls-key`;
}

/**
 * The SPE that holds a patient of a dataset both holders hold (ADR-125): the
 * lowest bit of the first byte of the SHA-256 of the patient's id. Half of any
 * group of ids goes to each side, whatever the ids look like, and a patient's
 * side depends on nobody else, so it stays the same when the dataset grows.
 */
export function speOfPatient(key: string): SpeNumber {
  const [first] = createHash("sha256").update(key, "utf8").digest();
  return first & 1 ? 2 : 1;
}
