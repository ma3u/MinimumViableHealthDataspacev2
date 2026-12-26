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
 * Where a clinical record in the graph came from, when it came from an
 * openEHR clinical data repository (#1386 A8, ADR-116).
 *
 * Path 1 (`scripts/openehr/path1.py`) writes every record it imports with
 * `sourceSystem: 'openEHR'`, the composition it came from and the template
 * that composition was made with. The patient overview shows that next to the
 * diagnosis, so a reader can tell a CDR's record from one the hub took in as
 * FHIR without reading the property list.
 *
 * `sourceSystem` alone is not enough: a `CodeMapping` uses the same name for
 * the code system it maps from (ADR-103), so a record counts only with its
 * composition.
 */
export interface RecordSource {
  system: "openEHR";
  compositionUid: string;
  templateId?: string;
}

/** Where a reader learns how an openEHR system joins the hub (#1386). */
export const CONNECT_OPENEHR = {
  href: "/docs/developer/openehr-demo#connect-your-own-openehr-system",
  text: "How an openEHR system connects",
} as const;

export function recordSource(
  props: Record<string, unknown>,
): RecordSource | null {
  if (props.sourceSystem !== "openEHR") return null;
  const composition = props.compositionUid;
  if (typeof composition !== "string" || composition === "") return null;
  const template = props.templateId;
  return {
    system: "openEHR",
    compositionUid: composition,
    ...(typeof template === "string" && template !== ""
      ? { templateId: template }
      : {}),
  };
}

/** The composition a path 1 `Provenance` (activity `openehr-import`) names. */
export interface ImportProvenance {
  compositionUid: string | null;
  templateId: string | null;
}

/**
 * A record the hub already held when path 1 imported the same entry carries
 * none of the fields above: path 1 writes nothing then, and its Provenance
 * points at the existing record instead (ADR-104). The record's own fields
 * win; the Provenance speaks only when the record has none.
 */
export function recordOrImportSource(
  record: Record<string, unknown>,
  provenance: ImportProvenance | null,
): RecordSource | null {
  return (
    recordSource(record) ??
    (provenance
      ? recordSource({ ...provenance, sourceSystem: "openEHR" })
      : null)
  );
}
