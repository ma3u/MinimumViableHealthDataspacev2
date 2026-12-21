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

/// Reads a lab table whatever order its columns are printed in.
///
/// ## Why this exists
///
/// Until 2026-12-08 every new layout needed its own patch, and the patches
/// all had the same cause: a piece of text got its role, name or value or
/// unit or range, from **where it stood in a line of text**, after the page's
/// geometry had been thrown away. `LabLineParser`'s grammar reads `Analyt
/// Wert Einheit Referenz`; a sheet printed `Analyt Einheit Referenz Wert` got
/// `parseUnitFirst`, a cumulative report got `reassemblingShiftedRows`, a
/// wrapped unit got `joiningWrappedUnits`, and `TableRoles` decided once per
/// table but only for a table Apple's recogniser found, and only when the
/// unit had a column to itself.
///
/// The sheet that ended it is a practice system's `Parameter [Einheit] |
/// Normwert | 14.05.2026`: the unit in brackets after the name, the range
/// with the unit again and up to twenty lines of explanation in one cell, and
/// the result under a date. The recogniser found no table, the grammar found
/// no row, and not one value was read.
///
/// ## What is decided here, and how
///
/// Three things, none of them by position in a line:
///
/// - **Columns come from geometry.** Recognised pieces of text that start
///   and end at the same places across the page are a column, whether or not
///   a table recogniser saw one. The page is straightened first, so a
///   hand-held photograph does not put a value on its neighbour's row.
/// - **Roles come from content, once per table.** A column whose cells are
///   intervals is the range, a column of bare numbers is the result, a
///   column of names the dictionary knows is the name. A header (`Normwert`,
///   `Ergebnis`, a date) says so directly when the sheet prints one.
/// - **The unit is taken from wherever the sheet prints it**: a column of
///   its own, glued to the value, in brackets after the name, or behind the
///   range. Where two places disagree, the dictionary arbitrates.
///
/// What comes out is the same `RawLabValue` the grammar produces, with a
/// source line in the one order the grammar reads, so coding, re-coding and
/// everything after them stay as they are.
///
/// ## What it refuses
///
/// It returns nil, and the established readers carry on, when it cannot name
/// at least three analytes in one column, or cannot tell which column holds
/// the result. Two columns of bare numbers and no header to tell them apart
/// are not guessed at. A row whose name it knows and whose value it cannot
/// find is reported as unread, never dropped.
public enum SheetLayout {

  public typealias Fragment = DocumentReconciler.TextFragment

  public enum Role: String, Sendable, Equatable, Codable {
    case label
    case value
    case unit
    case reference
    /// Carried but not interpreted: flags, methods, order codes, an earlier
    /// result.
    case other
  }

  public struct Column: Sendable, Equatable, Codable {
    public let minX: Double
    public let maxX: Double
    public let role: Role
    /// The heading printed over it, when the sheet has one.
    public let header: String?
  }

  /// A row of the table with its range and an empty result cell.
  public struct RangeAlone: Sendable, Equatable {
    public let label: String
    public let reference: String
  }

  /// A cell of a row the recogniser returned nothing for, or nothing that can
  /// be used: the name of a result that has its range beside it, or the unit
  /// of a row that has its name and its result.
  ///
  /// Measured on the synthetic practice sheet at 200 dpi (2026-12-09): the
  /// page as a whole came back without 5 of its 22 names, `Hämatokrit [%]`
  /// among them, while every result and every range was read. On the five
  /// other synthetic layouts it was the unit: `%`, `fl` and `U/l` are the
  /// shortest pieces on a sheet and the first to go. A crop of the one cell,
  /// enlarged, read them, in about 40 ms each. So the reading says where
  /// such a cell is, and whoever holds the picture looks there again
  /// (`VisionDocumentReader.secondLook`).
  ///
  /// The result's own cell is not on this list. A number is the one thing on
  /// a lab sheet that nothing can check, and an empty result cell is as
  /// often a test that was not run as a number that was not read.
  public struct Gap: Sendable, Equatable {
    public enum Kind: String, Sendable, Equatable {
      case name
      case unit
      /// A range cell read with its last number cut or run on, `74-9ął`,
      /// whose limits are not shown (`LabLineParser.limitsAreLegible`).
      case range
    }
    public let kind: Kind
    /// The cell on the page as it was photographed: its column from gutter
    /// to gutter, the line and half a line above and below it.
    public let region: SourceRegion
    /// The same line over the column only as far as its read pieces reach.
    /// A piece of two letters, `fl`, is found in a crop that is mostly its
    /// own and not in one that is mostly white.
    public let narrow: SourceRegion
    /// The middle of the line at the middle of `region`, and its height.
    public let lineMidY: Double
    public let lineHeight: Double
    /// The page's turn, so a piece found at another x can be placed on the
    /// line or off it.
    public let skew: Double

    /// Whether a piece stands on the gap's own line. The crop is taller than
    /// the line, and what it catches of the rows above and below is a
    /// neighbour's cell, half of it cut away.
    public func holds(_ found: SourceRegion) -> Bool {
      let expected = lineMidY + skew * (found.midX - region.midX)
      return abs(found.midY - expected) <= 0.6 * lineHeight
    }

    /// Whether a piece lies inside the cell, side to side.
    public func contains(_ found: SourceRegion) -> Bool {
      found.x >= region.x - 0.004 && found.maxX <= region.maxX + 0.004
    }
  }

