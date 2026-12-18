/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// Imports a lab report file the way the app does, and prints what it made of it.
//
//   swift run LabFile ~/Downloads/befund.pdf
//   swift run LabFile ~/Downloads/befund.pdf --values   # include the numbers
//
// The app and this tool call the same `LabImport`, so what this prints is what
// the phone would store, minus the sealing. It exists because the alternative
// way to find out how a real laboratory's layout parses is to scan it on a
// phone and read the result on a 6-inch screen.
//
// A lab report is health data. It lives outside this repository, always
// (README, rule 1), and this tool refuses a path inside it. Values are withheld
// unless asked for, so the default output can be pasted into an issue.
import CoreGraphics
import Foundation
import Shared

let arguments = CommandLine.arguments.dropFirst()
let paths = arguments.filter { !$0.hasPrefix("--") }
guard let path = paths.first else {
  FileHandle.standardError.write(
    Data("usage: swift run LabFile <file.pdf|image> [more images…] [--values] [--rows] [--omop]\n".utf8))
  exit(2)
}
let showValues = arguments.contains("--values")
let showRows = arguments.contains("--rows")
let showFragments = arguments.contains("--fragments")
let showHistory = arguments.contains("--history")
let url = URL(fileURLWithPath: path).standardizedFileURL
if url.path.contains("/clients/ios/") {
  FileHandle.standardError.write(
    Data("refusing: a lab report is health data and must not live inside the repository\n".utf8))
  exit(2)
}

func number(_ value: Double) -> String {
  value == value.rounded() ? String(Int(value)) : String(format: "%g", value)
}

/// Values are the person's own. Printed only on request; otherwise the shape of
/// the number is shown, which is enough to debug a parse.
func shown(_ value: Double, _ unit: String) -> String {
  showValues ? "\(number(value)) \(unit)" : "\(String(number(value).map { $0.isNumber ? "#" : $0 })) \(unit)"
}

/// Several images are one scan, the way the camera hands over several pages.
/// It is how a shelf of body-composition cards photographed in one go is read,
/// and the only way to see the grouping by measurement date.
let result: LabImport.Result
do {
  if paths.count > 1 {
    let images = paths.compactMap { path -> CGImage? in
      guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)) else { return nil }
      return LabImport.decodeImage(data)
    }
    result = try await LabImport.images(images)
  } else {
    result = try await LabImport.file(at: url)
  }
} catch let error as LabImport.ImportError {
  // A refusal is an answer, not a crash. The app shows the same sentence.
  print("refused: \(error.errorDescription ?? "\(error)")")
  exit(1)
}
let extraction = result.extraction

