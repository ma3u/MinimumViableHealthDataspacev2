/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import type { Encoded } from "./codec.js";
import type { SpeId } from "./spes.js";

// ---------------------------------------------------------------------------
// The extract: what an SPE workspace is loaded from (ADR-068 decision 3)
// ---------------------------------------------------------------------------
//
// JSON lines. The first line is the header, then one line per node and one
// per relationship. Nodes are keyed on their primary label and `_speKey`, the
// hub node's own id (`id`, `resourceId` or `code`, the elementId only as the
// last resort), so a load merges and a second load of the same extract
// changes nothing. Before it leaves the export the whole thing is gzipped and
// sealed with AES-256-GCM (crypto.ts); only the workspace that Trustee
// releases the key to can read it.

export const EXTRACT_FORMAT = "mvhd-spe-extract/1";
export const KEY = "_speKey";
export const OPTED_OUT_LABEL = "OptedOut";
export const APP_CONTRIBUTION = "klarbefund-app";

/** Person-level FHIR records one hop from a Patient (cf. opt-out.ts in the proxy). */
export const CLINICAL_LABELS = [
  "Encounter",
  "Condition",
  "Observation",
  "MedicationRequest",
  "MedicationStatement",
  "Procedure",
  "DiagnosticReport",
  "Immunization",
  "AllergyIntolerance",
] as const;
/** Person-level OMOP CDM records one hop from an OMOPPerson. */
export const OMOP_LABELS = [
  "OMOPConditionOccurrence",
  "OMOPMeasurement",
  "OMOPDrugExposure",
  "OMOPVisitOccurrence",
  "OMOPProcedureOccurrence",
  "OMOPObservation",
] as const;
/** The label a node is merged on, first match wins. */
export const PRIMARY_LABELS: readonly string[] = [
  "Patient",
  "OMOPPerson",
  ...CLINICAL_LABELS,
  ...OMOP_LABELS,
];

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface ExtractHeader {
  k: "header";
  format: typeof EXTRACT_FORMAT;
  speId: SpeId;
  holder: string;
  permitId: string;
  policyHash: string | null;
  createdAt: string;
  /**
   * Eligible patients of the permit's datasets, before they are shared out
   * between the SPEs (ADR-121). Before ADR-121: every eligible patient on
   * the hub, before the split.
   */
  eligible: number;
  /** The permit's datasets this SPE's holder holds (ADR-121). */
  datasets?: string[];
  /** Patients each holder holds alone in a dataset, released to neither. */
  withheld?: number;
  patients: number;
  nodes: number;
  relationships: number;
}

export interface ExtractNode {
  k: "node";
  primary: string;
  key: string;
  labels: string[];
  props: Record<string, Encoded>;
}

export interface ExtractRel {
  k: "rel";
  type: string;
  s: { primary: string; key: string };
  e: { primary: string; key: string };
  props: Record<string, Encoded>;
}

export interface Extract {
  header: ExtractHeader;
  nodes: ExtractNode[];
  rels: ExtractRel[];
}

/**
 * A label or relationship type as a backticked Cypher identifier. The names
 * come from the hub's own schema, never from a request; anything that is not
 * a plain identifier is refused rather than escaped.
 */
export function ident(name: string): string {
  if (!IDENTIFIER.test(name)) {
    throw new Error(`refusing to use '${name}' as a label or type`);
  }
  return `\`${name}\``;
}

export function primaryLabel(labels: readonly string[]): string {
  for (const label of PRIMARY_LABELS) if (labels.includes(label)) return label;
  const rest = labels.filter((l) => l !== OPTED_OUT_LABEL).sort();
  if (rest.length === 0)
    throw new Error("a node without a label cannot be keyed");
  return rest[0];
}

export function nodeKey(
  elementId: string,
  props: Record<string, unknown>,
): string {
  for (const name of ["id", "resourceId", "code"]) {
    const value = props[name];
    if (value !== null && value !== undefined && value !== "")
      return String(value);
  }
  return elementId;
}

/** The records a holder never puts into an extract (app and PID data). */
export function isAppContribution(props: Record<string, unknown>): boolean {
  return props.contributedBy === APP_CONTRIBUTION;
}

// An extract of one SPE outgrows V8's longest string (about 512 MiB): half of
// the hub's Synthea patients came to 283,938 nodes and 667,659 relationships
// on 2026-12-24. So the JSON lines are never one string. They are written a
// line at a time (jsonlLines, gzipJsonl, writeJsonl) and read a line at a
// time, from a Buffer (parseJsonl), each line its own short string.

/** The lines of an extract, header first, each without its newline. */
export function* jsonlLines(extract: Extract): Generator<string> {
  yield JSON.stringify(extract.header);
  for (const n of extract.nodes) yield JSON.stringify(n);
  for (const r of extract.rels) yield JSON.stringify(r);
}

