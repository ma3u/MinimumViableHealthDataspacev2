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
 * that composition was made with. The graph explorer shows that as a badge on
 * the record, so a reader can tell a CDR's record from one the hub took in as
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
