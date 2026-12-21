/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// The other ways a laboratory lays out a report, as data: which columns, in
// which order, what stands in them. `swift run SampleSheet --all <directory>`
// draws each one three times over: as the PDF a laboratory sends, with its
// text; as a scan of that page; and as `<name>.truth.json`, the list of what
// the page prints (`ExtractionAccuracy.TruthFile`), which the tests hold the
// import against.
//
// The three-column practice list of `main.swift` came first and stays where
// it is. These are the layouts around it:
//
//   classic-lab-report   Untersuchung | Ergebnis | flag | Einheit | Referenzbereich
//   unit-first-report    Analyt | Einheit | Referenzbereich | Wert, the flag in the cell
//   cumulative-report    Parameter | Einheit | Referenzbereich | three dated columns
//   two-page-report      Parameter | Ergebnis | flag | Referenzbereich | Einheit, two pages
//   english-report       Test | Result | Flag | Units | Reference Interval
//
// Everything on them is invented: laboratories, practices, patients, dates
// and every value. The values fit together (the red cell indices follow from
// haemoglobin, haematocrit and the count, LDL from Friedewald, a differential
// adds up to 100), so a plausibility check has nothing to object to. A real
// report never comes near this file (README, rule 1).
import CoreGraphics
import CoreText
import Foundation

enum Role: Sendable, Equatable {
  case name, value, flag, unit, range
  /// A result of an earlier date, on a cumulative report. The index counts
  /// from the oldest.
  case earlier(Int)
}

struct Column: Sendable {
  let role: Role
  let title: String
  /// Where the column starts, or where it ends when `right` is set.
  let x: CGFloat
  var right = false
}

struct Entry: Sendable {
  let label: String
  /// As printed, with the sheet's decimal separator and a `<` where the
  /// laboratory reports below its limit of detection.
  let value: String
  let unit: String
  /// The range as printed, without the unit.
  let range: String
  /// The code a correct import arrives at. Nil with `refused` for a name the
  /// dictionary does not know: the row is then to be offered for review and
  /// not coded.
  let loinc: String?
  var flag = ""
  var earlier: [String] = []
  var refused = false
  /// False for a row that has no result of the report's own date. It is
  /// printed and is not in the truth: a value of another day is not this
  /// report's.
  var measured = true
}

struct Section: Sendable {
  let title: String
  let entries: [Entry]
}

struct TableSheet: Sendable {
  let stem: String
  let title: String
  let laboratory: String
  let address: String
  let notice: String
  /// The lines between the letterhead and the table.
  let patient: [String]
  /// The day the sample was taken, `YYYY-MM-DD`.
  let labDate: String
  let columns: [Column]
  /// The sections of each page.
  let pages: [[Section]]
  let footer: String
  /// True where the flag is printed behind the result, in its cell.
  var flagInValueCell = false
  var size: CGFloat = 9
  var pitch: CGFloat = 14
  let scan: Scan

  var entries: [Entry] { pages.flatMap { $0.flatMap(\.entries) } }

  func draw(page index: Int, in context: CGContext) {
    let body = font(size)
    let strong = font(size, bold: true)
    context.setFillColor(CGColor(gray: 0, alpha: 1))
    context.setStrokeColor(CGColor(gray: 0, alpha: 1))
    let left = columns[0].x

    SampleSheet.draw(laboratory, x: left, y: 792, font: font(12, bold: true), in: context)
    SampleSheet.draw(address, x: left, y: 778, font: font(8.5), in: context)
    SampleSheet.draw(notice, x: left, y: 762, font: font(7.5), in: context)

    var y: CGFloat = 738
    for text in patient {
      SampleSheet.draw(text, x: left, y: y, font: body, in: context)
      y -= 12
    }
    y -= 12

    func cell(_ text: String, _ column: Column, _ font: CTFont) {
      guard !text.isEmpty else { return }
      if column.right {
        drawRight(text, x: column.x, y: y, font: font, in: context)
      } else {
        SampleSheet.draw(text, x: column.x, y: y, font: font, in: context)
      }
    }

    for column in columns { cell(column.title, column, strong) }
    context.setLineWidth(0.5)
    context.move(to: CGPoint(x: left, y: y - 4))
    context.addLine(to: CGPoint(x: 538, y: y - 4))
    context.strokePath()
    y -= pitch + 3

    for section in pages[index] {
      y -= 3
      SampleSheet.draw(section.title, x: left, y: y, font: strong, in: context)
      y -= pitch
      for entry in section.entries {
        for column in columns {
          switch column.role {
          case .name: cell(entry.label, column, body)
          case .value:
            let flag = flagInValueCell && !entry.flag.isEmpty ? " " + entry.flag : ""
            cell(entry.measured ? entry.value + flag : "", column, body)
          case .flag: cell(flagInValueCell ? "" : entry.flag, column, body)
          case .unit: cell(entry.unit, column, body)
          case .range: cell(entry.range, column, body)
          case .earlier(let at): cell(at < entry.earlier.count ? entry.earlier[at] : "", column, body)
          }
        }
        y -= pitch
      }
    }
    precondition(y > 60, "\(stem): page \(index + 1) runs into the footer")

    SampleSheet.draw(footer, x: left, y: 34, font: font(8), in: context)
    drawRight(
      "\(index + 1) / \(pages.count)", x: 538, y: 34, font: font(8), in: context)
  }

