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

/// One panel, printed in every layout a sheet can reasonably have.
///
/// Until 2026-12-08 a new layout was a new patch, and each patch was tested
/// against the one sheet that had prompted it. That tests the patches and not
/// the property. The property is: **the reading of a table does not depend on
/// the order of its columns, on where it prints the unit, on whether it has a
/// header, or on how straight the page was held.** So the same eight rows are
/// laid out in every combination of those, and every combination has to come
/// out the same: eight values exact, nothing wrong, nothing invented,
/// nothing left unread.
///
/// The pages are built as positioned pieces of text, which is what both a
/// recogniser and a PDF's text layer hand over, so this runs without a
/// recogniser and gives the same answer on any machine. Every value is
/// invented.
@Suite("A lab table reads the same in every layout")
struct SheetLayoutTests {

  // MARK: - The panel

  struct Analyte {
    let label: String
    let printed: String
    let value: Double
    let unit: String
    let reference: String
    let loinc: String
    let earlier: String
  }

  /// Chosen for what breaks: a cell count whose unit differs from grams by
  /// its case, a bound and an interval, a decimal comma, a German thousands
  /// separator, a bare `%`.
  static let panel: [Analyte] = [
    Analyte(
      label: "Leukozyten", printed: "6,4", value: 6.4, unit: "G/l", reference: "3,9 - 10,2",
      loinc: "6690-2", earlier: "7,1"),
    Analyte(
      label: "Hämoglobin", printed: "14,1", value: 14.1, unit: "g/dl", reference: "13,5 - 17,5",
      loinc: "718-7", earlier: "13,8"),
    Analyte(
      label: "LDL-Cholesterin", printed: "131", value: 131, unit: "mg/dl", reference: "< 116",
      loinc: "2089-1", earlier: "148"),
    Analyte(
      label: "HDL-Cholesterin", printed: "48", value: 48, unit: "mg/dl", reference: "> 40",
      loinc: "2085-9", earlier: "45"),
    Analyte(
      label: "Kreatinin", printed: "0,92", value: 0.92, unit: "mg/dl", reference: "0,70 - 1,20",
      loinc: "2160-0", earlier: "0,88"),
    Analyte(
      label: "HbA1c", printed: "5,4", value: 5.4, unit: "%", reference: "4,0 - 6,0",
      loinc: "4548-4", earlier: "5,6"),
    Analyte(
      label: "Ferritin", printed: "210", value: 210, unit: "ug/l", reference: "30 - 400",
      loinc: "2276-4", earlier: "185"),
    Analyte(
      label: "NT-proBNP", printed: "1.240", value: 1240, unit: "pg/ml", reference: "< 125",
      loinc: "33762-6", earlier: "980"),
  ]

  // MARK: - The layouts

  enum Kind: String, CaseIterable {
    case label, value, unit, reference
    /// The laboratory's `+` beside a result out of range.
    case flag
    /// A practice system's short code, in a column of its own.
    case code
    /// The result of an earlier day.
    case earlier

    var width: Double {
      switch self {
      case .label: return 0.26
      case .value, .unit, .earlier: return 0.12
      case .reference: return 0.20
      case .flag: return 0.05
      case .code: return 0.10
      }
    }

    var heading: String? {
      switch self {
      case .label: return "Untersuchung"
      case .value: return "Ergebnis"
      case .unit: return "Einheit"
      case .reference: return "Referenzbereich"
      case .flag: return nil
      case .code: return "Kürzel"
      case .earlier: return "Vorwert"
      }
    }
  }

  /// Where a sheet prints the unit.
  enum UnitPlace: String, CaseIterable {
    /// A column of its own.
    case column
    /// After the value, in the value's cell: `6,4 G/l`.
    case afterValue
    /// In square brackets after the name: `Leukozyten [G/l]`.
    case inName
    /// Behind the range: `3,9 - 10,2 G/l`.
    case behindRange
  }

  struct Layout: CustomStringConvertible {
    var columns: [Kind]
    var unit: UnitPlace = .column
    var header = true
    /// How far the page is turned, in degrees.
    var turned = 0.0
    /// The distance from one row to the next, as a share of the page height.
    var pitch = 0.024

