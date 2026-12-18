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
 * A count handed back in a form the mask cannot see (#1236).
 *
 * The mask hides a whole number below k. `toString(count(p))`, `count(p) +
 * 0.5`, `count(p) * 2`, `count(p) > 2` and a list collected next to a count
 * all passed it; so did a WITH that filtered groups by their size and
 * returned only the group names. The final RETURN of a query about persons
 * now hands back grouping keys, counts, and values computed from counts it
 * also returns, which are masked with them.
 */
import { describe, it, expect } from "vitest";
import {
  anonymiseAnswer,
  answerShape,
  federatedAnswer,
  isRowLevelAboutPersons,
  refusedAnswer,
} from "@health-dataspace/query-rules";
import { QUERY_TEMPLATES } from "../src/nlq/engine.js";

const K = 5;

describe("a count in a form the mask cannot see is refused", () => {
  const disguised = [
    "MATCH (p:Patient) RETURN toString(count(p)) AS n",
    "MATCH (p:Patient) RETURN count(p) + 0.5 AS n",
    "MATCH (p:Patient) RETURN count(p) * 2 AS n",
    "MATCH (p:Patient) RETURN count(p) > 2 AS big",
    "MATCH (p:Patient) RETURN p.gender AS g, [count(p)] AS n",
    "MATCH (p:Patient) RETURN p.gender AS g, {n: count(p)} AS m",
    "MATCH (p:Patient) WITH count(p) AS n RETURN toString(n) AS t",
    "MATCH (p:Patient) WITH count(p) AS n RETURN n + 0.5 AS x",
    "MATCH (p:Patient) WITH count(p) + 0.5 AS x RETURN x",
    "MATCH (p:Patient) WITH count(p) AS n WITH n * 3 AS m RETURN m",
    "MATCH (p:Patient) RETURN p.gender AS g, CASE WHEN count(p) < 3 THEN 'few' ELSE 'many' END AS size",
    "MATCH (p:Patient) RETURN size(collect(p)) + 1 AS n",
  ];
  for (const cypher of disguised) {
    it(cypher, () => {
      expect(answerShape(cypher).kind).toBe("refused");
      expect(refusedAnswer(cypher)).toMatch(/count|computed|list/);
    });
  }

  it("refuses the persons' own values next to a count", () => {
    for (const cypher of [
      "MATCH (p:Patient) RETURN p.gender AS g, count(p) AS n, collect(p.name) AS names",
      "MATCH (p:Patient) RETURN p.gender AS g, count(p) AS n, min(p.birthDate) AS first",
      "MATCH (p:Patient) RETURN p.gender AS g, count(p) AS n, avg(p.age) AS meanAge",
      "MATCH (p:Patient) RETURN p.gender AS g, count(p) AS n, sum(p.age) AS ages",
    ]) {
      expect(answerShape(cypher).kind, cypher).toBe("refused");
    }
  });

  it("refuses a WITH that keeps groups by their size", () => {
    const cypher =
      "MATCH (p:Patient) WITH p.gender AS g, count(p) AS n WHERE n = 3 RETURN g";
    expect(refusedAnswer(cypher)).toMatch(/count of a group/);
  });

  it("follows a count out of a CALL { } sub-query", () => {
    expect(
      answerShape(
        "CALL { MATCH (p:Patient) RETURN count(p) AS n } RETURN toString(n) AS t",
      ).kind,
    ).toBe("refused");
    expect(
      answerShape("CALL { MATCH (p:Patient) RETURN count(p) AS n } RETURN n")
        .kind,
    ).toBe("aggregate");
  });

  it("refuses a UNION of counts and records", () => {
    expect(
      refusedAnswer(
        "MATCH (p:Patient) RETURN count(p) AS n UNION MATCH (p:Patient) RETURN p.gender AS n",
      ),
    ).toMatch(/UNION/);
  });

  it("is not fooled by a string or a comment", () => {
    expect(
      answerShape(
        "MATCH (p:Patient) WHERE p.note <> 'count(p)' // count(p) + 1\nRETURN count(p) AS n",
      ),
    ).toEqual({ kind: "aggregate", derived: [] });
  });
});

describe("honest answers keep their shape", () => {
  it("counts per group", () => {
    expect(
      answerShape(
        "MATCH (p:Patient) RETURN coalesce(p.gender, 'unknown') AS gender, count(p) AS patients",
      ),
    ).toEqual({ kind: "aggregate", derived: [] });
  });

  it("a share of counts it also returns, masked with them", () => {
    const cypher = `MATCH (p:Patient) WITH count(p) AS total
      MATCH (p2:Patient)-[:HAS_CONDITION]->(c:Condition)
      WITH total, c.display AS condition, count(DISTINCT p2) AS n
      RETURN condition, n, total, round(toFloat(n) / total * 100, 2) AS share`;
    expect(answerShape(cypher)).toEqual({
      kind: "aggregate",
      derived: ["share"],
    });
    // the share's name does not matter: it goes with its count
    const out = anonymiseAnswer(
      cypher.replace("AS share", "AS howMany"),
      [
        {
          source: "SPE-1",
          records: [{ condition: "rare", n: 2, total: 40, howMany: 5 }],
        },
      ],
      K,
    );
    expect(out.rows[0]).toEqual({
      condition: "rare",
      n: "<5",
      total: 40,
      howMany: "<5",
    });
  });

  it("lets a count go out as text beside itself, masked with it", () => {
    const cypher =
      "MATCH (p:Patient) RETURN count(p) AS n, toString(count(p)) AS label";
    expect(answerShape(cypher)).toEqual({
      kind: "aggregate",
      derived: ["label"],
    });
    const out = anonymiseAnswer(
      cypher,
      [{ source: "SPE-1", records: [{ n: 3, label: "3" }] }],
      K,
    );
    expect(out.rows[0]).toEqual({ n: "<5", label: "<5" });
  });

  it("refuses a share whose count is not returned", () => {
    const cypher = `MATCH (p:Patient) WITH count(p) AS total
      MATCH (p2:Patient) WITH total, p2.gender AS g, count(p2) AS n
      RETURN g, round(toFloat(n) / total * 100, 2) AS pct`;
    expect(refusedAnswer(cypher)).toMatch(/does not return/);
  });

  it("a filter on a count per person is fine", () => {
    const cypher = `MATCH (p:Patient)-[:HAS_CONDITION]->(c:Condition)
      WITH p, count(c) AS conditions WHERE conditions > 2
      RETURN count(p) AS patients`;
    expect(answerShape(cypher).kind).toBe("aggregate");
  });

  it("a sum of counts or of 0 and 1 is a count", () => {
    expect(
      answerShape(
        "MATCH (p:Patient) WITH p.gender AS g, count(p) AS n RETURN sum(n) AS total",
      ).kind,
    ).toBe("aggregate");
    expect(
      answerShape(
        "MATCH (p:Patient) RETURN sum(CASE WHEN p.gender = 'female' THEN 1 ELSE 0 END) AS women",
      ).kind,
    ).toBe("aggregate");
  });

  it("values with no count are records, under the rule for records", () => {
    for (const cypher of [
      "MATCH (p:Patient) RETURN p.gender AS g, collect(p.city) AS cities",
      "MATCH (p:Patient) RETURN p.gender AS g, avg(p.age) AS meanAge",
    ]) {
      expect(answerShape(cypher).kind, cypher).toBe("rows");
      expect(isRowLevelAboutPersons(cypher), cypher).toBe(true);
    }
  });

  it("records stay records", () => {
    expect(answerShape("MATCH (p:Patient) RETURN p.gender AS g").kind).toBe(
      "rows",
    );
    expect(
      answerShape(
        "MATCH (d:HealthDataset) RETURN d.title AS t ORDER BY t STARTS WITH 'A'",
      ).kind,
    ).toBe("rows");
  });
});

describe("what the masks do with the shape", () => {
  it("a query that counts on the way and returns no count gets the rule for records", () => {
    const cypher =
      "MATCH (p:Patient)-[:HAS_CONDITION]->(c:Condition) WITH p, count(c) AS n WHERE n > 2 RETURN p.gender AS g";
    expect(isRowLevelAboutPersons(cypher)).toBe(true);
    const out = federatedAnswer(
      cypher,
      [{ source: "SPE-1", records: [{ g: "female" }] }],
      K,
    );
    expect(out.suppressionReason).toBe("row_level_in_federation");
  });

  it("withholds a disguised count that reached the mask", () => {
    const out = federatedAnswer(
      "MATCH (p:Patient) RETURN toString(count(p)) AS n",
      [{ source: "SPE-1", records: [{ _source: "SPE-1", n: "3" }] }],
      K,
    );
    expect(out.rows).toEqual([]);
    expect(out.suppressionReason).toBe("disguised_count");
    expect(out.refusal).toMatch(/count\(p\)/);
  });

  it("leaves a query that reads no persons alone", () => {
    expect(
      refusedAnswer("MATCH (d:HealthDataset) RETURN toString(count(d)) AS n"),
    ).toBeNull();
  });
});

describe("every NLQ template keeps its shape", () => {
  for (const t of QUERY_TEMPLATES) {
    it(t.name, () => {
      expect(refusedAnswer(t.cypher)).toBeNull();
    });
  }
});
