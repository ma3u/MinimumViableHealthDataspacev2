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

/// Where a value sits relative to the ranges that describe it.
///
/// Four outcomes, and the wording is deliberate. None of them says "normal" or
/// "abnormal": those are clinical conclusions, and this is a comparison
/// against a published number. A value outside a band is a reason to read the
/// source and talk to a doctor, not a finding.
public enum RangePlacement: String, Sendable, Equatable, Codable {
  /// Inside the lowest-risk band the source names.
  case withinOptimal
  /// Inside the guideline range, outside the optimal band.
  case outsideOptimal
  /// Outside the guideline range the source states.
  case outsideGuideline
  /// No published range applies, so nothing is said.
  case noRange
}

extension ReferenceRange {

  /// Places a value, in this range's own unit.
  ///
  /// The caller must have matched the unit already. A value in mmol/L placed
  /// against a mg/dL range would be wrong by a factor of forty, which is why
  /// `Trends` keys a series on analyte **and** unit rather than analyte alone.
  public func placement(of value: Double) -> RangePlacement {
    if let low = guidelineLow, value < low { return .outsideGuideline }
    if let high = guidelineHigh, value > high { return .outsideGuideline }
    let hasOptimal = optimalLow != nil || optimalHigh != nil
    guard hasOptimal else { return .withinOptimal }
    if let low = optimalLow, value < low { return .outsideOptimal }
    if let high = optimalHigh, value > high { return .outsideOptimal }
    return .withinOptimal
  }

  /// The band as a person reads it: `< 116`, `30 – 50`, `≥ 90`.
  public func optimalText(formatter: (Double) -> String) -> String? {
    text(low: optimalLow, high: optimalHigh, formatter: formatter)
  }

  public func guidelineText(formatter: (Double) -> String) -> String? {
    text(low: guidelineLow, high: guidelineHigh, formatter: formatter)
  }

  private func text(low: Double?, high: Double?, formatter: (Double) -> String) -> String? {
    switch (low, high) {
    case let (low?, high?): return low == high ? formatter(low) : "\(formatter(low)) – \(formatter(high))"
    case let (nil, high?): return "< \(formatter(high))"
    case let (low?, nil): return "≥ \(formatter(low))"
    default: return nil
    }
  }
}

/// One measurement on a timeline.
public struct TrendPoint: Sendable, Equatable, Identifiable {
  /// Derived, never a fresh `UUID`.
  ///
  /// The series is recomputed on every render, so an identity minted at
  /// construction is a different one each time. A chart that remembers which
  /// point was tapped then forgets it on the very next pass, which looked
  /// exactly like a tap that had not registered at all.
  public var id: String { "\(reportId.uuidString)|\(date.timeIntervalSince1970)" }

  /// The report this value came from, so a point on a chart can be followed
  /// back to the document it was read from.
  public let reportId: UUID
  /// The report's own date, never the day it was scanned.
  public let date: Date
  public let value: Double
  public let comparator: Comparator?
  /// How the value was obtained, so a transcription is never plotted as if it
  /// were the laboratory's own figure.
  public let source: SourceKind
  /// The numbers read from the range this laboratory printed beside this value.
  public let printedLow: Double?
  public let printedHigh: Double?
  /// That range as it was printed, when the record has it.
  public let printedText: String?
  public let reportTitle: String

  public init(
    reportId: UUID, date: Date, value: Double, comparator: Comparator?,
    source: SourceKind, printedLow: Double?, printedHigh: Double?, printedText: String? = nil,
    reportTitle: String
  ) {
    self.reportId = reportId
    self.date = date
    self.value = value
    self.comparator = comparator
    self.source = source
    self.printedLow = printedLow
    self.printedHigh = printedHigh
    self.printedText = printedText
    self.reportTitle = reportTitle
  }
}

/// One analyte, in one unit, over time.
///
/// Keyed on analyte **and** unit on purpose. The unit selects the LOINC code,
/// so Lp(a) in mg/dL and in nmol/L are different measurements; plotting them
/// on one axis would draw a trend that does not exist.
public struct TrendSeries: Sendable, Equatable, Identifiable {
  public let analyteKey: String
  public let loinc: String?
  public let ucum: String
  /// The label as the most recent report printed it.
  public let label: String
  /// Oldest first.
  public let points: [TrendPoint]
  public let range: ReferenceRange?

  public var id: String { "\(analyteKey)|\(ucum)" }
  public var latest: TrendPoint? { points.last }
  public var earliest: TrendPoint? { points.first }

