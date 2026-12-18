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

/// What one recognised page yields, by whichever reader explains it better.
///
/// Two readers look at every page. The established one takes the rows a
/// table recogniser found and the line grammar for the rest. `SheetLayout`
/// finds the table from the geometry of the text alone and reads it by what
/// each column holds. Neither is trusted blindly: the reading that codes
/// more values is kept, and between two that code the same number, the one
/// that offers fewer rows it could not code. Before either count, and after
/// both, the page decides: where a printed header names the result column
/// and the two readings give the same analytes different results, they read
/// different columns, and the header's is the report's (a cumulative report
/// read by the grammar is the oldest visit, every row of it). The same
/// holds, header or not, where the table has a result column with numbers
/// in it and the other reading filed as a result the limit of a row whose
/// result cell is empty (a test listed and not measured). And between
/// two readings equal in both counts, the reading by columns
/// stands, because it is the page's own word for what each number is (an
/// earlier result printed behind the range is then not part of the range,
/// and a name whose result was not read is reported rather than dropped).
/// Without a header the established reading stands unless the other leaves
/// fewer lines unread, so a sheet that read well before 2026-12-08 reads
/// the same now.
///
/// One function, because this used to be written out four times: in the
/// import, in the replay, in the replay tool and in the benchmark, and a
/// reader added to one of them would have been measured by none of the
/// others.
public enum PageExtraction {

  public static func extract(
    _ reading: VisionDocumentReader.PageReading, source: SourceKind
  ) -> ExtractionResult {
    extract(
      rows: reading.rows, orphans: reading.orphanedFragments, fragments: reading.fragments,
      plainText: reading.plainText,
      aspect: aspect(width: reading.imageWidth, height: reading.imageHeight), source: source)
  }

  /// The same from a diagnostics record, reconciled again from what both
  /// passes saw, so a replay reads a page exactly as the import did.
  public static func extract(_ page: ScanDiagnostics.Page, source: SourceKind) -> ExtractionResult {
    // A page imported from a PDF's own text layer has no passes to
    // reconcile, only the text that was parsed.
    if page.cells.isEmpty && page.fragments.isEmpty {
      return LabLineParser.extract(page.plainText, source: source)
    }
    let reconciled = DocumentReconciler.reconcile(cells: page.cells, fragments: page.fragments)
    return extract(
      rows: reconciled.rows, orphans: reconciled.orphanedFragments, fragments: page.fragments,
      plainText: VisionDocumentReader.readingOrder(page.fragments),
      aspect: aspect(width: page.imageWidth, height: page.imageHeight), source: source)
  }

  static func aspect(width: Int, height: Int) -> Double {
    // A fixture, or a record written before the size was kept, says 0 or 1
    // by 1: an A4 page then.
    guard width > 1, height > 1 else { return 1.414 }
    return Double(height) / Double(width)
  }

  static func extract(
    rows: [DocumentReconciler.Row], orphans: [DocumentReconciler.TextFragment],
    fragments: [DocumentReconciler.TextFragment], plainText: String, aspect: Double,
    source: SourceKind
  ) -> ExtractionResult {
    let established = established(rows: rows, orphans: orphans, plainText: plainText, source: source)
    guard let sheet = SheetLayout.read(fragments, aspect: aspect) else { return established }
    return preferred(sheet, over: established, source: source) ?? established
  }

  /// The table's reading when it is the better of the two, nil when the
  /// established one stands.
  static func preferred(
    _ sheet: SheetLayout.Reading, over established: ExtractionResult, source: SourceKind
  ) -> ExtractionResult? {
    let byLayout = coded(sheet, source: source)
    let headed = sheet.columns.contains { $0.role == .value && $0.header != nil }
    // More rows are not the better reading when they are rows of another
    // column. A cumulative report prints three visits side by side; the
    // grammar takes the first number behind the range, the oldest visit,
    // and codes every row of it, one more than the table does where a test
    // was not repeated. The header says which column is this report's.
    if headed, contradicts(established, byLayout) { return byLayout }
    // Nor are they the better reading when they are not results at all. A
    // form lists a test that was not measured with its range and an empty
    // result cell, `Amylase  <160  U/L`; the grammar files the limit as the
    // result, codes it, and so "codes more". The table has a result column
    // with numbers in it on this page, so it knows the cell is empty.
    if !sheet.values.isEmpty, filesRangesAsResults(established, sheet) { return byLayout }
    if byLayout.coded.count != established.coded.count {
      return byLayout.coded.count > established.coded.count ? byLayout : nil
    }
    if byLayout.unmapped.count != established.unmapped.count {
      return byLayout.unmapped.count < established.unmapped.count ? byLayout : nil
    }
    // A line reported as unread is not a fault of the reading that reports
    // it: on a page turned by one degree the recogniser lost a result, the
    // grammar dropped the row without a word and the table named it.
    if headed { return byLayout }
    return byLayout.suspiciousLines.count < established.suspiciousLines.count ? byLayout : nil
  }