  // MARK: The truth

  struct TruthRow: Encodable {
    let label: String
    let value: Double
    let comparator: String?
    let unit: String
    let loinc: String?
    let refused: Bool
    let referenceText: String
  }

  struct Truth: Encodable {
    let schema = 1
    let labDate: String
    let rows: [TruthRow]
  }

  var truth: Truth {
    Truth(
      labDate: labDate,
      rows: entries.filter(\.measured).map { entry in
        var number = entry.value
        var comparator: String?
        for sign in ["<=", ">=", "<", ">"] where number.hasPrefix(sign) {
          comparator = sign
          number = String(number.dropFirst(sign.count)).trimmingCharacters(in: .whitespaces)
          break
        }
        guard let value = Double(number.replacingOccurrences(of: ",", with: ".")) else {
          preconditionFailure("\(stem): \(entry.label) prints \"\(entry.value)\", not a number")
        }
        return TruthRow(
          label: entry.label, value: value, comparator: comparator, unit: entry.unit,
          loinc: entry.loinc, refused: entry.refused, referenceText: entry.range)
      })
  }

  /// The three files of this sheet.
  func write(into directory: URL) throws -> [URL] {
    let drawings = pages.indices.map { index in { (context: CGContext) in draw(page: index, in: context) } }
    let text = directory.appendingPathComponent("\(stem).pdf")
    let picture = directory.appendingPathComponent("\(stem)-scan.pdf")
    let truthFile = directory.appendingPathComponent("\(stem).truth.json")
    guard writePDF(to: text, title: title, pages: drawings),
      writePDF(to: picture, title: title, scan: scan, pages: drawings)
    else { throw CocoaError(.fileWriteUnknown) }

    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    // The repository's formatter writes `"key": value`; so does this, so the
    // file is the same after the commit hook as before it.
    let json = String(decoding: try encoder.encode(truth), as: UTF8.self)
      .replacingOccurrences(of: "\" : ", with: "\": ")
    try Data((json + "\n").utf8).write(to: truthFile)
    return [text, picture, truthFile]
  }
}

/// The module's own name, so a sheet's `draw(page:in:)` can call the free
/// function `draw(_:x:y:font:in:)` it shadows.
enum SampleSheet {
  static func draw(_ text: String, x: CGFloat, y: CGFloat, font: CTFont, in context: CGContext) {
    context.textPosition = CGPoint(x: x, y: y)
    CTLineDraw(line(text, font), context)
  }
}

enum Sheets {
  static let german = "Synthetisches Testdokument: Labor, Praxis, Patient und alle Werte sind erfunden."

  static let all: [TableSheet] = [classic, unitFirst, cumulative, twoPages, english]

  // MARK: Untersuchung | Ergebnis | flag | Einheit | Referenzbereich

