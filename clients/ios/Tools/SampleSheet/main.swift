// Draws the synthetic three-column list of results the tests read
// (`Tests/SharedTests/Fixtures/three-column-practice-sheet.pdf`).
//
//   swift run SampleSheet out.pdf          # with a text layer, as a practice exports it
//   swift run SampleSheet out.pdf --scan   # the same page as a picture, turned a little,
//                                          # as a sheet of paper comes back from a scanner
//
// The layout is the one a practice system prints as its "Auftragsblatt":
// Parameter with the unit in square brackets, Normwert with the range, the
// unit again and, for the lipids, a cell of explanation many lines tall, and
// the result under its date. A reader that expects name, value, unit, range
// from left to right reads nothing on it (ADR-109).
//
// Everything on it is invented: the practice, the patient, the date and every
// value. The values are made to fit together (Friedewald for LDL, the red cell
// indices from haemoglobin, haematocrit and the count), so a plausibility
// check has nothing to object to. A real report never comes near this file
// (README, rule 1).
import CoreGraphics
import CoreText
import Foundation

struct Row {
  let label: String
  /// The range as printed, without the unit.
  let range: String
  let unit: String
  let value: String
  /// The lines a laboratory adds under the range. With them the cell is tall,
  /// the unit moves to its last line, and the name and the result stand at
  /// the cell's middle.
  var notes: [String] = []
}

enum Line {
  case section(String)
  case row(Row)
}

let sheet: [Line] = [
  .section("Fettstoffwechsel"),
  .row(Row(label: "Cholesterin", range: "< 200", unit: "mg/dl", value: "228")),
  .row(Row(label: "Triglyceride", range: "< 150", unit: "mg/dl", value: "142")),
  .row(Row(label: "HDL-Cholesterin", range: "> 40", unit: "mg/dl", value: "54")),
  .row(
    Row(
      label: "Non-HDL-Cholesterin", range: "< 145", unit: "mg/dl", value: "174",
      notes: [
        "Nach 8 bis 12 Stunden", "Nüchternheit. Ohne", "Fasten gilt < 150", "mg/dl. Zielwerte",
        "nach Risiko, ESC/EAS", "2019: sehr hoch", "< 85 mg/dl, hoch", "< 100 mg/dl, mittel",
        "< 130 mg/dl",
      ])),
  .row(
    Row(
      label: "LDL-Cholesterin", range: "< 116", unit: "mg/dl", value: "146",
      notes: [
        "Zielwerte ESC/EAS", "2019 nach Risiko:", "sehr hoch", "< 55 mg/dl (und", "Senkung um",
        "mindestens 50 %),", "hoch < 70 mg/dl (und", "mindestens 50 %),", "moderat",
        "< 100 mg/dl, niedrig", "< 116 mg/dl",
      ])),
  .section("Kleines Blutbild"),
  .row(Row(label: "Leukozyten", range: "3.9 - 10.2", unit: "G/l", value: "6.4")),
  .row(Row(label: "Erythrozyten", range: "4.30 - 5.75", unit: "T/l", value: "4.91")),
  .row(Row(label: "Hämoglobin", range: "13.5 - 17.2", unit: "g/dl", value: "14.8")),
  .row(Row(label: "Hämatokrit", range: "39.5 - 50.5", unit: "%", value: "44.2")),
  .row(Row(label: "MCV", range: "80 - 99", unit: "fl", value: "90")),
  .row(Row(label: "MCH/HBE", range: "27.0 - 33.5", unit: "pg", value: "30.1")),
  .row(Row(label: "MCHC", range: "31.5 - 36.0", unit: "g/dl", value: "33.5")),
  .row(Row(label: "RDW (EVB)", range: "11.5 - 15.0", unit: "%", value: "13.1")),
  .row(Row(label: "Thrombozyten", range: "150 - 370", unit: "G/l", value: "251")),
  .section("Klinische Chemie"),
  .row(Row(label: "Glukose", range: "70 - 99", unit: "mg/dl", value: "94")),
  .row(Row(label: "HbA1c", range: "< 5.7", unit: "%", value: "5.4")),
  .row(Row(label: "Kreatinin", range: "0.70 - 1.20", unit: "mg/dl", value: "0.92")),
  .row(Row(label: "GOT (AST)", range: "< 50", unit: "U/l", value: "27")),
  .row(Row(label: "GPT (ALT)", range: "< 50", unit: "U/l", value: "31")),
  .row(Row(label: "Gamma-GT", range: "< 60", unit: "U/l", value: "38")),
  .row(Row(label: "TSH", range: "0.27 - 4.20", unit: "mU/l", value: "1.84")),
  .row(Row(label: "CRP", range: "< 5.0", unit: "mg/l", value: "1.2")),
]

