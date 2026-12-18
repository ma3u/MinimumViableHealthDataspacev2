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
import Testing

@testable import Shared

/// A cell the recogniser came back from empty-handed is looked at again.
///
/// Measured on 2026-12-09 on the synthetic sheets, each drawn as a picture
/// the way an imported scan is: the practice's three-column list lost up to
/// 5 of its 22 names, and the five other layouts lost their short units,
/// `%`, `fl`, `U/l`. The result and the range of those rows were read, so
/// the rows were reported as unread, which is honest and of no use to the
/// person holding the paper. The table knows where the missing cell stands
/// (`SheetLayout.Gap`), and `VisionDocumentReader.secondLook` reads that one
/// cell again, enlarged.
///
/// What is tested here needs no recogniser: where a gap is, and what a look
/// may add. Never a result, never a name on its neighbour's line, never a
/// unit the dictionary does not know. The sheets themselves, read through
/// the recogniser, are in `SamplePracticeSheetTests` and `SampleReportsTests`.
@Suite("A cell that was not read is looked at again")
struct SecondLookTests {

  typealias Fragment = DocumentReconciler.TextFragment

  /// The practice's layout: unit in the name, range, result under a date.
  static func threeColumns(turned: Double = 0) -> [Fragment] {
    SheetLayoutTests.page(
      .init(columns: [.label, .reference, .value], unit: .inName, turned: turned))
  }

  /// A laboratory's layout with a unit column.
  static func withUnitColumn(turned: Double = 0) -> [Fragment] {
    SheetLayoutTests.page(.init(columns: [.label, .value, .unit, .reference], turned: turned))
  }

  static func read(_ fragments: [Fragment]) -> ExtractionResult {
    PageExtraction.extract(
      rows: [], orphans: fragments, fragments: fragments,
      plainText: VisionDocumentReader.readingOrder(fragments), aspect: 1.414,
      source: .ocrTranscribed)
  }

  // MARK: - Where a gap is

  @Test("a page that was read whole has no gap", arguments: [0.0, 1.5, -2.0])
  func wholePage(turned: Double) throws {
    for page in [Self.threeColumns(turned: turned), Self.withUnitColumn(turned: turned)] {
      let reading = try #require(SheetLayout.read(page))
      #expect(reading.gaps.isEmpty)
      #expect(reading.values.count == SheetLayoutTests.panel.count)
    }
  }

  @Test(
    "a result with its range and no name: the gap is the name's cell on that line",
    arguments: [0.0, 1.5, -2.0])
  func nameGap(turned: Double) throws {
    let page = Self.threeColumns(turned: turned)
    let lost = try #require(page.first { $0.text.hasPrefix("Kreatinin") })
    let above = try #require(page.first { $0.text.hasPrefix("HDL-Cholesterin") })
    let below = try #require(page.first { $0.text.hasPrefix("HbA1c") })
    let reading = try #require(SheetLayout.read(page.filter { $0 != lost }))

    #expect(reading.values.count == SheetLayoutTests.panel.count - 1)
    #expect(reading.unread.count == 1, "the line is reported until its name is found")
    let gap = try #require(reading.gaps.first)
    #expect(reading.gaps.count == 1)
    #expect(gap.kind == .name)
    // The crop holds the name where it was printed, and the line test tells
    // it from the names above and below, which the crop catches half of.
    #expect(gap.region.x <= lost.region.x && gap.region.maxX >= lost.region.maxX)
    #expect(gap.region.y <= lost.region.y && gap.region.maxY >= lost.region.maxY)
    #expect(gap.holds(lost.region))
    #expect(!gap.holds(above.region))
    #expect(!gap.holds(below.region))
    // It stops short of the next column.
    let range = try #require(page.first { $0.text.hasPrefix("0,70 - 1,20") })
    #expect(gap.region.maxX < range.region.x)
  }

  @Test("a row with its result and nothing in the unit column: the gap is the unit's cell")
  func unitGap() throws {
    let page = Self.withUnitColumn(turned: 1.0)
    let hba1c = try #require(page.first { $0.text == "HbA1c" })
    let lost = try #require(
      page.first { $0.text == "%" && abs($0.region.midY - hba1c.region.midY) < 0.01 })
    let reading = try #require(SheetLayout.read(page.filter { $0 != lost }))