    var description: String {
      "\(columns.map(\.rawValue).joined(separator: "|")), unit \(unit.rawValue), "
        + "\(header ? "header" : "no header"), turned \(turned)°, pitch \(pitch)"
    }
  }

  static func permutations<T>(_ items: [T]) -> [[T]] {
    guard items.count > 1 else { return [items] }
    return items.indices.flatMap { index -> [[T]] in
      var rest = items
      let head = rest.remove(at: index)
      return permutations(rest).map { [head] + $0 }
    }
  }

  /// Every order of the columns, for every place the unit can stand, with and
  /// without a header: 84 layouts.
  static let matrix: [Layout] = {
    var out: [Layout] = []
    for header in [true, false] {
      for order in permutations([Kind.label, .value, .unit, .reference]) {
        out.append(Layout(columns: order, unit: .column, header: header))
      }
      for place in [UnitPlace.afterValue, .inName, .behindRange] {
        for order in permutations([Kind.label, .value, .reference]) {
          out.append(Layout(columns: order, unit: place, header: header))
        }
      }
    }
    return out
  }()

  // MARK: - Building a page

  static func cell(_ kind: Kind, _ analyte: Analyte, row: Int, unit: UnitPlace) -> String? {
    switch kind {
    case .label: return unit == .inName ? "\(analyte.label) [\(analyte.unit)]" : analyte.label
    case .value: return unit == .afterValue ? "\(analyte.printed) \(analyte.unit)" : analyte.printed
    case .unit: return analyte.unit
    case .reference:
      return unit == .behindRange ? "\(analyte.reference) \(analyte.unit)" : analyte.reference
    case .flag: return row % 3 == 0 ? "+" : nil
    case .code: return "K\(100 + row)"
    case .earlier: return analyte.earlier
    }
  }

  /// The page as positioned pieces: a letterhead, the header, the rows, a
  /// footer across the page.
  static func page(_ layout: Layout) -> [DocumentReconciler.TextFragment] {
    var pieces: [(text: String, x: Double, y: Double)] = [
      ("Praxis Dr. Erika Beispiel, Musterstadt", 0.08, 0.95),
      ("Patient: Muster, Max geb.: 03.04.1975", 0.08, 0.92),
      ("Seite 1 von 1, gedruckt am 14.05.2026 um 10:42 Uhr, Praxisverwaltung Muster", 0.08, 0.05),
    ]
    var starts: [Double] = []
    var x = 0.08
    for kind in layout.columns {
      starts.append(x)
      x += kind.width
    }
    var y = 0.86
    if layout.header {
      for (kind, start) in zip(layout.columns, starts) {
        if let heading = kind.heading { pieces.append((heading, start, y)) }
      }
      y -= layout.pitch * 1.5
    }
    for (row, analyte) in panel.enumerated() {
      for (kind, start) in zip(layout.columns, starts) {
        if let text = cell(kind, analyte, row: row, unit: layout.unit) {
          pieces.append((text, start, y))
        }
      }
      y -= layout.pitch
    }

    // Turned about the middle of an A4 page, as a hand-held photograph is.
    let aspect = 1.414
    let angle = layout.turned * .pi / 180
    return pieces.map { piece in
      let width = min(0.6, 0.0085 * Double(piece.text.count))
      let height = 0.011
      let midX = piece.x + width / 2 - 0.5
      let midY = (piece.y + height / 2 - 0.5) * aspect
      let turnedX = midX * cos(angle) - midY * sin(angle) + 0.5
      let turnedY = (midX * sin(angle) + midY * cos(angle)) / aspect + 0.5
      return DocumentReconciler.TextFragment(
        text: piece.text,
        region: SourceRegion(
          page: 1, x: turnedX - width / 2, y: turnedY - height / 2, width: width, height: height))
    }
  }

  static func truth(_ layout: Layout) -> ExtractionAccuracy.TruthFile {
    ExtractionAccuracy.TruthFile(
      rows: panel.map {
        ExtractionAccuracy.TruthRow(
          label: $0.label, value: $0.value, unit: $0.unit, loinc: $0.loinc,
          referenceText: layout.unit == .behindRange
            ? "\($0.reference) \($0.unit)" : $0.reference)
      })
  }

