/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from "vitest";
import { docSegments } from "@/lib/docs/markdown";
import {
  CONNECT_OPENEHR,
  recordOrImportSource,
  recordSource,
} from "@/lib/record-source";
import published from "@/content/published-docs.json";

describe("recordSource (#1386 A8)", () => {
  const record = {
    sourceSystem: "openEHR",
    compositionUid: "8f2c::alphaklinik.cdr::1",
    templateId: "KDS_Laborbericht",
  };

  it("names the composition and template of a record path 1 wrote", () => {
    expect(recordSource(record)).toEqual({
      system: "openEHR",
      compositionUid: "8f2c::alphaklinik.cdr::1",
      templateId: "KDS_Laborbericht",
    });
  });

  it("leaves the template out when the record has none", () => {
    expect(recordSource({ ...record, templateId: "" })).toEqual({
      system: "openEHR",
      compositionUid: "8f2c::alphaklinik.cdr::1",
    });
  });

  it("needs the composition: sourceSystem alone is not a CDR record", () => {
    expect(recordSource({ sourceSystem: "openEHR" })).toBeNull();
    expect(recordSource({ ...record, compositionUid: 7 })).toBeNull();
  });

  it("ignores a code mapping's code system", () => {
    expect(
      recordSource({
        sourceSystem: "http://snomed.info/sct",
        compositionUid: "x",
      }),
    ).toBeNull();
  });

  it("gives nothing for a record the hub took in as FHIR", () => {
    expect(
      recordSource({ resourceId: "cond-1", display: "Asthma" }),
    ).toBeNull();
  });
});

describe("recordOrImportSource (#1386 A8, ADR-104)", () => {
  const provenance = {
    compositionUid: "58f9::alphaklinik.cdr::1",
    templateId: "EPS Patient Summary",
  };

  it("takes a confirmed record's source from its import Provenance", () => {
    expect(recordOrImportSource({ display: "Asthma" }, provenance)).toEqual({
      system: "openEHR",
      compositionUid: "58f9::alphaklinik.cdr::1",
      templateId: "EPS Patient Summary",
    });
  });

  it("prefers the record's own fields to the Provenance", () => {
    expect(
      recordOrImportSource(
        {
          sourceSystem: "openEHR",
          compositionUid: "8f2c::alphaklinik.cdr::2",
          templateId: "KDS_Laborbericht",
        },
        provenance,
      ),
    ).toEqual({
      system: "openEHR",
      compositionUid: "8f2c::alphaklinik.cdr::2",
      templateId: "KDS_Laborbericht",
    });
  });

  it("gives nothing without either, or for a Provenance with no composition", () => {
    expect(recordOrImportSource({ display: "Asthma" }, null)).toBeNull();
    expect(
      recordOrImportSource(
        { display: "Asthma" },
        { compositionUid: null, templateId: "EPS Patient Summary" },
      ),
    ).toBeNull();
  });
});

describe("the page about connecting an openEHR system", () => {
  it("has the section the UI links to", () => {
    const [page, anchor] = CONNECT_OPENEHR.href.split("#");
    const doc = published.docs.find((d) => page.endsWith(`/${d.slug}`));
    const html = docSegments(doc!.markdown)
      .map((s) => (s.kind === "mermaid" ? "" : s.html))
      .join("");
    expect(html).toContain(`id="${anchor}"`);
  });
});
