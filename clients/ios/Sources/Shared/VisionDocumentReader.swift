/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import CoreGraphics
import Foundation
import Vision

/// Runs both Vision passes over a page and hands the result to the reconciler.
///
/// The two requests are independent, so they run concurrently: on a multi-page
/// scan the table pass is the slower of the two and waiting for it twice over
/// would be the whole cost of the hybrid.
///
/// Both passes are configured identically and deliberately:
///
/// - **Language correction off.** A model that "corrects" `Lp(a)`, or a German
///   decimal comma, is actively harmful on a lab sheet. This is the same
///   decision the text-only path already made, repeated here so the two passes
///   cannot disagree because of it.
/// - **German and English.** German sheets carry English analyte names.
///
/// Nothing here reaches the network. Both requests are on-device.
public enum VisionDocumentReader {

  public struct PageReading: Sendable {
    public let rows: [DocumentReconciler.Row]
    public let orphanedFragments: [DocumentReconciler.TextFragment]
    /// Every fragment the text pass found, in reading order. Used as the
    /// fallback when a page holds no table at all.
    public let plainText: String
    public let tableCount: Int
    /// What the table pass saw, before reconciliation. Kept so a scan can be
    /// replayed on a Mac from its diagnostics record without the image.
    public let cells: [DocumentReconciler.Cell]
    /// What the text pass saw, before reconciliation. Same reason.
    public let fragments: [DocumentReconciler.TextFragment]
    public let imageWidth: Int
    public let imageHeight: Int

    public var repairedCellCount: Int {
      rows.reduce(0) { $0 + $1.cells.filter { $0.origin != .document }.count }
    }
  }

  private static let languages = [
    Locale.Language(identifier: "de-DE"),
    Locale.Language(identifier: "en-US"),
  ]

  /// Reads one page. `page` is 1-based and is stamped onto every region.
  public static func read(_ image: CGImage, page: Int) async throws -> PageReading {
    async let tables = recogniseTables(image, page: page)
    async let fragments = recogniseFragments(image, page: page)
    let (cells, tableCount) = try await tables
    let text = await secondLook(image, fragments: try await fragments, page: page)

    let result = DocumentReconciler.reconcile(cells: cells, fragments: text)
    return PageReading(
      rows: result.rows,
      orphanedFragments: result.orphanedFragments,
      plainText: readingOrder(text),
      tableCount: tableCount,
      cells: cells,
      fragments: text,
      imageWidth: image.width,
      imageHeight: image.height
    )
  }

  /// Where the text recogniser runs. Not on Swift's own threads: a
  /// `VNImageRequestHandler` blocks the thread it is called on, the
  /// recogniser inside it waits for work it hands to those same threads, and
  /// there are as many of them as the machine has cores. Ten pages read at
  /// once, each holding one, and none is left to do the work the first is
  /// waiting for (2026-12-09: the test suite stood still for three hours,
  /// every thread in `recogniseBand`). Vision reads one picture at a time
  /// whoever asks, so a queue of its own costs nothing.
  private static let recogniser = DispatchQueue(
    label: "red.mabu.klarbefund.text-recogniser", qos: .userInitiated)

  /// Runs blocking work on the recogniser's queue and waits for it without
  /// holding a thread.
  static func offThePool<T: Sendable>(_ work: @escaping @Sendable () throws -> T) async throws -> T {
    try await withCheckedThrowingContinuation { continuation in
      recogniser.async { continuation.resume(with: Result { try work() }) }
    }
  }

  // MARK: - The table pass

  private static func recogniseTables(
    _ image: CGImage, page: Int
  ) async throws -> ([DocumentReconciler.Cell], Int) {
    var request = RecognizeDocumentsRequest()
    request.textRecognitionOptions.recognitionLanguages = languages
    request.textRecognitionOptions.useLanguageCorrection = false

    let observations = try await request.perform(on: image)

    var cells: [DocumentReconciler.Cell] = []
    var tableCount = 0
    // Row indices are made unique across tables on the page, so two tables
    // never collapse into each other when the rows are regrouped.
    var rowOffset = 0

    for observation in observations {
      for table in observation.document.tables {
        tableCount += 1
        var maxRow = 0
        for (rowIndex, row) in table.rows.enumerated() {
          for cell in row {
            let column = cell.columnRange.lowerBound
            cells.append(
              DocumentReconciler.Cell(
                text: cell.content.text.transcript,
                region: region(cell.content.boundingRegion, page: page),
                row: rowOffset + rowIndex,
                column: column
              ))
          }
          maxRow = Swift.max(maxRow, rowIndex)
        }
        rowOffset += maxRow + 1
      }
    }
    return (cells, tableCount)
  }