    let gap = try #require(reading.gaps.first)
    #expect(reading.gaps.count == 1)
    #expect(gap.kind == .unit)
    #expect(gap.holds(lost.region))
    #expect(gap.contains(lost.region))
    // The narrow crop is the column as its read pieces mark it, inside the
    // wide one, and holds the unit as well.
    #expect(gap.narrow.x >= gap.region.x && gap.narrow.maxX <= gap.region.maxX)
    #expect(gap.narrow.x <= lost.region.x && gap.narrow.maxX >= lost.region.maxX)
  }

  @Test("a unit column holding what is no unit is a gap too", arguments: ["UA", "vn", "mg/al"])
  func unitThatIsNone(garbled: String) throws {
    let page = Self.withUnitColumn()
    let ferritin = try #require(page.first { $0.text == "Ferritin" })
    let changed = page.map { piece in
      piece.text == "ug/l" && abs(piece.region.midY - ferritin.region.midY) < 0.01
        ? Fragment(text: garbled, region: piece.region) : piece
    }
    let reading = try #require(SheetLayout.read(changed))
    #expect(reading.gaps.map(\.kind) == [.unit])
  }

  @Test("an empty result cell is not looked at again: nothing could check what was found there")
  func resultIsNeverAGap() throws {
    let page = Self.withUnitColumn()
    let kreatinin = try #require(page.first { $0.text == "Kreatinin" })
    let without = page.filter {
      !($0.text == "0,92" && abs($0.region.midY - kreatinin.region.midY) < 0.01)
    }
    let reading = try #require(SheetLayout.read(without))
    #expect(reading.gaps.isEmpty)
    #expect(reading.rangesAlone.map(\.label) == ["Kreatinin"])
  }

  // MARK: - What a look may add

  @Test("the name found in its cell completes the row: eight of eight, coded")
  func nameFound() throws {
    let page = Self.threeColumns(turned: 1.5)
    let lost = try #require(page.first { $0.text.hasPrefix("Kreatinin") })
    let first = page.filter { $0 != lost }
    #expect(Self.read(first).coded.count == SheetLayoutTests.panel.count - 1)

    let gap = try #require(SheetLayout.read(first)?.gaps.first)
    let second = VisionDocumentReader.kept([lost], for: gap, among: first)
    let result = Self.read(second)
    #expect(result.coded.count == SheetLayoutTests.panel.count)
    #expect(result.suspiciousLines.isEmpty)
    #expect(result.coded.first { $0.coding.loinc == "2160-0" }?.raw.value == 0.92)
  }

  @Test("a neighbour's name caught by the crop is not this row's name")
  func neighbourRefused() throws {
    let page = Self.threeColumns()
    let lost = try #require(page.first { $0.text.hasPrefix("Kreatinin") })
    let first = page.filter { $0 != lost }
    let gap = try #require(SheetLayout.read(first)?.gaps.first)

    // What a crop one line too tall returns: the row above, read again a
    // little off its place, and half of the row below.
    let above = try #require(page.first { $0.text.hasPrefix("HDL-Cholesterin") })
    let below = Fragment(
      text: "HDA1c [%]",
      region: SourceRegion(
        page: 1, x: lost.region.x, y: lost.region.y - 0.024, width: 0.08, height: 0.011))
    #expect(VisionDocumentReader.kept([above, below], for: gap, among: first) == first)
    // On the line, and still not a name: the edge of a rule read as a letter.
    let rule = Fragment(text: "I", region: lost.region)
    #expect(VisionDocumentReader.kept([rule], for: gap, among: first) == first)
  }

  @Test("a name is added only where the first reading has nothing")
  func nameNotOverAnother() throws {
    let page = Self.threeColumns()
    let lost = try #require(page.first { $0.text.hasPrefix("Kreatinin") })
    let first = page.filter { $0 != lost }
    let gap = try #require(SheetLayout.read(first)?.gaps.first)
    let already = first + [Fragment(text: "Kreatinin [mg/dl]", region: lost.region)]
    let again = Fragment(text: "Kreatinin [mg/dI]", region: lost.region)
    #expect(VisionDocumentReader.kept([again], for: gap, among: already) == already)
  }

  @Test(
    "a unit is kept when the dictionary knows it, the litre's usual misreadings allowed for",
    arguments: [("%", true), ("U/l", true), ("U/", true), ("UЛ", true), ("umoI/L", true),
      ("vn", false), ("UA", false), ("1", false), ("|", false)])
  func unitKept(text: String, kept: Bool) throws {
    let page = Self.withUnitColumn()
    let hba1c = try #require(page.first { $0.text == "HbA1c" })
    let lost = try #require(
      page.first { $0.text == "%" && abs($0.region.midY - hba1c.region.midY) < 0.01 })
    let first = page.filter { $0 != lost }
    let gap = try #require(SheetLayout.read(first)?.gaps.first)
    let found = Fragment(text: text, region: lost.region)
    let second = VisionDocumentReader.kept([found], for: gap, among: first)
    #expect(second.contains(found) == kept)
    #expect(second.count == first.count + (kept ? 1 : 0))
  }

  @Test("the unit found in its cell completes the row, and takes the place of what was no unit")
  func unitFound() throws {
    let page = Self.withUnitColumn()
    let ferritin = try #require(page.first { $0.text == "Ferritin" })
    let printed = try #require(
      page.first { $0.text == "ug/l" && abs($0.region.midY - ferritin.region.midY) < 0.01 })
    let garbled = Fragment(text: "UA", region: printed.region)
    let first = page.map { $0 == printed ? garbled : $0 }
    #expect(Self.read(first).coded.count == SheetLayoutTests.panel.count - 1)

    let gap = try #require(SheetLayout.read(first)?.gaps.first)
    let second = VisionDocumentReader.kept([printed], for: gap, among: first)
    #expect(!second.contains(garbled))
    #expect(second.count == first.count)
    let result = Self.read(second)
    #expect(result.coded.count == SheetLayoutTests.panel.count)
    #expect(result.coded.first { $0.coding.loinc == "2276-4" }?.raw.value == 210)
  }

  @Test("a unit does not replace a unit, nor a piece that reaches into another column")
  func unitLeavesAlone() throws {
    let page = Self.withUnitColumn()
    let ferritin = try #require(page.first { $0.text == "Ferritin" })
    let printed = try #require(
      page.first { $0.text == "ug/l" && abs($0.region.midY - ferritin.region.midY) < 0.01 })
    let value = try #require(
      page.first { $0.text == "210" && abs($0.region.midY - ferritin.region.midY) < 0.01 })
    let garbled = Fragment(text: "UA", region: printed.region)
    let gap = try #require(SheetLayout.read(page.map { $0 == printed ? garbled : $0 })?.gaps.first)

    // The cell holds a unit already.
    let other = Fragment(text: "mg/l", region: printed.region)
    #expect(VisionDocumentReader.kept([other], for: gap, among: page) == page)

    // One piece across result and unit, `210 UA`: taking it away would take
    // the result with it.
    let across = Fragment(
      text: "210 UA", region: value.region.union(printed.region))
    let joined = page.filter { $0 != printed && $0 != value } + [across]
    #expect(VisionDocumentReader.kept([printed], for: gap, among: joined) == joined)
  }

  // MARK: - A range read with its last number cut

  /// The page with unit column, its Hämoglobin range `13,5 - 17,5` read as
  /// the scans of 2026-12-09 read such cells: the last digit as other glyphs.
  static func withGarbledRange(_ garbled: String) throws -> (
    page: [Fragment], printed: Fragment, garbled: Fragment
  ) {
    let page = Self.withUnitColumn(turned: 1.0)
    let printed = try #require(page.first { $0.text == "13,5 - 17,5" })
    let wrong = Fragment(text: garbled, region: printed.region)
    return (page.map { $0 == printed ? wrong : $0 }, printed, wrong)
  }

  @Test(
    "a range whose limits cannot be read is a gap, on the range's own line",
    arguments: ["13,5 - 1ął", "13,5 - 17,ł", "13,5 - 17,5 C.5 - 6.0"])
  func rangeGap(garbled: String) throws {
    let (page, printed, _) = try Self.withGarbledRange(garbled)
    let reading = try #require(SheetLayout.read(page))
    #expect(reading.values.count == SheetLayoutTests.panel.count)
    let row = try #require(reading.values.first { $0.label == "Hämoglobin" })
    #expect(row.referenceText == garbled)
    let gap = try #require(reading.gaps.first)
    #expect(reading.gaps.map(\.kind) == [.range])
    #expect(gap.holds(printed.region))
    #expect(gap.contains(printed.region))
    // A coded row with no limits until it is read again.
    let coded = Self.read(page).coded.first { $0.coding.loinc == "718-7" }
    #expect(coded?.raw.value == 14.1)
    #expect(coded?.raw.referenceLow == nil && coded?.raw.referenceHigh == nil)
  }

  @Test("the range found in its cell gives the row its limits back")
  func rangeFound() throws {
    let (page, printed, wrong) = try Self.withGarbledRange("13,5 - 1ął")
    let gap = try #require(SheetLayout.read(page)?.gaps.first)
    let second = VisionDocumentReader.kept([printed], for: gap, among: page)
    #expect(!second.contains(wrong))
    #expect(second.count == page.count)
    #expect(SheetLayout.read(second)?.gaps.isEmpty == true)
    let coded = Self.read(second).coded.first { $0.coding.loinc == "718-7" }
    #expect(coded?.raw.referenceLow == 13.5)
    #expect(coded?.raw.referenceHigh == 17.5)
    #expect(coded?.raw.value == 14.1)
  }

  /// The second reading may finish what the first one cut, never change it.
  @Test(
    "a second reading of a range is kept only when it completes the first",
    arguments: [
      ("13,5 - 17,5", "13,5 - 1ął", true), ("74 - 99", "74-9ął", true), ("35 - 50", "35 - 5ął", true),
      ("3,5 - 5,1", "3,5 - 5,ł", true), ("< 75", "< 75 <15", true),
      ("2.20 - 2.60", "2.20 - 2.60 C.20 - 6.00.", true),
      // Another first number, another last number, another form, still cut.
      ("70 - 99", "74-9ął", false), ("74 - 89", "74-9ął", false), ("< 74", "74-9ął", false),
      ("74 - 9ął", "74-9ął", false), ("> 75", "< 75 <15", false),
      // A first reading that was legible needs no second.
      ("74 - 99", "74 - 99", false),
    ])
  func completes(again: String, first: String, kept: Bool) {
    #expect(VisionDocumentReader.completes(again, first) == kept)
  }

  @Test("a range that does not complete the first reading leaves the cell as it was")
  func rangeLeftAlone() throws {
    let (page, printed, _) = try Self.withGarbledRange("13,5 - 1ął")
    let gap = try #require(SheetLayout.read(page)?.gaps.first)
    let other = DocumentReconciler.TextFragment(text: "12,0 - 16,0", region: printed.region)
    #expect(VisionDocumentReader.kept([other], for: gap, among: page) == page)
    // Nor is a result taken for a range: the value cell is never a gap.
    let value = try #require(page.first { $0.text == "14,1" })
    #expect(!gap.contains(value.region))
  }

  @Test("a range cell is looked at five times, narrow crop first")
  func rangeAttempts() throws {
    let (page, _, _) = try Self.withGarbledRange("13,5 - 1ął")
    let gap = try #require(SheetLayout.read(page)?.gaps.first)
    let crops = VisionDocumentReader.attempts(at: gap, imageHeight: 2338)
    #expect(crops.count == 5)
    #expect(crops.first?.0 == gap.narrow)
  }

  @Test("a name is looked for twice, a unit five times, narrow crop first")
  func attempts() throws {
    let page = Self.withUnitColumn()
    let lost = try #require(page.first { $0.text == "%" })
    let unit = try #require(SheetLayout.read(page.filter { $0 != lost })?.gaps.first)
    let crops = VisionDocumentReader.attempts(at: unit, imageHeight: 2338)
    #expect(crops.count == 5)
    #expect(crops.first?.0 == unit.narrow)
    #expect(crops.allSatisfy { (2...6).contains($0.1) })
    // A line of 0.011 of 2338 pixels is 26 pixels; the crop is about two
    // lines, enlarged until that is 120 or more.
    #expect(Double(crops[0].1) * 2338 * unit.narrow.height >= 120)

    let three = Self.threeColumns()
    let name = try #require(three.first { $0.text.hasPrefix("Ferritin") })
    let gap = try #require(SheetLayout.read(three.filter { $0 != name })?.gaps.first)
    let looks = VisionDocumentReader.attempts(at: gap, imageHeight: 2338)
    #expect(looks.count == 2)
    #expect(looks[0].1 != looks[1].1)
  }

  // MARK: - Around it

  @Test(
    "more pages read at once than the machine has cores all come back",
    .timeLimit(.minutes(3)))
  func manyPagesAtOnce() async throws {
    // The recogniser blocks the thread it is called on and waits for work
    // it hands to Swift's own threads. Called on those threads, by as many
    // readers as there are cores, it waited for a thread that was never
    // free: on 2026-12-09 the suite stood still for three hours. It runs on
    // a queue of its own now (`VisionDocumentReader.offThePool`).
    let pdf = try SamplePracticeSheetTests.fixture("three-column-practice-sheet.pdf")
    let image = try #require(ScanDocument.rasterise(pdf, page: 1, dpi: 72))
    let readers = ProcessInfo.processInfo.activeProcessorCount * 2
    let counts = try await withThrowingTaskGroup(of: Int.self) { group in
      for _ in 0..<readers {
        group.addTask { try await VisionDocumentReader.recogniseFragments(image, page: 1).count }
      }
      var out: [Int] = []
      for try await count in group { out.append(count) }
      return out
    }
    #expect(counts.count == readers)
    #expect(counts.allSatisfy { $0 > 20 })
  }

  @Test("two bands that read one piece differently leave one piece, in the sheet's script")
  func oneOfTwoReadings() {
    let place = SourceRegion(page: 1, x: 0.33, y: 0.5, width: 0.04, height: 0.011)
    let nudged = SourceRegion(page: 1, x: 0.331, y: 0.5005, width: 0.039, height: 0.011)
    let elsewhere = SourceRegion(page: 1, x: 0.33, y: 0.47, width: 0.04, height: 0.011)
    let kept = VisionDocumentReader.deduplicated([
      Fragment(text: "mUЛ", region: place, confidence: 1.0),
      Fragment(text: "mU/I", region: nudged, confidence: 0.5),
      Fragment(text: "mU/I", region: elsewhere, confidence: 0.5),
    ])
    #expect(kept.map(\.text) == ["mU/I", "mU/I"])
    #expect(Set(kept.map(\.region.y)) == [0.5005, 0.47])
  }

  @Test("pieces beside each other on a line are two pieces")
  func neighboursStay() {
    let kept = VisionDocumentReader.deduplicated([
      Fragment(
        text: "6,4", region: SourceRegion(page: 1, x: 0.40, y: 0.5, width: 0.03, height: 0.011),
        confidence: 1),
      Fragment(
        text: "G/l", region: SourceRegion(page: 1, x: 0.44, y: 0.5, width: 0.03, height: 0.011),
        confidence: 1),
      Fragment(
        text: "6,4 G/l", region: SourceRegion(page: 1, x: 0.40, y: 0.5, width: 0.07, height: 0.011),
        confidence: 0.3),
    ])
    #expect(kept.count == 3, "a long piece over two short ones is not the same piece as either")
  }

  @Test(
    "a unit's spellings: the one read first, then the litre put back",
    arguments: [
      ("U/", ["U/", "U/l"]), ("UЛ", ["UЛ", "U/l"]), ("umoI/L", ["umoI/L", "umol/L"]),
      ("IU/l", ["IU/l", "lU/l"]), ("mg/dl", ["mg/dl"]),
    ])
  func spellings(read: String, tried: [String]) {
    #expect(SheetLayout.unitSpellings(read) == tried)
  }

  @Test("a flag returned as its Cyrillic twin is still a flag beside a result")
  func cyrillicFlag() {
    // U+041D, not H.
    #expect(SheetLayout.valueCell("6,8 \u{041D}")?.number == 6.8)
    #expect(SheetLayout.valueCell("6,8 H")?.number == 6.8)
  }
}
