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
import Testing

@testable import Shared

/// Three defects that seven published sample reports found (issue #1404,
/// 2026-12-08), each rebuilt here with invented values. The samples
/// themselves stay outside the repository.
///
/// All three filed a number under a name it does not belong to, which is the
/// one thing a reading must never do: a row that is reported as unread costs
/// a moment, a wrong value costs trust in every other.
@Suite("What published sample reports found: a number filed under the wrong name")
struct PublishedSampleFindingsTests {

  // MARK: - A range is not a result

  /// The panel of `SheetLayoutTests` as name, result, range, unit, with one
  /// result printed and the others not: a form that lists every test it
  /// offers and measured one. Three of the empty rows have a single limit
  /// for a range, which read line by line is a result.
  static func formWithEmptyResults(header: Bool) -> [DocumentReconciler.TextFragment] {
    var pieces = SheetLayoutTests.page(
      .init(columns: [.label, .value, .reference, .unit], header: header))
    let results = Set(SheetLayoutTests.panel.map(\.printed)).subtracting(["14,1"])
    pieces.removeAll { results.contains($0.text) }
    return pieces
  }

  static func imported(_ pieces: [DocumentReconciler.TextFragment]) -> ExtractionResult {
    PageExtraction.extract(
      rows: [], orphans: pieces, fragments: pieces,
      plainText: VisionDocumentReader.readingOrder(pieces), aspect: 1.414,
      source: .ocrTranscribed)
  }

  @Test("a limit is not the result of a row whose result cell is empty")
  func rangeOfAnEmptyRow() {
    let pieces = Self.formWithEmptyResults(header: true)

    // What the defect was: read line by line, `LDL-Cholesterin  < 116
    // mg/dl` is a result of less than 116, and it is coded.
    let grammar = LabLineParser.extract(
      VisionDocumentReader.readingOrder(pieces), source: .ocrTranscribed)
    #expect(grammar.coded.contains { $0.coding.loinc == "2089-1" && $0.raw.value == 116 })
    #expect(grammar.coded.contains { $0.coding.loinc == "2085-9" && $0.raw.value == 40 })
    // And it codes more rows than the table does, which used to decide.
    #expect(grammar.coded.count > 1)

    let result = Self.imported(pieces)
    #expect(result.coded.map(\.coding.loinc) == ["718-7"], "haemoglobin is the one result printed")
    #expect(result.coded.first?.raw.value == 14.1)
    #expect(result.unmapped.isEmpty)
    // The person is told the rows are there.
    #expect(result.suspiciousLines.contains { $0.contains("LDL-Cholesterin") })
    #expect(result.suspiciousLines.contains { $0.contains("HDL-Cholesterin") })
  }