/// What the recogniser and the layout inference made of each page.
///
/// The question a failed sheet always raises is "did the recogniser lose the
/// column, or did the parser read the wrong one", and the answer is here.
if showRows {
  for page in result.pages {
    let layout = page.layout.map {
      "label \($0.label), value \($0.value), unit \($0.unit), reference \($0.reference.map(String.init) ?? "none"), from \($0.rowsConsidered) rows"
    } ?? "none inferred, falling back to the line grammar"
    print("page \(page.page): \(page.rows.count) rows, \(page.cells.count) cells, \(page.fragments.count) fragments, layout: \(layout)")
    // What the layout reader made of the same page from its geometry alone:
    // the columns it found, the role it gave each, and how many rows.
    if let sheet = SheetLayout.read(
      page.fragments,
      aspect: page.imageWidth > 1 ? Double(page.imageHeight) / Double(page.imageWidth) : 1.414)
    {
      let columns = sheet.columns.map {
        String(format: "%@ %.2f-%.2f", $0.role.rawValue, $0.minX, $0.maxX)
          + ($0.header.map { " \"\($0)\"" } ?? "")
      }.joined(separator: ", ")
      print(
        "  sheet layout: \(sheet.rowCount) rows, \(sheet.values.count) values, \(sheet.unread.count) unread, skew \(String(format: "%.3f", sheet.skew)); \(columns)")
    } else {
      print("  sheet layout: none it can be sure of")
    }
  if showFragments {
    // Position is what a chart needs: a value and a month are related by
    // where they sit, not by the order the recogniser happens to emit them.
    for f in page.fragments.sorted(by: { $0.region.y < $1.region.y }) {
      let r = f.region
      print(String(format: "    x=%.3f y=%.3f w=%.3f h=%.3f  %@", r.x, r.y, r.width, r.height, f.text))
    }
  }
    for (index, row) in page.rows.enumerated() {
      let cells = row.cells.map { cell -> String in
        let text = showValues ? cell.text : String(cell.text.map { $0.isNumber ? "#" : $0 })
        return "[\(cell.column):\(text)]"
      }.joined(separator: " ")
      print("  \(index): \(cells)")
    }
    if page.rows.isEmpty {
      // No table was detected, so the line grammar works on the recogniser's
      // reading order. Printing it is the only way to see why a row failed.
      print("  reading order:")
      for line in page.plainText.components(separatedBy: .newlines) where !line.isEmpty {
        print("    \(showValues ? line : String(line.map { $0.isNumber ? "#" : $0 }))")
      }
    }
    print("")
  }
}

print("file       \(url.lastPathComponent)")
print("provenance \(extraction.source.rawValue) → Observation.status \"\(extraction.source.observationStatus)\"")
print("pages      \(result.pages.count), document \(result.pdf.count) bytes")
if showHistory {
  for page in result.pages {
    let updated = result.metadata.labDate ?? Date()
    let headline = result.extraction.coded.first?.raw.value
    var points = DeviceScreen.ChartHistory.points(
      in: page.fragments, updatedOn: updated, headline: headline)
    if points.isEmpty, let image = LabImport.decodeImage(try Data(contentsOf: url)) {
      if ProcessInfo.processInfo.environment["MB_AXIS_DEBUG"] != nil {
        let extra = DeviceScreen.ChartHistory.Plot.axisStrip(
          in: image, fragments: page.fragments, page: page.page)
        print("  [axis] re-read found \(extra.count):")
        for f in extra {
          print(String(format: "    x=%.3f y=%.3f  %@", f.region.x, f.region.y, f.text))
        }
      }
      points = DeviceScreen.ChartHistory.Plot.measured(
        in: image, fragments: page.fragments, updatedOn: updated, headline: headline)
      if !points.isEmpty { print("  (measured off the drawn points)") }
    }
    print("page \(page.page): \(points.count) plotted value(s)")
    for point in points {
      print("    \(point.month.formatted(.dateTime.month().year()))  \(point.value)")
    }
  }
}
if let lab = result.metadata.laboratory { print("laboratory \(lab)") }
if let date = result.metadata.labDate {
  print("lab date   \(date.formatted(date: .long, time: .omitted)) (\(result.metadata.labDateRole?.rawValue ?? "?"), \(result.metadata.dateSource.rawValue))")
} else {
  print("lab date   none found")
}
if let number = result.metadata.reportNumber { print("report no. \(number)") }
print("")
print("coded      \(extraction.coded.count)")
for value in extraction.coded {
  let comparator = value.raw.comparator?.rawValue ?? ""
  print("  \((value.coding.loinc ?? "uncoded").padding(toLength: 9, withPad: " ", startingAt: 0)) \(value.raw.label)  \(comparator)\(shown(value.raw.value, value.raw.unitRaw))")
}
print("")
print("unmapped   \(extraction.unmapped.count)")
for item in extraction.unmapped {
  print("  \(item.reason.rawValue.padding(toLength: 24, withPad: " ", startingAt: 0)) \(item.raw.label)  \(shown(item.raw.value, item.raw.unitRaw))")
}
print("")
if !result.extraReports.isEmpty {
  print("")
  print("further reports, one per measurement date:")
  for report in result.extraReports {
    print(
      "  \(report.effectiveDate.formatted(date: .abbreviated, time: .omitted)): "
        + "\(report.extraction.coded.count) coded, \(report.extraction.unmapped.count) unmatched")
    for value in report.extraction.coded {
      print("    \((value.coding.loinc ?? "uncoded").padding(toLength: 9, withPad: " ", startingAt: 0)) \(value.raw.label)  \(shown(value.raw.value, value.raw.unitRaw))")
    }
  }
}
print("unread     \(extraction.suspiciousLines.count)")
for line in extraction.suspiciousLines {
  print("  \(showValues ? line : String(line.map { $0.isNumber ? "#" : $0 }))")
}