  /// The layout most German laboratories send: the result behind the name,
  /// set flush right, a `+` or `-` behind a result outside its range, then
  /// the unit and the range. Decimal commas.
  static let classic = TableSheet(
    stem: "classic-lab-report",
    title: "Laborbefund (synthetisches Testdokument)",
    laboratory: "Labor Beispielstadt MVZ",
    address: "Laboratoriumsmedizin, Am Beispielplatz 7, 12345 Beispielstadt",
    notice: german,
    patient: [
      "Patientin: Musterfrau, Anna    geb. 12.08.1968    Auftrag: 4711-0815",
      "Entnahme: 14.05.2026 07:45    Eingang: 14.05.2026 10:12    Befund: 14.05.2026 15:30",
      "Einsender: Praxis Dr. med. Erika Beispiel, Musterweg 1, 12345 Musterstadt",
    ],
    labDate: "2026-05-14",
    columns: [
      Column(role: .name, title: "Untersuchung", x: 57),
      Column(role: .value, title: "Ergebnis", x: 292, right: true),
      Column(role: .flag, title: "", x: 298),
      Column(role: .unit, title: "Einheit", x: 322),
      Column(role: .range, title: "Referenzbereich", x: 420),
    ],
    pages: [
      [
        Section(
          title: "Hämatologie",
          entries: [
            Entry(label: "Leukozyten", value: "7,2", unit: "/nl", range: "3,9 - 10,2", loinc: "6690-2"),
            Entry(label: "Erythrozyten", value: "4,35", unit: "/pl", range: "3,90 - 5,20", loinc: "789-8"),
            Entry(label: "Hämoglobin", value: "12,9", unit: "g/dl", range: "12,0 - 15,6", loinc: "718-7"),
            Entry(label: "Hämatokrit", value: "38,7", unit: "%", range: "35,5 - 45,5", loinc: "4544-3"),
            Entry(label: "MCV", value: "89", unit: "fl", range: "80 - 99", loinc: "787-2"),
            Entry(label: "MCH", value: "29,7", unit: "pg", range: "27,0 - 33,5", loinc: "785-6"),
            Entry(label: "MCHC", value: "33,3", unit: "g/dl", range: "31,5 - 36,0", loinc: "786-4"),
            Entry(
              label: "Thrombozyten", value: "388", unit: "/nl", range: "150 - 370", loinc: "777-3",
              flag: "+"),
          ]),
        Section(
          title: "Elektrolyte und Niere",
          entries: [
            Entry(label: "Natrium", value: "140", unit: "mmol/l", range: "136 - 145", loinc: "2951-2"),
            Entry(label: "Kalium", value: "4,3", unit: "mmol/l", range: "3,5 - 5,1", loinc: "2823-3"),
            Entry(label: "Calcium", value: "2,38", unit: "mmol/l", range: "2,15 - 2,50", loinc: "2000-8"),
            Entry(label: "Magnesium", value: "0,84", unit: "mmol/l", range: "0,66 - 1,07", loinc: "2601-3"),
            Entry(label: "Kreatinin", value: "0,78", unit: "mg/dl", range: "0,50 - 0,90", loinc: "2160-0"),
            Entry(label: "Harnstoff", value: "31", unit: "mg/dl", range: "17 - 43", loinc: "3091-6"),
            Entry(
              label: "Harnsäure", value: "6,3", unit: "mg/dl", range: "2,4 - 5,7", loinc: "3084-1",
              flag: "+"),
          ]),
        Section(
          title: "Leber",
          entries: [
            Entry(label: "GOT (AST)", value: "22", unit: "U/l", range: "< 35", loinc: "1920-8"),
            Entry(label: "GPT (ALT)", value: "19", unit: "U/l", range: "< 35", loinc: "1742-6"),
            Entry(label: "Gamma-GT", value: "44", unit: "U/l", range: "< 40", loinc: "2324-2", flag: "+"),
            Entry(
              label: "Alkalische Phosphatase", value: "71", unit: "U/l", range: "35 - 105",
              loinc: "6768-6"),
            Entry(label: "Bilirubin gesamt", value: "0,6", unit: "mg/dl", range: "< 1,2", loinc: "1975-2"),
          ]),
        Section(
          title: "Stoffwechsel und Lipide",
          entries: [
            Entry(
              label: "Glukose nüchtern", value: "101", unit: "mg/dl", range: "74 - 99", loinc: "1558-6",
              flag: "+"),
            Entry(label: "HbA1c", value: "5,8", unit: "%", range: "< 5,7", loinc: "4548-4", flag: "+"),
            Entry(
              label: "Cholesterin gesamt", value: "214", unit: "mg/dl", range: "< 200", loinc: "2093-3",
              flag: "+"),
            Entry(label: "HDL-Cholesterin", value: "62", unit: "mg/dl", range: "> 45", loinc: "2085-9"),
            Entry(
              label: "LDL-Cholesterin", value: "131", unit: "mg/dl", range: "< 116", loinc: "2089-1",
              flag: "+"),
            Entry(label: "Triglyceride", value: "104", unit: "mg/dl", range: "< 150", loinc: "2571-8"),
          ]),
        Section(
          title: "Schilddrüse, Eisen und Entzündung",
          entries: [
            Entry(label: "TSH basal", value: "2,41", unit: "mU/l", range: "0,27 - 4,20", loinc: "3016-3"),
            Entry(label: "Ferritin", value: "18", unit: "µg/l", range: "15 - 150", loinc: "2276-4"),
            Entry(label: "CRP", value: "< 0,6", unit: "mg/l", range: "< 5,0", loinc: "1988-5"),
          ]),
      ]
    ],
    footer: "Labor Beispielstadt MVZ, Befund vom 14.05.2026, Endbefund",
    scan: Scan(turn: -0.6, dpi: 200, paper: 1))

