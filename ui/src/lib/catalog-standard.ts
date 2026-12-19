/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/** The data standard a dataset conforms to, as a researcher filters by it. */
export function standardOf(conformsTo: string | null | undefined): string {
  const s = (conformsTo ?? "").toLowerCase();
  if (s.includes("omop") || s.includes("ohdsi")) return "OMOP CDM";
  if (s.includes("fhir")) return "FHIR R4";
  return "Other";
}
