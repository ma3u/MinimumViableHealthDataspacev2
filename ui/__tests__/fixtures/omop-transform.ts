/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { readFileSync } from "fs";
import path from "path";

/**
 * The statements of neo4j/fhir-to-omop-transform.cypher, one per entry, as
 * cypher-shell runs them: comment lines dropped, split at each `;`.
 */
export function omopTransformStatements(): string[] {
  const transform = readFileSync(
    path.resolve(__dirname, "../../../neo4j/fhir-to-omop-transform.cypher"),
    "utf8",
  );
  return transform
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}