  // MARK: - The text pass

  /// Deliberately the **legacy** `VNRecognizeTextRequest`, not the Swift
  /// `RecognizeTextRequest` that replaced it.
  ///
  /// This is not nostalgia, it is the measurement the hybrid rests on. On the
  /// synthetic German lab sheet in `VisionDocumentReaderTests`, asked for the
  /// same row:
  ///
  ///     legacy VNRecognizeTextRequest   'HbA1c' '5,4' '%' '4,0 - 6,0'
  ///     Swift RecognizeTextRequest      'HbA1c' '5,4'     '4,0 - 6,0'
  ///
  /// The new stack drops the lone `%`, with or without language pinning, and
  /// `RecognizeDocumentsRequest` sits on that same stack so it drops it too.
  /// The old engine reads it. Since the unit selects the LOINC code, `%` is
  /// 4548-4 and `mmol/mol` is 59261-8, that single character decides whether
  /// an HbA1c row can be coded at all.
  ///
  /// So the two passes are not two views of one engine, they are two engines,
  /// and that is the whole reason reconciling them recovers anything.
  ///
  /// The risk this accepts: `VNRecognizeTextRequest` is superseded and could be
  /// removed in a future SDK. `hbA1cSurvivesWithItsUnit` asserts the outcome
  /// rather than the mechanism, so it will fail loudly if that happens, and it
  /// will pass without changes if the new stack is fixed and this is swapped
  /// back.
  static func recogniseFragments(
    _ image: CGImage, page: Int
  ) async throws -> [DocumentReconciler.TextFragment] {
    let bands = bandCount(for: image)
    guard bands > 1 else {
      let whole = try await offThePool { try recogniseBand(image, page: page) }
      // A full page photographed close is still more than the downsampled
      // copy Vision reads can resolve: on a real practice lab sheet, 1870 by
      // 2354 pixels, the whole-page pass returned no fragment for most of
      // the value column, and two halves read every one of them. So a large
      // page is read in halves too, and the halves are kept only when they
      // find clearly more numbers. An ordinary scan keeps its whole-page
      // reading, and with it every measurement made on one.
      guard image.height >= 2000 else { return whole }
      let halves = try await recogniseBands(image, page: page, bands: 2)
      return numbers(in: halves) > numbers(in: whole) + max(3, numbers(in: whole) / 6)
        ? halves : whole
    }
    return try await recogniseBands(image, page: page, bands: bands)
  }

  /// How many crops of one page are read a second time, at most. A look costs
  /// about 40 ms, so two seconds; a page that needs more than this many was
  /// not read at all, and looking at it line by line would not make it one
  /// that was.
  static let secondLooks = 48

  /// Reads again, enlarged, the cells the page's own reading came back from
  /// empty-handed, and returns the fragments with what was found there.
  ///
  /// Vision reads a downsampled copy of the page, and what falls out of it is
  /// not predictable: on the synthetic practice sheet at 200 dpi it was five
  /// names out of 22, each of them between two names that were read, and on
  /// the other synthetic layouts the short units. The rest of those rows was
  /// there, so the app could say that a line was missing and not what it was
  /// a line of. The table knows where such a cell stands (`SheetLayout.Gap`),
  /// and a crop of that one cell is read whole.
  ///
  /// What a look may add is narrow (`kept`), and it is never a result.
  static func secondLook(
    _ image: CGImage, fragments: [DocumentReconciler.TextFragment], page: Int
  ) async -> [DocumentReconciler.TextFragment] {
    let aspect = PageExtraction.aspect(width: image.width, height: image.height)
    var current = fragments
    var looks = 0
    // Twice: a row whose name was found on the first round is a row from
    // then on, and only then is it seen to have no unit.
    for _ in 0..<2 {
      guard let sheet = SheetLayout.read(current, aspect: aspect), !sheet.gaps.isEmpty else {
        return current
      }
      let before = current
      for gap in sheet.gaps {
        for (crop, magnification) in attempts(at: gap, imageHeight: image.height) {
          guard looks < secondLooks else { return current }
          looks += 1
          let found =
            (try? await offThePool {
              reread(
                image, x: crop.x, y: crop.y, width: crop.width, height: crop.height, page: page,
                magnification: magnification)
            }) ?? []
          let after = kept(found, for: gap, among: current)
          if after != current {
            current = after
            break
          }
        }
      }
      if current == before { break }
    }
    return current
  }

