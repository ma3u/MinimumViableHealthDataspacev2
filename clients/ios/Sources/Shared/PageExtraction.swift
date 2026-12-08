import Foundation

/// What one recognised page yields, by whichever reader explains it better.
///
/// Two readers look at every page. The established one takes the rows a
/// table recogniser found and the line grammar for the rest. `SheetLayout`
/// finds the table from the geometry of the text alone and reads it by what
/// each column holds. Neither is trusted blindly: the reading that codes
/// more values is kept, and between two that code the same number, the one
/// that offers fewer rows it could not code. After that the page decides:
/// where a printed header names the result column, the reading by columns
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
    if byLayout.coded.count != established.coded.count {
      return byLayout.coded.count > established.coded.count ? byLayout : nil
    }
    if byLayout.unmapped.count != established.unmapped.count {
      return byLayout.unmapped.count < established.unmapped.count ? byLayout : nil
    }
    // A line reported as unread is not a fault of the reading that reports
    // it: on a page turned by one degree the recogniser lost a result, the
    // grammar dropped the row without a word and the table named it.
    if sheet.columns.contains(where: { $0.role == .value && $0.header != nil }) { return byLayout }
    return byLayout.suspiciousLines.count < established.suspiciousLines.count ? byLayout : nil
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
      result = result.merging(LabLineParser.extract(leftovers, source: source))
    }
    return result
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
      result = result.merging(LabLineParser.extract(rest, source: source))
    }
    return result
  }
}
