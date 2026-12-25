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
 * The extract and its split: SPE-1 and SPE-2 hold disjoint halves of the
 * hub's synthetic patients (the split scripts/seed-spe2.py made), values keep
 * their Neo4j types through JSON, and an extract whose counts do not match
 * its header is refused.
 */
import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";
import { gunzipSync } from "node:zlib";
import neo4j from "neo4j-driver";
import { describe, expect, it } from "vitest";
import { decodeValue, encodeValue } from "../src/codec.js";
import {
  gzipJsonl,
  ident,
  jsonlLines,
  nodeKey,
  parseJsonl,
  primaryLabel,
  readExtractHeader,
  splitStatements,
  toJsonl,
  writeJsonl,
} from "../src/extract.js";
import { keyPath, speByNumber, speOfPatient } from "../src/spes.js";
import { sampleExtract } from "./helpers.js";

describe("the split", () => {
  it("spreads each source's patients over both SPEs (ADR-125)", () => {
    // The hub's two sources: Synthea's UUIDs all sort before the generator's
    // patient-<n>, so halves of the sorted list gave SPE-2 the generated ones.
    const generated = Array.from(
      { length: 200 },
      (_, i) => `patient-${2000 + i}`,
    );
    const synthea = Array.from({ length: 221 }, (_, i) => {
      const h = createHash("sha256").update(`synthea ${i}`).digest("hex");
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(
        16,
        20,
      )}-${h.slice(20, 32)}`;
    });
    for (const ids of [generated, synthea]) {
      const one = ids.filter((id) => speOfPatient(id) === 1).length;
      expect(one / ids.length).toBeGreaterThan(0.4);
      expect(one / ids.length).toBeLessThan(0.6);
    }
  });

  it("pins the rule: a changed hash would move patients between workspaces", () => {
    expect(
      ["P1", "P2", "patient-2000", "patient-2001"].map(speOfPatient),
    ).toEqual([2, 1, 1, 2]);
  });

  it("names the Trustee resource of the contract", () => {
    expect(keyPath(1)).toBe("default/spe-1/extract-key");
    expect(() => speByNumber(3)).toThrow(/unknown SPE/);
  });
});

describe("keys and labels", () => {
  it("merges on the primary label, and OptedOut is never one", () => {
    expect(primaryLabel(["OptedOut", "Patient"])).toBe("Patient");
    expect(primaryLabel(["OptedOut", "SnomedConcept"])).toBe("SnomedConcept");
    expect(() => primaryLabel([])).toThrow();
  });

  it("keys a node on its own id, the elementId last", () => {
    expect(nodeKey("4:x:1", { id: "p1", resourceId: "r" })).toBe("p1");
    expect(nodeKey("4:x:1", { code: "44054006" })).toBe("44054006");
    expect(nodeKey("4:x:1", { id: "" })).toBe("4:x:1");
  });

  it("refuses a label that is not a plain identifier", () => {
    expect(ident("Patient")).toBe("`Patient`");
    expect(() => ident("Patient` DETACH DELETE n //")).toThrow(/refusing/);
  });
});

describe("JSON lines", () => {
  it("round-trips an extract", () => {
    const extract = sampleExtract();
    expect(parseJsonl(toJsonl(extract))).toEqual(extract);
  });

  it("refuses an extract with a node more than its header says", () => {
    const extract = sampleExtract();
    extract.header.nodes -= 1;
    expect(() => parseJsonl(toJsonl(extract))).toThrow(/header says/);
  });

  it("refuses a relationship type that is not an identifier", () => {
    const extract = sampleExtract();
    extract.rels[0].type = "X]->() DELETE n //";
    expect(() => parseJsonl(toJsonl(extract))).toThrow(/refusing/);
  });
});

// 2026-12-24: SPE-1's extract, 283,938 nodes and 667,659 relationships, was
// longer than V8's longest string ("Invalid string length"). The extract is
// now written and read a line at a time, and never held as one string.
describe("JSON lines that never become one string", () => {
  /** An extract a few MiB long, with characters of two and three bytes. */
  function bigExtract() {
    const extract = sampleExtract();
    const template = extract.nodes[0];
    for (let i = 0; i < 20_000; i++) {
      extract.nodes.push({
        ...template,
        primary: "Observation",
        labels: ["Observation"],
        key: `obs-${i}`,
        props: { display: `Blutzucker nüchtern ${i} – µmol/L 血糖` },
      });
    }
    extract.header.nodes = extract.nodes.length;
    return extract;
  }

  it("gzips the lines a chunk at a time to the same bytes toJsonl gives", async () => {
    const extract = bigExtract();
    const gz = await gzipJsonl(extract);
    expect(gunzipSync(gz).toString("utf8")).toBe(toJsonl(extract));
  });

  it("reads an extract back from a Buffer, multibyte characters intact", () => {
    const extract = bigExtract();
    const buf = Buffer.from(toJsonl(extract), "utf8");
    expect(parseJsonl(buf)).toEqual(extract);
    expect(readExtractHeader(buf)).toEqual(extract.header);
  });

  it("skips blank lines in a Buffer as it does in a string", () => {
    const extract = sampleExtract();
    const buf = Buffer.from(`\n${[...jsonlLines(extract)].join("\n\n")}\n\n`);
    expect(parseJsonl(buf)).toEqual(extract);
  });

  it("refuses an empty Buffer and a Buffer that is not an extract", () => {
    expect(() => parseJsonl(Buffer.alloc(0))).toThrow(/empty extract/);
    expect(() => readExtractHeader(Buffer.from('{"k":"node"}\n'))).toThrow(
      /not an/,
    );
  });

  it("writes the lines to a stream", async () => {
    const extract = bigExtract();
    const sink = new PassThrough();
    const parts: Buffer[] = [];
    sink.on("data", (c: Buffer) => parts.push(c));
    await writeJsonl(extract, sink);
    expect(Buffer.concat(parts).toString("utf8")).toBe(toJsonl(extract));
  });
});

describe("values keep their Neo4j type", () => {
  const cases: Array<[string, unknown]> = [
    ["integer", neo4j.int("9007199254740993")],
    ["date", new neo4j.types.Date(1970, 3, 1)],
    [
      "datetime with offset",
      new neo4j.types.DateTime(2026, 10, 31, 8, 0, 0, 5, 3600),
    ],
    [
      "datetime with zone",
      new neo4j.types.DateTime(
        2026,
        10,
        31,
        8,
        0,
        0,
        0,
        undefined,
        "Europe/Berlin",
      ),
    ],
    ["local datetime", new neo4j.types.LocalDateTime(2026, 1, 2, 3, 4, 5, 6)],
    ["duration", new neo4j.types.Duration(1, 2, 3, 4)],
    ["point", new neo4j.types.Point(4326, 13.4, 52.5)],
  ];
  for (const [name, value] of cases) {
    it(name, () => {
      const back = decodeValue(JSON.parse(JSON.stringify(encodeValue(value))));
      expect(String(back)).toBe(String(value));
      expect(back?.constructor).toBe((value as object).constructor);
    });
  }

  it("leaves strings, floats, booleans and lists as they are", () => {
    const v = ["a", 1.5, true, null];
    expect(encodeValue(v)).toEqual(v);
  });

  it("refuses a value it cannot write back", () => {
    expect(() => encodeValue(new Map())).toThrow(/cannot put/);
  });
});

describe("splitStatements", () => {
  it("splits on ; outside strings and comments", () => {
    const text =
      "MERGE (a {x: 'a;b'});\n// Art. 75; adopted\nMATCH (n) RETURN n;\n";
    expect(splitStatements(text)).toEqual([
      "MERGE (a {x: 'a;b'})",
      "MATCH (n) RETURN n",
    ]);
  });
});