  public struct Reading: Sendable, Equatable {
    public let columns: [Column]
    public let values: [RawLabValue]
    /// Rows that name an analyte the dictionary knows and gave no value.
    public let unread: [String]
    /// Text the table did not use, for the line grammar to look at.
    public let leftovers: [Fragment]
    /// Rows that print a range and nothing where the result stands: a test
    /// that was not measured, on a form that lists it all the same. The
    /// range is kept so a reading that filed it as the result can be told.
    public let rangesAlone: [RangeAlone]
    /// Rows with a name, whether or not a value was read from them.
    public let rowCount: Int
    /// The page's skew as it was measured, in y per unit of x.
    public let skew: Double
    /// Cells to look at again: a name that was not read beside its result, a
    /// unit that was not read or is none the dictionary knows, a range whose
    /// limits cannot be read out of what came back.
    public let gaps: [Gap]
  }

  // MARK: - Geometry

  /// A fragment's box on the straightened page.
  struct Box {
    var minX: Double
    var maxX: Double
    var minY: Double
    var maxY: Double
    var midX: Double { (minX + maxX) / 2 }
    var midY: Double { (minY + maxY) / 2 }
    var height: Double { maxY - minY }
    var width: Double { maxX - minX }

    /// On one printed line with `other`: they overlap by more than half of
    /// the lower one's height.
    func sameLine(_ other: Box) -> Bool {
      let overlap = min(maxY, other.maxY) - max(minY, other.minY)
      return overlap > 0.5 * min(height, other.height)
    }
  }

  /// How far the page is turned, as the change in y per unit of x.
  ///
  /// On a sheet turned by two degrees a value sits most of a line lower than
  /// its name, and where rows are printed close together that is the next
  /// row's name: the wrong value under the right label, which is the one
  /// error a reader of lab sheets must not make. So the turn is measured
  /// before anything is matched: of all slopes a hand-held photograph could
  /// have, the one that puts the most pairs of pieces on a common line, and
  /// the smallest such, because a slope that lines every row up with the row
  /// below it scores as well as the true one.
  static func skew(_ regions: [SourceRegion]) -> Double {
    let heights = regions.map(\.height).filter { $0 > 0 }.sorted()
    guard heights.count >= 6 else { return 0 }
    let line = heights[heights.count / 2]
    var pairs: [(dx: Double, dy: Double)] = []
    // A page of single readings holds thousands of pieces; a few hundred
    // tell the slope as well.
    let sample = regions.count > 400 ? Array(regions.prefix(400)) : regions
    for (i, a) in sample.enumerated() {
      for b in sample[(i + 1)...] {
        let dx = b.midX - a.midX
        let dy = b.midY - a.midY
        guard abs(dx) > 0.08, abs(dy) < 2.5 * line,
          a.maxX < b.x || b.maxX < a.x
        else { continue }
        pairs.append((dx, dy))
      }
    }
    guard pairs.count >= 6 else { return 0 }
    func score(_ slope: Double) -> Int {
      pairs.reduce(0) { $0 + (abs($1.dy - slope * $1.dx) < 0.2 * line ? 1 : 0) }
    }
    var best = (slope: 0.0, score: score(0))
    for step in 1...30 {
      for sign in [1.0, -1.0] {
        let slope = sign * Double(step) * 0.002
        let found = score(slope)
        if found > best.score { best = (slope, found) }
      }
    }
    return best.slope
  }

  /// The x ranges that hold text, separated by the gutters between columns.
  ///
  /// A gutter is a run of x that almost no piece of text covers. Only the
  /// table's own lines are looked at (`profile`): a letterhead, the patient's
  /// line and a footer start and end wherever they like and would close
  /// every gutter. Within the table, a heading that spans it, or one row the
  /// recogniser returned in a single piece, must not close a gutter every
  /// other row leaves open, so very wide pieces are left out and one stray
  /// crossing is tolerated where there are enough rows to outvote it. A
  /// header's cells always count: a result column that holds a single value
  /// still has its heading.
  static func bands(_ boxes: [Box], among profile: [Int], header: Set<Int>) -> [ClosedRange<Double>] {
    let considered = profile.map { boxes[$0] }
    guard let left = considered.map(\.minX).min(), let right = considered.map(\.maxX).max(),
      right > left
    else { return [] }
    let span = right - left
    let bins = 1000
    var coverage = [Int](repeating: 0, count: bins + 1)
    var counted = 0
    for index in profile where boxes[index].width <= 0.5 * span || header.contains(index) {
      let box = boxes[index]
      // Pulled in a little on both sides: recognised boxes are generous, and
      // two columns printed a hair apart would otherwise touch.
      let inset = min(0.003, box.width * 0.2)
      let from = max(0, Int(((box.minX + inset) * Double(bins)).rounded(.down)))
      let to = min(bins, Int(((box.maxX - inset) * Double(bins)).rounded(.up)))
      guard to >= from else { continue }
      let weight = header.contains(index) ? 3 : 1
      for bin in from...to { coverage[bin] += weight }
      counted += 1
    }
    let tolerated = counted >= 24 ? 1 : 0
    var out: [ClosedRange<Double>] = []
    var start: Int?
    for bin in 0...bins {
      let covered = coverage[bin] > tolerated
      if covered, start == nil { start = bin }
      if !covered, let begun = start {
        out.append(Double(begun) / Double(bins)...Double(bin - 1) / Double(bins))
        start = nil
      }
    }
    if let begun = start { out.append(Double(begun) / Double(bins)...1) }
    // A gutter narrower than three thousandths of the page is a gap between
    // two words, not between two columns.
    var merged: [ClosedRange<Double>] = []
    for band in out {
      if let last = merged.last, band.lowerBound - last.upperBound < 0.003 {
        merged[merged.count - 1] = last.lowerBound...band.upperBound
      } else {
        merged.append(band)
      }
    }
    return merged
  }