  // MARK: Analyt | Einheit | Referenzbereich | Wert

  /// The unit before the range and the result last, as a practice system
  /// prints its own list of what a laboratory sent, and the `+` or `-` in the
  /// result's own cell. `fT3` and `fT4` were names the dictionary did not
  /// know until 2026-12-09 and were then offered for review; it codes them
  /// now.
  static let unitFirst = TableSheet(
    stem: "unit-first-report",
    title: "Laborwerte (synthetisches Testdokument)",
    laboratory: "Hausarztpraxis am Beispielpark",
    address: "Dr. med. Hans Beispiel, Parkallee 12, 54321 Musterhausen",
    notice: german,
    patient: [
      "Laborwerte für: Mustermann, Jonas, geb. 27.11.1984",
      "Abnahme am 09.03.2026, gedruckt am 11.03.2026",
    ],
    labDate: "2026-03-09",
    columns: [
      Column(role: .name, title: "Analyt", x: 57),
      Column(role: .unit, title: "Einheit", x: 235),
      Column(role: .range, title: "Referenzbereich", x: 320),
      Column(role: .value, title: "Wert", x: 450),
    ],
    pages: [
      [
        Section(
          title: "Eisenstoffwechsel",
          entries: [
            Entry(label: "Ferritin", value: "34", unit: "µg/l", range: "30 - 400", loinc: "2276-4"),
            Entry(label: "Eisen", value: "88", unit: "µg/dl", range: "59 - 158", loinc: "2498-4"),
            Entry(label: "Transferrin", value: "2,9", unit: "g/l", range: "2,0 - 3,6", loinc: "3034-6"),
            Entry(
              label: "Transferrinsättigung", value: "22", unit: "%", range: "16 - 45", loinc: "2502-3"),
          ]),
        Section(
          title: "Vitamine und Spurenelemente",
          entries: [
            Entry(label: "Vitamin B12", value: "412", unit: "pg/ml", range: "197 - 771", loinc: "2132-9"),
            Entry(label: "Folsäure", value: "7,8", unit: "ng/ml", range: "3,9 - 26,8", loinc: "2284-8"),
            Entry(
              label: "25-OH-Vitamin D", value: "19,4", unit: "ng/ml", range: "30 - 100",
              loinc: "62292-8", flag: "-"),
            Entry(label: "Zink", value: "82", unit: "µg/dl", range: "60 - 120", loinc: "5763-8"),
            Entry(label: "Selen", value: "96", unit: "µg/l", range: "50 - 120", loinc: "5724-0"),
            Entry(label: "Magnesium", value: "0,79", unit: "mmol/l", range: "0,66 - 1,07", loinc: "2601-3"),
            Entry(label: "Calcium", value: "2,31", unit: "mmol/l", range: "2,15 - 2,50", loinc: "2000-8"),
          ]),
        Section(
          title: "Herz und Gefäße",
          entries: [
            Entry(
              label: "Homocystein", value: "13,1", unit: "µmol/l", range: "< 12,0", loinc: "13965-9",
              flag: "+"),
            Entry(label: "Lp(a)", value: "41", unit: "nmol/l", range: "< 75", loinc: "43583-4"),
            Entry(label: "Apolipoprotein B", value: "96", unit: "mg/dl", range: "< 100", loinc: "1884-6"),
            Entry(label: "NT-proBNP", value: "48", unit: "pg/ml", range: "< 125", loinc: "33762-6"),
            Entry(label: "hs-CRP", value: "0,8", unit: "mg/l", range: "< 3,0", loinc: "30522-7"),
          ]),
        Section(
          title: "Hormone",
          entries: [
            Entry(label: "TSH", value: "1,12", unit: "mU/l", range: "0,27 - 4,20", loinc: "3016-3"),
            Entry(label: "fT3", value: "3,1", unit: "pg/ml", range: "2,0 - 4,4", loinc: "3051-0"),
            Entry(label: "fT4", value: "1,2", unit: "ng/dl", range: "0,9 - 1,7", loinc: "3024-7"),
            Entry(label: "Cortisol", value: "14,2", unit: "µg/dl", range: "6,2 - 19,4", loinc: "2143-6"),
          ]),
      ]
    ],
    footer: "Hausarztpraxis am Beispielpark, Laborwerte vom 09.03.2026",
    flagInValueCell: true,
    scan: Scan(turn: 0.4, dpi: 200, paper: 0.94))