  /// The page read the way an import reads it: both readers, the better one
  /// kept (`PageExtraction`).
  static func imported(_ layout: Layout) -> ExtractionResult {
    let fragments = page(layout)
    return PageExtraction.extract(
      rows: [], orphans: fragments, fragments: fragments,
      plainText: VisionDocumentReader.readingOrder(fragments), aspect: 1.414,
      source: .ocrTranscribed)
  }

  static func expectWhole(_ layout: Layout) {
    let fragments = page(layout)
    guard let byLayout = PageExtraction.byLayout(fragments, source: .ocrTranscribed) else {
      Issue.record("\(layout): no table found")
      return
    }
    for (name, extraction) in [("layout reader", byLayout), ("import", imported(layout))] {
      let summary = ExtractionAccuracy.compare(truth: truth(layout), extraction: extraction).summary
      #expect(summary.exact == panel.count, "\(layout), \(name): \(summary.exact) of 8 exact")
      #expect(summary.silentErrors == 0, "\(layout), \(name): a coded value is wrong")
      #expect(summary.spurious == 0, "\(layout), \(name): a value was invented")
      #expect(extraction.unmapped.isEmpty, "\(layout), \(name): a row was refused")
      #expect(summary.unreadLines == 0, "\(layout), \(name): a line was left unread")
    }
  }

  // MARK: - The property

  @Test("every column order, every place for the unit, with and without a header")
  func everyLayoutReadsWhole() {
    #expect(Self.matrix.count == 84)
    for layout in Self.matrix { Self.expectWhole(layout) }
  }

  @Test("the same on a page held one, two and three degrees off straight, either way")
  func turnedPages() {
    // Rows printed close together, where a value that slips one line is the
    // next row's value: the wrong number under the right name.
    for turned in [-3.0, -2, -1, 1, 2, 3] {
      for place in UnitPlace.allCases {
        let columns: [Kind] =
          place == .column
          ? [.label, .unit, .reference, .value] : [.label, .reference, .value]
        Self.expectWhole(
          Layout(columns: columns, unit: place, header: true, turned: turned, pitch: 0.0145))
      }
    }
  }

  @Test("columns that are none of the four are carried, not read")
  func otherColumns() {
    // A flag beside the result, a short code before the name, an earlier
    // result under its own heading.
    Self.expectWhole(Layout(columns: [.label, .value, .flag, .unit, .reference]))
    Self.expectWhole(Layout(columns: [.code, .label, .value, .unit, .reference]))
    Self.expectWhole(Layout(columns: [.label, .value, .unit, .reference, .earlier]))
    Self.expectWhole(Layout(columns: [.label, .earlier, .value, .unit, .reference]))
    Self.expectWhole(
      Layout(columns: [.code, .label, .reference, .value, .flag, .earlier], unit: .inName))
  }

  // MARK: - What is refused

  @Test("two columns of bare numbers and no header are not guessed at")
  func twoResultColumnsWithoutHeader() {
    // Today's result and an earlier one, and nothing on the page says which
    // is which. A reader that picked one would be right half the time.
    let layout = Layout(columns: [.label, .value, .earlier, .unit, .reference], header: false)
    #expect(SheetLayout.read(Self.page(layout)) == nil)
    let imported = Self.imported(layout)
    let summary = ExtractionAccuracy.compare(truth: Self.truth(layout), extraction: imported)
      .summary
    #expect(summary.silentErrors == 0)
  }

  @Test("of two dated result columns the newer is the report's")
  func cumulativeReport() {
    var pieces = Self.page(Layout(columns: [.label, .reference, .value, .earlier], unit: .inName))
    // The headings become dates: the earlier column the older one.
    pieces = pieces.map { piece in
      switch piece.text {
      case "Ergebnis": return DocumentReconciler.TextFragment(text: "14.05.2026", region: piece.region)
      case "Vorwert": return DocumentReconciler.TextFragment(text: "02.02.2026", region: piece.region)
      case "Referenzbereich":
        return DocumentReconciler.TextFragment(text: "Normwert", region: piece.region)
      default: return piece
      }
    }
    let sheet = SheetLayout.read(pieces)
    #expect(sheet?.values.count == 8)
    #expect(sheet?.values.first { $0.label.hasPrefix("Leukozyten") }?.value == 6.4)
    #expect(sheet?.columns.filter { $0.role == .value }.map(\.header) == ["14.05.2026"])
  }