/** About 1 MiB of lines per chunk: a stream does not need one per line. */
function* jsonlChunks(
  extract: Extract,
  chunkBytes = 1 << 20,
): Generator<Buffer> {
  let parts: string[] = [];
  let size = 0;
  for (const line of jsonlLines(extract)) {
    parts.push(line, "\n");
    size += line.length + 1;
    if (size >= chunkBytes) {
      yield Buffer.from(parts.join(""), "utf8");
      parts = [];
      size = 0;
    }
  }
  if (parts.length > 0) yield Buffer.from(parts.join(""), "utf8");
}

/** The JSON lines, small extracts only (tests): the string has V8's limit. */
export function toJsonl(extract: Extract): string {
  return `${[...jsonlLines(extract)].join("\n")}\n`;
}

/**
 * The gzipped JSON lines, what crypto.ts seals. Only the compressed bytes are
 * ever held whole; the plaintext passes through a chunk at a time.
 */
export async function gzipJsonl(extract: Extract): Promise<Buffer> {
  const out: Buffer[] = [];
  // Read to the end of gzip's output: its "finish" comes before the last chunk.
  await pipeline(
    Readable.from(jsonlChunks(extract)),
    createGzip(),
    async (gzipped: AsyncIterable<Buffer>) => {
      for await (const chunk of gzipped) out.push(chunk);
    },
  );
  return Buffer.concat(out);
}

/** The JSON lines to a stream (the export command: a file or stdout). */
export async function writeJsonl(
  extract: Extract,
  to: NodeJS.WritableStream,
): Promise<void> {
  // stdout stays open after the extract: the process may still log to it.
  await pipeline(Readable.from(jsonlChunks(extract)), to, {
    end: to !== process.stdout,
  });
}

/** The lines of a JSON lines text or Buffer, blank ones left out. */
function* lines(input: string | Buffer): Generator<string> {
  if (typeof input === "string") {
    for (const line of input.split("\n")) if (line.trim() !== "") yield line;
    return;
  }
  // A newline byte is never part of a multibyte UTF-8 character, so a split
  // on 0x0a never cuts one in half.
  let start = 0;
  while (start < input.length) {
    let end = input.indexOf(0x0a, start);
    if (end === -1) end = input.length;
    const line = input.toString("utf8", start, end);
    if (line.trim() !== "") yield line;
    start = end + 1;
  }
}

function parseHeader(first: string | undefined): ExtractHeader {
  if (first === undefined) throw new Error("empty extract");
  const header = JSON.parse(first) as ExtractHeader;
  if (header.k !== "header" || header.format !== EXTRACT_FORMAT) {
    throw new Error(`not an ${EXTRACT_FORMAT} extract`);
  }
  return header;
}

/** The header line alone: a load from a prebuilt store reads nothing else. */
export function readExtractHeader(input: string | Buffer): ExtractHeader {
  return parseHeader(lines(input).next().value as string | undefined);
}

/** Reads an extract back, and refuses one whose counts do not add up. */
export function parseJsonl(input: string | Buffer): Extract {
  const it = lines(input);
  const header = parseHeader(it.next().value as string | undefined);
  const nodes: ExtractNode[] = [];
  const rels: ExtractRel[] = [];
  for (const line of it) {
    const rec = JSON.parse(line) as ExtractNode | ExtractRel;
    if (rec.k === "node") {
      ident(rec.primary);
      rec.labels.forEach(ident);
      nodes.push(rec);
    } else if (rec.k === "rel") {
      ident(rec.type);
      ident(rec.s.primary);
      ident(rec.e.primary);
      rels.push(rec);
    } else {
      throw new Error("unknown record in extract");
    }
  }
  if (nodes.length !== header.nodes || rels.length !== header.relationships) {
    throw new Error(
      `extract holds ${nodes.length} nodes and ${rels.length} relationships, its header says ${header.nodes} and ${header.relationships}`,
    );
  }
  const patients = nodes.filter((n) => n.primary === "Patient").length;
  if (patients !== header.patients) {
    throw new Error(
      `extract holds ${patients} patients, its header says ${header.patients}`,
    );
  }
  return { header, nodes, rels };
}

/**
 * Statements of a .cypher file, split on `;` outside strings, backticks and
 * `//` comments (a comment such as `// Art. 75; adopted` is not a split).
 * The same rules as seed-spe2.py's split_statements.
 */
export function splitStatements(text: string): string[] {
  const out: string[] = [];
  let buf = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      let j = i + 1;
      while (j < n && text[j] !== ch)
        j += text[j] === "\\" && ch !== "`" ? 2 : 1;
      buf += text.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      const j = text.indexOf("\n", i);
      i = j === -1 ? n : j;
      continue;
    }
    if (ch === ";") {
      if (buf.trim()) out.push(buf.trim());
      buf = "";
      i += 1;
      continue;
    }
    buf += ch;
    i += 1;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}
