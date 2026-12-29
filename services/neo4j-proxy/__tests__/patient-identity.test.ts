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
 * #475, first part: a research question never returns who a patient is.
 *
 * revealsPatientIdentity() is the check every Cypher passes before it runs for
 * a caller without patient identity: a template, a full-text query, or one an
 * LLM wrote.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("neo4j-driver", () => ({
  default: {
    driver: vi.fn(() => ({ session: vi.fn(), close: vi.fn() })),
    auth: { basic: vi.fn() },
    int: vi.fn((n: number) => n),
    isInt: vi.fn(() => false),
  },
}));

const { revealsPatientIdentity, QUERY_TEMPLATES } = await import(
  "../src/nlq/engine.js"
);

describe("revealsPatientIdentity", () => {
  it.each([
    ["a name", "MATCH (p:Patient) RETURN p.name, p.gender"],
    [
      "a birth date",
      "MATCH (p:Patient)-[:HAS_CONDITION]->(c) RETURN p.birthDate, c.display",
    ],
    [
      "a lookup by name",
      "MATCH (p:Patient) WHERE p.name CONTAINS 'Maria' RETURN count(p)",
    ],
    ["the whole node", "MATCH (p:Patient) RETURN p LIMIT 5"],
    ["a collected node", "MATCH (pt :Patient) RETURN collect(pt)"],
    ["all its properties", "MATCH (p:Patient) RETURN properties(p)"],
    ["a map projection", "MATCH (p:Patient) RETURN p {.*}"],
    ["an address", "MATCH (x:Patient) RETURN x.city, x.postalCode"],
    ["an OMOP person's copied name", "MATCH (op:OMOPPerson) RETURN op.name"],
    [
      "a node in either part of a UNION",
      "MATCH (p:Patient) RETURN p UNION MATCH (c:Condition) RETURN c",
    ],
  ])("refuses %s", (_what, cypher) => {
    expect(revealsPatientIdentity(cypher)).toBe(true);
  });

  it.each([
    ["a count", "MATCH (p:Patient) RETURN count(p) AS patients"],
    ["a gender split", "MATCH (p:Patient) RETURN p.gender, count(*)"],
    [
      "an age band from the year",
      "MATCH (op:OMOPPerson) RETURN op.yearOfBirth / 10 * 10 AS decade, count(*)",
    ],
    [
      "clinical values",
      "MATCH (p:Patient)-[:HAS_CONDITION]->(c:Condition) RETURN c.display, count(DISTINCT p)",
    ],
    ["a dataset name", "MATCH (d:HealthDataset) RETURN d.name"],
    [
      "an age computed from the birth date",
      "MATCH (p:Patient) WITH duration.between(date(p.birthDate), date()).years AS age RETURN age / 10 * 10 AS band, count(*)",
    ],
    [
      "patients collected inside a sub-query",
      "CALL { MATCH (p:Patient) RETURN collect(p) AS cohort } RETURN size(cohort) AS n",
    ],
  ])("lets %s through", (_what, cypher) => {
    expect(revealsPatientIdentity(cypher)).toBe(false);
  });

  it("blocks only the patient journey among the built-in templates", () => {
    const blocked = QUERY_TEMPLATES.filter((t) =>
      revealsPatientIdentity(t.cypher),
    ).map((t) => t.name);
    expect(blocked).toEqual(["patient_journey"]);
  });
});

// #1236: the same rule on the SPE paths, where a count masks a small group but
// not the key it groups by.
const { patientIdentityRead, readsPersonData, anonymiseAnswer } = await import(
  "@health-dataspace/query-rules"
);

describe("a query about persons without their label (#1236)", () => {
  it("is still masked", () => {
    const cypher =
      "MATCH (n)-[:HAS_CONDITION]->(c:Condition) RETURN c.display AS condition, count(DISTINCT n) AS n";
    expect(readsPersonData(cypher)).toBe(true);
    const out = anonymiseAnswer(
      cypher,
      [{ source: "SPE-1", records: [{ condition: "rare", n: 2 }] }],
      5,
    );
    expect(out.rows[0].n).toBe("<5");
  });

  it("is found by a property only a person has", () => {
    expect(
      readsPersonData("MATCH (n) WHERE n.yearOfBirth < 1950 RETURN count(n)"),
    ).toBe(true);
    expect(readsPersonData("MATCH (d:HealthDataset) RETURN count(d)")).toBe(
      false,
    );
  });
});