  // MARK: - What a recogniser does to a table

  static func replacing(
    _ pieces: [DocumentReconciler.TextFragment], _ text: String, with other: String?
  ) -> [DocumentReconciler.TextFragment] {
    pieces.compactMap { piece in
      guard piece.text == text else { return piece }
      return other.map { DocumentReconciler.TextFragment(text: $0, region: piece.region) }
    }
  }

  @Test("a result returned in one piece with the cell beside it is cut off at the gutter")
  func mergedAcrossAGutter() {
    // `3,9 - 10,2 6,4`: the range and the result as one piece of text.
    let layout = Layout(columns: [.label, .reference, .value], unit: .inName)
    var pieces = Self.page(layout)
    let range = pieces.firstIndex { $0.text == "3,9 - 10,2" }!
    let result = pieces.firstIndex { $0.text == "6,4" }!
    pieces[range] = DocumentReconciler.TextFragment(
      text: "3,9 - 10,2 6,4", region: pieces[range].region.union(pieces[result].region))
    pieces.remove(at: result)
    let sheet = SheetLayout.read(pieces)
    #expect(sheet?.values.count == 8)
    let leukocytes = sheet?.values.first { $0.label.hasPrefix("Leukozyten") }
    #expect(leukocytes?.value == 6.4)
    #expect(leukocytes?.referenceLow == 3.9)
    #expect(leukocytes?.referenceHigh == 10.2)
  }

  @Test("a piece across a gutter is left whole when neither half is a number")
  func notCutWithoutAResult() {
    let bands = [0.10...0.30, 0.35...0.50]
    let piece = DocumentReconciler.TextFragment(
      text: "Zielwerte nach Risiko", region: SourceRegion(page: 1, x: 0.2, y: 0.5, width: 0.25, height: 0.01))
    let box = SheetLayout.Box(minX: 0.2, maxX: 0.45, minY: 0.5, maxY: 0.51)
    #expect(SheetLayout.splitAtGutter(piece, box: box, bands: bands) == nil)
  }

  @Test("a unit that lost its last letter is the litre when the dictionary knows the name in it")
  func unitCutShort() {
    let layout = Layout(columns: [.label, .reference, .value], unit: .inName)
    let pieces = Self.replacing(Self.page(layout), "Leukozyten [G/l]", with: "Leukozyten [G/]")
    let extraction = PageExtraction.byLayout(pieces, source: .ocrTranscribed)
    let leukocytes = extraction?.coded.first { $0.coding.loinc == "6690-2" }
    #expect(leukocytes?.raw.value == 6.4)
    #expect(leukocytes?.raw.label == "Leukozyten")
    #expect(extraction?.coded.count == 8)
  }

  @Test("a result whose name the recogniser lost is reported, not dropped")
  func resultWithoutAName() {
    let layout = Layout(columns: [.label, .reference, .value], unit: .inName)
    let pieces = Self.replacing(Self.page(layout), "Ferritin [ug/l]", with: nil)
    let sheet = SheetLayout.read(pieces)
    #expect(sheet?.values.count == 7)
    #expect(sheet?.unread == ["30 - 400  210"])
  }

  @Test("a page that is no lab table yields none")
  func notATable() {
    // A letter: sentences, a date, a number or two.
    let lines = [
      "Sehr geehrte Frau Kollegin,", "wir berichten über die ambulante Vorstellung",
      "des Patienten am 14.05.2026. Die Befunde waren", "unauffällig, eine Kontrolle empfehlen wir",
      "in 6 Monaten. Mit freundlichen Grüßen", "Dr. med. Erika Beispiel",
    ]
    let fragments = lines.enumerated().map { index, text in
      DocumentReconciler.TextFragment(
        text: text,
        region: SourceRegion(
          page: 1, x: 0.1, y: 0.8 - Double(index) * 0.03, width: 0.0085 * Double(text.count),
          height: 0.011))
    }
    #expect(SheetLayout.read(fragments) == nil)
  }

  @Test("a row whose value was not read is reported, not dropped")
  func missingValueIsUnread() {
    var pieces = Self.page(Layout(columns: [.label, .reference, .value], unit: .inName))
    pieces.removeAll { $0.text == "0,92" }
    let sheet = SheetLayout.read(pieces)
    #expect(sheet?.values.count == 7)
    #expect(sheet?.unread == ["Kreatinin [mg/dl]  0,70 - 1,20"])
  }