  /// What the measurement is, from the dictionary. A definition, not a
  /// reading of this person's value.
  public var description: String? { Analytes.description(of: analyteKey) }

  /// The range the laboratory printed beside the most recent value.
  ///
  /// Most analytes have no published guideline band, and for those this is
  /// the only range there is. It is also the one that describes the assay the
  /// person was actually measured with (ADR-033 rule 1), so a chart draws it
  /// whenever no published band applies rather than drawing nothing.
  public var printedRange: (low: Double?, high: Double?)? {
    guard let latest, latest.printedLow != nil || latest.printedHigh != nil else { return nil }
    return (latest.printedLow, latest.printedHigh)
  }

  /// Where the latest value sits against the laboratory's own printed range.
  ///
  /// Used only when no published range applies. It is the laboratory's
  /// interval, so the answer is "inside what your laboratory printed" or
  /// "outside it", never a judgement of the person.
  public var withinPrintedRange: Bool? {
    guard let latest, let range = printedRange else { return nil }
    if let low = range.low, latest.value < low { return false }
    if let high = range.high, latest.value > high { return false }
    return true
  }

  /// Change from the previous measurement to the latest, or nil with one point.
  public var change: Double? {
    guard points.count >= 2 else { return nil }
    return points[points.count - 1].value - points[points.count - 2].value
  }

  /// Where the most recent value sits. `.noRange` when nothing published applies.
  public var placement: RangePlacement {
    guard let range, let latest else { return .noRange }
    return range.placement(of: latest.value)
  }

  /// True when every point came from a laboratory's own document.
  public var allLabIssued: Bool { points.allSatisfy { $0.source == .labIssuedDigital } }

  /// The kinds of evidence on this chart, most trusted first, for its legend.
  public var sources: [SourceKind] {
    SourceKind.allCases.filter { kind in points.contains { $0.source == kind } }
  }

  public init(
    analyteKey: String, loinc: String?, ucum: String, label: String, points: [TrendPoint],
    range: ReferenceRange?
  ) {
    self.analyteKey = analyteKey
    self.loinc = loinc
    self.ucum = ucum
    self.label = label
    self.points = points
    self.range = range
  }
}

extension RangePlacement {

  /// How far from its published band a value sits, as an order.
  ///
  /// Deliberately not a risk. A risk is a statement about a person, which is
  /// the line §5 of #186 draws and this app stays on one side of. This says
  /// only where a number sits against a range somebody published, which is a
  /// comparison the app can show its working for.
  public var attention: Int {
    switch self {
    case .outsideGuideline: return 0
    case .outsideOptimal: return 1
    case .withinOptimal: return 2
    case .noRange: return 3
    }
  }

  /// The order a person reading a long list wants them in.
  public static let byAttention: [RangePlacement] = [
    .outsideGuideline, .outsideOptimal, .withinOptimal, .noRange,
  ]
}

/// Builds timelines out of stored reports.
///
/// This is the whole reason the store is a time series keyed by analyte rather
/// than a pile of documents (#186): the same LOINC code across many dates,
/// each point keeping its own provenance and its own printed reference range.
public enum Trends {

  /// Every analyte that appears in the reports, most-measured first.
  ///
  /// A value with a comparator (`<0.1`) is plotted at the bound it names,
  /// which is the only number there is, and the comparator travels with the
  /// point so the chart can mark it rather than pretending it was measured.
  public static func series(
    from reports: [LabReport], sex: RangeSex = .any, order: Order = .attention
  ) -> [TrendSeries] {
    var byKey: [String: [TrendPoint]] = [:]
    var meta:
      [String: (analyteKey: String, loinc: String?, ucum: String, label: String, date: Date)] = [:]

    for report in reports {
      // Values the sheet did not print but its numbers imply, worked out here
      // rather than stored, so they follow the values they came from.
      for value in report.extraction.coded + DerivedValues.from(report.extraction.coded) {
        let key = "\(value.coding.analyteKey)|\(value.coding.ucum)"
        byKey[key, default: []].append(
          TrendPoint(
            reportId: report.id, date: report.effectiveDate, value: value.raw.value,
            comparator: value.raw.comparator, source: value.source,
            printedLow: value.raw.referenceLow, printedHigh: value.raw.referenceHigh,
            printedText: value.raw.referenceText, reportTitle: report.title))
        // The label shown is the one the most recent report printed.
        if let existing = meta[key], existing.date >= report.effectiveDate { continue }
        meta[key] = (
          value.coding.analyteKey, value.coding.loinc, value.coding.ucum, value.raw.label,
          report.effectiveDate
        )
      }
    }

    return byKey.compactMap { key, points -> TrendSeries? in
      guard let info = meta[key] else { return nil }
      return TrendSeries(
        analyteKey: info.analyteKey, loinc: info.loinc, ucum: info.ucum, label: info.label,
        points: points.sorted { $0.date < $1.date },
        range: ReferenceRanges.range(analyteKey: info.analyteKey, ucum: info.ucum, sex: sex))
    }
    .sorted(by: order.comparator)
  }