describe("patient identity, as a key beside a count (#1236)", () => {
  it.each([
    ["a name beside a count", "MATCH (p:Patient) RETURN p.name, count(*)"],
    [
      "the opt-out rewrite's label expression",
      "MATCH (p:(Patient)&!OptedOut&!OwnUseOnly) RETURN p.name AS who, count(*) AS n",
    ],
    [
      "a label in a WHERE",
      "MATCH (p) WHERE p:Patient RETURN p.city AS c, count(*) AS n",
    ],
    [
      "a label compared as text",
      "MATCH (x) WHERE 'Patient' IN labels(x) RETURN x.name, count(*)",
    ],
    [
      "a patient found by their records",
      "MATCH (x)-[:HAS_CONDITION]->(c:Condition) RETURN x.name, count(c)",
    ],
    [
      "the other way round",
      "MATCH (c:Condition)<-[:HAS_CONDITION]-(x) RETURN x.family, count(c)",
    ],
    [
      "an OMOP person id",
      "MATCH (op:OMOPPerson) RETURN op.personId AS id, count(*) AS n",
    ],
    [
      "a record id",
      "MATCH (p:Patient)-[:HAS_CONDITION]->(c) RETURN elementId(p), count(c)",
    ],
    [
      "both ends of MAPPED_TO",
      "MATCH (a)-[:MAPPED_TO]->(b) RETURN b.personId, count(*)",
    ],
  ])("refuses %s", (_what, cypher) => {
    expect(patientIdentityRead(cypher)).not.toBeNull();
  });

  it("names the variable and what is read", () => {
    expect(
      patientIdentityRead("MATCH (p:Patient) RETURN p.name, count(*)"),
    ).toBe("p.name says who a patient is");
  });

  it("on the SPE paths, a node with no label may be a patient", () => {
    const cypher = "MATCH (n) RETURN n.name AS name, count(*) AS c";
    expect(patientIdentityRead(cypher)).toBeNull();
    expect(
      patientIdentityRead(cypher, { unlabelledAsPerson: true }),
    ).not.toBeNull();
  });

  it("on one SPE, an unlabelled node is a patient once the query reads persons", () => {
    // what /nlq passes: federated || readsPersonData(cypher)
    const mode = (c: string) => ({ unlabelledAsPerson: readsPersonData(c) });
    const hidden =
      "MATCH (n)-->(c:Condition) RETURN n.name AS who, count(c) AS n2";
    expect(patientIdentityRead(hidden, mode(hidden))).not.toBeNull();
    const catalogue =
      "MATCH (d:HealthDataset)-[:HAS_DISTRIBUTION]->(x) RETURN x.name AS format, count(d) AS n";
    expect(patientIdentityRead(catalogue, mode(catalogue))).toBeNull();
    for (const t of QUERY_TEMPLATES.filter((t) => t.name !== "patient_journey"))
      expect(patientIdentityRead(t.cypher, mode(t.cypher)), t.name).toBeNull();
  });

  it("CALL (r) { } imports a variable, it is not a node", () => {
    expect(
      patientIdentityRead(
        "UNWIND $rows AS r CALL (r) { MATCH (c:Condition {code: r.code}) RETURN count(c) AS n } RETURN r.code AS code, n",
        { unlabelledAsPerson: true },
      ),
    ).toBeNull();
  });

  it("the end of a clinical relationship is a record, not a patient", () => {
    expect(
      patientIdentityRead(
        "MATCH (p:Patient)-[:HAS_CONDITION]->(c) RETURN c.name AS condition, count(DISTINCT p) AS n",
        { unlabelledAsPerson: true },
      ),
    ).toBeNull();
  });

  it("lets every template but the patient journey through, across SPEs too", () => {
    const blocked = QUERY_TEMPLATES.filter((t) =>
      revealsPatientIdentity(t.cypher, { unlabelledAsPerson: true }),
    ).map((t) => t.name);
    expect(blocked).toEqual(["patient_journey"]);
  });
});
