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

/// What the app knows about the person, as opposed to about their results.
///
/// Three fields, and each is there because a published range needs it:
/// haemoglobin, HDL, ALT and waist circumference all have sex-specific
/// thresholds, and a waist reading means little without a height beside it.
/// Nothing here is collected for its own sake.
///
/// It is **sealed like a report**, not kept in `UserDefaults`. A plist in the
/// container is readable by anything that can read the container, and a date
/// of birth with a height is a good deal closer to identifying a person than
/// a preference. The one exception is which provider answers questions, which
/// is a setting rather than health data.
///
/// It never leaves the device. The analysis request carries values and their
/// codes and is refused server-side if it carries anything that identifies a
/// person (ADR-034); this type is not part of that request and a test asserts
/// it stays that way.
public struct Profile: Codable, Sendable, Equatable {

  /// Which sex-specific ranges apply. `.any` means the person has not said,
  /// and then no sex-specific range is shown at all.
  public var sex: RangeSex
  /// Used for the age a guideline is stated for, and for nothing else. The day
  /// is kept rather than only the year because a person who enters a birthday
  /// expects to see their age, not their age bracket.
  public var birthDate: Date?
  /// Centimetres. Changes rarely, so it is an attribute rather than a
  /// measurement in the timeline.
  public var heightCm: Double?
  public var updatedAt: Date

  public init(
    sex: RangeSex = .any, birthDate: Date? = nil, heightCm: Double? = nil,
    updatedAt: Date = Date()
  ) {
    self.sex = sex
    self.birthDate = birthDate
    self.heightCm = heightCm
    self.updatedAt = updatedAt
  }

  public static let empty = Profile()

  public var isEmpty: Bool {
    sex == .any && birthDate == nil && heightCm == nil
  }

  /// Completed years on a given day, or nil without a birth date.
  public func age(on day: Date = Date()) -> Int? {
    guard let birthDate else { return nil }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
    let years = calendar.dateComponents([.year], from: birthDate, to: day).year
    guard let years, years >= 0, years < 130 else { return nil }
    return years
  }

  /// The year a research export needs, without the day it does not.
  public var birthYear: Int? {
    guard let birthDate else { return nil }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
    return calendar.component(.year, from: birthDate)
  }

  /// Waist divided by height, both in centimetres.
  ///
  /// Arithmetic, not a threshold. The app quotes no band for it, because the
  /// guideline that recommends one could not be fetched to be cited, and an
  /// uncited number is what the sites this was modelled on already offer.
  public func waistToHeight(waistCm: Double) -> Double? {
    guard let heightCm, heightCm > 0 else { return nil }
    return waistCm / heightCm
  }

  /// Body mass index from a weight, in kilograms.
  public func bodyMassIndex(weightKg: Double) -> Double? {
    guard let heightCm, heightCm > 0 else { return nil }
    let metres = heightCm / 100
    return weightKg / (metres * metres)
  }

  private enum CodingKeys: String, CodingKey {
    case sex, birthDate, heightCm, updatedAt
  }

  /// Every field is optional on the way in, so a profile written by an older
  /// version still opens.
  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    sex = try c.decodeIfPresent(RangeSex.self, forKey: .sex) ?? .any
    birthDate = try c.decodeIfPresent(Date.self, forKey: .birthDate)
    heightCm = try c.decodeIfPresent(Double.self, forKey: .heightCm)
    updatedAt = try c.decodeIfPresent(Date.self, forKey: .updatedAt) ?? Date()
  }
}

/// A body measurement the person entered, on its way into the store.
///
/// Entered measurements become an ordinary report with `self-tracked`
/// provenance, so they appear in the timeline, the export and the OMOP tables
/// exactly like a laboratory's values, and are never mistaken for them: the
/// provenance already means `preliminary`.
public enum BodyMeasurements {

  public struct Entry: Sendable, Equatable {
    public let analyteKey: String
    public let label: String
    public let value: Double
    public let ucum: String

    public init(analyteKey: String, label: String, value: Double, ucum: String) {
      self.analyteKey = analyteKey
      self.label = label
      self.value = value
      self.ucum = ucum
    }
  }