  /// The band a box belongs to, or nil when it lies across two.
  static func band(of box: Box, in bands: [ClosedRange<Double>]) -> Int? {
    var overlaps: [(index: Int, width: Double)] = []
    for (index, band) in bands.enumerated() {
      let width = min(box.maxX, band.upperBound) - max(box.minX, band.lowerBound)
      if width > 0 { overlaps.append((index, width)) }
    }
    overlaps.sort { $0.width > $1.width }
    guard let first = overlaps.first else {
      // In a gutter: the nearest band, when it is near.
      let nearest = bands.enumerated().min {
        distance(box, $0.element) < distance(box, $1.element)
      }
      guard let nearest, distance(box, nearest.element) < 0.02 else { return nil }
      return nearest.offset
    }
    if overlaps.count > 1, overlaps[1].width >= max(0.015, 0.15 * box.width) { return nil }
    return first.index
  }

  private static func distance(_ box: Box, _ band: ClosedRange<Double>) -> Double {
    if box.maxX < band.lowerBound { return band.lowerBound - box.maxX }
    if box.minX > band.upperBound { return box.minX - band.upperBound }
    return 0
  }

  // MARK: - Headers

  private static let headerWords: [(pattern: String, role: Role)] = [
    (
      "^(parameter|analyt(en)?|analysen?|untersuchung(en)?|bezeichnung|messgr(ö|oe)(ß|ss)en?|kenngr(ö|oe)(ß|ss)en?|test|laborwert|laborparameter)$",
      .label
    ),
    ("^(ergebnis(se)?|resultat|messwert|werte?|befund|result|aktuell|istwert)$", .value),
    ("^(einheit(en)?|einh|dim|dimension|unit)$", .unit),
    (
      "^(normwerte?|normbereich|normalwerte?|normalbereich|norm|referenz(bereich|werte?|intervall)?|ref|ref-?bereich|sollwert|reference)$",
      .reference
    ),
    (
      "^(vorwerte?|vorbefund|methode|material|bewertung|kommentar|hinweis|flag|k(ü|ue)rzel|status)$",
      .other
    ),
  ]

  /// The role a heading names, or nil when the text is no heading.
  static func headerRole(_ text: String) -> Role? {
    let folded = text.lowercased().filter { !".:".contains($0) }
      .trimmingCharacters(in: .whitespaces)
    guard !folded.isEmpty, folded.count <= 24 else { return nil }
    for entry in headerWords
    where folded.range(of: entry.pattern, options: .regularExpression) != nil {
      return entry.role
    }
    return nil
  }

