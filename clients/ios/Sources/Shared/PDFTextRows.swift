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

#if canImport(PDFKit)
  import PDFKit
#endif

/// A PDF text layer's lines, rebuilt from where the text sits on the page.
///
/// `PDFPage.string` returns text in the order the PDF draws it, which is not
/// always the order a person reads it. Measured on a laboratory's own PDF:
/// two rows 12 points apart, GOT and GPT, came out as both names on one line
/// and both values on the next, so GOT's value was filed under a merged
/// label and GPT's was lost. The geometry was never wrong, only the order.
///
/// So the line fragments are regrouped by height: fragments that overlap
/// vertically by more than half the smaller one's height are one row, read
/// left to right. Text left of the table (a side column of `Fallnummer:`,
/// `Tagesnummer:`, `EMail:`) stays on lines of its own, or it would be glued
/// onto the result rows beside it and cost them.
///
/// `LabImport` parses both this and `PDFPage.string` and keeps whichever
/// codes more values, so a PDF whose drawing order was already right cannot
/// get worse.
public enum PDFTextRows {

  /// One page's rebuilt lines, or nil when the text layer has no fragments.
  public static func lines(pdf: Data) -> [String]? {
    #if canImport(PDFKit)
      guard let document = PDFDocument(data: pdf) else { return nil }
      var pages: [String] = []
      for index in 0..<document.pageCount {
        guard let page = document.page(at: index) else { return nil }
        pages.append(lines(page: page).joined(separator: "\n"))
      }
      return pages
    #else
      return nil
    #endif
  }

  /// One page's text as positioned pieces, in the page's own proportions.
  public struct PositionedPage: Sendable {
    public let fragments: [DocumentReconciler.TextFragment]
    /// The page in points, rounded; its height over its width is what
    /// `SheetLayout` straightens with.
    public let width: Int
    public let height: Int
    public var aspect: Double { width > 0 ? Double(height) / Double(width) : 1.414 }
  }

  /// Every page's text as pieces with a place: what `SheetLayout` reads a
  /// table's columns from. Coordinates are normalised to the page with the
  /// origin at the bottom left, as a recognised photograph's are.
  public static func fragments(pdf: Data) -> [PositionedPage]? {
    #if canImport(PDFKit)
      guard let document = PDFDocument(data: pdf) else { return nil }
      var pages: [PositionedPage] = []
      for index in 0..<document.pageCount {
        guard let page = document.page(at: index) else { return nil }
        let bounds = page.bounds(for: .mediaBox)
        guard bounds.width > 0, bounds.height > 0,
          let all = page.selection(for: bounds)
        else {
          pages.append(PositionedPage(fragments: [], width: 0, height: 0))
          continue
        }
        // Character by character, so a line that crosses three columns
        // comes back as three pieces. A page whose characters cannot be
        // placed (rotated, or no boxes) falls back to whole lines.
        var fragments = runs(page: page, index: index + 1, bounds: bounds)
        if fragments.isEmpty {
          fragments = all.selectionsByLine().compactMap {
            selection -> DocumentReconciler.TextFragment? in
            guard
              let text = selection.string.map(LabLineParser.withoutPrivateGlyphs)?
                .trimmingCharacters(in: .whitespacesAndNewlines),
              !text.isEmpty
            else { return nil }
            let box = selection.bounds(for: page)
            return DocumentReconciler.TextFragment(
              text: text,
              region: SourceRegion(
                page: index + 1,
                x: Double((box.minX - bounds.minX) / bounds.width),
                y: Double((box.minY - bounds.minY) / bounds.height),
                width: Double(box.width / bounds.width),
                height: Double(box.height / bounds.height)))
          }
        }
        pages.append(
          PositionedPage(
            fragments: fragments, width: Int(bounds.width.rounded()),
            height: Int(bounds.height.rounded())))
      }
      return pages
    #else
      return nil
    #endif
  }

