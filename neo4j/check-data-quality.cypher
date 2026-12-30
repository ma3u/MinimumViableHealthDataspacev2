// Copyright (c) 2026 Sopra Steria SE and others
//
// This program and the accompanying materials are made available under the
// terms of the Apache License, Version 2.0 which is available at
// https://www.apache.org/licenses/LICENSE-2.0.
//
// SPDX-License-Identifier: Apache-2.0

// What is wrong with the clinical records, as lines of a Markdown report
// (#1581). Read-only. scripts/check-data-quality.sh runs it.
//
// Every statement returns one column, `line`. A finding's line starts with
// `**<number>**`, so 0 is said as clearly as 5. App accounts are left out:
// they are for their owner's use only (ADR-133).

// 1. Records without a code or without a name. An encounter has a class.
UNWIND ['Condition', 'Observation', 'MedicationRequest', 'Procedure'] AS kind
CALL (kind) {
  MATCH (n:$(kind)&!OwnUseOnly)
  WITH coalesce(n.code, '') = '' AND coalesce(n.medicationCode, '') = '' AS noCode,
       coalesce(n.display, '') = '' AS noName
  RETURN count(*) AS records, sum(CASE WHEN noCode THEN 1 ELSE 0 END) AS noCode,
         sum(CASE WHEN noName THEN 1 ELSE 0 END) AS noName
}
WITH collect({kind: kind, records: records, noCode: noCode, noName: noName}) AS kinds,
     sum(records) AS records, sum(noCode) AS noCode, sum(noName) AS noName
UNWIND ['### Records without a code or a name', '',
        '**' + noCode + '** of ' + records + ' records have no code, **' + noName + '** have no name.', '',
        '| Kind | Records | No code | No name |', '| --- | ---: | ---: | ---: |'] +
       [k IN kinds | '| ' + k.kind + ' | ' + k.records + ' | ' + k.noCode + ' | ' + k.noName + ' |'] + [''] AS line
RETURN line;

// 2. Measurements of one code in several units. A missing unit is not one.
MATCH (n:Observation&!OwnUseOnly)
WHERE coalesce(n.code, '') <> '' AND coalesce(n.unit, '') <> ''
WITH n.code AS code, n.unit AS unit, count(*) AS records ORDER BY records DESC
WITH code, collect(unit + ' (' + records + ')') AS units, sum(records) AS records
WHERE size(units) > 1
WITH code, units, records ORDER BY records DESC, code
WITH collect('| ' + code + ' | ' + reduce(s = '', u IN units | s + CASE s WHEN '' THEN '' ELSE ', ' END + u) + ' |') AS rows
UNWIND ['### Codes measured in more than one unit', '', '**' + size(rows) + '** codes.', ''] +
       CASE WHEN rows = [] THEN [] ELSE ['| Code | Units (records) |', '| --- | --- |'] + rows[..20] + [''] END AS line
RETURN line;

// 3. Records no patient holds, directly or through an encounter.
UNWIND ['Condition', 'Observation', 'MedicationRequest', 'Procedure', 'Encounter'] AS kind
CALL (kind) {
  MATCH (n:$(kind)&!OwnUseOnly)
  WHERE NOT EXISTS { (n)<--(:Patient) } AND NOT EXISTS { (n)--(:Encounter)<--(:Patient) }
  RETURN count(n) AS records
}
WITH collect({kind: kind, records: records}) AS kinds, sum(records) AS records
UNWIND ['### Records without a patient', '', '**' + records + '** records.', ''] +
       [k IN kinds WHERE k.records > 0 | '- ' + k.kind + ': ' + k.records] +
       CASE records WHEN 0 THEN [] ELSE [''] END AS line
RETURN line;

// 4. Codes that carry different names. Spelling is not a difference: case,
// spaces, hyphens, commas and SNOMED CT's "(disorder)" at the end.
UNWIND ['Condition', 'Observation', 'MedicationRequest', 'Procedure'] AS kind
CALL (kind) {
  MATCH (n:$(kind)&!OwnUseOnly)
  WITH coalesce(n.code, n.medicationCode, '') AS code, coalesce(n.display, '') AS name, count(*) AS records
  WHERE code <> '' AND name <> ''
  WITH code, name, records,
       replace(replace(replace(toLower(split(name, ' (')[0]), ' ', ''), '-', ''), ',', '') AS plain
  ORDER BY records DESC
  WITH code, plain, head(collect(name)) AS name, sum(records) AS records ORDER BY records DESC
  WITH code, collect(replace(name, '|', '/') + ' (' + records + ')') AS names, sum(records) AS records
  WHERE size(names) > 1
  RETURN code, names, records
}
WITH kind, code, names, records ORDER BY records DESC, kind, code
WITH collect('| ' + kind + ' | ' + code + ' | ' + reduce(s = '', n IN names[..4] | s + CASE s WHEN '' THEN '' ELSE '; ' END + n) + ' |') AS rows
UNWIND ['### Codes with contradicting names', '', '**' + size(rows) + '** codes.', ''] +
       CASE WHEN rows = [] THEN [] ELSE ['| Kind | Code | Names (records) |', '| --- | --- | --- |'] + rows[..20] + [''] END AS line
RETURN line;
