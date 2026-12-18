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

/// Line parser for German lab reports, the Swift side of
/// `services/epa-ingest/src/parse-lab.ts`.
///
/// Works on recognised text, whether it came from a PDF's text layer or from
/// Vision OCR. The parser never learns which, so it cannot be tempted to treat a
/// recognised digit as more certain than it is; provenance is attached by the
/// caller.
///
/// The shape it recognises is the one every German lab sheet prints:
///
///     Analyt            Wert   Einheit   Referenzbereich
///     LDL-Cholesterin    141   mg/dl     < 116
///     Kreatinin         0,92   mg/dl     0,70 - 1,20
///     Ferritin           <10   µg/l      30 - 400
public enum LabLineParser {

  /// Parses a German-formatted number.
  ///
  /// German convention rules, because the input is a German lab sheet: `,` is
  /// the decimal separator and `.` groups thousands, so `1.240` pg/mL
  /// NT-proBNP is **1240**, not 1.24, which is the difference between a normal
  /// result and a cardiology referral. The one concession to English-formatted
  /// reports is that a lone `.` before one or two digits (`0.92`) is a decimal
  /// point, since no German grouping produces that.
  public static func parseNumber(_ raw: String) -> Double? {
    let t = raw.trimmingCharacters(in: .whitespaces)
    guard !t.isEmpty, t.first?.isNumber == true else { return nil }
    guard t.allSatisfy({ $0.isNumber || $0 == "." || $0 == "," }) else { return nil }

    let hasComma = t.contains(",")
    let hasDot = t.contains(".")
    var normalised = t

    if hasComma && hasDot {
      // Rightmost separator is the decimal one; the other groups.
      let lastComma = t.lastIndex(of: ",")!
      let lastDot = t.lastIndex(of: ".")!
      normalised =
        lastComma > lastDot
        ? t.replacingOccurrences(of: ".", with: "").replacingOccurrences(of: ",", with: ".")
        : t.replacingOccurrences(of: ",", with: "")
    } else if hasComma {
      normalised = t.replacingOccurrences(of: ",", with: ".")
    } else if hasDot {
      let lastDot = t.lastIndex(of: ".")!
      let beforeDot = t[..<lastDot]
      let afterDot = t[t.index(after: lastDot)...]
      // `.` + exactly three digits is thousands grouping; anything else is a
      // decimal point. Except after a lone zero: no grouping produces `0.300`,
      // and a real sheet prints Lp(a) that way, where reading it as 300 g/L
      // instead of 0.3 is a thousandfold error on a value that decides a
      // cardiovascular referral (#186).
      normalised =
        (afterDot.count == 3 && beforeDot != "0")
        ? t.replacingOccurrences(of: ".", with: "") : t
    }

    return Double(normalised)
  }

  public struct ReferenceRange: Sendable, Equatable {
    public let low: Double?
    public let high: Double?
    public init(low: Double? = nil, high: Double? = nil) {
      self.low = low
      self.high = high
    }
  }

