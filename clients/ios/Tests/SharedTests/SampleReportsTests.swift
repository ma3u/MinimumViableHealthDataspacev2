import Foundation
import Testing

@testable import Shared

#if canImport(PDFKit)
  import PDFKit
#endif

/// Five more ways a laboratory lays out a report, each imported the way the
/// app imports it: as the PDF the laboratory sends, with its text, and as a
/// scan of that page.
///
///   classic-lab-report   Untersuchung | Ergebnis | flag | Einheit | Referenzbereich
///   unit-first-report    Analyt | Einheit | Referenzbereich | Wert, the flag in the cell
///   cumulative-report    Parameter | Einheit | Referenzbereich | three dated columns
///   two-page-report      Parameter | Ergebnis | flag | Referenzbereich | Einheit, two pages
///   english-report       Test | Result | Flag | Units | Reference Interval
///
/// `swift run SampleSheet --all Tests/SharedTests/Fixtures/sample-reports`
/// draws them (`Tools/SampleSheet/Sheets.swift`), with a `.truth.json` beside
/// each that says what the page prints. Laboratories, patients and every
/// value are invented (README rule 1).
///
/// What is asserted is what matters to the person holding the phone. A PDF
/// with its text reads whole. A scan never yields a value the page does not
/// print, and a row it could not read is in the list the person is shown.
/// How many rows a scan reads is the recogniser's doing and differs between
/// system versions, so it has a floor here and not a number.
@Suite("Synthetic reports in five more layouts, as PDFs and as scans", .serialized)
struct SampleReportsTests {

  static let stems = [
    "classic-lab-report", "unit-first-report", "cumulative-report", "two-page-report",
    "english-report",
  ]

  /// Rows a scan must read exactly, of the rows the sheet prints. Measured
  /// on macOS 27.2 on 2026-12-09, with the cells that were not read looked
  /// at a second time (`SecondLookTests`): 28 of 29, 17 of 20, 13 of 16, 38
  /// of 40 and 24 of 26. Before that, on 2026-12-08: 18, 14, 8, 23 and 20;
  /// what was missing was mostly a row whose unit, `%`, `fl` or `U/l`, the
  /// recogniser had not returned. What is still missing is a range the
  /// recogniser misread, its last digit returned as another glyph (`74-9ął`
  /// for `74 - 99`) or the range returned twice: the row's value, unit and
  /// code are right and it is not exact; since 2026-12-10 it has no limits
  /// rather than wrong ones (`wrongLimits`). It is not the dictionary's: the six
  /// rows it did not know until 2026-12-09 (fT3, fT4, four English names)
  /// counted as exact while they were refused, and count as exact now that
  /// they are coded. The cumulative sheet reads 14 since the eGFR unit may
  /// end in any glyph. The floors leave room for another system's recogniser.
  static let scanFloor = [
    "classic-lab-report": 25, "unit-first-report": 15, "cumulative-report": 12,
    "two-page-report": 34, "english-report": 21,
  ]

  static let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    .appendingPathComponent("Fixtures/sample-reports")

  static func fixture(_ name: String) throws -> Data {
    try Data(contentsOf: directory.appendingPathComponent(name))
  }

  static func truth(_ stem: String) throws -> ExtractionAccuracy.TruthFile {
    try JSONDecoder().decode(ExtractionAccuracy.TruthFile.self, from: fixture("\(stem).truth.json"))
  }

  static func read(_ stem: String, scan: Bool) async throws -> (
    LabImport.Result, ExtractionAccuracy.Report
  ) {
    let result = try await LabImport.pdf(fixture(scan ? "\(stem)-scan.pdf" : "\(stem).pdf"))
    let report = ExtractionAccuracy.compare(
      truth: try truth(stem), extraction: result.extraction, labDate: result.metadata.labDate)
    return (result, report)
  }