  /// A date printed as a column heading: the day the results under it are of.
  static func headerDate(_ text: String) -> Date? {
    let trimmed = text.trimmingCharacters(in: .whitespaces)
    guard
      let match = trimmed.range(
        of: #"^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})$"#, options: .regularExpression),
      match == trimmed.startIndex..<trimmed.endIndex
    else { return nil }
    let parts = trimmed.split(separator: ".").compactMap { Int($0) }
    guard parts.count == 3, (1...31).contains(parts[0]), (1...12).contains(parts[1]) else {
      return nil
    }
    let year = parts[2] < 100 ? 2000 + parts[2] : parts[2]
    var components = DateComponents()
    components.year = year
    components.month = parts[1]
    components.day = parts[0]
    components.hour = 12
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC")!
    return calendar.date(from: components)
  }

  // MARK: - Cells

  private static let rangeStart =
    #"^\s*(?:(?:<=?|>=?|≤|≥|bis)\s*\d[\d.,]*|\d[\d.,]*\s*(?:-|–|—|bis)\s*\d[\d.,]*)"#

  /// True when the text opens with an interval or a bound, whatever follows:
  /// `3.9 - 10.2 G/l`, `< 116`.
  static func startsWithRange(_ text: String) -> Bool {
    text.range(of: rangeStart, options: [.regularExpression, .caseInsensitive]) != nil
  }

  /// True when the text is a range and at most one more word, its unit:
  /// `< 116`, `3.9 - 10.2 G/l`. The first line of a tall range cell is such
  /// a line. `< 85 mg/dl, hoch` is a line of the note under it, and so is
  /// `< 55 mg/dl (und`.
  static func isRangeAlone(_ text: String) -> Bool {
    guard
      let range = text.range(of: rangeStart, options: [.regularExpression, .caseInsensitive])
    else { return false }
    let tail = text[range.upperBound...].split(whereSeparator: \.isWhitespace)
    return tail.count <= 1 && !(tail.first?.contains(",") ?? false)
  }

  private static func startsWithInterval(_ text: String) -> Bool {
    text.range(
      of: #"^\s*\d[\d.,]*\s*(?:-|–|—|bis)\s*\d[\d.,]*"#,
      options: [.regularExpression, .caseInsensitive]) != nil
  }

  /// The unit printed behind a range, `3.9 - 10.2 G/l`, or nil.
  static func unitBehindRange(_ text: String) -> String? {
    guard
      let range = text.range(of: rangeStart, options: [.regularExpression, .caseInsensitive])
    else { return nil }
    let tail = text[range.upperBound...].split(whereSeparator: \.isWhitespace).first.map(String.init)
    guard let tail else { return nil }
    let unit = tail.trimmingCharacters(in: CharacterSet(charactersIn: ".,;:"))
    return unit.isEmpty ? nil : unit
  }

  struct ValueCell: Equatable {
    let number: Double
    /// The number as printed, for the source line.
    let printed: String
    let comparator: String?
    let unit: String?
  }

  /// A unit as it was read, and as it was printed when the recogniser made
  /// one of its usual mistakes with a small L: the thin last letter gone,
  /// `U/` and `G/`; the slash and the letter read as one Cyrillic letter,
  /// `UЛ`; a capital I in its place, `umoI/L`. A spelling from here is used
  /// only when the dictionary knows it, and the one that was read comes
  /// first, so `IU/l` stays what it is.
  static func unitSpellings(_ raw: String) -> [String] {
    var out = [raw]
    if raw.hasSuffix("/") { out.append(raw + "l") }
    if raw.hasSuffix("Л") { out.append(String(raw.dropLast()) + "/l") }
    if raw.contains("I") { out.append(raw.replacingOccurrences(of: "I", with: "l")) }
    return out
  }

  /// A result cell: a number, with a comparator before it and a unit or the
  /// laboratory's flag after it (or a plus before it), or nil when the cell
  /// holds anything else.
  static func valueCell(_ raw: String) -> ValueCell? {
    // A flag the recogniser returned as its Cyrillic twin, `6,8 Н`, is the
    // laboratory's H all the same.
    var text = Analytes.foldHomoglyphs(raw).trimmingCharacters(in: .whitespaces)
      .replacingOccurrences(of: "≤", with: "<=")
      .replacingOccurrences(of: "≥", with: ">=")
    guard !text.isEmpty, !startsWithInterval(text) else { return nil }
    // A laboratory that prints its flag before the result: `+ 36.1`. A plus
    // or an arrow is never part of a result. A minus is left where it is: it
    // may be the flag for "low" or the sign of a base excess, and a row
    // reported as unread is the cheaper of the two mistakes.
    text = text.replacingOccurrences(
      of: #"^[+↑↓]\s*(?=[<>]?\s*\d)"#, with: "", options: .regularExpression)
    var comparator: String?
    if let match = text.range(of: #"^(<=|>=|<|>)\s*"#, options: .regularExpression) {
      comparator = text[match].trimmingCharacters(in: .whitespaces)
      text = String(text[match.upperBound...])
    }
    // The unit first, the flag second: `6.4 G/L` ends in a letter the flag
    // rule would take for "low".
    let unflagged = text.replacingOccurrences(
      of: LabLineParser.trailingFlag, with: "", options: .regularExpression)
    for candidate in [text, unflagged] {
      let split = LabLineParser.splitGluedUnit(candidate)
      let printed = split.value
        .replacingOccurrences(of: LabLineParser.trailingFlag, with: "", options: .regularExpression)
        .trimmingCharacters(in: .whitespaces)
      if let number = LabLineParser.parseNumber(printed) {
        return ValueCell(
          number: number, printed: printed, comparator: comparator,
          unit: split.unit?.trimmingCharacters(in: .whitespaces))
      }
    }
    return nil
  }

  /// A name's trailing bracket: `Leukozyten [G/l]`, `RDW (EVB)`.
  static func trailingBracket(_ label: String) -> (label: String, inside: String, square: Bool)? {
    guard
      let re = try? NSRegularExpression(
        pattern: #"^(.*\S)\s*([\[(])\s*([^\[\]()]{1,14}?)\s*[\])]\s*$"#),
      let m = re.firstMatch(in: label, range: NSRange(label.startIndex..., in: label)),
      let head = Range(m.range(at: 1), in: label),
      let open = Range(m.range(at: 2), in: label),
      let inside = Range(m.range(at: 3), in: label)
    else { return nil }
    return (String(label[head]), String(label[inside]), label[open] == "[")
  }

  /// True when a bracket's content is a unit and not a specimen: `[fl]`,
  /// never `[S]`, which is serum on every sheet that prints it.
  static func isUnitNotSpecimen(_ inside: String) -> Bool {
    let code = inside.uppercased()
    guard !LabLineParser.bloodSpecimens.contains(code),
      !LabLineParser.nonBloodSpecimens.contains(code)
    else { return false }
    return Analytes.normaliseUnit(inside) != nil
  }

  /// True when the dictionary knows the analyte a printed name stands for.
  static func namesAnalyte(_ text: String) -> Bool {
    let bare = trailingBracket(text).flatMap { $0.square ? $0.label : nil } ?? text
    guard let first = bare.trimmingCharacters(in: .whitespaces).first,
      first.isLetter || first.isNumber, bare.contains(where: \.isLetter)
    else { return false }
    return LabLineParser.analyseLabel(bare, recognising: true).candidates.contains {
      Analytes.knowsLabel($0) || Analytes.knowsLabel("\($0) im Urin")
    }
  }

  private static func codes(_ label: String, unit: String) -> Bool {
    LabLineParser.analyseLabel(label).candidates.contains {
      Analytes.lookup(label: $0, unit: unit) != nil
        || Analytes.lookup(label: "\($0) im Urin", unit: unit) != nil
    }
  }

  // MARK: - Reading

  /// Reads the table on a page, or returns nil when the page shows none it
  /// can be sure of.
  ///
  /// `aspect` is the page's height over its width, needed to straighten x as
  /// well as y. An A4 page is assumed when the caller cannot say.
  public static func read(_ input: [Fragment], aspect: Double = 1.414) -> Reading? {
    read(input, aspect: aspect, splitting: true)
  }

  /// A piece the recogniser returned across a gutter, cut at the gutter when
  /// one of the halves is a result on its own: `nach Risiko, ESC/EAS 174` is
  /// a line of a note and the value beside it, which stood a few points
  /// apart on the paper. Where the cut falls is estimated from the share of
  /// the characters, and taken to the nearest space; nothing is cut unless
  /// what comes off is a number in full.
  static func splitAtGutter(
    _ fragment: Fragment, box: Box, bands: [ClosedRange<Double>]
  ) -> [Fragment]? {
    let crossed = bands.indices.filter {
      min(box.maxX, bands[$0].upperBound) - max(box.minX, bands[$0].lowerBound) > 0.008
    }
    guard crossed.count == 2, crossed[1] == crossed[0] + 1 else { return nil }
    let gutter = (bands[crossed[0]].upperBound + bands[crossed[1]].lowerBound) / 2
    let characters = Array(DocumentReconciler.collapsingWhitespace(fragment.text))
    guard characters.count >= 3, box.width > 0 else { return nil }
    let spaces = characters.indices.filter { characters[$0] == " " }
    func place(_ index: Int) -> Double {
      box.minX + box.width * (Double(index) + 0.5) / Double(characters.count)
    }
    guard let cut = spaces.min(by: { abs(place($0) - gutter) < abs(place($1) - gutter) }) else {
      return nil
    }
    let left = String(characters[..<cut])
    let right = String(characters[(cut + 1)...])
    func isResult(_ text: String) -> Bool { text.count <= 12 && valueCell(text) != nil }
    guard isResult(left) || isResult(right) else { return nil }
    let share = (Double(cut) + 0.5) / Double(characters.count)
    let r = fragment.region
    return [
      Fragment(
        text: left,
        region: SourceRegion(page: r.page, x: r.x, y: r.y, width: r.width * share, height: r.height)),
      Fragment(
        text: right,
        region: SourceRegion(
          page: r.page, x: r.x + r.width * share, y: r.y, width: r.width * (1 - share),
          height: r.height)),
    ]
  }

  private static func read(_ input: [Fragment], aspect: Double, splitting: Bool) -> Reading? {
    let fragments = input.filter {
      !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && $0.region.height > 0
    }
    guard fragments.count >= 6 else { return nil }

    let slope = skew(fragments.map(\.region))
    let boxes: [Box] = fragments.map { fragment in
      let r = fragment.region
      let dy = -slope * r.midX
      let dx = slope * aspect * aspect * r.midY
      return Box(minX: r.x + dx, maxX: r.maxX + dx, minY: r.y + dy, maxY: r.maxY + dy)
    }
    let heights = boxes.map(\.height).sorted()
    let line = heights[heights.count / 2]
    func text(_ index: Int) -> String {
      DocumentReconciler.collapsingWhitespace(fragments[index].text)
    }

    // The header: the topmost line on which two pieces name a column, a date
    // counting only beside a word.
    var headerRoles: [Int: Role] = [:]
    var headerDates: [Int: Date] = [:]
    let named = fragments.indices.filter {
      headerRole(text($0)) != nil || headerDate(text($0)) != nil
    }
    for index in named.sorted(by: { boxes[$0].midY > boxes[$1].midY }) {
      let onLine = named.filter { boxes[$0].sameLine(boxes[index]) }
      guard onLine.count >= 2, onLine.contains(where: { headerRole(text($0)) != nil }) else {
        continue
      }
      for member in onLine {
        if let role = headerRole(text(member)) {
          headerRoles[member] = role
        } else if let date = headerDate(text(member)) {
          headerRoles[member] = .value
          headerDates[member] = date
        }
      }
      break
    }
    let headerBottom = headerRoles.keys.map { boxes[$0].minY }.min()

    // Where the table is: the names the dictionary knows, standing under
    // one another. Three of them starting at the same x are a name column,
    // and the lines from the first to the last are the table. What stands
    // above a header is the letterhead, the patient and the order.
    var known: [Int: Bool] = [:]
    func knows(_ index: Int) -> Bool {
      if let cached = known[index] { return cached }
      let answer = namesAnalyte(text(index))
      known[index] = answer
      return answer
    }
    let names = fragments.indices.filter { index in
      guard headerRoles[index] == nil, knows(index) else { return false }
      guard let headerBottom else { return true }
      return boxes[index].midY < headerBottom
    }.sorted { boxes[$0].minX < boxes[$1].minX }
    var anchors: [Int] = []
    for (position, first) in names.enumerated() {
      let group = names[position...].prefix { boxes[$0].minX - boxes[first].minX <= 0.03 }
      if group.count > anchors.count { anchors = Array(group) }
    }
    guard anchors.count >= 3,
      let tableTop = anchors.map({ boxes[$0].maxY }).max(),
      let tableBottom = anchors.map({ boxes[$0].minY }).min()
    else { return nil }

    let profile = fragments.indices.filter { index in
      headerRoles[index] != nil
        || (boxes[index].midY <= tableTop + line && boxes[index].midY >= tableBottom - line)
    }
    let bands = self.bands(boxes, among: profile, header: Set(headerRoles.keys))
    guard bands.count >= 2 else { return nil }
    let bandOf: [Int?] = boxes.map { band(of: $0, in: bands) }

    // Once: pieces of the table that lie across a gutter are cut there, and
    // the page is read again with the halves.
    if splitting {
      var changed = false
      var pieces: [Fragment] = []
      for index in fragments.indices {
        if headerRoles[index] == nil,
          boxes[index].midY <= tableTop + line, boxes[index].midY >= tableBottom - line,
          let halves = splitAtGutter(fragments[index], box: boxes[index], bands: bands)
        {
          pieces.append(contentsOf: halves)
          changed = true
        } else {
          pieces.append(fragments[index])
        }
      }
      if changed { return read(pieces, aspect: aspect, splitting: false) }
    }

    // The table's pieces: under the header when there is one, from the
    // first name down when there is not.
    let ceiling = headerBottom ?? tableTop + 0.5 * line
    let body = fragments.indices.filter { index in
      bandOf[index] != nil && headerRoles[index] == nil && boxes[index].midY < ceiling
    }
    func members(_ band: Int) -> [Int] {
      body.filter { bandOf[$0] == band }.sorted { boxes[$0].midY > boxes[$1].midY }
    }

    // The name column: the one the names stand in.
    var anchored = [Int](repeating: 0, count: bands.count)
    for index in anchors { if let band = bandOf[index] { anchored[band] += 1 } }
    guard let labelBand = anchored.indices.max(by: { anchored[$0] < anchored[$1] }),
      anchored[labelBand] >= 3
    else { return nil }

    // Rows: the pieces of the name column, one printed line each.
    struct Row {
      var labels: [Int]
      var box: Box
    }
    var rows: [Row] = []
    for index in members(labelBand) {
      if let last = rows.indices.last, rows[last].box.sameLine(boxes[index]) {
        rows[last].labels.append(index)
        rows[last].box.minX = min(rows[last].box.minX, boxes[index].minX)
        rows[last].box.maxX = max(rows[last].box.maxX, boxes[index].maxX)
      } else {
        rows.append(Row(labels: [index], box: boxes[index]))
      }
    }
    func label(_ row: Row) -> String {
      row.labels.sorted { boxes[$0].minX < boxes[$1].minX }.map(text).joined(separator: " ")
    }
    func cell(_ row: Row, _ band: Int) -> [Int] {
      members(band).filter { boxes[$0].sameLine(row.box) }.sorted { boxes[$0].minX < boxes[$1].minX }
    }
    func cellText(_ row: Row, _ band: Int) -> String {
      cell(row, band).map(text).joined(separator: " ")
    }

    // Roles, by header where the sheet prints one and by vote where it does
    // not. Only rows whose name the dictionary knows vote: a section heading
    // has no value and should not count against the column that holds them.
    let voters = rows.filter { $0.labels.contains(where: knows) }
    let quorum = max(2, voters.count / 3)
    var headed: [Int: Role] = [:]
    var dated: [Int: Date] = [:]
    var headings: [Int: String] = [:]
    for (index, role) in headerRoles {
      guard let band = bandOf[index] else { continue }
      headed[band] = role
      headings[band] = text(index)
      if let date = headerDates[index] { dated[band] = date }
    }
    struct Votes {
      var bare = 0
      var bound = 0
      var interval = 0
      var unit = 0
    }
    var votes = [Votes](repeating: Votes(), count: bands.count)
    for band in bands.indices where band != labelBand {
      for row in voters {
        let content = cellText(row, band)
        guard !content.isEmpty else { continue }
        if startsWithInterval(content) {
          votes[band].interval += 1
        } else if let value = valueCell(content) {
          if value.comparator == nil { votes[band].bare += 1 } else { votes[band].bound += 1 }
        } else if startsWithRange(content) {
          votes[band].bound += 1
        } else if TableRoles.looksLikeUnit(content) {
          votes[band].unit += 1
        }
      }
    }

    var roles = [Role](repeating: .other, count: bands.count)
    roles[labelBand] = .label
    for (band, role) in headed where band != labelBand && role != .label { roles[band] = role }
    let free = bands.indices.filter { $0 != labelBand && headed[$0] == nil }

    // The result. A heading names it outright; several dated headings are a
    // cumulative report, and the newest date is the one this report is of.
    var valueBand: Int?
    let headedValues = bands.indices.filter { roles[$0] == .value }
    if !headedValues.isEmpty {
      let withDates = headedValues.filter { dated[$0] != nil }
      let withWords = headedValues.filter { dated[$0] == nil }
      if let worded = withWords.min() {
        valueBand = worded
      } else {
        valueBand = withDates.max { dated[$0]! < dated[$1]! }
      }
      for band in headedValues where band != valueBand { roles[band] = .other }
    } else {
      let candidates = free.filter {
        votes[$0].bare >= 1 && votes[$0].bare + votes[$0].bound >= quorum
          && votes[$0].interval * 2 < votes[$0].bare + votes[$0].bound
      }.sorted { votes[$0].bare > votes[$1].bare }
      if let first = candidates.first {
        // Two columns of bare numbers and nothing to tell them apart: a
        // result and an earlier result, or a result in two units. Not
        // guessed at.
        if candidates.count > 1, votes[candidates[1]].bare * 3 > votes[first].bare * 2 {
          return nil
        }
        valueBand = first
        roles[first] = .value
      }
    }
    guard let valueBand else { return nil }

    var referenceBand = bands.indices.first { roles[$0] == .reference }
    if referenceBand == nil {
      referenceBand = free.filter {
        $0 != valueBand && votes[$0].interval + votes[$0].bound >= quorum
      }.max { votes[$0].interval + votes[$0].bound < votes[$1].interval + votes[$1].bound }
      if let referenceBand { roles[referenceBand] = .reference }
    }
    var unitBand = bands.indices.first { roles[$0] == .unit }
    if unitBand == nil {
      unitBand = free.filter {
        $0 != valueBand && $0 != referenceBand && votes[$0].unit >= quorum
      }.max { votes[$0].unit < votes[$1].unit }
      if let unitBand { roles[unitBand] = .unit }
    }

    // A sheet that prints the unit in square brackets after the name does so
    // on every row, so a bracket the recogniser mangled (`[G/]`, `[1]`) is
    // still a unit's bracket and comes off the name like the others.
    let unitBrackets =
      rows.filter { row in
        guard let bracket = trailingBracket(label(row)), bracket.square else { return false }
        return isUnitNotSpecimen(bracket.inside)
      }.count >= quorum

    // A cell of the table on the page as it was photographed: its column
    // out to the gutters beside it, at the height its line has there.
    var gaps: [Gap] = []
    func gap(_ kind: Gap.Kind, band: Int, on lineBox: Box, page: Int) -> Gap? {
      let left =
        band > 0
        ? (bands[band - 1].upperBound + bands[band].lowerBound) / 2
        : bands[band].lowerBound - 0.02
      let right =
        band + 1 < bands.count ? bands[band + 1].lowerBound - 0.004 : bands[band].upperBound + 0.02
      let height = max(lineBox.height, line)
      let midY = lineBox.midY + slope * (left + right) / 2
      let pad = 0.5 * height + abs(slope) * (right - left) / 2
      let shift = slope * aspect * aspect * midY
      let minX = max(0, left - shift)
      let maxX = min(1, right - shift)
      let minY = max(0, midY - height / 2 - pad)
      let maxY = min(1, midY + height / 2 + pad)
      guard maxX > minX, maxY > minY else { return nil }
      let narrowMinX = max(minX, bands[band].lowerBound - 0.015 - shift)
      let narrowMaxX = min(maxX, bands[band].upperBound + 0.015 - shift)
      return Gap(
        kind: kind,
        region: SourceRegion(page: page, x: minX, y: minY, width: maxX - minX, height: maxY - minY),
        narrow: SourceRegion(
          page: page, x: narrowMinX, y: minY, width: max(0, narrowMaxX - narrowMinX),
          height: maxY - minY),
        lineMidY: midY, lineHeight: height, skew: slope)
    }

    // The rows, top to bottom.
    var values: [RawLabValue] = []
    var unread: [String] = []
    var rangesAlone: [RangeAlone] = []
    var claimed = Set<Int>()
    var used = Set<Int>()
    let referencePieces = referenceBand.map(members) ?? []
    let valueColumn = members(valueBand)

    for (position, row) in rows.enumerated() {
      let printedLabel = label(row)
      used.formUnion(row.labels)

      // The range. On the name's own line when the cell is one line or the
      // table is set from the top; the first line of a taller cell when the
      // name is centred beside it.
      var referenceText = ""
      var referenceRegion: [Int] = []
      if referenceBand != nil {
        let open = referencePieces.filter { !claimed.contains($0) }
        let onLine = open.filter { boxes[$0].sameLine(row.box) }
        let floor = position > 0 ? rows[position - 1].box.minY : Double.infinity
        // What stands above the name and under the row before it, without
        // a line that has a result of its own beside it: that is a row
        // whose name was not read, not a line of this row's cell.
        let above = open.filter { piece in
          !boxes[piece].sameLine(row.box) && boxes[piece].midY > row.box.maxY
            && boxes[piece].midY < floor
            && !valueColumn.contains { boxes[$0].sameLine(boxes[piece]) }
        }
        let lineText = onLine.sorted { boxes[$0].minX < boxes[$1].minX }.map(text)
          .joined(separator: " ")
        let lineIsRange = startsWithRange(lineText)
        let top = above.first
        let topIsRange = top.map { isRangeAlone(text($0)) } ?? false
        if lineIsRange, !topIsRange {
          referenceText = lineText
          referenceRegion = onLine
          claimed.formUnion(onLine)
          claimed.formUnion(above)
        } else if let top, topIsRange, !lineIsRange {
          referenceText = text(top)
          referenceRegion = [top]
          // The cell is as tall below the name as above it.
          let bottom = 2 * row.box.midY - boxes[top].maxY
          claimed.formUnion(open.filter { boxes[$0].midY > bottom - 0.25 * line && boxes[$0].midY < floor })
        } else {
          // Both read as a range, or neither does: which is this row's is
          // not on the page, so no range is stored rather than a guess.
          claimed.formUnion(onLine)
          if !lineIsRange {
            claimed.formUnion(above)
            // A tall cell whose first line was not read is still as tall
            // below the name as above it. Its lower half is this row's, or
            // the next row would take a line of this note for its range.
            if let top {
              let bottom = 2 * row.box.midY - boxes[top].maxY
              claimed.formUnion(
                open.filter { boxes[$0].midY > bottom - 0.25 * line && boxes[$0].midY < row.box.minY })
            }
          }
        }
      }

      let valuePieces = cell(row, valueBand)
      let valueText = valuePieces.map(text).joined(separator: " ")
      let unitPieces = unitBand.map { cell(row, $0) } ?? []
      used.formUnion(valuePieces)
      used.formUnion(unitPieces)
      for band in bands.indices where roles[band] == .other { used.formUnion(cell(row, band)) }

      let bracket = trailingBracket(printedLabel)
      let unitInName =
        bracket.map {
          $0.square
            ? (unitBrackets || isUnitNotSpecimen($0.inside)) : isUnitNotSpecimen($0.inside)
        } ?? false
      // The name without the unit's bracket, where the sheet prints the unit
      // there. A bracket the recogniser cut short, `GPT (ALT) [U/]`, would
      // otherwise be read as a specimen, urine, and the row refused.
      let name = unitInName && bracket?.square == true ? bracket?.label ?? printedLabel : printedLabel
      let nameKnown = row.labels.contains(where: knows)
      let what = [printedLabel, valueText, unitPieces.map(text).joined(separator: " "), referenceText]
        .filter { !$0.isEmpty }.joined(separator: "  ")

      if valueText.isEmpty, !referenceText.isEmpty {
        rangesAlone.append(RangeAlone(label: name, reference: referenceText))
      }
      guard let value = valueCell(valueText) else {
        // A name the dictionary knows, with a range or a unit beside it and
        // no number: a result that was printed and not read, or not printed.
        // Either way the person holding the paper should be told.
        if nameKnown, !valueText.isEmpty || !referenceText.isEmpty || bracket != nil {
          unread.append(what)
        }
        continue
      }

      // The unit, from wherever this sheet prints it. The first place whose
      // unit the dictionary accepts for this name wins; failing that, the
      // first that is a unit at all; failing that, what the unit column or
      // the value cell holds, so the row is reported with it.
      var places: [String] = []
      let unitColumn = unitPieces.map(text).joined(separator: " ")
      if !unitColumn.isEmpty { places.append(unitColumn) }
      if let glued = value.unit, !glued.isEmpty { places.append(glued) }
      if let bracket, unitInName { places.append(bracket.inside) }
      if let behind = unitBehindRange(referenceText) { places.append(behind) }
      // A thin last letter is the first thing a recogniser loses: `G/`,
      // `U/`. The litre is tried in its place, and kept only when the
      // dictionary knows this name in that unit.
      let spellings = places.flatMap(unitSpellings)
      let unit =
        spellings.first { Analytes.normaliseUnit($0) != nil && codes(name, unit: $0) }
        ?? places.first { Analytes.normaliseUnit($0) != nil }
        ?? ([unitColumn, value.unit ?? ""].first { !$0.isEmpty })
      // A unit column, and for this row nothing in it the dictionary knows
      // as a unit: not read, or read as `UA` for `U/l`. Worth a second look.
      if let unitBand, !spellings.contains(where: { Analytes.normaliseUnit($0) != nil }),
        let again = gap(.unit, band: unitBand, on: row.box, page: fragments[row.labels[0]].region.page)
      {
        gaps.append(again)
      }
      guard let unit else {
        if nameKnown { unread.append(what) }
        continue
      }

      let reference = LabLineParser.parseReferenceRange(referenceText)
      let comparator = value.comparator ?? ""
      let sourceLine = [name, "\(comparator)\(value.printed) \(unit)", referenceText]
        .filter { !$0.isEmpty }.joined(separator: "  ")
      let pieces = row.labels + valuePieces + unitPieces + referenceRegion
      let region = pieces.dropFirst().reduce(fragments[pieces[0]].region) {
        $0.union(fragments[$1].region)
      }
      values.append(
        RawLabValue(
          label: name, value: value.number, unitRaw: unit,
          comparator: Comparator(rawValue: comparator),
          referenceLow: reference.low, referenceHigh: reference.high,
          referenceText: LabLineParser.printedReference(referenceText),
          line: sourceLine, lineNumber: position + 1, region: region))

      // A range the recogniser cut or ran on gives the row no limits. Its
      // cell is read again, on the line the range was read from.
      if let referenceBand, !referenceText.isEmpty,
        !LabLineParser.limitsAreLegible(referenceText), let first = referenceRegion.first,
        let again = gap(.range, band: referenceBand, on: boxes[first], page: fragments[first].region.page)
      {
        gaps.append(again)
      }
    }

    // A result with its range and no name beside it: the recogniser lost
    // the name. The number cannot be filed, and the person is told the line
    // is there rather than left to notice that a row is missing.
    for index in members(valueBand) where !used.contains(index) && valueCell(text(index)) != nil {
      let beside = referencePieces.filter {
        !used.contains($0) && boxes[$0].sameLine(boxes[index]) && startsWithRange(text($0))
      }
      guard let range = beside.first,
        !rows.contains(where: { $0.box.sameLine(boxes[index]) })
      else { continue }
      unread.append("\(text(range))  \(text(index))")
      used.insert(index)
      used.insert(range)

      if let again = gap(
        .name, band: labelBand, on: boxes[index], page: fragments[index].region.page)
      {
        gaps.append(again)
      }
    }

    // What the table used is the header, every piece standing in one of its
    // columns from the first row to the last, and the range cells' notes.
    used.formUnion(headerRoles.keys)
    used.formUnion(claimed)
    if let top = rows.first?.box.maxY, let bottom = rows.last?.box.minY {
      let lowest = min(bottom, claimed.map { boxes[$0].minY }.min() ?? bottom)
      for index in body
      where boxes[index].midY <= top + 0.25 * line && boxes[index].midY >= lowest - 0.25 * line {
        used.insert(index)
      }
    }
    let leftovers = fragments.indices.filter { !used.contains($0) }.map { fragments[$0] }

    let columns = bands.indices.map { band in
      Column(
        minX: bands[band].lowerBound, maxX: bands[band].upperBound, role: roles[band],
        header: headings[band])
    }
    return Reading(
      columns: columns, values: values, unread: unread, leftovers: leftovers,
      rangesAlone: rangesAlone, rowCount: rows.count, skew: slope, gaps: gaps)
  }
}