  /// How a device reports visceral fat.
  ///
  /// Not a display preference. An area in square centimetres and a mass in
  /// kilograms are different quantities that cannot be converted into one
  /// another, and different body-composition devices report one or the other.
  /// LOINC codes the area and has no term for the mass, so the choice decides
  /// whether the reading carries a code at all.
  public enum VisceralFatUnit: String, Sendable, Codable, CaseIterable {
    case area = "cm2"
    case mass = "kg"

    public var ucum: String { rawValue }
  }

  /// A measurement and the day it was taken.
  ///
  /// Each body measurement carries its own date because they rarely share
  /// one: a tape measure comes out at home, the scale stands in a gym, and a
  /// laboratory weighs you on a third day. One date across the screen would
  /// put two of the three on a day they were not measured.
  public struct Reading: Sendable, Equatable {
    public let value: Double
    public let measuredOn: Date

    public init(value: Double, measuredOn: Date) {
      self.value = value
      self.measuredOn = measuredOn
    }
  }

  /// The entries to write, grouped by the day each was measured on.
  ///
  /// One report per day, which is how a scan of several scale cards already
  /// files itself. BMI travels with the weight it was computed from.
  public static func entriesByDay(
    waist: Reading?, weight: Reading?, visceralFat: Reading?,
    visceralFatUnit: VisceralFatUnit = .area, profile: Profile
  ) -> [(day: Date, entries: [Entry])] {
    var byDay: [Date: [Entry]] = [:]

    if let weight {
      let day = ReportMetadata.calendarDay(weight.measuredOn)
      byDay[day, default: []].append(
        Entry(analyteKey: "body-weight", label: "Körpergewicht", value: weight.value, ucum: "kg"))
      if let bmi = profile.bodyMassIndex(weightKg: weight.value) {
        byDay[day, default: []].append(
          Entry(analyteKey: "bmi", label: "BMI", value: (bmi * 10).rounded() / 10, ucum: "kg/m2"))
      }
    }
    if let waist {
      let day = ReportMetadata.calendarDay(waist.measuredOn)
      byDay[day, default: []].append(
        Entry(
          analyteKey: "waist-circumference", label: "Taillenumfang", value: waist.value,
          ucum: "cm"))
    }
    if let visceralFat {
      let day = ReportMetadata.calendarDay(visceralFat.measuredOn)
      byDay[day, default: []].append(
        Entry(
          analyteKey: "visceral-fat", label: "Viszerales Fett", value: visceralFat.value,
          ucum: visceralFatUnit.ucum))
    }
    return byDay.map { (day: $0.key, entries: $0.value) }.sorted { $0.day < $1.day }
  }

  /// One day of entered measurements, as a history is written down.
  ///
  /// The other `entriesByDay` takes one reading per quantity, each with its
  /// own date, which is what the profile screen collects: today's weight and
  /// last week's waist. This is the other way round, one date carrying
  /// several quantities, which is what a person reads off a notebook when
  /// they enter a year at a time.
  public struct DayReading: Sendable, Equatable, Identifiable {
    public var id: UUID
    public var measuredOn: Date
    public var waistCm: Double?
    public var weightKg: Double?
    public var visceralFat: Double?

    public init(
      id: UUID = UUID(), measuredOn: Date, waistCm: Double? = nil, weightKg: Double? = nil,
      visceralFat: Double? = nil
    ) {
      self.id = id
      self.measuredOn = measuredOn
      self.waistCm = waistCm
      self.weightKg = weightKg
      self.visceralFat = visceralFat
    }

    public var isEmpty: Bool { waistCm == nil && weightKg == nil && visceralFat == nil }
  }

  /// Several days at once, merged by day and ordered oldest first.
  ///
  /// Built on the single-reading form rather than beside it, so the BMI is
  /// computed in one place and a day entered twice on the screen lands as one
  /// report rather than two.
  public static func entriesByDay(
    _ days: [DayReading], visceralFatUnit: VisceralFatUnit = .area, profile: Profile
  ) -> [(day: Date, entries: [Entry])] {
    var byDay: [Date: [Entry]] = [:]
    for day in days where !day.isEmpty {
      let one = entriesByDay(
        waist: day.waistCm.map { Reading(value: $0, measuredOn: day.measuredOn) },
        weight: day.weightKg.map { Reading(value: $0, measuredOn: day.measuredOn) },
        visceralFat: day.visceralFat.map { Reading(value: $0, measuredOn: day.measuredOn) },
        visceralFatUnit: visceralFatUnit, profile: profile)
      for (date, entries) in one { byDay[date, default: []].append(contentsOf: entries) }
    }
    return byDay.map { (day: $0.key, entries: $0.value) }.sorted { $0.day < $1.day }
  }