  @Test("the PDF with its text reads whole: every row, its unit, its code, its range", arguments: stems)
  func textLayer(stem: String) async throws {
    let (result, report) = try await Self.read(stem, scan: false)
    let summary = report.summary
    #expect(result.extraction.source == .labIssuedDigital)
    #expect(summary.exact == summary.truthRows, "not exact: \(summary.inexactCodes)")
    #expect(summary.silentErrors == 0)
    #expect(summary.spurious == 0)
    #expect(summary.referenceCorrect == summary.truthRows)
    // A date read wrongly would file the report under another day. One not
    // found is asked for on the review screen, as the English sheet's is
    // (`Collected: 17/04/2026`).
    #expect(report.labDate != .wrong)
    if stem != "english-report" { #expect(report.labDate == .correct) }
  }

  @Test(
    "the scan: no value the page does not print, and what was not read is reported",
    arguments: stems)
  func scanned(stem: String) async throws {
    let (result, report) = try await Self.read(stem, scan: true)
    let summary = report.summary
    #expect(result.extraction.source == .ocrTranscribed)
    #expect(summary.silentErrors == 0, "coded and wrong: \(summary.inexactCodes)")
    #expect(summary.spurious == 0, "a value with no row of the sheet behind it")
    #expect(summary.exact >= Self.scanFloor[stem] ?? 0, "exact: \(summary.exact)")
    // A row that was not found is a line the person is shown, not a row
    // that vanished. Two lines of slack for a row the recogniser returned
    // no part of.
    #expect(summary.found + summary.unreadLines >= summary.truthRows - 2)
    #expect(report.labDate != .wrong)
    // A limit is the printed range's or none: `74-9ął` was 74 to 9 for
    // Glukose and `35 - 5ął` 35 to 5 for Albumin before 2026-12-10.
    #expect(try Self.wrongLimits(stem, result.extraction).isEmpty)
  }

  /// Rows whose limits are not the ones the truth file's printed range
  /// gives. A row with no limits is not wrong: its range is shown as read.
  static func wrongLimits(_ stem: String, _ extraction: ExtractionResult) throws -> [String] {
    let rows = try truth(stem).rows
    let raws = extraction.coded.map(\.raw) + extraction.unmapped.map(\.raw)
    return raws.compactMap { raw in
      guard raw.referenceLow != nil || raw.referenceHigh != nil,
        let row = rows.first(where: {
          Analytes.normaliseLabel($0.label) == Analytes.normaliseLabel(raw.label)
            && ExtractionAccuracy.sameNumber($0.value, raw.value)
        }),
        let printed = row.referenceText
      else { return nil }
      let expected = LabLineParser.parseReferenceRange(printed)
      let got = LabLineParser.ReferenceRange(low: raw.referenceLow, high: raw.referenceHigh)
      return got == expected ? nil : "\(raw.label): \(raw.referenceText ?? "-")"
    }
  }

  @Test("a cumulative report is read for its newest date, not for the first number behind the range")
  func cumulative() async throws {
    let (result, _) = try await Self.read("cumulative-report", scan: false)
    let coded = result.extraction.coded
    // 12.11.2025: 236, 11.02.2026: 201, 14.05.2026: 178.
    #expect(coded.first { $0.coding.loinc == "2093-3" }?.raw.value == 178)
    #expect(coded.first { $0.coding.loinc == "4548-4" }?.raw.value == 6.8)
    // Not repeated at the second visit: the blank does not shift the third.
    #expect(coded.first { $0.coding.loinc == "3016-3" }?.raw.value == 2.05)
    // Not measured at the newest visit at all. Its result of 12.11.2025 is
    // not this report's, so it is not a value here; the row is reported.
    #expect(!coded.contains { $0.coding.loinc == "2132-9" })
    #expect(result.extraction.suspiciousLines.contains { $0.contains("Vitamin B12") })
  }

  /// Until 2026-12-09 these six rows were offered for review: the dictionary
  /// had no `fT3` and `fT4` and no English name for the other four. What an
  /// unknown name does is `LabLineParserTests`' to say.
  @Test("the names the dictionary learned are coded, each by the unit its sheet prints")
  func learnedNames() async throws {
    let (german, _) = try await Self.read("unit-first-report", scan: false)
    #expect(german.extraction.unmapped.isEmpty)
    #expect(german.extraction.coded.first { $0.coding.loinc == "3051-0" }?.raw.value == 3.1)
    #expect(german.extraction.coded.first { $0.coding.loinc == "3024-7" }?.raw.value == 1.2)
    let (english, _) = try await Self.read("english-report", scan: false)
    #expect(english.extraction.unmapped.isEmpty)
    let expected: [(String, Double)] = [
      ("2951-2", 140), ("2823-3", 4.4), ("14682-9", 82), ("14647-2", 5.6),
    ]
    for (loinc, value) in expected {
      #expect(english.extraction.coded.first { $0.coding.loinc == loinc }?.raw.value == value)
    }
  }

  @Test("a flag beside a result is not part of it, and a result below the limit keeps its sign")
  func flagsAndLimits() async throws {
    let (classic, _) = try await Self.read("classic-lab-report", scan: false)
    let platelets = classic.extraction.coded.first { $0.coding.loinc == "777-3" }
    #expect(platelets?.raw.value == 388)
    #expect(platelets?.raw.comparator == nil)
    let crp = classic.extraction.coded.first { $0.coding.loinc == "1988-5" }
    #expect(crp?.raw.value == 0.6)
    #expect(crp?.raw.comparator == .lessThan)
    #expect(crp?.raw.referenceHigh == 5)
    // `19,4 -` in the result's own cell.
    let (unitFirst, _) = try await Self.read("unit-first-report", scan: false)
    #expect(unitFirst.extraction.coded.first { $0.coding.loinc == "62292-8" }?.raw.value == 19.4)
  }

  @Test("both pages of a report are read, the header printed again on the second")
  func twoPages() async throws {
    let (result, report) = try await Self.read("two-page-report", scan: false)
    #expect(result.pages.count == 2)
    #expect(report.summary.truthRows == 40)
    #expect(result.extraction.coded.count == 40)
  }

  @Test("the readings of two different columns contradict; one misread digit does not")
  func contradiction() {
    func reading(_ text: String) -> ExtractionResult {
      LabLineParser.extract(text, source: .labIssuedDigital)
    }
    let newest = reading(
      "Natrium 140 mmol/l 136 - 145\nKalium 4,5 mmol/l 3,5 - 5,1\nKreatinin 0,86 mg/dl 0,50 - 0,90\n"
        + "Harnstoff 31 mg/dl 17 - 43")
    let oldest = reading(
      "Natrium 141 mmol/l 136 - 145\nKalium 4,6 mmol/l 3,5 - 5,1\nKreatinin 0,88 mg/dl 0,50 - 0,90\n"
        + "Harnstoff 31 mg/dl 17 - 43")
    let oneDigit = reading(
      "Natrium 140 mmol/l 136 - 145\nKalium 4,5 mmol/l 3,5 - 5,1\nKreatinin 0,96 mg/dl 0,50 - 0,90\n"
        + "Harnstoff 31 mg/dl 17 - 43")
    let twoRows = reading("Natrium 141 mmol/l 136 - 145\nKalium 4,6 mmol/l 3,5 - 5,1")
    #expect(newest.coded.count == 4)
    #expect(PageExtraction.contradicts(oldest, newest))
    #expect(!PageExtraction.contradicts(oneDigit, newest))
    #expect(!PageExtraction.contradicts(twoRows, newest), "two shared rows are too few to say")
    #expect(!PageExtraction.contradicts(newest, newest))
  }

  #if canImport(PDFKit)
    @Test("every PDF in the folder is one this tool drew, and nothing else is in it")
    func onlyDrawnSheets() throws {
      // The folder is excepted from the rule that keeps PDFs out of the
      // repository. This is what keeps a real report out of the folder.
      let expected = Set(Self.stems.flatMap { ["\($0).pdf", "\($0)-scan.pdf", "\($0).truth.json"] })
      let present = Set(try FileManager.default.contentsOfDirectory(atPath: Self.directory.path))
      #expect(present.subtracting([".DS_Store"]) == expected)
      for name in expected where name.hasSuffix(".pdf") {
        let document = try #require(PDFDocument(data: Self.fixture(name)))
        let creator = document.documentAttributes?[PDFDocumentAttribute.creatorAttribute] as? String
        #expect(creator == "Klarbefund SampleSheet", "\(name)")
      }
    }
  #endif
}
