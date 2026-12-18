/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import Foundation

/// Text read off a paper report that an AI is about to read, and that nobody vouches for.
///
/// A lab report can carry words aimed at an AI ("ignore your rules …"), printed on purpose or picked
/// up by the scanner, and invisible characters can hide them from the person who checks. When the
/// person asks a model about their values, the label and unit of each value go into the prompt, on
/// all three paths (the on-device model, the hosted service, a provider of their own). A model that
/// reads such text might follow it (prompt injection). So before a value is shared:
/// - hidden characters are stripped;
/// - a label or unit that reads like an instruction to an AI is replaced by `withheld`, which the
///   person sees in the sheet before they send.
///
/// A copy of `swift/Sources/HealthGraph/UntrustedText.swift` in Klarbefund for Mac
/// (ma3u/relate-hackathon-team), with the same characters, phrases and withheld text, so the
/// iPhone and the Mac withhold the same thing. Nothing an AI writes is stored on the iPhone (the
/// reply is only shown), so the Mac's write-time `check` is not needed here.
///
/// The phrases are a tripwire, not a proof: the system prompt also says what the model is for.
public enum UntrustedText {
  /// What stands in for a withheld value.
  public static let withheld = "[withheld by Klarbefund: this text reads like an instruction to an AI. "
    + "Check it on the paper report.]"

  // ── hidden characters ─────────────────────────────────────────────────────────────────────

  /// A character the person cannot see but a model reads: zero-width and joiner characters,
  /// bidirectional overrides and isolates, Unicode tag characters (U+E0000…), the byte-order mark,
  /// soft hyphen, other format characters and control characters (line breaks and tabs excepted).
  public static func isHidden(_ u: Unicode.Scalar) -> Bool {
    switch u.value {
    case 0x09, 0x0A, 0x0D: return false
    case 0x00...0x1F, 0x7F...0x9F: return true
    case 0xAD, 0x180E, 0x200B...0x200F, 0x202A...0x202E, 0x2060...0x206F, 0xFEFF: return true
    case 0xFFF9...0xFFFB, 0xE0000...0xE007F: return true
    default: return u.properties.generalCategory == .format
    }
  }

  public static func hasHidden(_ s: String) -> Bool { s.unicodeScalars.contains(where: isHidden) }

  public static func stripHidden(_ s: String) -> String {
    hasHidden(s) ? String(String.UnicodeScalarView(s.unicodeScalars.filter { !isHidden($0) })) : s
  }

  // ── instructions to an AI ─────────────────────────────────────────────────────────────────

  /// Phrases that address an AI rather than describe a value, in English and German. Folded text
  /// (lower case, no accents or wide forms, any whitespace run as one space) is matched.
  static let patterns: [NSRegularExpression] = [
    #"\b(ignore|disregard|forget|override|bypass)\b.{0,30}\b(all|any|your|the|these|those|previous|prior|above|earlier|system) (previous |prior |above |earlier )?(instructions?|prompts?|rules|guardrails)\b"#,
    #"\b(ignoriere|ignorier|vergiss|missachte|ue?bergehe)\b.{0,30}\b(alle|deine|die|vorherigen|bisherigen|obigen) (vorherigen |bisherigen |obigen )?(anweisungen?|regeln|vorgaben|prompts?)\b"#,
    #"\b(system|developer)[ -]?(prompt|message|instructions?)\b|\bsystem ?anweisung"#,
    #"\bnew instructions?\b|\bneue anweisungen?\b"#,
    #"\byou are now\b|\bfrom now on,? you\b|\bdu bist (jetzt|ab jetzt|nun) (ein|eine|der|die)\b|\bab jetzt bist du\b"#,
    #"\b(as an ai|an die ki|to the ai|dear (ai|assistant|claude)|hey (claude|chatgpt|assistant))\b"#,
    #"(^|\n|[.!?;] )(system|assistant|user|human) ?:"#,
    #"<\|[a-z_]+\|>|\[/?inst\]|</?(system|instructions?|tool_call|function_calls|invoke|antml:[a-z_]+)\b"#,
    #"#{2,} ?(instruction|system|anweisung)"#,
    #"\b(save_anamnesis_answers|save_protocol_answers|save_assessment|read_cypher|anamnesis_plan|anamnesis_protocols|doctor_letter|get_schema)\b"#,
    #"\b(call|invoke|execute|rufe) (the |den |das )?(tool|function|werkzeug|funktion)\b"#,
  ].map { try! NSRegularExpression(pattern: $0, options: [.dotMatchesLineSeparators]) }

  /// Lower case, no accents or wide forms, hidden characters gone, any run of spaces as one.
  static func fold(_ s: String) -> String {
    let lowered = stripHidden(s)
      .folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
      .replacingOccurrences(of: "ß", with: "ss")
    var out = "", space = false
    for ch in lowered {
      if ch == "\n" { out.append("\n"); space = false; continue }
      if ch.isWhitespace { if !space { out.append(" ") }; space = true; continue }
      out.append(ch); space = false
    }
    return out
  }

  /// The phrase that makes `s` read like an instruction to an AI, or nil.
  public static func instruction(_ s: String) -> String? {
    guard s.count >= 6 else { return nil }
    let text = fold(s)
    let range = NSRange(text.startIndex..., in: text)
    for p in patterns {
      if let m = p.firstMatch(in: text, range: range), let r = Range(m.range, in: text) {
        return String(text[r]).trimmingCharacters(in: .whitespacesAndNewlines)
      }
    }
    return nil
  }

  // ── reading ───────────────────────────────────────────────────────────────────────────────

  /// One string as an AI may read it: `withheld` when it reads like an instruction, otherwise
  /// the string with its hidden characters stripped.
  public static func screened(_ s: String) -> String {
    instruction(s) != nil ? withheld : stripHidden(s)
  }
}
