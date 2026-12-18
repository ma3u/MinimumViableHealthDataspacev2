/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// What every sheet of this tool is drawn with: the page, the text, and the
// way a page becomes a scan of itself.
import CoreGraphics
import CoreText
import Foundation

/// A4 in points, origin at the bottom left.
let page = CGRect(x: 0, y: 0, width: 595.28, height: 841.89)

func font(_ size: CGFloat, bold: Bool = false) -> CTFont {
  CTFontCreateWithName((bold ? "Helvetica-Bold" : "Helvetica") as CFString, size, nil)
}

func line(_ text: String, _ font: CTFont) -> CTLine {
  let attributes = [kCTFontAttributeName: font] as CFDictionary
  return CTLineCreateWithAttributedString(CFAttributedStringCreate(nil, text as CFString, attributes))
}

func draw(_ text: String, x: CGFloat, y: CGFloat, font: CTFont, in context: CGContext) {
  context.textPosition = CGPoint(x: x, y: y)
  CTLineDraw(line(text, font), context)
}

func width(_ text: String, _ font: CTFont) -> CGFloat {
  CGFloat(CTLineGetTypographicBounds(line(text, font), nil, nil, nil))
}

/// Text that ends at `x`, the way a column of numbers is set.
func drawRight(_ text: String, x: CGFloat, y: CGFloat, font: CTFont, in context: CGContext) {
  draw(text, x: x - width(text, font), y: y, font: font, in: context)
}

/// How a sheet of paper comes back from a scanner: turned a little about its
/// middle, at the scanner's resolution, and never quite white.
struct Scan: Sendable {
  var turn: CGFloat = 0.7
  var dpi: CGFloat = 200
  /// The grey of the paper, 1 for white.
  var paper: CGFloat = 1
}

/// One page as a grey picture.
func scanned(_ scan: Scan, _ drawing: (CGContext) -> Void) -> CGImage {
  let scale = scan.dpi / 72.0
  let width = Int((page.width * scale).rounded())
  let height = Int((page.height * scale).rounded())
  let context = CGContext(
    data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
    space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
  context.setFillColor(CGColor(gray: scan.paper, alpha: 1))
  context.fill(CGRect(x: 0, y: 0, width: width, height: height))
  context.translateBy(x: CGFloat(width) / 2, y: CGFloat(height) / 2)
  context.rotate(by: scan.turn * .pi / 180)
  context.translateBy(x: -CGFloat(width) / 2, y: -CGFloat(height) / 2)
  context.scaleBy(x: scale, y: scale)
  drawing(context)
  return context.makeImage()!
}

/// Writes the pages as a PDF: with their text when `scan` is nil, as pictures
/// when it is not.
///
/// The file carries a title and a creator and no author, so drawing it again
/// changes as little of it as the PDF writer allows.
func writePDF(
  to url: URL, title: String, scan: Scan? = nil, pages: [(CGContext) -> Void]
) -> Bool {
  var box = page
  let information =
    [
      kCGPDFContextTitle: title,
      kCGPDFContextCreator: "Klarbefund SampleSheet",
    ] as CFDictionary
  guard let pdf = CGContext(url as CFURL, mediaBox: &box, information) else { return false }
  for drawing in pages {
    pdf.beginPDFPage(nil)
    if let scan {
      pdf.draw(scanned(scan, drawing), in: page)
    } else {
      drawing(pdf)
    }
    pdf.endPDFPage()
  }
  pdf.closePDF()
  return true
}