  /// The crops one gap is looked at through, in order, until one of them
  /// reads something that may be kept.
  ///
  /// Each at the size that makes a line of print some forty pixels tall,
  /// where the recogniser stops losing thin letters, and once more at
  /// another size: which of the two reads a piece is not something the
  /// picture tells in advance. A name can be as wide as its column. A unit
  /// is looked for in its own column first, then from gutter to gutter, and
  /// last on its line alone, which is what it took to read an `fl`.
  static func attempts(at gap: SheetLayout.Gap, imageHeight: Int) -> [(SourceRegion, Int)] {
    func fitted(_ crop: SourceRegion) -> Int {
      let pixels = max(1, Double(imageHeight) * crop.height)
      return min(6, max(2, Int((120 / pixels).rounded(.up))))
    }
    func other(_ crop: SourceRegion) -> Int {
      let size = fitted(crop)
      return size > 2 ? size - 1 : 3
    }
    var out: [(SourceRegion, Int)] = []
    switch gap.kind {
    case .name:
      out = [(gap.region, fitted(gap.region)), (gap.region, other(gap.region))]
    case .unit, .range:
      let narrow = gap.narrow
      let line = SourceRegion(
        page: narrow.page, x: narrow.x, y: narrow.y + narrow.height / 8, width: narrow.width,
        height: narrow.height * 3 / 4)
      out = [
        (narrow, fitted(narrow)), (gap.region, fitted(gap.region)), (narrow, other(narrow)),
        (gap.region, other(gap.region)), (line, 2),
      ]
    }
    return out.filter { $0.0.width > 0 && $0.0.height > 0 }
  }

  /// The page's fragments with what a second look at one cell may add.
  ///
  /// Only what stands on the gap's own line counts; the crop is taller than
  /// the line and catches half of its neighbours.
  ///
  /// - A **name** is added only where the first reading has nothing, and
  ///   only with two letters in it, so the edge of a table's rule is not
  ///   taken for a name. It goes through the dictionary like any other: one
  ///   the dictionary does not know is offered uncoded, never filed.
  /// - A **unit** is added only when the dictionary knows it as a unit, with
  ///   the litre a recogniser drops or misreads (`U/`, `UЛ`) allowed for. It then takes the
  ///   place of what the first reading had in that cell and could not use,
  ///   `UA` for `U/l`; a piece that reaches into another column is left
  ///   alone, and so is the cell.
  /// - A **range** is added only when it completes the one the first reading
  ///   cut short (`completes`): its limits can be read (`limitsAreLegible`),
  ///   its first number is the first reading's, and its last begins with the
  ///   digits the first reading had there. `74-9ął` becomes `74 - 99`, never
  ///   `74 - 89` or `70 - 99`. It then takes the place of the cell's pieces,
  ///   on the same terms as a unit.
  static func kept(
    _ found: [DocumentReconciler.TextFragment], for gap: SheetLayout.Gap,
    among fragments: [DocumentReconciler.TextFragment]
  ) -> [DocumentReconciler.TextFragment] {
    func overlaps(_ a: SourceRegion, _ b: SourceRegion) -> Bool {
      min(a.maxX, b.maxX) - max(a.x, b.x) > 0
        && min(a.maxY, b.maxY) - max(a.y, b.y) > 0.5 * min(a.height, b.height)
    }
    func isUnit(_ text: String) -> Bool {
      let unit = DocumentReconciler.collapsingWhitespace(text)
      guard !unit.isEmpty, unit.count <= 16 else { return false }
      return SheetLayout.unitSpellings(unit).contains { Analytes.normaliseUnit($0) != nil }
    }
    var current = fragments
    for piece in found where gap.holds(piece.region) {
      switch gap.kind {
      case .name:
        guard piece.text.filter(\.isLetter).count >= 2,
          !current.contains(where: { overlaps($0.region, piece.region) })
        else { continue }
        current.append(piece)
      case .unit:
        guard isUnit(piece.text) else { continue }
        let inTheWay = current.indices.filter { overlaps(current[$0].region, piece.region) }
        // What stood there is replaced only when it is the cell's own and
        // not a unit itself.
        guard
          inTheWay.allSatisfy({
            gap.contains(current[$0].region) && gap.holds(current[$0].region)
              && !isUnit(current[$0].text)
          })
        else { continue }
        for index in inTheWay.reversed() { current.remove(at: index) }
        current.append(piece)
      case .range:
        let inTheWay = current.indices.filter { overlaps(current[$0].region, piece.region) }
        let before = inTheWay.sorted { current[$0].region.x < current[$1].region.x }
          .map { current[$0].text }.joined(separator: " ")
        guard !inTheWay.isEmpty, completes(piece.text, before),
          inTheWay.allSatisfy({ gap.contains(current[$0].region) && gap.holds(current[$0].region) })
        else { continue }
        for index in inTheWay.reversed() { current.remove(at: index) }
        current.append(piece)
      }
    }
    return current
  }