  /// A laboratory's legend marker after the range, `*W` (sent to another
  /// laboratory) or `*N` (not accredited): a note about the test, not part of
  /// the range.
  static func withoutLegendMarker(_ raw: String) -> String {
    raw.replacingOccurrences(of: #"\s*\*[A-Z]\s*$"#, with: "", options: .regularExpression)
  }

  /// Reads the reference-range column.
  ///
  /// Handles the four forms German labs actually print: an interval
  /// (`0,70 - 1,20`, hyphen, en dash or `bis`), an upper bound (`< 200`,
  /// `bis 200`), a lower bound (`> 40`), and nothing at all.
  public static func parseReferenceRange(_ raw: String) -> ReferenceRange {
    var t = withoutLegendMarker(raw)
      // "of total fatty acids", before an omega-3 index's bound: `ges. FS>8.0`.
      .replacingOccurrences(
        of: #"^\s*ges\.?\s*FS\s*"#, with: "", options: [.regularExpression, .caseInsensitive])
      .replacingOccurrences(
        of: "referenz(bereich)?\\s*:?", with: "", options: [.regularExpression, .caseInsensitive]
      )
      .replacingOccurrences(of: "≤", with: "<")
      .replacingOccurrences(of: "≥", with: ">")
    t = t.filter { !"()[]".contains($0) }.trimmingCharacters(in: .whitespaces)
    // A recogniser reads a column separator as punctuation often enough that
    // `: 33-36` is common. The range is what follows it.
    t = t.replacingOccurrences(of: #"^[:;,|]+\s*"#, with: "", options: .regularExpression)
    guard !t.isEmpty else { return ReferenceRange() }

    if let m = firstMatch(#"^(\d[\d.,]*)\s*(?:-|–|—|bis)\s*(\d[\d.,]*)"#, in: t, caseInsensitive: true) {
      return ReferenceRange(low: parseNumber(m[1]), high: parseNumber(m[2]))
    }
    if let m = firstMatch(#"^(?:<=?|bis|kleiner)\s*(\d[\d.,]*)"#, in: t, caseInsensitive: true) {
      return ReferenceRange(high: parseNumber(m[1]))
    }
    if let m = firstMatch(#"^(?:>=?|groesser|größer)\s*(\d[\d.,]*)"#, in: t, caseInsensitive: true) {
      return ReferenceRange(low: parseNumber(m[1]))
    }
    return ReferenceRange()
  }

  /// True when the limits `parseReferenceRange` reads out of a printed
  /// range can be shown as that range's limits.
  ///
  /// The parser reads the beginning of the text and leaves the rest, which is
  /// right for `3,5 - 5,1 mmol/l` and wrong for what a recogniser makes of a
  /// small cell. Measured on the synthetic sample reports drawn as scans
  /// (2026-12-09): `74 - 99` came back as `74-9ął`, `3,5 - 5,1` as
  /// `3,5 - 5,ł`, `35 - 50` as `35 - 5ął`, and seven rows showed a high limit
  /// that was a digit short, Albumin 35 to 5. A range whose last number is cut
  /// short cannot be told from one that is not, so the limits of a printed
  /// range are kept only when:
  ///
  /// - nothing but a unit the dictionary knows, or a footnote star, is glued
  ///   to the last number read (`9ął` is not a unit);
  /// - no second range or bound follows (`< 75 <15`, `2.20 - 2.60 C.20 - 6.00`:
  ///   two readings of a cell, or the next row's range read into this one);
  /// - the low limit is not above the high one;
  /// - no number ends in a separator or mixes comma and point (`5,1.` is
  ///   parsed as 51).
  ///
  /// Otherwise the row keeps its value and its code, and the range is shown as
  /// it was read (`referenceText`), for the person holding the paper to read.
  /// Nothing is guessed.
  public static func limitsAreLegible(_ raw: String) -> Bool {
    let range = parseReferenceRange(raw)
    guard range.low != nil || range.high != nil else { return true }
    if let low = range.low, let high = range.high, low > high { return false }
    var t = withoutLegendMarker(raw)
      .replacingOccurrences(of: "≤", with: "<")
      .replacingOccurrences(of: "≥", with: ">")
    t = t.filter { !"()[]".contains($0) }
    // Where the last number the parser read ends.
    let read =
      #"(?:\d[\d.,]*\s*(?:-|–|—|bis)\s*|(?:<=?|>=?|bis|kleiner|groesser|größer)\s*)(\d[\d.,]*)"#
    guard let regex = try? NSRegularExpression(pattern: read, options: [.caseInsensitive]),
      let match = regex.firstMatch(in: t, range: NSRange(t.startIndex..., in: t)),
      let end = Range(match.range(at: 1), in: t)?.upperBound
    else { return true }
    // A number the recogniser cut or ran on: `5,` or `5,1.` (read as 51).
    let numbers = (0..<match.numberOfRanges).compactMap { Range(match.range(at: $0), in: t) }
      .flatMap { t[$0].matches(of: /\d[\d.,]*/).map { String($0.output) } }
    for number in numbers {
      if number.last == "," || number.last == "." { return false }
      if number.contains(",") && number.contains(".") { return false }
    }
    let rest = t[end...]
    // What is glued to the number, up to the next space.
    let glued = String(rest.prefix { !$0.isWhitespace }).trimmingCharacters(in: CharacterSet(charactersIn: "*"))
    if !glued.isEmpty, Analytes.normaliseUnit(glued) == nil { return false }
    let after = String(rest.dropFirst(rest.prefix { !$0.isWhitespace }.count))
    let another = #"(?:[<>]=?\s*\d)|(?:\d[\d.,]*\s*(?:-|–|—|bis)\s*\d)"#
    return firstMatch(another, in: after, caseInsensitive: true) == nil
  }

  /// The row with no limits where its printed range does not carry them
  /// (`limitsAreLegible`). The printed text stays.
  static func withLegibleLimits(_ raw: RawLabValue) -> RawLabValue {
    guard raw.referenceLow != nil || raw.referenceHigh != nil, let printed = raw.referenceText,
      !limitsAreLegible(printed)
    else { return raw }
    return RawLabValue(
      label: raw.label, value: raw.value, unitRaw: raw.unitRaw, comparator: raw.comparator,
      referenceText: raw.referenceText, line: raw.line, lineNumber: raw.lineNumber,
      region: raw.region)
  }

  /// The reference column as printed, or nil when there is none.
  ///
  /// Mirrors `printedReference` in `services/epa-ingest/src/parse-lab.ts`.
  /// Whitespace and the stray separator a recogniser reads at a column edge
  /// (`: 33-36`) are trimmed; nothing else is touched, so a unit printed in
  /// the range column (`< 116 mg/dl`) stays. A remainder that is a whole
  /// `label value unit` row is a second analyte merged onto the line by a
  /// two-column layout, not a range, and is not kept as one. The label needs
  /// four letters to count, so a qualifier like `Erw. < 5,0 mg/l` is a range.
  public static func printedReference(_ raw: String) -> String? {
    let t = withoutLegendMarker(raw).trimmingCharacters(in: .whitespaces)
      .replacingOccurrences(of: #"^[:;,|]+\s*"#, with: "", options: .regularExpression)
      .trimmingCharacters(in: .whitespaces)
    guard !t.isEmpty else { return nil }
    if let m = lineRegex.firstMatch(in: t, range: NSRange(t.startIndex..., in: t)),
      let labelRange = Range(m.range(withName: "label"), in: t),
      let unitRange = Range(m.range(withName: "unit"), in: t),
      t[labelRange].filter(\.isLetter).count >= 4,
      Analytes.normaliseUnit(String(t[unitRange])) != nil
    {
      return nil
    }
    return t
  }

  /// `Analyt  [<]Wert [flag]  Einheit  [Referenz]`.
  ///
  /// The mandatory whitespace between label and value is what keeps `HbA1c` and
  /// `Vitamin B12` from being split at their own digits.
  ///
  /// Three concessions to a real Berlin sheet (#186), each of which had cost a
  /// row: a label may hold any letter and a `%` (`Kreatinin (Jaffé)`,
  /// `Neutrophile %`), a `%` or `‰` may sit glued to the value (`53,7%`), and
  /// a lone `-` after the value is a "below range" flag, not a range.
  private static let linePattern =
    // A label may open with a number and a hyphen, `25-OH-Vitamin D`; a bare
    // number never starts one, or a value would be read as a name.
    // A colon only between digits, the chain notation of a fatty acid,
    // `Eicosapentaensäure (EPA) 20:5 w3`: anywhere else it is a separator.
    // A footnote star and a practice code's underscore may sit in it too:
    // `Kupfer i.S.*`, `mangan_S Mangan im Serum*`.
    #"^\s*(?<label>(?:\d{1,3}-)?[\p{L}(](?:[\p{L}0-9()/.,'+%‰\[\]\-\s*_]|(?<=\d):(?=\d))*?)"#
    + #"\s+(?<cmp>[<>]=?|≤|≥)?\s*(?<value>\d[\d.,]*)"#
    + #"\s*(?<flag>[*+!↑↓HL;:\-]{0,2})"#
    // A unit glued to its value is either a percent sign or a per-something
    // unit: `53,7%`, `5,0/pl`. Deliberately not "any text", because an
    // unrestricted alternative matches `25-OH` in `25-OH Vitamin D` and the
    // grammar then never backtracks to the longer label that was the answer.
    + #"(?:\s+(?<unit>[^\s]+)|(?<glued>[%‰]|/[^\s]+))"#
    + #"\s*(?<rest>.*)$"#

  /// A value cell's trailing flag: `+`, `*`, `H`, `L`, or the `-` a lab prints
  /// for "below range". Stripped, never interpreted: the printed reference
  /// range is the reviewer's evidence, not the lab's arrow.
  static let trailingFlag = #"\s*[*+!↑↓HL;:\-]{1,2}$"#

  /// Splits a cell whose unit is glued to its number: `53,7%`, `5,0/pl`.
  ///
  /// The unit half must be a unit the dictionary knows, so a decimal comma or
  /// a stray character cannot be mistaken for one.
  static func splitGluedUnit(_ cell: String) -> (value: String, unit: String?) {
    let text = cell.trimmingCharacters(in: .whitespaces)
    guard let split = text.firstIndex(where: { !($0.isNumber || $0 == "." || $0 == ",") }),
      split != text.startIndex
    else { return (text, nil) }
    let unit = String(text[split...])
    guard Analytes.normaliseUnit(unit) != nil else { return (text, nil) }
    return (String(text[..<split]).trimmingCharacters(in: .whitespaces), unit)
  }

  /// True when the whole text is one reference range and nothing else.
  static func isExactlyReferenceRange(_ text: String) -> Bool {
    let range = parseReferenceRange(text)
    guard range.low != nil || range.high != nil else { return false }
    let bound = "(?:<=?|>=?|≤|≥|bis|kleiner|groesser|größer)\\s*\\d[\\d.,]*"
    let interval = "\\d[\\d.,]*\\s*(?:-|–|—|bis)\\s*\\d[\\d.,]*"
    let whole = "^\\s*\\(?\\s*(?:" + bound + "|" + interval + ")\\s*\\)?\\s*$"
    return firstMatch(whole, in: text, caseInsensitive: true) != nil
  }

  /// Finds a unit printed inside the label, `HbA1c mmol/mol Hb`, when the sheet
  /// gave the unit column nothing. The last token that is a unit wins; what
  /// follows it (`Hb`) is dropped, what precedes it is the label.
  static func unitFromLabel(_ label: String) -> (label: String, unit: String)? {
    let tokens = label.split(whereSeparator: { $0.isWhitespace }).map(String.init)
    if let index = tokens.lastIndex(where: { Analytes.normaliseUnit($0) != nil }), index > 0 {
      return (tokens[..<index].joined(separator: " "), tokens[index])
    }
    // In square brackets after the name, `MCV [fl]`: the same unit, with
    // the brackets a practice system prints around it.
    if let bracket = SheetLayout.trailingBracket(label), bracket.square,
      SheetLayout.isUnitNotSpecimen(bracket.inside)
    {
      return (bracket.label, bracket.inside)
    }
    return nil
  }

  private static let lineRegex = try! NSRegularExpression(pattern: linePattern)

  private static func firstMatch(
    _ pattern: String, in text: String, caseInsensitive: Bool = false
  ) -> [String]? {
    let options: NSRegularExpression.Options = caseInsensitive ? [.caseInsensitive] : []
    guard let re = try? NSRegularExpression(pattern: pattern, options: options),
      let m = re.firstMatch(in: text, range: NSRange(text.startIndex..., in: text))
    else { return nil }
    return (0..<m.numberOfRanges).map { i in
      guard let r = Range(m.range(at: i), in: text) else { return "" }
      return String(text[r])
    }
  }

  /// `Analyt [P]  Einheit  Referenzbereich  Wert`, the order a Berlin study
  /// centre and a university institute both print.
  ///
  /// The line grammar cannot read this. Asked for `Natrium [P] mmol/l 136 -
  /// 145 141` it takes 136, the lower bound, as the result, so it was made to
  /// refuse the shape outright rather than publish a wrong number. That was
  /// right, and it cost two whole chemistry panels: on a photograph where the
  /// table recogniser finds no table, every row of such a sheet was reported
  /// as unread.
  ///
  /// What makes it readable without guessing is the discriminator between the
  /// two layouts: **in the ordinary one the token after the label is a number,
  /// and here it is a unit.** So this runs only after the ordinary grammar has
  /// failed on the line, and only when a unit follows the label directly, a
  /// reference range follows the unit, and a value follows the range. Anything
  /// less is refused, because a single number after a unit could be either.
  static func parseUnitFirst(_ line: String) -> RawLabValue? {
    let tokens = line.split(whereSeparator: { $0.isWhitespace }).map(String.init)
    guard tokens.count >= 3 else { return nil }
    guard
      let unitIndex = tokens.indices.first(where: { index in
        index > 0 && Analytes.normaliseUnit(tokens[index]) != nil
      })
    else { return nil }

    let label = tokens[..<unitIndex].joined(separator: " ")
    guard let first = label.first, first.isLetter || first == "(" else { return nil }

    let tail = tokens[(unitIndex + 1)...].joined(separator: " ")
    let bound = #"(?:<=?|>=?|≤|≥)\s*\d[\d.,]*"#
    let interval = #"\d[\d.,]*\s*(?:-|–|—|bis)\s*\d[\d.,]*"#
    guard
      var reference = firstMatch(
        "^\\s*(" + bound + "|" + interval + ")\\s+(.*)$", in: tail, caseInsensitive: true)
    else { return nil }
    // A practice system prints its result-text column before the range:
    // `Folsäure  ng/ml  >27.10  1.8 - 9.0`. A bound followed by exactly an
    // interval is a result and its range, never the other way round, since
    // a value cannot be an interval. Two bounds stay refused: either could
    // be the result.
    if let swapped = firstMatch(
      "^\\s*(" + bound + ")\\.?\\s+(" + interval + ")\\s*$", in: tail, caseInsensitive: true)
    {
      reference = [swapped[0], swapped[2], swapped[1]]
    }
    // The range read twice, `<3.34  < 3.34  4.51 +  173 mg/dL` (measured,
    // values invented): the second copy is the range again, and the result
    // follows it. Skipped only when a number does follow, so a result that
    // really is the bound, alone on the line, is still read.
    if let again = firstMatch("^\\s*(" + bound + ")\\s+(\\d.*)$", in: reference[2]),
      again[1].filter({ !$0.isWhitespace }) == reference[1].filter({ !$0.isWhitespace })
    {
      reference[2] = again[2]
    }
    // The value must not open a range. Measured on a real sheet: without
    // this the `1.8` that opens `1.8 - 9.0` was read as the result. What
    // follows a value otherwise stays allowed, a flag or the same result in
    // another unit (`4.51  +  173 mg/dL`).
    guard
      let measured = firstMatch(
        #"^\s*([<>]=?|≤|≥)?\s*(\d[\d.,]*?)\.?(?![\d.,])(?!\s*[-–]\s*\d)"#, in: reference[2]),
      let value = parseNumber(measured[2])
    else { return nil }
    // A bound, then a bound, is read as range then result, the order of the
    // sheets this path was written for (`pg/ml  <125  <35`). A first bound
    // ending in a full stop is a practice system's result text instead
    // (`pmol/l  > 131.  >50`, the shape measured), and which is the result is then not
    // on the line, so neither is taken.
    if !measured[1].isEmpty,
      reference[1].trimmingCharacters(in: .whitespaces).hasSuffix(".")
    {
      return nil
    }

    let range = parseReferenceRange(reference[1])
    let comparator = measured[1].replacingOccurrences(of: "≤", with: "<=")
      .replacingOccurrences(of: "≥", with: ">=")
    return RawLabValue(
      label: label, value: value, unitRaw: tokens[unitIndex],
      comparator: Comparator(rawValue: comparator),
      referenceLow: range.low, referenceHigh: range.high,
      referenceText: printedReference(reference[1]),
      line: line.trimmingCharacters(in: .whitespaces), lineNumber: 0, region: nil)
  }

  public struct ParseResult: Sendable, Equatable {
    public let values: [RawLabValue]
    /// Lines carrying a number and a unit that the parser could not read.
    /// Surfaced so a human can check them, a silently dropped line is
    /// indistinguishable from a line that was never there.
    public let suspiciousLines: [String]
  }

  /// Puts a unit the laboratory wrapped back together.
  ///
  /// Measured on a laboratory's own PDF: `GFR (CKD-EPI-Formel) (SE) 84 ml/`,
  /// then the reference `>60` on a line of its own, then `m/1.73m²`. A line
  /// whose last token ends in `/` and is no unit takes the first of the next
  /// two lines that completes it as one, and a line in between that is
  /// exactly a reference range comes along as the range. Nothing else is
  /// joined, so an ordinary sheet passes through untouched.
  static func joiningWrappedUnits(
    _ lines: [(line: String, lineNumber: Int, region: SourceRegion?)]
  ) -> [(line: String, lineNumber: Int, region: SourceRegion?)] {
    var out: [(line: String, lineNumber: Int, region: SourceRegion?)] = []
    var index = 0
    while index < lines.count {
      let entry = lines[index]
      var trimmed = entry.line.trimmingCharacters(in: .whitespaces)
      var tokens = trimmed.split(separator: " ").map(String.init)
      // The range may already sit after the broken unit, `84 ml/ >60`, when
      // the lines were rebuilt from the page's geometry.
      var range = ""
      if tokens.count > 2, isExactlyReferenceRange(tokens[tokens.count - 1]),
        tokens[tokens.count - 2].hasSuffix("/")
      {
        range = tokens.removeLast()
        trimmed = tokens.joined(separator: " ")
      }
      let last = tokens.last ?? ""
      var joined = false
      if last.hasSuffix("/"), last.count > 1, Analytes.normaliseUnit(last) == nil {
        for ahead in 1...2 where index + ahead < lines.count {
          let tail = lines[index + ahead].line.trimmingCharacters(in: .whitespaces)
          guard !tail.contains(" "), Analytes.normaliseUnit(last + tail) != nil else { continue }
          var between = ahead == 2 ? lines[index + 1].line.trimmingCharacters(in: .whitespaces) : ""
          guard between.isEmpty || isExactlyReferenceRange(between) else { break }
          if between.isEmpty { between = range }
          let line = (trimmed + tail + (between.isEmpty ? "" : " " + between))
          out.append((line, entry.lineNumber, entry.region))
          index += ahead + 1
          joined = true
          break
        }
      }
      // A unit printed under its value as a line of its own: `geschätzte
      // GFR (CKD-EPI)  72`, then `Einheit: ml / min / (1,73 m^2)` (measured
      // on a laboratory's sheet, value invented). Joined only when the line
      // above ends in a number and the line below is a unit and nothing else.
      if !joined, index + 1 < lines.count,
        let number = tokens.last, parseNumber(number) != nil,
        let unit = unitLine(lines[index + 1].line)
      {
        out.append((trimmed + " " + unit, entry.lineNumber, entry.region))
        index += 2
        joined = true
      }
      if !joined {
        out.append(entry)
        index += 1
      }
    }
    return out
  }

  /// Puts a cumulative report's rows back together when the recogniser read
  /// each name half a line away from its numbers.
  ///
  /// Measured on a university laboratory's cumulative report (values
  /// invented here):
  ///
  ///     Natrium [P)
  ///     Kalium [P]  mmol/  136 - 145  140
  ///     mmol/l  3.4-4.5  4.1
  ///     Gamma-GT [P]  ukatal/l
  ///     LDH [P)  < 1.22  0.38
  ///     ukatal/l  2-4.1  3.20
  ///
  /// The sodium's unit, range and value are on the potassium's line, and the
  /// GGT's range and value on the LDH's. Read in order, every unit, range
  /// and value belongs to the oldest name still waiting for its value. A
  /// block that starts with a name the dictionary knows and no value is
  /// rebuilt that way, and kept only when it comes out whole: every name
  /// with one value, no number left over. A sheet whose rows are aligned
  /// cannot come out whole this way, because its last name would still be
  /// waiting, so it passes through untouched.
  static func reassemblingShiftedRows(
    _ lines: [(line: String, lineNumber: Int, region: SourceRegion?)]
  ) -> [(line: String, lineNumber: Int, region: SourceRegion?)] {
    struct Record {
      let label: String
      let lineNumber: Int
      let region: SourceRegion?
      var unit: String?
      var range: String?
      var value: String?
    }
    let marker = #"[\[(]\s*[A-Za-zÄÖÜäöü]{1,4}\s*[\])]"#
    let token =
      #"(\d+(?:[.,]\d+)?\s*[-–]\s*\d+(?:[.,]\d+)?)|([<>]=?\s*\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?[+*]?)|([A-Za-zµμ%][A-Za-zµμ%/\d.^]*)"#

    /// A line's name (through its matrix marker) and the text after it.
    func split(_ line: String) -> (label: String?, data: String) {
      let trimmed = line.trimmingCharacters(in: .whitespaces)
      guard let first = trimmed.first, first.isLetter,
        // Through the last marker: `ALAT (GPT) [P)` names a method first.
        let m = trimmed.range(of: "^.*" + marker, options: .regularExpression)
      else { return (nil, trimmed) }
      return (String(trimmed[m]), String(trimmed[m.upperBound...]))
    }
    /// The data tokens of a text, or nil when it holds anything else.
    func tokens(_ text: String) -> [(kind: Int, text: String)]? {
      guard let re = try? NSRegularExpression(pattern: token) else { return nil }
      var out: [(Int, String)] = []
      var covered = 0
      let ns = text as NSString
      for m in re.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
        guard ns.substring(with: NSRange(location: covered, length: m.range.location - covered))
          .trimmingCharacters(in: .whitespaces).isEmpty
        else { return nil }
        for group in 1...4 where m.range(at: group).location != NSNotFound {
          let piece = ns.substring(with: m.range(at: group))
          // A word that is no unit is not data.
          if group == 4, Analytes.normaliseUnit(piece) == nil,
            Analytes.normaliseUnit(piece + "l") == nil
          {
            return nil
          }
          out.append((group, piece))
        }
        covered = m.range.location + m.range.length
      }
      guard ns.substring(from: covered).trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
      return out
    }
    func known(_ label: String) -> Bool {
      analyseLabel(label, recognising: true).candidates.contains {
        Analytes.knowsLabel($0) || Analytes.knowsLabel("\($0) im Urin")
      }
    }

    var out: [(line: String, lineNumber: Int, region: SourceRegion?)] = []
    var index = 0
    while index < lines.count {
      // A name still waiting for its value at the end of its own line: no
      // number that could be one (`Ferritin [P]  ug/l  22 - 322`, then the
      // value alone below it).
      let start = split(lines[index].line)
      guard let label = start.label, let data = tokens(start.data), known(label),
        !data.contains(where: { $0.kind == 3 }), data.filter({ $0.kind == 2 }).count <= 1,
        !(data.contains { $0.kind == 1 } && data.contains { $0.kind == 2 })
      else {
        out.append(lines[index])
        index += 1
        continue
      }
      // A name waiting for its value: read on while every line is names and
      // data, handing each piece to the oldest name still waiting.
      var queue: [Record] = []
      var done: [Record] = []
      var cursor = index
      var whole = false
      while cursor < lines.count {
        let piece = split(lines[cursor].line)
        guard let data = tokens(piece.data) else { break }
        if let name = piece.label {
          queue.append(
            Record(
              label: name, lineNumber: lines[cursor].lineNumber, region: lines[cursor].region))
        } else if data.isEmpty || queue.isEmpty {
          break
        }
        var orphan = false
        for item in data {
          guard !queue.isEmpty else {
            orphan = true
            break
          }
          switch item.kind {
          case 4 where queue[0].unit == nil && queue[0].range == nil: queue[0].unit = item.text
          case 1 where queue[0].range == nil: queue[0].range = item.text
          case 2 where queue[0].range == nil: queue[0].range = item.text
          case 2, 3: queue[0].value = item.text
          default: orphan = true
          }
          if orphan { break }
          if queue[0].value != nil { done.append(queue.removeFirst()) }
        }
        if orphan { break }
        cursor += 1
        if queue.isEmpty {
          whole = true
          break
        }
      }
      // Whole, and actually shifted: some name took numbers from another
      // line. A single name with its numbers on the next line is the same
      // layout, a row the recogniser wrapped.
      guard whole, cursor - index > done.count else {
        out.append(lines[index])
        index += 1
        continue
      }
      for record in done {
        var unit = record.unit ?? ""
        if Analytes.normaliseUnit(unit) == nil, Analytes.normaliseUnit(unit + "l") != nil {
          unit += "l"
        }
        let line = [record.label, unit, record.range ?? "", record.value ?? ""]
          .filter { !$0.isEmpty }.joined(separator: "  ")
        out.append((line, record.lineNumber, record.region))
      }
      index = cursor
    }
    return out
  }

  /// The unit of an `Einheit: ...` line, written compactly, or nil when the
  /// line names no unit the dictionary knows. The longest run of words after
  /// the colon that is a unit wins, so a note after it (`Berechnung nach
  /// Formel von 2009`) is left out.
  static func unitLine(_ line: String) -> String? {
    guard
      let range = line.range(
        of: #"^\s*Einheit\s*:\s*"#, options: [.regularExpression, .caseInsensitive])
    else { return nil }
    let words = line[range.upperBound...].split(separator: " ")
    for count in stride(from: words.count, through: 1, by: -1) {
      let unit = words.prefix(count).joined().filter { !"()^".contains($0) }
      if Analytes.normaliseUnit(unit) != nil { return unit }
    }
    return nil
  }

  /// A line of a laboratory's explanatory note, which starts like a value
  /// and goes on in words: `<130 mg/dl bzw. <3.38 mmol/l. Non-HDL-Cholesterin`,
  /// `1.0-3.0 µg/ml mittleres Risiko`. Not a result anyone could have read.
  /// A bare value and range, `0.52 µkat/l <0.75`, has no word and stays.
  static func isFootnote(_ line: String) -> Bool {
    guard
      let m = firstMatch(
        #"^\s*[<>≤≥]?\s*\d[\d.,]*(?:\s*[-–]\s*\d[\d.,]*)?\s+(\S+)\s+(.*)$"#, in: line),
      Analytes.normaliseUnit(m[1].trimmingCharacters(in: CharacterSet(charactersIn: ".,;"))) != nil
    else { return false }
    return m[2].range(of: #"\p{L}{4,}"#, options: .regularExpression) != nil
  }

  private static func looksLikeMeasurement(_ line: String) -> Bool {
    guard line.contains(where: { $0.isNumber }) else { return false }
    if line.split(whereSeparator: { $0.isWhitespace })
      .contains(where: { Analytes.normaliseUnit(String($0)) != nil })
    {
      return true
    }
    // A line whose unit the recogniser mangled still has to reach the reviewer
    // when we can see which analyte it is. Measured on a real sheet (#186):
    // `Hämatokrit (l/l)` came back as `Hämatokrit (I/I)  0.435 M`, with no
    // token that parses as a unit, and the row was dropped in silence. A
    // person holding the paper is the only one who can resolve that, and only
    // if they are told.
    //
    // Deliberately narrow: the text before the first digit must name an
    // analyte the dictionary knows. A page header or an order number does not,
    // so the unread list stays a list worth reading.
    return namesAKnownAnalyte(line)
  }

  /// True when the text before the first digit names an analyte we know.
  static func namesAKnownAnalyte(_ line: String) -> Bool {
    guard let firstDigit = line.firstIndex(where: { $0.isNumber }) else { return false }
    let head = String(line[..<firstDigit]).trimmingCharacters(in: .whitespaces)
    guard head.count >= 2 else { return false }
    return analyseLabel(head, recognising: true).candidates.contains { Analytes.knowsLabel($0) }
  }

  public static func parse(_ text: String) -> ParseResult {
    let lines = text.components(separatedBy: .newlines)
      .enumerated()
      .map {
        (line: withoutPrivateGlyphs($0.element), lineNumber: $0.offset + 1,
          region: SourceRegion?.none)
      }
    return parse(lines: lines)
  }

  /// Removes characters from Unicode's private use area.
  ///
  /// An embedded font uses those code points for its own icons, and a PDF's
  /// text layer hands them over as if they were text. A home aminogram ends
  /// every value line with `U+E607`, the little gauge beside it, and that one
  /// invisible character was enough to stop the line parsing as a number and
  /// to put eight readings that had been extracted perfectly well into the
  /// list of lines the app could not read.
  ///
  /// They are never content: no alphabet, no unit and no number lives there.
  public static func withoutPrivateGlyphs(_ text: String) -> String {
    guard text.unicodeScalars.contains(where: isPrivateUse) else { return text }
    return String(String.UnicodeScalarView(text.unicodeScalars.filter { !isPrivateUse($0) }))
      .trimmingCharacters(in: .whitespaces)
  }

  private static func isPrivateUse(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.value {
    case 0xE000...0xF8FF, 0xF0000...0xFFFFD, 0x100000...0x10FFFD: return true
    default: return false
    }
  }

  /// Parses rows a table recogniser already separated, keeping their geometry.
  ///
  /// The row is rendered to the same `label  value  unit  rest` shape the
  /// text-only path produces and run through the same grammar, so the German
  /// number rule, the comparators and the reference-range forms stay in one
  /// tested place rather than being reimplemented per column. What the table
  /// pass adds is trustworthy row boundaries and a rectangle per row.
  public static func parse(rows: [DocumentReconciler.Row]) -> ParseResult {
    // Read by column role when the table reveals one. A real sheet from a Berlin
    // study centre orders its columns Analyt, Einheit, Referenzbereich, Wert,
    // against which the positional grammar below fails every row. See
    // `TableRoles` for why this is decided per table rather than per line.
    if let layout = TableRoles.infer(rows: rows.map { $0.cells.map(\.text) }) {
      return parse(rows: rows, layout: layout)
    }
    return parse(
      lines: rows.enumerated().map {
        (line: $0.element.line, lineNumber: $0.offset + 1, region: $0.element.region)
      })
  }

  private static func parse(
    rows: [DocumentReconciler.Row], layout: TableRoles.Layout
  ) -> ParseResult {
    var values: [RawLabValue] = []
    var suspicious: [String] = []

    for (index, row) in rows.enumerated() {
      let cells = row.cells.map { $0.text.trimmingCharacters(in: .whitespaces) }
      func cell(_ column: Int?) -> String {
        guard let column, column < cells.count else { return "" }
        return cells[column]
      }

      var label = cell(layout.label)
      var unitRaw = cell(layout.unit)
      let valueCell = cell(layout.value)

      // The header row, and any section heading, land here and are simply not
      // measurements. They are not suspicious either: a row with no number in
      // its value column never claimed to be one.
      guard !label.isEmpty, !valueCell.isEmpty else { continue }

      let comparatorText = valueCell
        .replacingOccurrences(of: "≤", with: "<=")
        .replacingOccurrences(of: "≥", with: ">=")
      let comparator = firstMatch(#"^(<=|>=|<|>)"#, in: comparatorText).map { $0[1] }
      let (bareValue, gluedUnit) = splitGluedUnit(
        comparatorText
          .replacingOccurrences(of: #"^(<=|>=|<|>)\s*"#, with: "", options: .regularExpression)
          .replacingOccurrences(of: trailingFlag, with: "", options: .regularExpression))
      let numberText = bareValue
        .replacingOccurrences(of: trailingFlag, with: "", options: .regularExpression)
        .trimmingCharacters(in: .whitespaces)
      if unitRaw.isEmpty, let glued = gluedUnit { unitRaw = glued }
      if unitRaw.isEmpty, let embedded = unitFromLabel(label) {
        label = embedded.label
        unitRaw = embedded.unit
      }

      guard let value = parseNumber(numberText) else {
        if looksLikeMeasurement(row.line) { suspicious.append(row.line) }
        continue
      }

      // The unit column was chosen by quorum across the whole table, so a
      // non-empty cell in it is a unit even when the map has no UCUM code for
      // it. Such a row goes through as a raw value and `code` reports it as
      // `unknown-unit`, where a reviewer can see it. It used to be dropped
      // here, and because `looksLikeMeasurement` also relies on the map, a
      // row printed in `fl`, `pg` or `/pl` was not even reported as unread:
      // most of a blood count vanished without a trace (#186).
      //
      // An **empty** unit cell is the other half of the same duty. A row with
      // a label and a number, whose unit the recogniser did not read, is a
      // measurement we failed to transcribe, not an absence. Reported as
      // unread, never guessed: the unit selects the LOINC code, so inventing
      // one to make the row code is how HbA1c gets the wrong code. Measured on
      // iOS 26.5, where both Vision passes lost the lone `%` of an HbA1c row
      // and the whole row disappeared from the review screen (#186).
      guard !unitRaw.isEmpty else {
        if looksLikeMeasurement(row.line) || parseNumber(numberText) != nil {
          suspicious.append(row.line)
        }
        continue
      }

      let referenceCell = cell(layout.reference)
      let reference = parseReferenceRange(referenceCell)
      values.append(
        RawLabValue(
          label: label,
          value: value,
          unitRaw: unitRaw,
          comparator: comparator.flatMap(Comparator.init(rawValue:)),
          referenceLow: reference.low,
          referenceHigh: reference.high,
          referenceText: printedReference(referenceCell),
          line: row.line,
          lineNumber: index + 1,
          region: row.region
        ))
    }

    return ParseResult(values: values, suspiciousLines: suspicious)
  }

  /// Splits a line that carries several `label value unit` groups.
  ///
  /// Only where the same unit repeats, which is what a table flattened into
  /// one line looks like. Two or more groups are needed, so an ordinary row
  /// with a value and a reference range is untouched, and a label longer than
  /// a few words is refused, so a sentence with two percentages in it does not
  /// become two measurements.
  static func splitRepeatedValues(_ line: String) -> [(label: String, value: Double, unit: String)] {
    guard let expression = try? NSRegularExpression(
      pattern: #"([A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß0-9 .()/\-]{1,44}?)\s+(\d{1,4}(?:[.,]\d+)?)\s*(%|‰)"#)
    else { return [] }

    let range = NSRange(line.startIndex..<line.endIndex, in: line)
    var found: [(label: String, value: Double, unit: String)] = []
    for match in expression.matches(in: line, range: range) {
      guard let labelRange = Range(match.range(at: 1), in: line),
        let valueRange = Range(match.range(at: 2), in: line),
        let unitRange = Range(match.range(at: 3), in: line),
        let value = parseNumber(String(line[valueRange]))
      else { continue }
      let label = String(line[labelRange]).trimmingCharacters(
        in: CharacterSet(charactersIn: " -–,;:"))
      // A label is a name, not a sentence, and not the tail of one. A closing
      // bracket with no opening one means the split landed inside something
      // else: `Landbau),` came from a sentence about where a fibre is grown.
      guard !label.isEmpty, label.split(separator: " ").count <= 5,
        label.filter({ $0 == ")" }).count == label.filter({ $0 == "(" }).count
      else { continue }
      found.append((label, value, String(line[unitRange])))
    }
    return found.count > 1 ? found : []
  }

  /// Splits a printed label into its analyte name and its specimen matrix.
  ///
  /// German reports mark the matrix in brackets: `Cholesterin [P]` is plasma,
  /// `Albumin [U]` is urine. Two things follow, and both were costing rows.
  ///
  /// First, the marker breaks label matching outright. `normaliseLabel` strips
  /// punctuation, so `Cholesterin [P]` folds to `cholesterinp`, which matches
  /// no entry. An analyte the dictionary knows perfectly well was being
  /// reported as unknown purely because of a two-character suffix.
  ///
  /// Second, and more seriously, the matrix is part of the identity of the
  /// measurement. Urine albumin and serum albumin are different tests with
  /// different LOINC codes and reference ranges that share a name. The
  /// dictionary is blood-based throughout, so a non-blood matrix must be
  /// refused rather than stripped and looked up, or `Albumin [U] 3.9 mg/l`
  /// would be coded as a serum albumin and read as catastrophically low.
  public static func splitSpecimen(_ label: String) -> (label: String, specimen: String?) {
    if let match = firstMatch(
      #"^(.*?)\s*\[\s*([A-Za-zÄÖÜäöü]{1,3})\s*\]\s*$"#, in: label)
    {
      return (match[1].trimmingCharacters(in: .whitespaces), match[2].uppercased())
    }
    // A Berlin laboratory prints the tube instead of the matrix, as a trailing
    // token or in parentheses: `Harnstoff HP`, `HbA1c(EDTA)`. Same meaning,
    // same handling: off the label, and checked against the blood list.
    if let match = firstMatch(
      #"^(.*?)\s*(?:\(\s*(HP|SE|SP|EDTA|CB|ZP|NAF|LH)\s*\)|\s(HP|SE|SP|EDTA|CB|ZP|NAF|LH))\s*$"#,
      in: label)
    {
      let code = match[2].isEmpty ? match[3] : match[2]
      return (match[1].trimmingCharacters(in: .whitespaces), code.uppercased())
    }
    return (label, nil)
  }

  /// Specimens that are definitely **not** blood, for a marker in parentheses.
  ///
  /// Brackets and parentheses are read differently on purpose. `[X]` is a
  /// matrix marker and is checked against a whitelist, because an unknown
  /// matrix might be urine and urine albumin is a different test. `(X)` is
  /// "Methode bzw. Material", as this laboratory's own legend puts it, so most
  /// of what appears there is a method (`(HPLC)`, `(n. Jaffe)`, `(mikr.Diff)`)
  /// and refusing everything unrecognised would refuse the whole sheet. Only a
  /// marker known to name another specimen is refused.
  static let nonBloodSpecimens: Set<String> = [
    "U", "URIN", "URINE", "SU", "LIQ", "LIQUOR", "CSF", "STUHL", "SPUTUM", "PUNKTAT", "ASZITES",
    "IU", "IURIN", "HARN", "IHARN",
  ]

  /// Markers for spot urine. `SU`, a 24-hour collection, is not here: its
  /// codes are per day, not per litre, and the dictionary has none.
  static let urineSpecimens: Set<String> = ["U", "URIN", "URINE", "IU", "IURIN", "HARN", "IHARN"]

  /// The urine coding for a row marked as urine, or nil.
  ///
  /// Each spelling of the label is looked up as `<name> im Urin`, which only
  /// the urine entries of the dictionary carry. `Albumin [U]` becomes
  /// `Albumin im Urin`; a urine row whose analyte has no urine entry stays
  /// refused, as every urine row was before 2026-10-04.
  static func urineCoding(_ candidates: [String], unit: String) -> AnalyteCoding? {
    for candidate in candidates {
      if let hit = Analytes.lookup(label: "\(candidate) im Urin", unit: unit) { return hit }
    }
    return nil
  }

  /// Matrices the analyte dictionary's codings are valid for.
  ///
  /// P plasma, S serum, B whole blood, the German spellings of the same, and
  /// the tube codes a laboratory prints for a blood sample: heparin plasma
  /// (`HP`, `LH`), serum (`SE`, `SP`), EDTA, citrate (`CB`, `ZP`), fluoride
  /// (`NAF`). Anything else is a different measurement wearing the same name.
  static let bloodSpecimens: Set<String> = [
    "P", "S", "B", "SE", "PL", "VB", "EDT", "HP", "SP", "EDTA", "CB", "ZP", "NAF", "LH",
  ]

  private static func parse(
    lines given: [(line: String, lineNumber: Int, region: SourceRegion?)]
  ) -> ParseResult {
    var values: [RawLabValue] = []
    var suspicious: [String] = []
    let lines = reassemblingShiftedRows(joiningWrappedUnits(given))

    for entry in lines {
      let line = entry.line
      let lineNumber = entry.lineNumber
      guard !line.trimmingCharacters(in: .whitespaces).isEmpty else { continue }

      // A microbiome report puts a whole group of a table on one line:
      // `Akkermansia muciniphila 0,123 % Prevotella spp. 12,345 % Prevotella
      // copri 10,123 %`. The grammar below reads one value from a line, so
      // sixty organisms arrived as nineteen, most of them carrying two
      // names and one number. Lines like that are split first.
      let several = splitRepeatedValues(line)
      if several.count > 1 {
        for (index, part) in several.enumerated() {
          values.append(
            RawLabValue(
              label: part.label, value: part.value, unitRaw: part.unit,
              line: line, lineNumber: lineNumber * 100 + index, region: entry.region))
        }
        continue
      }

      // The first number on a line is not always the measurement. This
      // laboratory prints `HDL-Cholesterin Gen. 4 (SE) - 0.96 mmol/l`, where
      // the grammar's first match takes `4` as the value and `(SE)` as the
      // unit, fails the unit check, and the whole row is lost. So a match
      // whose unit is not a unit is not a failure: the search moves past that
      // number and tries again, and whatever was skipped belongs to the label.
      var searchFrom = line.startIndex
      var matched: (NSTextCheckingResult, String)?
      for _ in 0..<4 {
        guard searchFrom < line.endIndex else { break }
        let segment = String(line[searchFrom...])
        guard
          let candidate = lineRegex.firstMatch(
            in: segment, range: NSRange(segment.startIndex..., in: segment))
        else { break }

        let unitCandidate = Range(candidate.range(withName: "unit"), in: segment)
          .map { String(segment[$0]) } ?? ""
        let gluedCandidate = Range(candidate.range(withName: "glued"), in: segment)
          .map { String(segment[$0]) } ?? ""
        let printedUnit = unitCandidate.isEmpty ? gluedCandidate : unitCandidate
        if Analytes.normaliseUnit(printedUnit.trimmingCharacters(in: .whitespaces)) != nil
          || unitFromLabel(
            Range(candidate.range(withName: "label"), in: segment).map { String(segment[$0]) } ?? ""
          ) != nil
        {
          matched = (candidate, segment)
          break
        }
        guard let valueRange = Range(candidate.range(withName: "value"), in: segment) else { break }
        searchFrom = line.index(
          searchFrom, offsetBy: segment.distance(from: segment.startIndex, to: valueRange.upperBound))
      }

      /// The other column order, tried wherever the ordinary grammar gives
      /// up: it can "match" a unit-first line and only then fail on the unit,
      /// so trying this at one failure site alone leaves the other unread.
      func fallback() -> Bool {
        guard let unitFirst = parseUnitFirst(line) else { return false }
        values.append(
          RawLabValue(
            label: unitFirst.label, value: unitFirst.value, unitRaw: unitFirst.unitRaw,
            comparator: unitFirst.comparator, referenceLow: unitFirst.referenceLow,
            referenceHigh: unitFirst.referenceHigh, referenceText: unitFirst.referenceText,
            line: unitFirst.line,
            lineNumber: lineNumber, region: entry.region))
        return true
      }

      guard let (m, segment) = matched else {
        if fallback() { continue }
        if looksLikeMeasurement(line), !isFootnote(line) { suspicious.append(line) }
        continue
      }
      // Everything before the match belongs to the label, not to nothing.
      let skipped = String(line[line.startIndex..<searchFrom])

      func group(_ name: String) -> String {
        guard let r = Range(m.range(withName: name), in: segment) else { return "" }
        return String(segment[r])
      }

      // The skipped prefix and the matched label are rejoined with the space
      // the grammar's leading `\s*` consumed, so the stored label is still
      // exactly what the laboratory printed.
      let matchedLabel = group("label")
      let head = skipped.trimmingCharacters(in: .whitespaces)
      var label =
        (head.isEmpty ? matchedLabel : head + " " + matchedLabel)
        .trimmingCharacters(in: .whitespaces)
      // A label that closes a bracket it never opened is the tail of a
      // sentence, not the name of anything. `Landbau),` came from a paragraph
      // about where a fibre is grown, and arrived as a measurement of 20 %.
      // A recogniser mixes the two kinds, `Transferrin [P)`, so they are
      // counted together.
      if label.filter({ $0 == ")" || $0 == "]" }).count
        > label.filter({ $0 == "(" || $0 == "[" }).count
      {
        suspicious.append(line)
        continue
      }
      var unitRaw = group("unit").trimmingCharacters(in: .whitespaces)
      var rest = group("rest")
      if unitRaw.isEmpty { unitRaw = group("glued") }
      // `HbA1c mmol/mol Hb  34,3  < 42.0`: the unit is in the label and the
      // token after the value is the reference range's comparator. Take the
      // unit from the label and give the token back to the range.
      //
      // Only when the label is one printed cell and the remainder is exactly a
      // reference range. A label holding a column separator (two spaces) has
      // swallowed a unit column, which means the sheet prints unit before
      // value, `Natrium [P]  mmol/l  136 - 145  141`, and this grammar cannot
      // tell the result from the range's lower bound. The first version of
      // this rule read 136 there, a wrong number rather than a refused row.
      // Such a line stays unread here; the table path reads it by column role.
      if Analytes.normaliseUnit(unitRaw) == nil, !label.contains("  "),
        let embedded = unitFromLabel(label)
      {
        let candidate = (unitRaw + " " + rest).trimmingCharacters(in: .whitespaces)
        if candidate.isEmpty || isExactlyReferenceRange(candidate) {
          rest = candidate
          label = embedded.label
          unitRaw = embedded.unit
        }
      }
      // The unit column must actually be a unit; otherwise we have matched the
      // reference range or a comment and should not pretend otherwise.
      guard let value = parseNumber(group("value")), Analytes.normaliseUnit(unitRaw) != nil else {
        if fallback() { continue }
        if looksLikeMeasurement(line), !isFootnote(line) { suspicious.append(line) }
        continue
      }

      let ref = parseReferenceRange(rest)
      let cmpRaw = group("cmp").replacingOccurrences(of: "≤", with: "<=")
        .replacingOccurrences(of: "≥", with: ">=")

      values.append(
        RawLabValue(
          label: label,
          value: value,
          unitRaw: unitRaw,
          comparator: Comparator(rawValue: cmpRaw),
          referenceLow: ref.low,
          referenceHigh: ref.high,
          referenceText: printedReference(rest),
          line: line.trimmingCharacters(in: .whitespaces),
          lineNumber: lineNumber,
          region: entry.region
        ))
    }

    return ParseResult(values: values, suspiciousLines: suspicious)
  }

  /// What a printed label says once its trailing qualifiers are taken off.
  struct LabelAnalysis {
    /// Spellings to try against the dictionary, longest first.
    let candidates: [String]
    /// A marker naming a specimen the codings are not valid for.
    let nonBloodSpecimen: String?
  }

  /// Words in brackets that name another measurement than the bare name
  /// does: the direct or indirect part of bilirubin, free PSA or free T4,
  /// ionised calcium. Letters only and in capitals, as the bracket is
  /// compared.
  static let fractionWords: Set<String> = [
    "DIREKT", "DIRECT", "INDIREKT", "INDIRECT", "KONJUGIERT", "CONJUGATED", "UNKONJUGIERT",
    "UNCONJUGATED", "FREI", "FREIES", "FREE", "IONISIERT", "IONIZED", "IONISED",
  ]

  /// A trailing flag, printed between the label and the value.
  ///
  /// This laboratory prints `MCH (EB) + 2.1 fmol`, so the greedy label ends in
  /// a `+`. The flag is the lab's own arrow, never evidence: the printed
  /// reference range is what the reviewer reads.
  static func stripTrailingFlag(_ label: String) -> String {
    label.replacingOccurrences(
      of: #"[\s]+[*+!↑↓HL\-]{1,2}$"#, with: "", options: .regularExpression)
  }

  /// Takes a printed label apart into the spellings worth looking up.
  ///
  /// German laboratories append the method and the material to the analyte:
  /// `Kreatinin (n. Jaffe) i. S. (SI) (SE)` is creatinine. Each of those
  /// qualifiers is stripped in turn, and every intermediate spelling is kept as
  /// a candidate **with the full label first**, because a label may legitimately
  /// end in parentheses: `Lp(a)` is an analyte, not `Lp` with a qualifier.
  ///
  /// After the markers, a trailing token is dropped only when it looks like an
  /// abbreviation rather than a word: short, ending in a full stop, all capitals
  /// or a bare number. That is what reduces `Glukose SI`, `Neutrophile Granu.`
  /// and `HDL-Cholesterin Gen. 4` to labels the dictionary knows, while leaving
  /// `Cholesterin gesamt` and `Bilirubin, gesamt` alone.
  ///
  /// `recognising` is for the question whether a text is a test's name at
  /// all, which finds the table and the rows worth reporting: there `Band
  /// neutrophils` is a name because `neutrophils` is one. For coding it is
  /// left false, and a word in front of a name stays part of the name, so
  /// the row is reported under the name it prints and never coded as the
  /// test its last word alone would be.
  static func analyseLabel(_ printed: String, recognising: Bool = false) -> LabelAnalysis {
    var candidates: [String] = []
    var nonBlood: String?
    var fraction = false

    func remember(_ text: String) {
      let trimmed = text.trimmingCharacters(in: .whitespaces)
      guard !trimmed.isEmpty, !candidates.contains(trimmed) else { return }
      candidates.append(trimmed)
    }

    var current = printed.trimmingCharacters(in: .whitespaces)
    remember(current)
    // A word after the matrix marker is not part of the name: a university
    // laboratory's annotation column, which the recogniser read as
    // `Albumin [U]  Alhaminrn`. Taken off, so the marker is the end again.
    if let m = firstMatch(
      #"^(.*[\[(]\s*[A-Za-zÄÖÜäöü]{1,4}\s*[\])])\s+[A-Za-zÄÖÜäöü]{3,}$"#, in: current)
    {
      current = m[1]
      remember(current)
    }
    // A lone `|` is a capital I the recogniser lost: `hs cTroponin | [P]`.
    if current.range(of: #"\s\|(\s|$)"#, options: .regularExpression) != nil {
      current = current.replacingOccurrences(
        of: #"\s\|(\s|$)"#, with: " I$1", options: .regularExpression)
      remember(current)
    }
    // A footnote star, `Selen i.S.* (AAS)`, marks the test, not its name, and
    // stands in the way of every marker rule below.
    current = current.replacingOccurrences(of: "*", with: "")
      .replacingOccurrences(of: #"\s{2,}"#, with: " ", options: .regularExpression)
    remember(current)
    current = stripTrailingFlag(current)
    remember(current)

    // Trailing markers, innermost last: `(SE)`, `[P]`, `i. S.`.
    while true {
      if let m = firstMatch(#"^(.*?)\s*\[\s*([A-Za-zÄÖÜäöü]{1,4})\s*\]\s*$"#, in: current) {
        let code = m[2].uppercased()
        // A bracketed matrix is checked against the whitelist, as before.
        // A bracketed unit is not a matrix: a practice system prints
        // `MCV [fl]` and `MCH [pg]`, and both were refused as specimens no
        // code is valid for (2026-12-08). A code both lists know, `[S]`,
        // stays the serum it is on every sheet that prints it.
        if !bloodSpecimens.contains(code), !SheetLayout.isUnitNotSpecimen(m[2]) {
          nonBlood = nonBlood ?? code
        }
        current = m[1]
      } else if let m = firstMatch(
        // Either delimiter on either side: a recogniser reads `(i.Plasma)` as
        // `(i.Plasma]` often enough that demanding a matching pair loses the row.
        #"^(.*?)\s*[(\[]\s*([^()\[\]]{1,24})\s*[)\]]\s*$"#, in: current)
      {
        let code = m[2].uppercased().filter { $0.isLetter }
        if fractionWords.contains(code) {
          // `Bilirubin (direkt)` is not bilirubin with a note. The word is
          // kept as part of the name, so the row is the fraction's where the
          // dictionary knows it and no analyte's where it does not, and never
          // the total's.
          fraction = true
          current = "\(m[1]) \(m[2].trimmingCharacters(in: .whitespaces))"
          remember(current)
          break
        }
        if nonBloodSpecimens.contains(code) { nonBlood = nonBlood ?? code }
        current = m[1]
      } else if let m = firstMatch(
        #"^(.*?)\s+i\.\s?([SsPpUu])\.?\s*$"#, in: current)
      {
        // `i. S.` is serum and `i. U.` is urine. Urine albumin and serum
        // albumin are different tests that share a name, so the second must
        // refuse rather than be stripped and looked up.
        if m[2].uppercased() == "U" { nonBlood = nonBlood ?? "U" }
        current = m[1]
      } else if let m = firstMatch(
        #"^(.*?)\s+(HP|SE|SP|EDTA|CB|ZP|NAF|LH|EB)\s*$"#, in: current)
      {
        // A bare tube code, `Harnstoff HP`.
        current = m[1]
      } else if let m = firstMatch(#"^(.*?)\s+Gen\.?\s*\d+\s*$"#, in: current) {
        // The reagent's generation, `Folsäure (restandardisiert) Gen.3`.
        current = m[1]
      } else {
        break
      }
      current = stripTrailingFlag(current.trimmingCharacters(in: .whitespaces))
      remember(current)
    }

    // Then the abbreviations around the name: a qualifier at the end (`SI`,
    // `Gen.`, `4`, `Granu.`) and the short code practice software prints in a
    // column of its own at the front (`leuco Leukozyten`, `VITDT 25-OH
    // Vitamin D`).
    //
    // Both ends are considered together rather than one after the other,
    // because doing them in sequence destroys the answer: `b12 Vitamin B12`
    // loses its `B12` to the trailing rule and is left as `b12 Vitamin`, which
    // names nothing. Candidates are produced fewest-drops-first, so the most
    // specific spelling is always tried before a shorter one.
    //
    // Dropping a leading token is far more dangerous than dropping a trailing
    // one, because `HDL Cholesterin` would become total cholesterol, a
    // different analyte with a different reference range. So a code comes off
    // only when it does not itself name an analyte, or when it names the same
    // one as what is left. `hdl Cholesterin-HDL` passes that test;
    // `HDL Cholesterin` does not, and is left to the dictionary, which knows it.
    let tokens = current.split(whereSeparator: { $0.isWhitespace }).map(String.init)
    if tokens.count > 1 {
      let limit = min(3, tokens.count - 1)
      for total in 1...(2 * limit) {
        for lead in 0...min(limit, total) {
          let trail = total - lead
          guard trail <= limit, lead + trail < tokens.count else { continue }
          // The word a bracket held names the fraction and is never dropped
          // as a qualifier: `T4 FREE` is not T4.
          if fraction, trail > 0 { continue }
          let dropped = tokens[..<lead]
          let kept = tokens[lead..<(tokens.count - trail)]
          guard dropped.allSatisfy(looksLikeLeadingCode),
            tokens[(tokens.count - trail)...].allSatisfy(looksLikeQualifier)
          else { continue }
          let candidate = kept.joined(separator: " ")
          let candidateKey = Analytes.analyteKey(forLabel: candidate)
          // A word in front of a name is part of the name. `VLDL Cholesterol`
          // is not cholesterol and `Band neutrophils` are not the neutrophils.
          // Unless the word names the same test by itself, `Quick
          // Thromboplastinzeit`.
          let partOfTheName = dropped.contains { word in
            guard namesAPart(word, of: kept.first ?? "") else { return false }
            let own = Analytes.analyteKey(forLabel: word)
            return own == nil || own != candidateKey
          }
          guard recognising || !partOfTheName else { continue }
          // A code that abbreviates the name it stands before is the practice
          // system's column, whatever else it might spell: `thr Thrombozyten`
          // is platelets although `Thr` is also threonine (2026-10-04).
          let firstKept = Analytes.normaliseLabel(kept.first ?? "")
          let disagrees = dropped.contains { code in
            let codeKey = Analytes.analyteKey(forLabel: code)
            let abbreviates = firstKept.hasPrefix(Analytes.normaliseLabel(code))
            return codeKey != nil && codeKey != candidateKey && !abbreviates
          }
          guard !disagrees else { continue }
          remember(candidate)
        }
      }
    }

    return LabelAnalysis(candidates: candidates, nonBloodSpecimen: nonBlood)
  }

  /// Words that, in front of a name, make it another measurement: a
  /// lipoprotein class, a fraction, a cell line. Letters only, in capitals.
  static let partWords: Set<String> = fractionWords.union([
    "VLDL", "IDL", "SDLDL", "OXLDL", "NON", "NICHT", "BAND", "BANDS", "STAB", "SEGMENTED",
    "FREIE", "FREIER", "DIREKTES", "INDIREKTES", "AKTIVES", "ACTIVE", "BIOAKTIVES", "HOLO",
    "ANTI", "PRO", "ALPHA", "BETA", "GAMMA", "DELTA",
  ])

  /// Words in front of a name that name no other test: the specimen a blood
  /// value is measured in, and the whole of what the bare name already is.
  /// `Serum Creatinine` is the creatinine this table codes.
  static let neutralWords: Set<String> = ["SERUM", "PLASMA", "BLOOD", "BLUT", "TOTAL", "GESAMT"]

  /// True when a token in front of a name belongs to the name and is not a
  /// practice system's code for it.
  ///
  /// The code column of practice software holds `leuco`, `hdl`, `b12`,
  /// `VITDT`: lower case or capitals. A word, written as one with a capital
  /// and small letters, is the name's own first word unless it abbreviates
  /// what follows (`Leuko Leukozyten`, `Hkt Hämatokrit`) or is one of the
  /// neutral words. Measured on published English reports (2026-12-09): with
  /// `Cholesterol` and `Neutrophils` known to the dictionary, `VLDL
  /// Cholesterol` was coded as total cholesterol and `Band neutrophils` as
  /// the neutrophil count, each by dropping its first word. The same rule
  /// had always made `Pankreas Amylase` the total amylase.
  static func namesAPart(_ token: String, of firstKept: String) -> Bool {
    let letters = token.uppercased().filter { $0.isLetter }
    if partWords.contains(letters) { return true }
    if neutralWords.contains(letters) { return false }
    let isWord =
      token.count >= 3 && token.first?.isUppercase == true
      && token.dropFirst().allSatisfy { $0.isLowercase }
    guard isWord else { return false }
    return !abbreviates(Analytes.normaliseLabel(token), Analytes.normaliseLabel(firstKept))
  }

  /// True when `code` shortens `name`: its beginning, its first three
  /// letters, or its letters in order from the first on (`hkt`, `hgb`).
  static func abbreviates(_ code: String, _ name: String) -> Bool {
    guard let first = code.first, first == name.first else { return false }
    if name.hasPrefix(code) || (code.count >= 3 && name.hasPrefix(code.prefix(3))) { return true }
    var rest = Substring(name)
    for letter in code {
      guard let at = rest.firstIndex(of: letter) else { return false }
      rest = rest[rest.index(after: at)...]
    }
    return true
  }

  /// True for a token that could be a practice system's own short code.
  ///
  /// Short, and letters and digits only, so `i.S.` and `Alk.` are left to the
  /// marker rules above and an ordinary word is never taken for a code.
  static func looksLikeLeadingCode(_ token: String) -> Bool {
    if !token.isEmpty && token.count <= 9
      && token.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "_" })
    {
      return true
    }
    // A laboratory's own order code in capitals with a hyphen, `STU-FSCPC
    // Transferrin` (2026-10-04). Capitals only, so `Gamma-GT` stays a name.
    return token.count <= 12 && token.contains("-") && token.first != "-"
      && token.allSatisfy { $0.isUppercase || $0.isNumber || $0 == "-" }
  }

  /// True for a token that annotates an analyte rather than naming one.
  static func looksLikeQualifier(_ token: String) -> Bool {
    let bare = token.filter { !".,:;".contains($0) }
    guard !bare.isEmpty else { return true }
    if bare.allSatisfy({ $0.isNumber }) { return true }
    if token.hasSuffix(".") { return true }
    if bare.count <= 4, bare.allSatisfy({ $0.isUppercase || $0.isNumber }) { return true }
    return false
  }

  /// Parses and codes in one pass, stamping provenance on every coded value.
  ///
  /// Nothing is dropped: a row is coded, or reported with the reason it was not.
  public static func extract(_ text: String, source: SourceKind) -> ExtractionResult {
    code(parse(text), source: source)
  }

  /// Extracts from reconciled table rows, so every coded value keeps its
  /// rectangle on the page (#186 acceptance criterion 5).
  public static func extract(
    rows: [DocumentReconciler.Row], source: SourceKind
  ) -> ExtractionResult {
    code(parse(rows: rows), source: source)
  }

  static func code(_ parsed: ParseResult, source: SourceKind) -> ExtractionResult {
    var coded: [CodedLabValue] = []
    var unmapped: [UnmappedLabValue] = []

    for raw in parsed.values.map(withLegibleLimits) {
      guard Analytes.normaliseUnit(raw.unitRaw) != nil else {
        unmapped.append(UnmappedLabValue(raw: raw, reason: .unknownUnit))
        continue
      }

      // `Cholesterin [P]` folds to `cholesterinp` and matches nothing, so the
      // markers come off before lookup, and a marker naming another specimen
      // is refused outright: urine albumin and serum albumin are different
      // tests that share a name.
      let analysis = analyseLabel(raw.label)
      if let specimen = analysis.nonBloodSpecimen {
        // A urine row is coded only through a dictionary label that names the
        // urine, `Albumin im Urin`, so it can never take the serum code.
        if urineSpecimens.contains(specimen),
          let coding = urineCoding(analysis.candidates, unit: raw.unitRaw)
        {
          coded.append(CodedLabValue(raw: raw, coding: coding, source: source))
        } else {
          unmapped.append(UnmappedLabValue(raw: raw, reason: .specimenNotSupported))
        }
        continue
      }

      // The dictionary arbitrates. The full spelling is tried first, so a label
      // that legitimately ends in parentheses keeps them.
      var coding: AnalyteCoding?
      var knownInAnotherUnit = false
      for candidate in analysis.candidates {
        if let hit = Analytes.lookup(label: candidate, unit: raw.unitRaw) {
          coding = hit
          break
        }
        if Analytes.knowsLabel(candidate) { knownInAnotherUnit = true }
      }

      if let coding {
        coded.append(CodedLabValue(raw: raw, coding: coding, source: source))
      } else if knownInAnotherUnit {
        // The label is known but not in this unit, a different measurement.
        unmapped.append(UnmappedLabValue(raw: raw, reason: .unitMismatch))
      } else {
        unmapped.append(UnmappedLabValue(raw: raw, reason: .unknownAnalyte))
      }
    }

    return ExtractionResult(
      coded: coded, unmapped: unmapped,
      suspiciousLines: withoutRepeats(parsed.suspiciousLines, of: coded, and: unmapped),
      source: source)
  }

  /// Drops lines that only say again what a value above them already said.
  ///
  /// A home aminogram prints `Isoleucin 48,3 µmol/l` as a heading and then
  /// `48,3 µmol/l` again beside the gauge. The second has no label, so
  /// nothing can be made of it, and it arrived in the list of lines the app
  /// could not read. That list is the useful bug report; filling it with
  /// eight repeats of values that were read perfectly well makes it useless.
  ///
  /// Only an exact repeat goes: the same number and the same unit as
  /// something already extracted. A bare number that matches nothing stays,
  /// because that one really was missed.
  static func withoutRepeats(
    _ lines: [String], of coded: [CodedLabValue], and unmapped: [UnmappedLabValue]
  ) -> [String] {
    let known = Set(
      (coded.map(\.raw) + unmapped.map(\.raw)).map {
        "\(($0.value * 1000).rounded() / 1000)|\(normaliseUnitForRepeat($0.unitRaw))"
      })
    guard !known.isEmpty else { return lines }

    return lines.filter { line in
      let trimmed = line.trimmingCharacters(in: .whitespaces)
      // A repeat is the value and its unit and nothing else. A line with a
      // label is a different claim and stays whatever it says.
      guard let match = firstMatch(#"^([<>≤≥]?\s*[\d.,]+)\s*([^\d\s][^\d]*)$"#, in: trimmed),
        let value = parseNumber(match[1])
      else { return true }
      let key = "\((value * 1000).rounded() / 1000)|\(normaliseUnitForRepeat(match[2]))"
      return !known.contains(key)
    }
  }

  private static func normaliseUnitForRepeat(_ unit: String) -> String {
    Analytes.normaliseUnit(unit)
      ?? unit.trimmingCharacters(in: .whitespaces).lowercased()
  }
}