  // MARK: Parameter | Einheit | Referenzbereich | three dated columns

  /// A cumulative report: three visits side by side, the newest at the right.
  /// The report's own results are the newest column's; the two before it are
  /// history and belong to other days. One row was not measured every time,
  /// and one not at all at the newest visit: its older result is not this
  /// report's and must not be offered as one.
  static let cumulative = TableSheet(
    stem: "cumulative-report",
    title: "Kumulativbefund (synthetisches Testdokument)",
    laboratory: "Labor Beispielstadt MVZ",
    address: "Laboratoriumsmedizin, Am Beispielplatz 7, 12345 Beispielstadt",
    notice: german,
    patient: [
      "Patientin: Muster, Helga    geb. 30.09.1952    Kumulativbefund",
      "Letzte Entnahme: 14.05.2026 08:05    Einsender: Praxis Dr. med. Erika Beispiel",
    ],
    labDate: "2026-05-14",
    columns: [
      Column(role: .name, title: "Parameter", x: 57),
      Column(role: .unit, title: "Einheit", x: 190),
      Column(role: .range, title: "Referenzbereich", x: 262),
      Column(role: .earlier(0), title: "12.11.2025", x: 408, right: true),
      Column(role: .earlier(1), title: "11.02.2026", x: 473, right: true),
      Column(role: .value, title: "14.05.2026", x: 538, right: true),
    ],
    pages: [
      [
        Section(
          title: "Stoffwechsel",
          entries: [
            Entry(
              label: "Glukose nüchtern", value: "124", unit: "mg/dl", range: "74 - 99", loinc: "1558-6",
              earlier: ["148", "131"]),
            Entry(
              label: "HbA1c", value: "6,8", unit: "%", range: "< 5,7", loinc: "4548-4",
              earlier: ["7,9", "7,2"]),
          ]),
        Section(
          title: "Niere und Elektrolyte",
          entries: [
            Entry(
              label: "Kreatinin", value: "0,86", unit: "mg/dl", range: "0,50 - 0,90", loinc: "2160-0",
              earlier: ["0,88", "0,91"]),
            Entry(
              label: "eGFR (CKD-EPI)", value: "70", unit: "ml/min/1,73m²", range: "> 60",
              loinc: "62238-1", earlier: ["68", "65"]),
            Entry(
              label: "Natrium", value: "140", unit: "mmol/l", range: "136 - 145", loinc: "2951-2",
              earlier: ["141", "139"]),
            Entry(
              label: "Kalium", value: "4,5", unit: "mmol/l", range: "3,5 - 5,1", loinc: "2823-3",
              earlier: ["4,6", "4,4"]),
          ]),
        Section(
          title: "Lipide",
          entries: [
            Entry(
              label: "Cholesterin gesamt", value: "178", unit: "mg/dl", range: "< 200", loinc: "2093-3",
              earlier: ["236", "201"]),
            Entry(
              label: "HDL-Cholesterin", value: "53", unit: "mg/dl", range: "> 45", loinc: "2085-9",
              earlier: ["48", "51"]),
            Entry(
              label: "LDL-Cholesterin", value: "96", unit: "mg/dl", range: "< 116", loinc: "2089-1",
              earlier: ["152", "118"]),
            Entry(
              label: "Triglyceride", value: "145", unit: "mg/dl", range: "< 150", loinc: "2571-8",
              earlier: ["180", "160"]),
          ]),
        Section(
          title: "Leber",
          entries: [
            Entry(
              label: "GOT (AST)", value: "24", unit: "U/l", range: "< 35", loinc: "1920-8",
              earlier: ["29", "26"]),
            Entry(
              label: "GPT (ALT)", value: "27", unit: "U/l", range: "< 35", loinc: "1742-6",
              earlier: ["38", "33"]),
            Entry(
              label: "Gamma-GT", value: "39", unit: "U/l", range: "< 40", loinc: "2324-2",
              earlier: ["52", "45"]),
          ]),
        Section(
          title: "Weitere",
          entries: [
            Entry(
              label: "Hämoglobin", value: "13,3", unit: "g/dl", range: "12,0 - 15,6", loinc: "718-7",
              earlier: ["13,1", "13,4"]),
            Entry(
              label: "CRP", value: "1,9", unit: "mg/l", range: "< 5,0", loinc: "1988-5",
              earlier: ["3,1", "2,4"]),
            Entry(
              label: "TSH basal", value: "2,05", unit: "mU/l", range: "0,27 - 4,20", loinc: "3016-3",
              earlier: ["2,20", ""]),
            Entry(
              label: "Vitamin B12", value: "", unit: "pg/ml", range: "197 - 771", loinc: "2132-9",
              earlier: ["288", ""], measured: false),
          ]),
      ]
    ],
    footer: "Labor Beispielstadt MVZ, Kumulativbefund, Stand 14.05.2026",
    scan: Scan(turn: 0.9, dpi: 200, paper: 1))