  /// True when `again` is `first` with what the recogniser cut off put back:
  /// a range whose limits can be read, of the same form (an interval or the
  /// same bound), with the same first number, and a last number that begins
  /// with the digits `first` had there.
  static func completes(_ again: String, _ first: String) -> Bool {
    guard LabLineParser.limitsAreLegible(again),
      LabLineParser.limitsAreLegible(first) == false
    else { return false }
    let range = LabLineParser.parseReferenceRange(again)
    let was = LabLineParser.parseReferenceRange(first)
    // The same form: an interval stays one, a bound stays the same bound.
    guard range.low != nil || range.high != nil,
      (range.low == nil) == (was.low == nil), (range.high == nil) == (was.high == nil)
    else { return false }
    func numbers(_ text: String) -> [String] {
      text.matches(of: /\d[\d.,]*/).map {
        String($0.output).replacingOccurrences(of: ",", with: ".")
          .trimmingCharacters(in: CharacterSet(charactersIn: "."))
      }
    }
    let new = numbers(again)
    let old = numbers(first)
    guard let newFirst = new.first, let oldFirst = old.first, newFirst == oldFirst else {
      return false
    }
    // A bound has one number, and it is the same.
    if new.count == 1 { return true }
    guard old.count >= 2, !old[1].isEmpty else { return false }
    return new[1].hasPrefix(old[1])
  }

  /// How many fragments carry a digit: the measure of a reading's yield.
  static func numbers(in fragments: [DocumentReconciler.TextFragment]) -> Int {
    fragments.filter { $0.text.contains(where: \.isNumber) }.count
  }

  static func recogniseBands(
    _ image: CGImage, page: Int, bands: Int
  ) async throws -> [DocumentReconciler.TextFragment] {
    // Overlapping bands, so a line sitting on a boundary is read whole in at
    // least one of them.
    var collected: [DocumentReconciler.TextFragment] = []
    let height = Double(image.height)
    let bandHeight = height / Double(bands)
    let overlap = bandHeight * 0.12
    for index in 0..<bands {
      let top = max(0, Double(index) * bandHeight - overlap)
      let bottom = min(height, Double(index + 1) * bandHeight + overlap)
      let rect = CGRect(x: 0, y: top, width: Double(image.width), height: bottom - top)
      guard let cropped = image.cropping(to: rect) else { continue }
      let fragments = try await offThePool { try recogniseBand(cropped, page: page) }
      // Vision's origin is the bottom left of whatever it was given, so a
      // band's coordinates have to be lifted back onto the whole page. Getting
      // this wrong puts a citation on a different analyte, which on a lab sheet
      // is a different test.
      let scale = rect.height / height
      let offset = (height - rect.maxY) / height
      collected.append(
        contentsOf: fragments.map { fragment in
          DocumentReconciler.TextFragment(
            text: fragment.text,
            region: SourceRegion(
              page: page,
              x: fragment.region.x,
              y: offset + fragment.region.y * scale,
              width: fragment.region.width,
              height: fragment.region.height * scale),
            confidence: fragment.confidence)
        })
    }
    return deduplicated(collected)
  }