  // MARK: - The parts

  @Test("a result cell is a number, with its comparator, its unit or the laboratory's flag")
  func valueCells() {
    #expect(SheetLayout.valueCell("6,4")?.number == 6.4)
    #expect(SheetLayout.valueCell("141 +")?.number == 141)
    #expect(SheetLayout.valueCell("< 0.100")?.comparator == "<")
    // The unit ends in a letter the flag rule takes for "low".
    #expect(SheetLayout.valueCell("6.4 G/L")?.number == 6.4)
    #expect(SheetLayout.valueCell("6.4 G/L")?.unit == "G/L")
    #expect(SheetLayout.valueCell("53,7%")?.unit == "%")
    #expect(SheetLayout.valueCell("3,9 - 10,2") == nil)
    #expect(SheetLayout.valueCell("negativ") == nil)
  }

  @Test("a unit in square brackets is not a specimen, and a specimen is not a unit")
  func bracketedUnits() {
    // `MCV [fl]` was refused as a specimen no code is valid for.
    #expect(LabLineParser.analyseLabel("MCV [fl]").nonBloodSpecimen == nil)
    #expect(LabLineParser.analyseLabel("MCH/HBE [pg]").nonBloodSpecimen == nil)
    #expect(LabLineParser.analyseLabel("Albumin [U]").nonBloodSpecimen == "U")
    #expect(LabLineParser.analyseLabel("Cholesterin [S]").nonBloodSpecimen == nil)
    #expect(!SheetLayout.isUnitNotSpecimen("S"))
    #expect(SheetLayout.isUnitNotSpecimen("G/l"))

    // And the grammar takes the unit from the brackets when the line has
    // no other: the same sheet as text, name, result, range.
    let read = LabLineParser.extract("MCV [fl]  90  80 - 99", source: .ocrTranscribed)
    #expect(read.coded.first?.coding.loinc == "787-2")
    #expect(read.coded.first?.raw.value == 90)
    #expect(read.coded.first?.raw.referenceHigh == 99)
  }

  @Test("a cell count's misread unit is giga and tera, never grams")
  func cellCountUnits() {
    #expect(Analytes.normaliseUnit("G/I") == "10*9/L")
    #expect(Analytes.normaliseUnit("T/I") == "10*12/L")
    #expect(Analytes.normaliseUnit("g/I") == "g/L")
  }

  @Test("the turn of a page is measured from its own lines")
  func skew() {
    let straight = Self.page(Layout(columns: [.label, .value, .unit, .reference]))
    #expect(SheetLayout.skew(straight.map(\.region)) == 0)
    let turned = Self.page(Layout(columns: [.label, .value, .unit, .reference], turned: 2))
    // Two degrees on an A4 page: tan(2°) over the aspect, 0.0247 in y per x.
    #expect(abs(SheetLayout.skew(turned.map(\.region)) - 0.0247) < 0.003)
  }
}

/// The sheet that prompted `SheetLayout`: a practice system's list of
/// results in three columns, `Parameter [Einheit] | Normwert | date`, as the
/// recogniser returned the real page. Names, ranges, positions and
/// misreadings are the page's; every result, the patient and the dates are
/// invented (`Fixtures/three-column-practice-sheet-layout.json`, README rule 1).
@Suite("A practice system's three-column list of results, scanned")
struct ThreeColumnSheetTests {

  private struct Fixture: Decodable {
    struct Page: Decodable {
      let page: Int
      let fragments: [DocumentReconciler.TextFragment]
      let cells: [DocumentReconciler.Cell]
    }
    let pages: [Page]
  }

  static let fragments: [DocumentReconciler.TextFragment] = {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("Fixtures/three-column-practice-sheet-layout.json")
    let fixture = try! JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
    return fixture.pages[0].fragments
  }()

  static func page(_ fragments: [DocumentReconciler.TextFragment]) -> ScanDiagnostics.Page {
    ScanDiagnostics.Page(
      page: 1, imageWidth: 2480, imageHeight: 3508, tableCount: 0, cells: [],
      fragments: fragments, rows: [], orphanedFragments: fragments, layout: nil,
      plainText: VisionDocumentReader.readingOrder(fragments), recognitionSeconds: 0)
  }