  // MARK: Parameter | Ergebnis | flag | Referenzbereich | Einheit, two pages

  /// A check-up over two pages, the header printed again on the second: the
  /// unit last, behind the range, `H` and `L` for results outside it, and
  /// the counts in `Tsd/µl` and `Mio/µl`. Scanned at 150 dots to the inch,
  /// which is what an office scanner set to "small file" delivers.
  static let twoPages = TableSheet(
    stem: "two-page-report",
    title: "Laborbefund, zwei Seiten (synthetisches Testdokument)",
    laboratory: "Medizinisches Labor Musterhausen",
    address: "Gemeinschaftspraxis für Labormedizin, Laborweg 3, 54321 Musterhausen",
    notice: german,
    patient: [
      "Patient: Beispiel, Karl    geb. 02.02.1959    Auftragsnummer: 2026-061234",
      "Probenentnahme: 22.06.2026 07:20    Befunddatum: 22.06.2026",
      "Einsender: Hausarztpraxis am Beispielpark, Parkallee 12, 54321 Musterhausen",
    ],
    labDate: "2026-06-22",
    columns: [
      Column(role: .name, title: "Parameter", x: 57),
      Column(role: .value, title: "Ergebnis", x: 290, right: true),
      Column(role: .flag, title: "", x: 297),
      Column(role: .range, title: "Referenzbereich", x: 340),
      Column(role: .unit, title: "Einheit", x: 470),
    ],
    pages: [
      [
        Section(
          title: "Blutbild",
          entries: [
            Entry(label: "Leukozyten", value: "8,9", unit: "Tsd/µl", range: "4,0 - 10,0", loinc: "6690-2"),
            Entry(
              label: "Erythrozyten", value: "5,12", unit: "Mio/µl", range: "4,50 - 5,90", loinc: "789-8"),
            Entry(label: "Hämoglobin", value: "15,6", unit: "g/dl", range: "13,5 - 17,5", loinc: "718-7"),
            Entry(label: "Hämatokrit", value: "46,1", unit: "%", range: "40,0 - 52,0", loinc: "4544-3"),
            Entry(label: "MCV", value: "90", unit: "fl", range: "80 - 96", loinc: "787-2"),
            Entry(label: "MCH", value: "30,5", unit: "pg", range: "27,0 - 33,0", loinc: "785-6"),
            Entry(label: "MCHC", value: "33,8", unit: "g/dl", range: "32,0 - 36,0", loinc: "786-4"),
            Entry(label: "RDW", value: "13,4", unit: "%", range: "11,5 - 14,5", loinc: "788-0"),
            Entry(
              label: "Thrombozyten", value: "142", unit: "Tsd/µl", range: "150 - 400", loinc: "777-3",
              flag: "L"),
            Entry(label: "MPV", value: "10,8", unit: "fl", range: "7,8 - 11,5", loinc: "32623-1"),
          ]),
        Section(
          title: "Differentialblutbild",
          entries: [
            Entry(label: "Neutrophile", value: "61,2", unit: "%", range: "40,0 - 75,0", loinc: "770-8"),
            Entry(label: "Lymphozyten", value: "27,4", unit: "%", range: "20,0 - 45,0", loinc: "736-9"),
            Entry(label: "Monozyten", value: "8,1", unit: "%", range: "2,0 - 12,0", loinc: "5905-5"),
            Entry(label: "Eosinophile", value: "2,6", unit: "%", range: "< 5,0", loinc: "713-8"),
            Entry(label: "Basophile", value: "0,7", unit: "%", range: "< 2,0", loinc: "706-2"),
          ]),
        Section(
          title: "Gerinnung",
          entries: [
            Entry(label: "Quick", value: "98", unit: "%", range: "70 - 130", loinc: "5894-1"),
            Entry(label: "PTT", value: "29", unit: "s", range: "25 - 36", loinc: "3173-2"),
          ]),
      ],
      [
        Section(
          title: "Klinische Chemie",
          entries: [
            Entry(label: "Natrium", value: "139", unit: "mmol/l", range: "135 - 145", loinc: "2951-2"),
            Entry(label: "Kalium", value: "4,8", unit: "mmol/l", range: "3,5 - 5,1", loinc: "2823-3"),
            Entry(label: "Calcium", value: "2,29", unit: "mmol/l", range: "2,15 - 2,55", loinc: "2000-8"),
            Entry(
              label: "Kreatinin", value: "1,31", unit: "mg/dl", range: "0,70 - 1,20", loinc: "2160-0",
              flag: "H"),
            Entry(
              label: "Harnstoff", value: "52", unit: "mg/dl", range: "17 - 48", loinc: "3091-6",
              flag: "H"),
            Entry(
              label: "Harnsäure", value: "7,4", unit: "mg/dl", range: "3,4 - 7,0", loinc: "3084-1",
              flag: "H"),
            Entry(label: "Gesamteiweiß", value: "7,1", unit: "g/dl", range: "6,4 - 8,3", loinc: "2885-2"),
            Entry(label: "Albumin", value: "4,3", unit: "g/dl", range: "3,5 - 5,2", loinc: "1751-7"),
            Entry(label: "Bilirubin gesamt", value: "0,9", unit: "mg/dl", range: "< 1,2", loinc: "1975-2"),
          ]),
        Section(
          title: "Enzyme",
          entries: [
            Entry(label: "GOT (AST)", value: "31", unit: "U/l", range: "< 50", loinc: "1920-8"),
            Entry(label: "GPT (ALT)", value: "36", unit: "U/l", range: "< 50", loinc: "1742-6"),
            Entry(label: "GGT", value: "71", unit: "U/l", range: "< 60", loinc: "2324-2", flag: "H"),
            Entry(label: "AP", value: "88", unit: "U/l", range: "40 - 130", loinc: "6768-6"),
            Entry(label: "LDH", value: "204", unit: "U/l", range: "< 250", loinc: "2532-0"),
            Entry(label: "CK", value: "164", unit: "U/l", range: "< 190", loinc: "2157-6"),
            Entry(label: "Lipase", value: "37", unit: "U/l", range: "13 - 60", loinc: "3040-3"),
          ]),
        Section(
          title: "Stoffwechsel",
          entries: [
            Entry(
              label: "Glukose", value: "112", unit: "mg/dl", range: "70 - 99", loinc: "2345-7",
              flag: "H"),
            Entry(label: "Cholesterin", value: "187", unit: "mg/dl", range: "< 200", loinc: "2093-3"),
            Entry(label: "HDL-Cholesterin", value: "41", unit: "mg/dl", range: "> 40", loinc: "2085-9"),
            Entry(label: "LDL-Cholesterin", value: "108", unit: "mg/dl", range: "< 116", loinc: "2089-1"),
            Entry(
              label: "Triglyceride", value: "190", unit: "mg/dl", range: "< 150", loinc: "2571-8",
              flag: "H"),
            Entry(label: "CRP", value: "6,8", unit: "mg/l", range: "< 5,0", loinc: "1988-5", flag: "H"),
            Entry(label: "TSH", value: "3,02", unit: "mU/l", range: "0,27 - 4,20", loinc: "3016-3"),
          ]),
      ],
    ],
    footer: "Medizinisches Labor Musterhausen, Auftrag 2026-061234, Endbefund",
    scan: Scan(turn: 0.3, dpi: 150, paper: 1))

