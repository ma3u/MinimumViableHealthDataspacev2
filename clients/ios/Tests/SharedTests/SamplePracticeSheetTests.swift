import CoreGraphics
import Foundation
import Testing

@testable import Shared

/// The synthetic practice sheet, read from the file the way the app imports
/// it: once as the PDF a practice system exports, with its text layer, and
/// once as the same page scanned, a picture turned by 0.7 degrees.
///
/// Three columns, `Parameter [Einheit] | Normwert | date`, 22 results, and
/// for the two lipids a range cell eleven and thirteen lines tall with the
/// name and the result at its middle. `swift run SampleSheet` draws both
/// files (`Tools/SampleSheet`). The practice, the patient and every value are
/// invented (README rule 1); the values fit together, so nothing in them is a
/// second test by accident.
@Suite("The synthetic three-column practice sheet, as a PDF and as a scan")
struct SamplePracticeSheetTests {

  struct Printed {
    let loinc: String
    let value: Double
    let low: Double?
    let high: Double?
  }

  /// What the sheet prints.
  static let printed: [Printed] = [
    Printed(loinc: "2093-3", value: 228, low: nil, high: 200),
    Printed(loinc: "2571-8", value: 142, low: nil, high: 150),
    Printed(loinc: "2085-9", value: 54, low: 40, high: nil),
    Printed(loinc: "43396-1", value: 174, low: nil, high: 145),
    Printed(loinc: "2089-1", value: 146, low: nil, high: 116),
    Printed(loinc: "6690-2", value: 6.4, low: 3.9, high: 10.2),
    Printed(loinc: "789-8", value: 4.91, low: 4.3, high: 5.75),
    Printed(loinc: "718-7", value: 14.8, low: 13.5, high: 17.2),
    Printed(loinc: "4544-3", value: 44.2, low: 39.5, high: 50.5),
    Printed(loinc: "787-2", value: 90, low: 80, high: 99),
    Printed(loinc: "785-6", value: 30.1, low: 27, high: 33.5),
    Printed(loinc: "786-4", value: 33.5, low: 31.5, high: 36),
    Printed(loinc: "788-0", value: 13.1, low: 11.5, high: 15),
    Printed(loinc: "777-3", value: 251, low: 150, high: 370),
    Printed(loinc: "2345-7", value: 94, low: 70, high: 99),
    Printed(loinc: "4548-4", value: 5.4, low: nil, high: 5.7),
    Printed(loinc: "2160-0", value: 0.92, low: 0.7, high: 1.2),
    Printed(loinc: "1920-8", value: 27, low: nil, high: 50),
    Printed(loinc: "1742-6", value: 31, low: nil, high: 50),
    Printed(loinc: "2324-2", value: 38, low: nil, high: 60),
    Printed(loinc: "3016-3", value: 1.84, low: 0.27, high: 4.2),
    Printed(loinc: "1988-5", value: 1.2, low: nil, high: 5),
  ]

  static func fixture(_ name: String) throws -> Data {
    try Data(
      contentsOf: URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        .appendingPathComponent("Fixtures/\(name)"))
  }

  @Test("the PDF with its text layer reads whole: 22 of 22, ranges and all")
  func textLayer() async throws {
    let result = try await LabImport.pdf(Self.fixture("three-column-practice-sheet.pdf"))
    let extraction = result.extraction
    #expect(extraction.source == .labIssuedDigital)
    #expect(extraction.coded.count == Self.printed.count)
    #expect(extraction.unmapped.isEmpty)
    #expect(extraction.suspiciousLines.isEmpty)
    for row in Self.printed {
      let found = extraction.coded.filter { $0.coding.loinc == row.loinc }
      #expect(found.count == 1, "\(row.loinc) is there once")
      #expect(found.first?.raw.value == row.value, "\(row.loinc): the result, not the range")
      #expect(found.first?.raw.referenceLow == row.low, "\(row.loinc): lower bound")
      #expect(found.first?.raw.referenceHigh == row.high, "\(row.loinc): upper bound")
      #expect(found.first?.raw.comparator == nil, "\(row.loinc): a result has no comparator here")
    }
    #expect(result.metadata.laboratory == "Praxis Dr. med. Erika Beispiel")
  }

  @Test("before 2026-12-08 the line grammar read eight ranges as results on this page")
  func theGrammarAloneIsNotEnough() throws {
    // Kept as a statement of what the second reader is for: the text of this
    // page, line by line, gives the grammar `Cholesterin [mg/dl] < 200 mg/dl
    // 228`, and it takes `< 200` for the result.
    let texts = try #require(LabImport.textLayer(of: Self.fixture("three-column-practice-sheet.pdf")))
    let grammar = LabLineParser.extract(texts[0], source: .labIssuedDigital)
    let wrong = grammar.coded.filter { value in
      !Self.printed.contains { $0.loinc == value.coding.loinc && $0.value == value.raw.value }
        || value.raw.comparator != nil
    }
    #expect(!wrong.isEmpty)
  }

  @Test("the same page scanned: nothing wrong, nothing invented, and what is missing is reported")
  func scanned() async throws {
    let result = try await LabImport.pdf(Self.fixture("three-column-practice-sheet-scan.pdf"))
    let extraction = result.extraction
    #expect(extraction.source == .ocrTranscribed)
    // The recogniser decides how many names it returns, and it differs
    // between system versions (21 of 22 on macOS 27.2, the name `MCV [fl]`
    // lost). What must hold on every one of them: no value that the sheet
    // does not print, under no code but its own.
    for value in extraction.coded {
      let row = Self.printed.first { $0.loinc == value.coding.loinc }
      #expect(row != nil, "\(value.raw.label) is not on the sheet")
      #expect(row?.value == value.raw.value, "\(value.raw.label): \(value.raw.value)")
      if let low = value.raw.referenceLow { #expect(low == row?.low, "\(value.raw.label): lower bound") }
      if let high = value.raw.referenceHigh { #expect(high == row?.high, "\(value.raw.label): upper bound") }
    }
    #expect(extraction.unmapped.isEmpty, "a line of the notes was offered as a value")
    #expect(extraction.coded.count >= 19)
    #expect(Set(extraction.coded.compactMap(\.coding.loinc)).count == extraction.coded.count)
    // A row that is not coded is in the list the person is shown.
    #expect(extraction.coded.count + extraction.suspiciousLines.count >= 20)
  }

  @Test("words that stand together are one piece, and a column's gap ends it")
  func runsOfWords() {
    func word(_ text: String, _ x: CGFloat, _ width: CGFloat) -> (CGRect, String) {
      (CGRect(x: x, y: 100, width: width, height: 10), text)
    }
    let runs = PDFTextRows.runs([
      word("Cholesterin", 65, 42), word("[mg/dl]", 109, 26), word("<", 209, 5), word("200", 216, 14),
      word("mg/dl", 232, 20), word("228", 296, 14),
    ])
    #expect(runs.map(\.1) == ["Cholesterin [mg/dl]", "< 200 mg/dl", "228"])
    #expect(runs[1].0.minX == 209)
    #expect(runs[1].0.maxX == 252)
  }
}