  static let result = ScanReplay.run(page(fragments))

  /// What the paper says, with the invented results.
  static let expected: [(loinc: String, value: Double, low: Double?, high: Double?)] = [
    ("43396-1", 152, nil, 145),  // Non-HDL-Cholesterin, its range the first of 20 lines
    ("2089-1", 131, nil, 116),  // LDL-Cholesterin, the same
    ("6690-2", 6.4, 3.9, 10.2),  // Leukozyten, `[G/]` and `G/I`
    ("789-8", 4.91, 4.30, 5.75),  // Erythrozyten, `[T/I]`
    ("788-0", 13.1, 11.5, 15.0),  // RDW (EVB)
    ("4544-3", 44.2, 39.5, 50.5),  // Hämatokrit
    ("787-2", 90, 80, 99),  // MCV, its unit read as `[1]`
    ("785-6", 30.1, 27.0, 33.5),  // MCH/HBE
    ("786-4", 33.4, 31.5, 36.0),  // MCHC
    ("777-3", 251, 150, 370),  // Thrombozyten
  ]

  @Test("the three columns are found with their roles, without a table recogniser")
  func columns() throws {
    let sheet = try #require(SheetLayout.read(Self.fragments, aspect: 1.414))
    #expect(sheet.columns.map(\.role) == [.label, .reference, .value])
    #expect(sheet.columns.map(\.header) == ["Parameter", "Normwert", "14.05.2026"])
  }

  @Test("all ten results are read, each with its code, its value and its range")
  func values() {
    #expect(Self.result.coded.count == 10)
    for row in Self.expected {
      let read = Self.result.coded.first { $0.coding.loinc == row.loinc }?.raw
      #expect(read?.value == row.value, "\(row.loinc)")
      #expect(read?.referenceLow == row.low, "\(row.loinc) lower bound")
      #expect(read?.referenceHigh == row.high, "\(row.loinc) upper bound")
    }
  }

  @Test("nothing is invented from the explanations, refused or left unread")
  func nothingElse() {
    // Before, the cell's notes yielded two values of `mindestens 50 %` and
    // sixteen unread lines.
    #expect(Self.result.unmapped.isEmpty)
    #expect(Self.result.suspiciousLines.isEmpty)
  }

  @Test("a range is its cell's first line, not a bound from the notes under it")
  func rangeOfATallCell() {
    let ldl = Self.result.coded.first { $0.coding.loinc == "2089-1" }?.raw
    // The cell goes on to name `<55`, `<70` and `<100 mg/dl` for other risks.
    #expect(ldl?.referenceText == "< 116")
    let nonHdl = Self.result.coded.first { $0.coding.loinc == "43396-1" }?.raw
    #expect(nonHdl?.referenceText == "< 145")
  }

  @Test("every value points at its own row on the page")
  func regions() {
    for value in Self.result.coded {
      let region = value.raw.region
      #expect(region != nil)
      // The name starts the row and the result ends it.
      #expect((region?.x ?? 1) < 0.12)
      #expect((region?.maxX ?? 0) > 0.5)
    }
  }

  @Test("a stored value's line reads again through the grammar to the same value")
  func sourceLinesReadAgain() {
    // `LabRecoder` codes a stored report again from each value's own line,
    // so the line is written in the order the grammar reads.
    let outcome = LabRecoder.recode(Self.result)
    #expect(outcome.extraction.coded.count == 10)
    let leuko = Self.result.coded.first { $0.coding.loinc == "6690-2" }?.raw
    let again = LabLineParser.extract(leuko?.line ?? "", source: .ocrTranscribed)
    #expect(again.coded.first?.raw.value == 6.4)
  }

  @Test("with the results blacked out, ten rows are reported as unread and nothing is coded")
  func resultsMissing() {
    // The example the layout was learned from came with its results
    // redacted: ten names with their ranges and no number beside them.
    let blank = Self.fragments.filter { $0.region.x < 0.49 || $0.region.y > 0.89 }
    let result = ScanReplay.run(Self.page(blank))
    #expect(result.coded.isEmpty)
    #expect(result.unmapped.isEmpty)
    #expect(result.suspiciousLines.count == 10)
  }
}