  /// True when the two readings give most of the analytes they share a
  /// different result: they read different columns. Three shared analytes at
  /// least, so one misread digit is not a different column.
  static func contradicts(_ established: ExtractionResult, _ byLayout: ExtractionResult) -> Bool {
    var results: [String: Double] = [:]
    for value in byLayout.coded {
      if let code = value.coding.loinc { results[code] = value.raw.value }
    }
    var shared = 0
    var different = 0
    for value in established.coded {
      guard let code = value.coding.loinc, let other = results[code] else { continue }
      shared += 1
      if !ExtractionAccuracy.sameNumber(value.raw.value, other) { different += 1 }
    }
    return shared >= 3 && different * 2 > shared
  }

  /// True when the established reading holds, as a result, the limit the
  /// table prints in the range cell of a row whose result cell is empty.
  static func filesRangesAsResults(
    _ established: ExtractionResult, _ sheet: SheetLayout.Reading
  ) -> Bool {
    guard !sheet.rangesAlone.isEmpty else { return false }
    var limits: [String: [Double]] = [:]
    for row in sheet.rangesAlone {
      limits[Analytes.normaliseLabel(row.label), default: []] += numbers(in: row.reference)
    }
    let read = established.coded.map(\.raw) + established.unmapped.map(\.raw)
    return read.contains { raw in
      (limits[Analytes.normaliseLabel(raw.label)] ?? []).contains {
        ExtractionAccuracy.sameNumber($0, raw.value)
      }
    }
  }

  /// Every number a range prints, with a decimal comma or a point.
  static func numbers(in text: String) -> [Double] {
    var found: [Double] = []
    var rest = Substring(text)
    while let match = rest.range(of: #"\d+(?:[.,]\d+)?"#, options: .regularExpression) {
      if let number = Double(rest[match].replacingOccurrences(of: ",", with: ".")) {
        found.append(number)
      }
      rest = rest[match.upperBound...]
    }
    return found
  }

  /// The reading as it was before `SheetLayout`: table rows by column role
  /// or by the grammar, and the grammar over whatever fell outside a table.
  static func established(
    rows: [DocumentReconciler.Row], orphans: [DocumentReconciler.TextFragment], plainText: String,
    source: SourceKind
  ) -> ExtractionResult {
    if rows.isEmpty { return LabLineParser.extract(plainText, source: source) }
    var result = LabLineParser.extract(rows: rows, source: source)
    let leftovers = VisionDocumentReader.readingOrder(orphans)
    if !leftovers.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      result = result.merging(
        outsideTheTable(LabLineParser.extract(leftovers, source: source), beside: result))
    }
    return result
  }

  /// What the grammar read outside the table, without the tests the table
  /// already gave a result for.
  ///
  /// A table prints a test once. Text beside it that names the same test is
  /// that row read a second time, from pieces the table did not need, or a
  /// remark about it, and whatever number stands next to it there is not a
  /// second result. Measured on a published blood count (2026-12-09): the
  /// table read `Mean Platelet Volume  7.9  fL  7.5-11.0`, and the line left
  /// over, `Mean Platelet Volume  fL  7.5-11.0  15. An 'H' in this column`,
  /// gave the same test the value 15 from the number of a legend. While the
  /// name was unknown to the dictionary both were offered for review; once
  /// it was known, both were coded.
  static func outsideTheTable(_ outside: ExtractionResult, beside table: ExtractionResult)
    -> ExtractionResult
  {
    let inTable = Set(table.coded.map(\.coding.codeKey))
    guard !inTable.isEmpty else { return outside }
    return ExtractionResult(
      coded: outside.coded.filter { !inTable.contains($0.coding.codeKey) },
      unmapped: outside.unmapped, suspiciousLines: outside.suspiciousLines, source: outside.source)
  }

  /// The table read from its geometry, and the grammar over the text the
  /// table did not use. Nil when the page shows no table `SheetLayout` can
  /// be sure of.
  static func byLayout(
    _ fragments: [DocumentReconciler.TextFragment], aspect: Double = 1.414, source: SourceKind
  ) -> ExtractionResult? {
    guard let sheet = SheetLayout.read(fragments, aspect: aspect) else { return nil }
    return coded(sheet, source: source)
  }

  static func coded(_ sheet: SheetLayout.Reading, source: SourceKind) -> ExtractionResult {
    var result = LabLineParser.code(
      LabLineParser.ParseResult(values: sheet.values, suspiciousLines: sheet.unread),
      source: source)
    let rest = VisionDocumentReader.readingOrder(sheet.leftovers)
    if !rest.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      result = result.merging(
        outsideTheTable(LabLineParser.extract(rest, source: source), beside: result))
    }
    return result
  }
}