// A4 in points, origin at the bottom left.
let page = CGRect(x: 0, y: 0, width: 595.28, height: 841.89)
let labelX: CGFloat = 65
let rangeX: CGFloat = 209
let valueX: CGFloat = 296
let pitch: CGFloat = 13.5
let notePitch: CGFloat = 10.5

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

func drawSheet(in context: CGContext) {
  let body = font(8)
  let strong = font(8, bold: true)
  context.setFillColor(CGColor(gray: 0, alpha: 1))

  draw("Praxis Dr. med. Erika Beispiel", x: labelX, y: 792, font: font(12, bold: true), in: context)
  draw(
    "Fachärztin für Allgemeinmedizin, Musterweg 1, 12345 Musterstadt", x: labelX, y: 778,
    font: font(8.5), in: context)
  draw(
    "Synthetisches Testdokument: Praxis, Patient und alle Werte sind erfunden.", x: labelX, y: 760,
    font: font(7.5), in: context)

  var y: CGFloat = 728
  draw("Parameter", x: labelX, y: y, font: strong, in: context)
  draw("Normwert", x: rangeX, y: y, font: strong, in: context)
  draw("14.05.2026", x: valueX, y: y, font: strong, in: context)
  context.setLineWidth(0.5)
  context.move(to: CGPoint(x: labelX, y: y - 4))
  context.addLine(to: CGPoint(x: 530, y: y - 4))
  context.strokePath()
  y -= pitch + 3

  for entry in sheet {
    switch entry {
    case .section(let title):
      y -= 3
      draw(title, x: labelX, y: y, font: strong, in: context)
      y -= pitch
    case .row(let row):
      let name = "\(row.label) [\(row.unit)]"
      if row.notes.isEmpty {
        draw(name, x: labelX, y: y, font: body, in: context)
        draw("\(row.range) \(row.unit)", x: rangeX, y: y, font: body, in: context)
        draw(row.value, x: valueX, y: y, font: body, in: context)
        y -= pitch
      } else {
        // The range, the notes, the unit: one cell, and the name and the
        // result at its middle.
        let cell = [row.range] + row.notes + [row.unit]
        let top = y
        for text in cell {
          precondition(
            rangeX + width(text, body) < valueX - 5, "\"\(text)\" runs into the result column")
          draw(text, x: rangeX, y: y, font: body, in: context)
          y -= notePitch
        }
        let middle = top - notePitch * CGFloat(cell.count - 1) / 2
        draw(name, x: labelX, y: middle, font: body, in: context)
        draw(row.value, x: valueX, y: middle, font: body, in: context)
        y -= pitch - notePitch
      }
    }
  }
  precondition(y > 60, "the table runs into the footer")

  draw(
    "Seite 1 der Liste \"Auftragsblatt: alles\" von Patient: Muster, Max geb.: 03.04.1975", x: 216,
    y: 34, font: font(8), in: context)
  draw("Darstellung vom 14.05.2026 bis 14.05.2026", x: 378, y: 22, font: font(8), in: context)
}

/// The page as a picture: grey, 200 dots to the inch, turned a little about
/// its middle, the way a sheet lies on a scanner's glass.
func scanned(turnedBy degrees: CGFloat) -> CGImage {
  let scale: CGFloat = 200.0 / 72.0
  let width = Int((page.width * scale).rounded())
  let height = Int((page.height * scale).rounded())
  let context = CGContext(
    data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
    space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
  context.setFillColor(CGColor(gray: 1, alpha: 1))
  context.fill(CGRect(x: 0, y: 0, width: width, height: height))
  context.translateBy(x: CGFloat(width) / 2, y: CGFloat(height) / 2)
  context.rotate(by: degrees * .pi / 180)
  context.translateBy(x: -CGFloat(width) / 2, y: -CGFloat(height) / 2)
  context.scaleBy(x: scale, y: scale)
  drawSheet(in: context)
  return context.makeImage()!
}

let arguments = CommandLine.arguments.dropFirst()
guard let path = arguments.first(where: { !$0.hasPrefix("--") }) else {
  FileHandle.standardError.write(Data("usage: swift run SampleSheet <out.pdf> [--scan]\n".utf8))
  exit(2)
}
let url = URL(fileURLWithPath: path)
var box = page
// A fixed date and no author, so drawing the file again changes as little of
// it as the PDF writer allows.
let information =
  [
    kCGPDFContextTitle: "Auftragsblatt: alles (synthetisches Testdokument)",
    kCGPDFContextCreator: "Klarbefund SampleSheet",
  ] as CFDictionary
guard let pdf = CGContext(url as CFURL, mediaBox: &box, information) else {
  FileHandle.standardError.write(Data("cannot write \(path)\n".utf8))
  exit(1)
}
pdf.beginPDFPage(nil)
if arguments.contains("--scan") {
  pdf.draw(scanned(turnedBy: 0.7), in: page)
} else {
  drawSheet(in: pdf)
}
pdf.endPDFPage()
pdf.closePDF()
print("wrote \(url.path)")
