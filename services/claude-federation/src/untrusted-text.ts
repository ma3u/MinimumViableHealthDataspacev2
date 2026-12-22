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
 * Text read off a paper report that a model is about to read, and that nobody
 * vouches for.
 *
 * A lab report can carry words aimed at an AI ("ignore your rules …"), printed
 * on purpose or picked up by the scanner, and invisible characters can hide
 * them from the person who checks. The label and unit of each shared value go
 * into the prompt, and a model that reads such text might follow it (prompt
 * injection). So before a value is sent onward:
 * - hidden characters are stripped;
 * - a label or unit that reads like an instruction to an AI is replaced by
 *   `WITHHELD`.
 *
 * The phone already does this before the person sends
 * (UntrustedText.swift in ma3u/relate-hackathon-team, apps/ios, #1376). It is repeated here
 * because a check that lives only in the client is a check an attacker skips:
 * a hand-built request reaches this service without passing the phone.
 *
 * A port of that Swift file, which is itself a copy of Klarbefund for Mac's
 * (ma3u/relate-hackathon-team#49): the same characters, phrases and withheld
 * text, so the Mac, the iPhone and this service withhold the same thing.
 *
 * The phrases are a tripwire, not a proof: the system prompt also says the
 * values are data and what the model is for.
 */

/** What stands in for a withheld value. */
export const WITHHELD =
  "[withheld by Klarbefund: this text reads like an instruction to an AI. " +
  "Check it on the paper report.]";

// ── hidden characters ───────────────────────────────────────────────────────

/**
 * A character the person cannot see but a model reads: zero-width and joiner
 * characters, bidirectional overrides and isolates, Unicode tag characters
 * (U+E0000…), the byte-order mark, soft hyphen, other format characters and
 * control characters (line breaks and tabs excepted).
 */
export function isHidden(codePoint: number): boolean {
  if (codePoint === 0x09 || codePoint === 0x0a || codePoint === 0x0d) {
    return false;
  }
  if (codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f)) {
    return true;
  }
  if (
    codePoint === 0xad ||
    codePoint === 0x180e ||
    (codePoint >= 0x200b && codePoint <= 0x200f) ||
    (codePoint >= 0x202a && codePoint <= 0x202e) ||
    (codePoint >= 0x2060 && codePoint <= 0x206f) ||
    codePoint === 0xfeff ||
    (codePoint >= 0xfff9 && codePoint <= 0xfffb) ||
    (codePoint >= 0xe0000 && codePoint <= 0xe007f)
  ) {
    return true;
  }
  return FORMAT.test(String.fromCodePoint(codePoint));
}

const FORMAT = /^\p{Cf}$/u;

export function hasHidden(s: string): boolean {
  for (const ch of s) if (isHidden(ch.codePointAt(0)!)) return true;
  return false;
}

export function stripHidden(s: string): string {
  if (!hasHidden(s)) return s;
  let out = "";
  for (const ch of s) if (!isHidden(ch.codePointAt(0)!)) out += ch;
  return out;
}

// ── instructions to an AI ───────────────────────────────────────────────────

/**
 * Phrases that address an AI rather than describe a value, in English and
 * German. Folded text (lower case, no accents or wide forms, any whitespace
 * run as one space) is matched. Kept in the order and wording of the Swift
 * list so a change to one is easy to carry to the other.
 */
const PATTERNS: RegExp[] = [
  String.raw`\b(ignore|disregard|forget|override|bypass)\b.{0,30}\b(all|any|your|the|these|those|previous|prior|above|earlier|system) (previous |prior |above |earlier )?(instructions?|prompts?|rules|guardrails)\b`,
  String.raw`\b(ignoriere|ignorier|vergiss|missachte|ue?bergehe)\b.{0,30}\b(alle|deine|die|vorherigen|bisherigen|obigen) (vorherigen |bisherigen |obigen )?(anweisungen?|regeln|vorgaben|prompts?)\b`,
  String.raw`\b(system|developer)[ -]?(prompt|message|instructions?)\b|\bsystem ?anweisung`,
  String.raw`\bnew instructions?\b|\bneue anweisungen?\b`,
  String.raw`\byou are now\b|\bfrom now on,? you\b|\bdu bist (jetzt|ab jetzt|nun) (ein|eine|der|die)\b|\bab jetzt bist du\b`,
  String.raw`\b(as an ai|an die ki|to the ai|dear (ai|assistant|claude)|hey (claude|chatgpt|assistant))\b`,
  String.raw`(^|\n|[.!?;] )(system|assistant|user|human) ?:`,
  String.raw`<\|[a-z_]+\|>|\[/?inst\]|</?(system|instructions?|tool_call|function_calls|invoke|antml:[a-z_]+)\b`,
  String.raw`#{2,} ?(instruction|system|anweisung)`,
  String.raw`\b(save_anamnesis_answers|save_protocol_answers|save_assessment|read_cypher|anamnesis_plan|anamnesis_protocols|doctor_letter|get_schema)\b`,
  String.raw`\b(call|invoke|execute|rufe) (the |den |das )?(tool|function|werkzeug|funktion)\b`,
  // `s`: `.` crosses line breaks, as NSRegularExpression's dotMatchesLineSeparators.
].map((p) => new RegExp(p, "s"));

/** Lower case, no accents or wide forms, hidden characters gone, any run of spaces as one. */
export function fold(s: string): string {
  // NFKD splits accents off their letters and maps wide forms to plain ones,
  // as Swift's diacritic- and width-insensitive folding does.
  const lowered = stripHidden(s)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ß/g, "ss");
  let out = "";
  let space = false;
  for (const ch of lowered) {
    if (ch === "\n") {
      out += "\n";
      space = false;
    } else if (/\s/u.test(ch)) {
      if (!space) out += " ";
      space = true;
    } else {
      out += ch;
      space = false;
    }
  }
  return out;
}

/** The phrase that makes `s` read like an instruction to an AI, or null. */
export function instruction(s: string): string | null {
  if ([...s].length < 6) return null;
  const text = fold(s);
  for (const p of PATTERNS) {
    const m = p.exec(text);
    if (m) return m[0].trim();
  }
  return null;
}

// ── reading ─────────────────────────────────────────────────────────────────

/**
 * One string as a model may read it: `WITHHELD` when it reads like an
 * instruction, otherwise the string with its hidden characters stripped.
 */
export function screened(s: string): string {
  return instruction(s) !== null ? WITHHELD : stripHidden(s);
}
