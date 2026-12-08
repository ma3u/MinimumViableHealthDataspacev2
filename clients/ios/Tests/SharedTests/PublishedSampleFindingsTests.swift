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

  @Test("a method or a material in brackets is still not part of the name")
  func otherBracketsStillComeOff() {
    #expect(Self.coded("Kreatinin (n. Jaffe)  0,92  mg/dl  0,70 - 1,20").coded.map(\.coding.loinc) == ["2160-0"])
    #expect(Self.coded("GPT (ALT)  31  U/l  < 50").coded.count == 1)
    #expect(Self.coded("Lp(a)  12  mg/dl  < 30").coded.count == 1)
  }
}