  // MARK: Test | Result | Flag | Units | Reference Interval

  /// An English report: decimal points, SI units, the flag in a column of its
  /// own with a header. `Sodium`, `Potassium`, `Creatinine` and `Cholesterol`
  /// had no English label in the dictionary until 2026-12-09 and were then
  /// offered for review; it codes them now.
  static let english = TableSheet(
    stem: "english-report",
    title: "Laboratory report (synthetic test document)",
    laboratory: "Example City Pathology Laboratory",
    address: "Department of Clinical Biochemistry, 1 Sample Road, Example City EX1 2MP",
    notice: "Synthetic test document: laboratory, practice, patient and all values are invented.",
    patient: [
      "Patient: Sample, Alex    DOB: 21/07/1979    Request: EX-260417-0042",
      "Collected: 17/04/2026 08:10    Reported: 17/04/2026 16:45",
      "Requested by: Dr E. Example, Example Park Surgery",
    ],
    labDate: "2026-04-17",
    columns: [
      Column(role: .name, title: "Test", x: 57),
      Column(role: .value, title: "Result", x: 275, right: true),
      Column(role: .flag, title: "Flag", x: 292),
      Column(role: .unit, title: "Units", x: 335),
      Column(role: .range, title: "Reference Interval", x: 435),
    ],
    pages: [
      [
        Section(
          title: "Full Blood Count",
          entries: [
            Entry(label: "Haemoglobin", value: "141", unit: "g/L", range: "130 - 170", loinc: "718-7"),
            Entry(label: "WBC", value: "5.8", unit: "10^9/L", range: "4.0 - 11.0", loinc: "6690-2"),
            Entry(label: "Platelets", value: "264", unit: "10^9/L", range: "150 - 400", loinc: "777-3"),
            Entry(label: "RBC", value: "4.72", unit: "10^12/L", range: "4.50 - 5.50", loinc: "789-8"),
            Entry(label: "Haematocrit", value: "0.42", unit: "L/L", range: "0.40 - 0.50", loinc: "4544-3"),
            Entry(label: "MCV", value: "89", unit: "fL", range: "83 - 101", loinc: "787-2"),
            Entry(label: "MCH", value: "29.9", unit: "pg", range: "27.0 - 32.0", loinc: "785-6"),
            Entry(label: "MCHC", value: "336", unit: "g/L", range: "315 - 345", loinc: "786-4"),
          ]),
        Section(
          title: "Renal and Bone",
          entries: [
            Entry(label: "Sodium", value: "140", unit: "mmol/L", range: "133 - 146", loinc: "2951-2"),
            Entry(label: "Potassium", value: "4.4", unit: "mmol/L", range: "3.5 - 5.3", loinc: "2823-3"),
            Entry(label: "Urea", value: "5.4", unit: "mmol/L", range: "2.5 - 7.8", loinc: "22664-7"),
            Entry(label: "Creatinine", value: "82", unit: "µmol/L", range: "59 - 104", loinc: "14682-9"),
            Entry(label: "Calcium", value: "2.36", unit: "mmol/L", range: "2.20 - 2.60", loinc: "2000-8"),
            Entry(label: "Albumin", value: "44", unit: "g/L", range: "35 - 50", loinc: "1751-7"),
          ]),
        Section(
          title: "Liver",
          entries: [
            Entry(label: "Bilirubin", value: "11", unit: "µmol/L", range: "< 21", loinc: "14631-6"),
            Entry(label: "ALT", value: "52", unit: "U/L", range: "< 41", loinc: "1742-6", flag: "H"),
            Entry(label: "AST", value: "24", unit: "U/L", range: "< 40", loinc: "1920-8"),
            Entry(label: "ALP", value: "78", unit: "U/L", range: "30 - 130", loinc: "6768-6"),
            Entry(label: "GGT", value: "31", unit: "U/L", range: "< 60", loinc: "2324-2"),
          ]),
        Section(
          title: "Metabolic and Endocrine",
          entries: [
            Entry(label: "Glucose", value: "5.1", unit: "mmol/L", range: "3.0 - 6.0", loinc: "14749-6"),
            Entry(label: "HbA1c", value: "37", unit: "mmol/mol", range: "20 - 41", loinc: "59261-8"),
            Entry(
              label: "Cholesterol", value: "5.6", unit: "mmol/L", range: "< 5.0", loinc: "14647-2",
              flag: "H"),
            Entry(label: "TSH", value: "1.9", unit: "mIU/L", range: "0.27 - 4.20", loinc: "3016-3"),
            Entry(label: "Ferritin", value: "112", unit: "µg/L", range: "30 - 400", loinc: "2276-4"),
            Entry(
              label: "Vitamin B12", value: "131", unit: "pmol/L", range: "145 - 569", loinc: "14685-2",
              flag: "L"),
            Entry(label: "CRP", value: "< 1", unit: "mg/L", range: "< 5", loinc: "1988-5"),
          ]),
      ]
    ],
    footer: "Example City Pathology Laboratory, request EX-260417-0042, final report",
    scan: Scan(turn: -1.0, dpi: 200, paper: 0.96))
}