  /// How many horizontal bands a page should be read in.
  ///
  /// Vision works on a downsampled copy, so on a tall image small print falls
  /// below what it can resolve. Measured on a photograph holding **two A4
  /// pages in one file** (#186, 1206x2098): the whole image yielded 152
  /// fragments and 7 decimal values, its top half alone 165 fragments and 12.
  /// The result column of the upper page was not read at all, and not one
  /// value on the sheet could be coded.
  ///
  /// A4 is 1.41 tall, and a hand-held photograph of one page stays near that,
  /// so anything meaningfully taller is more page than Vision is being given
  /// credit for. An ordinary single page is unaffected, which keeps the skew
  /// and degradation measurements in `ScanningTests` comparable.
  static func bandCount(for image: CGImage) -> Int {
    guard image.width > 0 else { return 1 }
    let aspect = Double(image.height) / Double(image.width)
    guard aspect > 1.5 else { return 1 }
    return min(6, Int((aspect / 1.2).rounded(.up)))
  }

  /// Drops the duplicates the overlap produces, keeping the more confident.
  ///
  /// Two bands read the lines they share, and not always alike: `mU/I` in
  /// one and `mUЛ` in the other, at the same place. Kept side by side they
  /// are a cell that says `mUЛ mU/I`, which is no unit, and the row is
  /// offered uncoded. So two pieces that cover each other are one piece of
  /// print whatever each was read as, and the one in the sheet's own script
  /// is kept before the more confident one.
  static func deduplicated(_ fragments: [DocumentReconciler.TextFragment])
    -> [DocumentReconciler.TextFragment]
  {
    func covers(_ a: SourceRegion, _ b: SourceRegion) -> Bool {
      let width = min(a.maxX, b.maxX) - max(a.x, b.x)
      let height = min(a.maxY, b.maxY) - max(a.y, b.y)
      guard width > 0, height > 0 else { return false }
      let shared = width * height
      let joined = a.width * a.height + b.width * b.height - shared
      return joined > 0 && shared / joined > 0.6
    }
    func rank(_ fragment: DocumentReconciler.TextFragment) -> Double {
      (fragment.confidence ?? 0) - (DocumentReconciler.hasForeignScript(fragment.text) ? 2 : 0)
    }
    var kept: [DocumentReconciler.TextFragment] = []
    for fragment in fragments.sorted(by: { rank($0) > rank($1) }) {
      let duplicate = kept.contains { other in
        covers(other.region, fragment.region)
          || (other.text == fragment.text
            && abs(other.region.midY - fragment.region.midY)
              < max(other.region.height, fragment.region.height)
            && abs(other.region.midX - fragment.region.midX)
              < max(other.region.width, fragment.region.width))
      }
      if !duplicate { kept.append(fragment) }
    }
    return kept
  }