  @Test("the table says which rows print a range and no result")
  func rangesAlone() {
    let sheet = SheetLayout.read(Self.formWithEmptyResults(header: true))
    #expect(sheet?.rangesAlone.count == SheetLayoutTests.panel.count - 1)
    #expect(
      sheet?.rangesAlone.contains(
        SheetLayout.RangeAlone(label: "LDL-Cholesterin", reference: "< 116")) == true)
    #expect(
      sheet?.rangesAlone.contains(
        SheetLayout.RangeAlone(label: "HDL-Cholesterin", reference: "> 40")) == true)
    // A page with every result printed has none.
    let whole = SheetLayout.read(
      SheetLayoutTests.page(.init(columns: [.label, .value, .reference, .unit])))
    #expect(whole?.rangesAlone.isEmpty == true)
  }

  @Test("a result that happens to equal another row's limit is not taken for a range")
  func sameNumberElsewhere() {
    // Every result printed: the rule has nothing to go by and must not fire.
    let pieces = SheetLayoutTests.page(.init(columns: [.label, .value, .reference, .unit]))
    guard let sheet = SheetLayout.read(pieces) else {
      Issue.record("no table found")
      return
    }
    let grammar = LabLineParser.extract(
      VisionDocumentReader.readingOrder(pieces), source: .ocrTranscribed)
    #expect(!PageExtraction.filesRangesAsResults(grammar, sheet))
    #expect(PageExtraction.numbers(in: "3,9 - 10,2") == [3.9, 10.2])
    #expect(PageExtraction.numbers(in: "< 116 mg/dl") == [116])
  }

  @Test("a flag printed before the result is not part of it")
  func flagBeforeTheResult() {
    // The page of the differential count went to the table's reading once
    // the run-together cell was gone, and the table has to read what the
    // grammar read there: `MCHC  + 36.1  g/dl`.
    #expect(SheetLayout.valueCell("+ 36.1")?.number == 36.1)
    #expect(SheetLayout.valueCell("+5,59")?.number == 5.59)
    #expect(SheetLayout.valueCell("↑ 8,2")?.printed == "8,2")
    #expect(SheetLayout.valueCell("+")  == nil)
    // A minus may be the sign: left alone, so the row is reported.
    #expect(SheetLayout.valueCell("- 36.1")?.number != 36.1)
  }

  // MARK: - A column run together is not a result

  static func region(row: Int, column: Int) -> SourceRegion {
    // Rows down the page, so a lower row has the smaller y, as Vision reports it.
    SourceRegion(
      page: 1, x: 0.05 + Double(column) * 0.22, y: 0.80 - Double(row) * 0.03, width: 0.20,
      height: 0.02)
  }

  static func cell(_ text: String, row: Int, column: Int) -> DocumentReconciler.Cell {
    DocumentReconciler.Cell(text: text, region: region(row: row, column: column), row: row, column: column)
  }

  static func fragment(_ text: String, row: Int, column: Int) -> DocumentReconciler.TextFragment {
    let cell = region(row: row, column: column)
    return DocumentReconciler.TextFragment(
      text: text,
      region: SourceRegion(
        page: 1, x: cell.x + 0.07, y: cell.y + 0.004, width: 0.03, height: 0.012))
  }

  /// A differential count as the table pass returned it: no result cell on
  /// the first two rows, the whole column in one cell on the third.
  static let differentialCells = [
    cell("Neutrophile %", row: 0, column: 0),
    cell("Lymphozyten %", row: 1, column: 0),
    cell("Monozyten %", row: 2, column: 0),
    cell("583471", row: 2, column: 1),
    cell("%", row: 2, column: 2),
    cell("2 - 10", row: 2, column: 3),
  ]

  /// And as the text pass read it: the two-digit results where they stand,
  /// the one-digit ones not at all.
  static let differentialFragments = [
    fragment("Neutrophile %", row: 0, column: 0),
    fragment("58", row: 0, column: 1),
    fragment("Lymphozyten %", row: 1, column: 0),
    fragment("34", row: 1, column: 1),
    fragment("Monozyten %", row: 2, column: 0),
    fragment("%", row: 2, column: 2),
    fragment("2 - 10", row: 2, column: 3),
  ]

  @Test("a cell holding the results of the lines above it, run together, is left empty")
  func columnRunTogether() {
    let result = DocumentReconciler.reconcile(
      cells: Self.differentialCells, fragments: Self.differentialFragments)
    let monocytes = result.rows.first { $0.cells.first?.text == "Monozyten %" }
    #expect(monocytes?.cells.map(\.text) == ["Monozyten %", "", "%", "2 - 10"])

    // Read on, the row is no value: 583471 % of monocytes was filed and
    // coded before.
    let extraction = PageExtraction.established(
      rows: result.rows, orphans: result.orphanedFragments, plainText: "",
      source: .ocrTranscribed)
    #expect(!extraction.coded.contains { $0.raw.value > 100 })
    #expect(!extraction.unmapped.contains { $0.raw.value > 100 })
  }

  @Test("a number the text pass read in its own cell is that row's, whatever stands above")
  func ownNumberStays() {
    // 5834 really is this row's result: the text pass read it there.
    var cells = Self.differentialCells
    cells[3] = Self.cell("5834", row: 2, column: 1)
    let fragments = Self.differentialFragments + [Self.fragment("5834", row: 2, column: 1)]
    let result = DocumentReconciler.reconcile(cells: cells, fragments: fragments)
    #expect(result.rows.last?.cells[1].text == "5834")
  }

  @Test("one number above is not a column, and other digits are not these")
  func notRunTogether() {
    let cell = Self.cell("583471", row: 2, column: 1)
    // Only one line above was read.
    #expect(
      !DocumentReconciler.isColumnRunTogether(
        cell, fragments: [Self.fragment("58", row: 0, column: 1)]))
    // Two lines above, and the cell does not begin with them.
    #expect(
      !DocumentReconciler.isColumnRunTogether(
        Self.cell("7210", row: 2, column: 1),
        fragments: [Self.fragment("58", row: 0, column: 1), Self.fragment("34", row: 1, column: 1)]))
    // Numbers of another column are not above this cell.
    #expect(
      !DocumentReconciler.isColumnRunTogether(
        cell,
        fragments: [Self.fragment("58", row: 0, column: 3), Self.fragment("34", row: 1, column: 3)]))
    #expect(
      DocumentReconciler.isColumnRunTogether(
        cell,
        fragments: [Self.fragment("58", row: 0, column: 1), Self.fragment("34", row: 1, column: 1)]))
  }

  // MARK: - A fraction is not the total

  static func coded(_ line: String) -> ExtractionResult {
    LabLineParser.extract(line, source: .ocrTranscribed)
  }

  @Test(
    "direct and indirect bilirubin are their own analytes, in brackets or not",
    arguments: [
      ("Bilirubin (direkt)  0,2  mg/dl  < 0,3", "1968-7"),
      ("Serum Bilirubin (Direct)  0.2  mg/dl  0 - 0.3", "1968-7"),
      ("Bilirubin direkt  3,4  µmol/l  < 5,1", "14629-0"),
      ("Bilirubin (indirekt)  0,6  mg/dl  0,2 - 1,0", "1971-1"),
      ("Serum Bilirubin (Indirect)  0.6  mg/dl  0.2 - 1", "1971-1"),
      ("Bilirubin (konjugiert)  0,2  mg/dl  < 0,3", "1968-7"),
      ("Bilirubin gesamt  0,8  mg/dl  < 1,2", "1975-2"),
      ("Serum Bilirubin (Total)  0.8  mg/dl  0.2 - 1.2", "1975-2"),
    ])
  func bilirubinFractions(line: String, loinc: String) {
    let result = Self.coded(line)
    #expect(result.coded.map(\.coding.loinc) == [loinc], "\(line)")
  }

  @Test(
    "a fraction the dictionary does not know is refused, never filed as the total",
    arguments: [
      "PSA (frei)  0,8  ng/ml  < 4,0",
      "Calcium (ionisiert)  1,21  mmol/l  1,15 - 1,29",
      "Testosteron (FREE)  9,1  pg/ml  4,5 - 42",
    ])
  func unknownFraction(line: String) {
    let result = Self.coded(line)
    #expect(result.coded.isEmpty, "\(line) was coded as \(result.coded.map(\.coding.display))")
  }

  // MARK: - A word in front of a name is part of the name

  static func analyte(_ row: String) -> String? {
    LabLineParser.extract(row, source: .labIssuedDigital).coded.first?.coding.analyteKey
  }

  static func reported(_ row: String) -> String? {
    LabLineParser.extract(row, source: .labIssuedDigital).unmapped.first?.raw.label
  }

  /// With `Cholesterol` and `Neutrophils` in the dictionary (2026-12-09) a
  /// published report's `VLDL Cholesterol` was coded as total cholesterol
  /// and a template's `Band neutrophils` as the neutrophil count: the rule
  /// for a practice system's short code dropped the first word. Invented
  /// values.
  @Test(
    "a word in front of a known name is reported with it, never dropped to code the row",
    arguments: [
      "VLDL Cholesterol 31 mg/dl 5 - 40", "Band neutrophils 0.4 x10^9/L 0.0 - 0.7",
      "Segmented neutrophils 3.6 x10^9/L 2.0 - 7.5", "Pankreas Amylase 31 U/l 13 - 53",
      "Ionisiertes Calcium 1.21 mmol/l 1.15 - 1.29", "Glykiertes Hämoglobin 13.1 g/dl 12 - 16",
      "Fetales Hämoglobin 0,4 % 0 - 1", "Freies Testosteron 9.1 pg/ml 5 - 20",
      "Knochen AP 61 U/l 40 - 130",
    ])
  func wordInFrontOfAName(row: String) {
    #expect(Self.analyte(row) == nil)
    let name = row.split(separator: " ").prefix(2).joined(separator: " ")
    #expect(Self.reported(row) == name)
  }

  @Test("a short code in front of the name it abbreviates still comes off")
  func shortCodeInFront() {
    #expect(Self.analyte("leuco Leukozyten 6,1 /nl 3.7-10.1") == "leukocytes")
    #expect(Self.analyte("Leuko Leukozyten 6,1 /nl 3.7-10.1") == "leukocytes")
    #expect(Self.analyte("Hkt Hämatokrit 42 % 37 - 47") == "haematocrit")
    #expect(Self.analyte("Hgb Hämoglobin 14,1 g/dl 12 - 16") == "haemoglobin")
    #expect(Self.analyte("Gluc Glukose 91 mg/dl 70 - 99") == "glucose")
    #expect(Self.analyte("Mono Monozyten 7 % 2 - 10") == "monocytes")
    #expect(Self.analyte("thr Thrombozyten 250 /nl 150 - 400") == "platelets")
    #expect(Self.analyte("VITDT 25-OH Vitamin D 31 ng/ml 30 - 100") == "vitamin-d")
    // A word that names the same test by itself, the specimen, and the
    // whole the bare name already is.
    #expect(Self.analyte("Quick Thromboplastinzeit 98 % 70 - 130") != nil)
    #expect(Self.analyte("Serum Creatinine 0.9 mg/dl 0.6 - 1.2") == "creatinine")
    #expect(Self.analyte("Gesamt Eiweiß 7,1 g/dl 6,4 - 8,3") == "protein-total")
  }

  @Test("the code is what a word abbreviates, not what it shares a letter with")
  func abbreviation() {
    #expect(LabLineParser.abbreviates("hkt", "hamatokrit"))
    #expect(LabLineParser.abbreviates("gluc", "glukose"))
    #expect(LabLineParser.abbreviates("leuko", "leukozyten"))
    #expect(!LabLineParser.abbreviates("band", "neutrophils"))
    #expect(!LabLineParser.abbreviates("pankreas", "amylase"))
    #expect(!LabLineParser.abbreviates("fetales", "hamoglobin"))
  }

  /// A name with a word in front is still a test's name, so the table is
  /// found and the row is reported: only its coding is refused.
  @Test("recognising a name is wider than coding it")
  func recognisingIsWider() {
    #expect(SheetLayout.namesAnalyte("Band neutrophils"))
    #expect(LabLineParser.namesAKnownAnalyte("VLDL Cholesterol 31"))
  }

  // MARK: - Text beside the table gives no second result

  /// A published blood count (2026-12-09): the table read the row, and the
  /// line left over beside it, the same name with its unit and range and the
  /// number of a legend, `15. An 'H' in this column`, gave the test a second
  /// result of 15. Invented values.
  @Test("a test the table gave a result for takes none from the text beside it")
  func noSecondResultBesideTheTable() {
    func reading(_ text: String) -> ExtractionResult {
      LabLineParser.extract(text, source: .ocrTranscribed)
    }
    let table = reading("Mean Platelet Volume 8.4 fL 7.5 - 11.0\nPlatelet count 212 K/mcL 150 - 450")
    let beside = reading(
      "Mean Platelet Volume fL 7.5 - 11.0 15. An H in this column\nSodium 139 mmol/L 136 - 145")
    #expect(beside.coded.contains { $0.coding.analyteKey == "mpv" })
    let kept = PageExtraction.outsideTheTable(beside, beside: table)
    #expect(!kept.coded.contains { $0.coding.analyteKey == "mpv" })
    #expect(kept.coded.map(\.coding.analyteKey) == ["sodium"])
    // With no table reading there is nothing to protect.
    let none = ExtractionResult(coded: [], unmapped: [], suspiciousLines: [], source: .ocrTranscribed)
    #expect(PageExtraction.outsideTheTable(beside, beside: none).coded.count == beside.coded.count)
  }

  @Test("a method or a material in brackets is still not part of the name")
  func otherBracketsStillComeOff() {
    #expect(Self.coded("Kreatinin (n. Jaffe)  0,92  mg/dl  0,70 - 1,20").coded.map(\.coding.loinc) == ["2160-0"])
    #expect(Self.coded("GPT (ALT)  31  U/l  < 50").coded.count == 1)
    #expect(Self.coded("Lp(a)  12  mg/dl  < 30").coded.count == 1)
  }
}