  /// What a stored report already holds for a day, as entries again.
  ///
  /// Saving one quantity for a day used to rewrite that day's report with
  /// only that quantity: entering a waist for a morning the scale had already
  /// been on took the weight with it. The values already there are carried
  /// forward unless the new entries name the same analyte.
  public static func carryForward(
    _ existing: LabReport?, replacedBy entries: [Entry]
  ) -> [Entry] {
    guard let existing else { return entries }
    var replaced = Set(entries.map(\.analyteKey))
    let replacedLabels = Set(entries.map(\.label))
    // BMI belongs to the weight it was computed from. A corrected weight with
    // the old BMI left beside it would be two figures that contradict each
    // other, and the stale one looks as current as the new one.
    if replaced.contains("body-weight") { replaced.insert("bmi") }
    var kept: [Entry] = []
    for value in existing.extraction.coded where !replaced.contains(value.coding.analyteKey) {
      kept.append(
        Entry(
          analyteKey: value.coding.analyteKey, label: value.raw.label, value: value.raw.value,
          ucum: value.coding.ucum))
    }
    // A line the dictionary could not code has no key to compare, so the
    // printed label stands in for one.
    for value in existing.extraction.unmapped where !replacedLabels.contains(value.raw.label) {
      kept.append(
        Entry(
          analyteKey: value.raw.label, label: value.raw.label, value: value.raw.value,
          ucum: value.raw.unitRaw))
    }
    return entries + kept
  }

  /// The measurements the profile screen offers, in the order it shows them.
  public static func entries(
    waistCm: Double?, weightKg: Double?, visceralFat: Double?,
    visceralFatUnit: VisceralFatUnit = .area, heightCm: Double?,
    profile: Profile
  ) -> [Entry] {
    var entries: [Entry] = []
    if let heightCm {
      entries.append(
        Entry(analyteKey: "body-height", label: "Körpergröße", value: heightCm, ucum: "cm"))
    }
    if let weightKg {
      entries.append(
        Entry(analyteKey: "body-weight", label: "Körpergewicht", value: weightKg, ucum: "kg"))
      if let bmi = profile.bodyMassIndex(weightKg: weightKg) {
        entries.append(
          Entry(
            analyteKey: "bmi", label: "BMI", value: (bmi * 10).rounded() / 10, ucum: "kg/m2"))
      }
    }
    if let waistCm {
      entries.append(
        Entry(analyteKey: "waist-circumference", label: "Taillenumfang", value: waistCm, ucum: "cm"))
    }
    if let visceralFat {
      entries.append(
        Entry(
          analyteKey: "visceral-fat", label: "Viszerales Fett", value: visceralFat,
          ucum: visceralFatUnit.ucum))
    }
    return entries
  }

  /// The analyte keys this screen writes, newest value first when read back.
  static let bodyKeys = [
    "body-height", "body-weight", "bmi", "waist-circumference", "visceral-fat",
  ]

  /// The most recent value of each body measurement across every report.
  ///
  /// The profile screen was a one-way entry form: values were typed, saved and
  /// gone, with no way to see or correct what had been entered, and no way for
  /// a reading transferred from a scale's screen to show up as the current
  /// figure. Reading the latest back fixes both, and it deliberately does not
  /// care where a value came from: a photograph of a gym scale and a typed
  /// number are the same measurement to this screen, and their provenance is
  /// already recorded on the value itself.
  public static func latest(from reports: [LabReport]) -> [String: (value: Double, ucum: String, date: Date)] {
    var newest: [String: (value: Double, ucum: String, date: Date)] = [:]

    func offer(_ key: String, _ value: Double, _ ucum: String, _ date: Date) {
      guard bodyKeys.contains(key) else { return }
      if let existing = newest[key], existing.date >= date { return }
      newest[key] = (value, ucum, date)
    }

    for report in reports {
      for value in report.extraction.coded {
        offer(value.coding.analyteKey, value.raw.value, value.coding.ucum, report.effectiveDate)
      }
      // A value stored before the dictionary knew it is retried against the
      // dictionary as it stands now. A scale's visceral fat in kilograms was
      // filed as an unknown analyte for exactly as long as no entry existed
      // for it, and re-reading every old report by hand to recover it is not
      // something anyone should have to think of.
      for value in report.extraction.unmapped {
        guard let coding = Analytes.lookup(label: value.raw.label, unit: value.raw.unitRaw) else {
          continue
        }
        offer(coding.analyteKey, value.raw.value, coding.ucum, report.effectiveDate)
      }
    }
    return newest
  }