  /// How a list of a hundred analytes is arranged.
  public enum Order: String, Sendable, CaseIterable {
    /// Furthest from its published band first, then most measured.
    ///
    /// A hundred and one analytes in alphabetical order is a list nobody
    /// reads to the end, and the seven that sit outside a published range are
    /// the seven worth seeing first.
    case attention
    /// Most measurements first: the ones with a shape to them.
    case history
    /// By name, for finding one.
    case name

    var comparator: (TrendSeries, TrendSeries) -> Bool {
      switch self {
      case .attention:
        return {
          ($0.placement.attention, -$0.points.count, $0.label.lowercased())
            < ($1.placement.attention, -$1.points.count, $1.label.lowercased())
        }
      case .history:
        return {
          (-$0.points.count, $0.label.lowercased()) < (-$1.points.count, $1.label.lowercased())
        }
      case .name:
        return { $0.label.lowercased() < $1.label.lowercased() }
      }
    }
  }

  /// Series with more than one measurement, which are the ones with a trend.
  public static func withHistory(_ series: [TrendSeries]) -> [TrendSeries] {
    series.filter { $0.points.count >= 2 }
  }

  /// Only the series whose latest value sits in one of these places.
  ///
  /// An empty selection means all of them: a filter that can hide everything
  /// is a filter people get stuck in.
  public static func placed(
    _ series: [TrendSeries], in places: Set<RangePlacement>
  ) -> [TrendSeries] {
    places.isEmpty ? series : series.filter { places.contains($0.placement) }
  }

  /// A short count of where the latest values sit, for a summary line.
  public static func tally(_ series: [TrendSeries]) -> [RangePlacement: Int] {
    series.reduce(into: [:]) { counts, item in
      counts[item.placement, default: 0] += 1
    }
  }
}

// ── Search ─────────────────────────────────────────────────────────────────
extension Trends {
  /// Lower case, without accents or the German ß/umlaut difference, so "hämo", "Hamo" and "HAEMO"
  /// meet "Hämoglobin".
  static func fold(_ s: String) -> String {
    s.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
      .replacingOccurrences(of: "ß", with: "ss")
  }

  /// What a series can be found by: its name in the app's language, the label the laboratory
  /// printed, its LOINC code and its dictionary key.
  static func haystack(_ s: TrendSeries, title: String) -> String {
    fold([title, s.label, s.loinc ?? "", s.analyteKey].joined(separator: " "))
  }

  /// The series whose name, printed label or LOINC code holds every word of the query, in the order
  /// given. An empty query keeps them all.
  public static func matching(_ series: [TrendSeries], query: String, title: (TrendSeries) -> String) -> [TrendSeries] {
    let words = fold(query).split(whereSeparator: \.isWhitespace).map(String.init)
    guard !words.isEmpty else { return series }
    return series.filter { s in
      let hay = haystack(s, title: title(s))
      return words.allSatisfy { hay.contains($0) }
    }
  }

  /// Suggestions while typing: names that start with the query first, then the rest that match,
  /// each name once, at most `limit`. With an empty query, the first names in the given order.
  public static func suggestions(_ series: [TrendSeries], query: String, title: (TrendSeries) -> String, limit: Int = 8) -> [String] {
    let q = fold(query).trimmingCharacters(in: .whitespaces)
    let found = matching(series, query: query, title: title)
    let starts = q.isEmpty ? found : found.filter { fold(title($0)).hasPrefix(q) || fold($0.label).hasPrefix(q) }
    let rest = found.filter { s in !starts.contains(where: { $0.id == s.id }) }
    var seen = Set<String>(), out: [String] = []
    for s in starts + rest {
      let name = title(s)
      if seen.insert(name).inserted { out.append(name) }
      if out.count == limit { break }
    }
    return out
  }
}