  #if canImport(PDFKit)
    /// The page's text as runs of words that stand together: a run ends at
    /// the end of a line and at a gap wider than a word space.
    ///
    /// `selectionsByLine` returns a table row as one piece, `Cholesterin
    /// [mg/dl] < 200 mg/dl 228`, with nothing left to say where one column
    /// ends. Each word's own box says it exactly. The boxes are asked for by
    /// range of the page's text, because `characterBounds(at:)` counts
    /// characters differently from `string` and drifts by a character every
    /// few words (measured 2026-12-08).
    static func runs(
      page: PDFPage, index: Int, bounds: CGRect
    ) -> [DocumentReconciler.TextFragment] {
      guard page.rotation == 0, let string = page.string as NSString?, string.length > 0,
        let all = page.selection(for: bounds)
      else { return [] }
      var out: [DocumentReconciler.TextFragment] = []
      for line in all.selectionsByLine() where line.numberOfTextRanges(on: page) > 0 {
        let range = line.range(at: 0, on: page)
        guard range.location != NSNotFound, NSMaxRange(range) <= string.length else { continue }
        var words: [(CGRect, String)] = []
        var start: Int?
        for position in range.location...NSMaxRange(range) {
          let isSpace =
            position == NSMaxRange(range)
            || Unicode.Scalar(string.character(at: position)).map {
              CharacterSet.whitespacesAndNewlines.contains($0)
            } ?? true
          if !isSpace {
            start = start ?? position
          } else if let from = start {
            let word = NSRange(location: from, length: position - from)
            if let box = page.selection(for: word)?.bounds(for: page), box.width > 0, box.height > 0 {
              words.append((box, string.substring(with: word)))
            }
            start = nil
          }
        }
        for run in runs(words) {
          let text = LabLineParser.withoutPrivateGlyphs(run.1)
            .trimmingCharacters(in: .whitespacesAndNewlines)
          guard !text.isEmpty else { continue }
          out.append(
            DocumentReconciler.TextFragment(
              text: text,
              region: SourceRegion(
                page: index,
                x: Double((run.0.minX - bounds.minX) / bounds.width),
                y: Double((run.0.minY - bounds.minY) / bounds.height),
                width: Double(run.0.width / bounds.width),
                height: Double(run.0.height / bounds.height))))
        }
      }
      return out
    }
  #endif

  /// The grouping itself, on plain words with their boxes in the order they
  /// stand on one line, so it can be tested without a PDF.
  ///
  /// A word space in a text face is about a quarter of the type size; two of
  /// them, or a tab stop, are a column's gap. The threshold is 0.45 of the
  /// word's height, a little under half the line.
  static func runs(_ words: [(CGRect, String)]) -> [(CGRect, String)] {
    var out: [(CGRect, String)] = []
    for (box, word) in words {
      if let last = out.last {
        let gap = box.minX - last.0.maxX
        if gap <= 0.45 * min(box.height, last.0.height), gap > -0.5 * box.height {
          out[out.count - 1] = (last.0.union(box), last.1 + " " + word)
          continue
        }
      }
      out.append((box, word))
    }
    return out
  }

  #if canImport(PDFKit)
    static func lines(page: PDFPage) -> [String] {
      guard let all = page.selection(for: page.bounds(for: .mediaBox)) else { return [] }
      let fragments = all.selectionsByLine().compactMap { selection -> (CGRect, String)? in
        guard let text = selection.string?.trimmingCharacters(in: .whitespacesAndNewlines),
          !text.isEmpty
        else { return nil }
        return (selection.bounds(for: page), text)
      }
      return rows(fragments)
    }
  #endif

  /// The grouping itself, on plain rectangles, so it can be tested without a
  /// PDF. PDF coordinates: y grows upwards.
  static func rows(_ fragments: [(CGRect, String)]) -> [String] {
    let sorted = fragments.sorted { $0.0.midY > $1.0.midY }
    guard !sorted.isEmpty else { return [] }
    // The table's left edge: its header's, or the most common start.
    var starts: [Int: Int] = [:]
    for fragment in sorted { starts[Int(fragment.0.minX.rounded()), default: 0] += 1 }
    let header = sorted.first { $0.1.hasPrefix("Analyse") || $0.1.hasPrefix("Analyt") }
    let left =
      header?.0.minX ?? CGFloat(starts.max { $0.value < $1.value || ($0.value == $1.value && $0.key > $1.key) }!.key)

    var rows: [[(CGRect, String)]] = []
    for fragment in sorted {
      // A side column, left of the table, never joins a row.
      if fragment.0.maxX < left - 2 {
        rows.append([fragment])
        continue
      }
      if let last = rows.last, let anchor = last.first, anchor.0.maxX >= left - 2 {
        let overlap = min(anchor.0.maxY, fragment.0.maxY) - max(anchor.0.minY, fragment.0.minY)
        if overlap > 0.5 * min(anchor.0.height, fragment.0.height) {
          rows[rows.count - 1].append(fragment)
          continue
        }
      }
      rows.append([fragment])
    }
    return rows.map { $0.sorted { $0.0.minX < $1.0.minX }.map(\.1).joined(separator: " ") }
  }
}