  /// Turns entries into a report, coded through the same dictionary as a scan.
  ///
  /// An entry the dictionary cannot code is reported as unmapped rather than
  /// dropped, which is the same rule every other path follows.
  public static func report(
    entries: [Entry], on date: Date, id: UUID = UUID(), title: String = "Body measurements"
  ) -> LabReport? {
    guard !entries.isEmpty else { return nil }
    var coded: [CodedLabValue] = []
    var unmapped: [UnmappedLabValue] = []

    for (index, entry) in entries.enumerated() {
      let raw = RawLabValue(
        label: entry.label, value: entry.value, unitRaw: entry.ucum,
        line: "\(entry.label) \(entry.value) \(entry.ucum)", lineNumber: index + 1)
      if let coding = Analytes.lookup(label: entry.label, unit: entry.ucum) {
        coded.append(CodedLabValue(raw: raw, coding: coding, source: .selfTracked))
      } else {
        unmapped.append(UnmappedLabValue(raw: raw, reason: .unknownAnalyte))
      }
    }

    return LabReport(
      id: id, scannedAt: Date(), collectedOn: date, title: title,
      extraction: ExtractionResult(
        coded: coded, unmapped: unmapped, suspiciousLines: [], source: .selfTracked),
      metadata: ReportMetadata(labDate: date, labDateRole: .collection, dateSource: .user))
  }
}

/// Whether a measurement is already on the phone.
///
/// A scale's screen carries a year of readings, so photographing the same
/// card twice offers the same eleven months again. Photographing five cards
/// on one morning offers the same five months five times over. And a chart's
/// last point is the reading the screen also names in words.
///
/// Without a check, each of those becomes another report and every trend
/// grows a cluster of identical dots on one date. So a measurement is the
/// same measurement when the analyte, the unit, the value and the day agree,
/// whatever document it arrived in.
public enum Duplicates {

  /// One measurement, as a key.
  public struct Key: Hashable, Sendable {
    public let analyteKey: String
    public let ucum: String
    public let value: Double
    public let day: Date

    public init(analyteKey: String, ucum: String, value: Double, day: Date) {
      self.analyteKey = analyteKey
      self.ucum = ucum
      // Rounded, because a value recovered from a chart and the same value
      // typed by hand differ in the last place that nobody can see.
      self.value = (value * 1000).rounded() / 1000
      self.day = day
    }
  }

  public static func keys(of report: LabReport) -> Set<Key> {
    let day = ReportMetadata.calendarDay(report.effectiveDate)
    return Set(
      report.extraction.coded.map {
        Key(analyteKey: $0.coding.analyteKey, ucum: $0.coding.ucum, value: $0.raw.value, day: day)
      })
  }

  public static func keys(of reports: [LabReport]) -> Set<Key> {
    reports.reduce(into: Set<Key>()) { $0.formUnion(keys(of: $1)) }
  }

  /// The report with anything already stored taken out of it, or nil when
  /// nothing new was left.
  ///
  /// The whole report is dropped rather than half-saved when every value in
  /// it is already known: a report with no values is a row in a list that
  /// says nothing and cannot be opened usefully.
  public static func strip(_ report: LabReport, known: Set<Key>) -> LabReport? {
    let day = ReportMetadata.calendarDay(report.effectiveDate)
    let fresh = report.extraction.coded.filter {
      !known.contains(
        Key(analyteKey: $0.coding.analyteKey, ucum: $0.coding.ucum, value: $0.raw.value, day: day))
    }
    guard !fresh.isEmpty || !report.extraction.unmapped.isEmpty else { return nil }
    guard fresh.count != report.extraction.coded.count else { return report }

    return LabReport(
      id: report.id, scannedAt: report.scannedAt, collectedOn: report.collectedOn,
      title: report.title,
      extraction: ExtractionResult(
        coded: fresh, unmapped: report.extraction.unmapped,
        suspiciousLines: report.extraction.suspiciousLines, source: report.extraction.source),
      metadata: report.metadata, scan: report.scan)
  }
}