  /// Reads one small part of a page again, enlarged.
  ///
  /// A body-composition scale prints its value axis as single digits a few
  /// pixels tall. The ordinary pass walks straight past them, and without the
  /// axis a chart has no scale, so its points cannot be turned into values at
  /// all. Cropping that strip and enlarging it four times over gives the
  /// recogniser something it can read, and the coordinates are mapped back so
  /// the rest of the pipeline never knows the difference.
  public static func reread(
    _ image: CGImage, x: Double, y: Double, width: Double, height: Double,
    page: Int, magnification: Int = 6
  ) -> [DocumentReconciler.TextFragment] {
    let pixelWidth = Int(Double(image.width) * width)
    let pixelHeight = Int(Double(image.height) * height)
    guard pixelWidth > 8, pixelHeight > 8 else { return [] }
    // Vision's y counts from the bottom; a CGImage crop counts from the top.
    let crop = CGRect(
      x: Double(image.width) * x, y: Double(image.height) * (1 - y - height),
      width: Double(pixelWidth), height: Double(pixelHeight))
    guard let cut = image.cropping(to: crop) else { return [] }

    let bigWidth = pixelWidth * magnification
    let bigHeight = pixelHeight * magnification
    guard
      let context = CGContext(
        data: nil, width: bigWidth, height: bigHeight, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
    else { return [] }
    context.interpolationQuality = .high
    context.draw(cut, in: CGRect(x: 0, y: 0, width: bigWidth, height: bigHeight))
    guard var enlarged = context.makeImage() else { return [] }
    // A value axis is printed light grey on white. Enlarging it does not make
    // it darker, and the recogniser walks past faint digits whatever size
    // they are, so the crop's own range is stretched to black and white.
    if let stretched = contrastStretched(enlarged, width: bigWidth, height: bigHeight) {
      enlarged = stretched
    }

    let found = (try? recogniseBand(enlarged, page: page)) ?? []
    return found.map { fragment in
      DocumentReconciler.TextFragment(
        text: fragment.text,
        region: SourceRegion(
          page: page,
          x: x + fragment.region.x * width,
          y: y + fragment.region.y * height,
          width: fragment.region.width * width,
          height: fragment.region.height * height),
        confidence: fragment.confidence)
    }
  }

  /// Pulls the darkest tenth of a crop to black and the lightest to white.
  private static func contrastStretched(_ image: CGImage, width: Int, height: Int) -> CGImage? {
    var pixels = [UInt8](repeating: 0, count: width * height)
    guard
      let reader = CGContext(
        data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
    else { return nil }
    reader.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))

    var sorted = pixels
    sorted.sort()
    guard sorted.count > 100 else { return nil }
    let dark = Double(sorted[sorted.count / 10])
    let light = Double(sorted[sorted.count * 9 / 10])
    guard light - dark > 4 else { return nil }
    for index in pixels.indices {
      let scaled = (Double(pixels[index]) - dark) / (light - dark) * 255
      pixels[index] = UInt8(max(0, min(255, scaled)))
    }
    guard
      let writer = CGContext(
        data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
    else { return nil }
    return writer.makeImage()
  }

  private static func recogniseBand(
    _ image: CGImage, page: Int
  ) throws -> [DocumentReconciler.TextFragment] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    request.recognitionLanguages = languages.map(\.maximalIdentifier)

    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])

    return (request.results ?? []).compactMap { observation in
      guard let candidate = observation.topCandidates(1).first else { return nil }
      let box = observation.boundingBox
      return DocumentReconciler.TextFragment(
        text: candidate.string,
        region: SourceRegion(
          page: page, x: box.origin.x, y: box.origin.y, width: box.width, height: box.height),
        confidence: Double(candidate.confidence)
      )
    }
  }

  // MARK: - Helpers

  private static func region(_ normalised: NormalizedRegion, page: Int) -> SourceRegion {
    let box = normalised.boundingBox
    return SourceRegion(
      page: page,
      x: box.origin.x,
      y: box.origin.y,
      width: box.width,
      height: box.height
    )
  }

  /// How close two fragments must be vertically to belong to the same row.
  ///
  /// A fixed fraction of the image height cannot be right for every input, and
  /// getting it wrong loses whole columns. Measured on a photograph of a
  /// practice-software printout holding **two pages in one image** (#186): at
  /// the old fixed 0.01, one page's line spacing was smaller than the
  /// tolerance, neighbouring rows merged, and the result column ended up on
  /// the wrong line for most of the sheet. Not one value was coded.
  ///
  /// The scale-free answer is the text itself: a line is about as tall as the
  /// characters on it, so the median fragment height is the unit to measure in,
  /// whatever the page count or the resolution. The bounds keep a page of
  /// enormous headings or of noise from producing something absurd.
  static func rowTolerance(_ fragments: [DocumentReconciler.TextFragment]) -> Double {
    let heights = fragments.map(\.region.height).filter { $0 > 0 }.sorted()
    guard !heights.isEmpty else { return 0.01 }
    let median = heights[heights.count / 2]
    return min(0.012, max(0.002, median * 0.6))
  }

  /// Groups fragments into lines the way the text-only path does.
  ///
  /// Only used when a page has no table. Vision returns text in reading order
  /// but without column structure, so without this an analyte, its value and
  /// its unit arrive as three separate lines and the grammar sees no
  /// measurement at all.
  public static func readingOrder(
    _ fragments: [DocumentReconciler.TextFragment], tolerance: Double? = nil
  ) -> String {
    let tolerance = tolerance ?? rowTolerance(fragments)
    var rows: [(y: Double, parts: [(x: Double, text: String)])] = []
    for fragment in fragments.sorted(by: { $0.region.midY > $1.region.midY }) {
      let y = fragment.region.midY
      if let index = rows.firstIndex(where: { abs($0.y - y) < tolerance }) {
        rows[index].parts.append((fragment.region.x, fragment.text))
      } else {
        rows.append((y, [(fragment.region.x, fragment.text)]))
      }
    }
    return rows
      .map { $0.parts.sorted { $0.x < $1.x }.map(\.text).joined(separator: "  ") }
      .joined(separator: "\n")
  }
}
