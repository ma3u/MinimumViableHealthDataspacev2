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
import Shared

#if DEBUG

  /// A test database: several years of fictional reports, with pages.
  ///
  /// `-MBDemoSeed` carries two reports, which is enough for a screenshot and
  /// not enough to work on. A trend needs points, a chart needs gaps between
  /// dates, the profile needs a body measurement to read back, and the
  /// unmatched list needs something in it. Building each of those by hand for
  /// every question is how an afternoon disappears.
  ///
  /// Two rules it keeps.
  ///
  /// **Nothing real.** Every laboratory is invented, every value is made up,
  /// and no page of a person's own report is anywhere near this file. A real
  /// report lives outside the repository, always (README, rule 1).
  ///
  /// **Nothing hand-coded.** A row states the label, the value, the unit and
  /// the range the laboratory printed, and `Analytes.lookup` codes it, exactly
  /// as it codes a scan. So no LOINC code here can be wrong, a row the
  /// dictionary cannot code lands in the unmatched list of its own accord, and
  /// the dataset follows the dictionary when the dictionary changes.
  enum DevDataset {

    static var isRequested: Bool {
      ProcessInfo.processInfo.arguments.contains("-MBDevData")
    }

    /// One printed line: what the sheet says, before anything reads it.
    struct Row {
      let label: String
      let value: Double
      let unit: String
      var low: Double?
      var high: Double?
      /// Set where the report prints a limit and not a result, `< 0,6`.
      var comparator: Shared.Comparator?

      init(
        _ label: String, _ value: Double, _ unit: String, _ low: Double? = nil, _ high: Double? = nil,
        comparator: Shared.Comparator? = nil
      ) {
        self.label = label
        self.value = value
        self.unit = unit
        self.low = low
        self.high = high
        self.comparator = comparator
      }

      /// The result as the sheet prints it, with its comparator.
      var printedValue: String {
        (comparator.map { "\($0.rawValue) " } ?? "") + Measurement.text(value)
      }

      var printedRange: String {
        switch (low, high) {
        case let (l?, h?): return "\(Measurement.text(l)) - \(Measurement.text(h))"
        case let (nil, h?): return "< \(Measurement.text(h))"
        case let (l?, nil): return "> \(Measurement.text(l))"
        default: return ""
        }
      }
    }

    /// One report, before it is coded.
    struct Sheet {
      let id: String
      let year: Int
      let month: Int
      let day: Int
      let title: String
      let laboratory: String
      let source: SourceKind
      let rows: [Row]
      /// Lines the recogniser saw and could not turn into a value. Real scans
      /// always have some, and a dataset without any hides the screen that
      /// exists to show them.
      var unread: [String] = []
      /// Recovered from a chart's month axis, so the day is not known and the
      /// record says so.
      var monthOnly: Bool = false
      /// Measured off the drawing rather than read from it, because the chart
      /// printed no number beside the point.
      var estimated: Bool = false
      /// Pages after the first that hold a table the app does not read, as a
      /// device report prints its single readings. Drawn, never coded.
      var tables: [Table] = []
    }

    /// A page of one table under a title.
    struct Table {
      let title: String
      let columns: [String]
      let rows: [[String]]
    }

    static func date(_ s: Sheet) -> Date {
      ReportMetadataExtractor.day(s.year, s.month, s.day) ?? Date()
    }

    /// Codes one sheet the way a scan is coded, and keeps what will not code.
    static func report(_ sheet: Sheet) -> LabReport {
      var coded: [CodedLabValue] = []
      var unmapped: [UnmappedLabValue] = []

      for (index, row) in sheet.rows.enumerated() {
        let raw = RawLabValue(
          label: row.label, value: row.value, unitRaw: row.unit,
          comparator: row.comparator,
          referenceLow: row.low, referenceHigh: row.high,
          referenceText: row.printedRange.isEmpty ? nil : row.printedRange,
          line: "\(row.label)  \(row.printedValue)  \(row.unit)  \(row.printedRange)",
          lineNumber: index + 2,
          region: SourceRegion(
            page: 1, x: 0.07, y: max(0, 0.84 - Double(index) * 0.035), width: 0.86, height: 0.028))
        if let coding = Analytes.lookup(label: row.label, unit: row.unit) {
          coded.append(CodedLabValue(raw: raw, coding: coding, source: sheet.source))
        } else {
          unmapped.append(UnmappedLabValue(raw: raw, reason: .unknownAnalyte))
        }
      }

      let day = date(sheet)
      var report = LabReport(
        id: UUID(uuidString: sheet.id) ?? UUID(),
        scannedAt: day, collectedOn: day, title: sheet.title,
        extraction: ExtractionResult(
          coded: coded, unmapped: unmapped,
          suspiciousLines: sheet.unread,
          source: sheet.source),
        metadata: ReportMetadata(
          laboratory: sheet.laboratory, collectedOn: day, reportedOn: day,
          reportNumber: "D\(sheet.year)\(String(format: "%02d", sheet.month))\(String(format: "%02d", sheet.day))",
          labDate: day, labDateRole: .collection,
          dateSource: sheet.monthOnly
            ? (sheet.estimated ? .chartEstimate : .chartMonth) : .printed))
      // Pages, so "Original scan" is there. A report that cannot show what it
      // was read from is the one thing this app is meant not to be.
      if let pages = scan(for: sheet) {
        report.scan = LabReport.ScanAttachment(
          pageCount: 1 + sheet.tables.count, bytes: pages.count, sourcePixelWidth: 1240)
      }
      return report
    }

    /// The pages of one report, rendered rather than shipped.
    ///
    /// An image in the bundle would be another binary nobody can review in a
    /// diff, and the sheet the tests already read is drawn by the same code.
    static func scan(for sheet: Sheet) -> Data? {
      let rows = sheet.rows.map {
        SyntheticSheet.Expectation(
          label: $0.label, value: $0.value, unit: $0.unit,
          referenceText: $0.printedRange,
          loinc: Analytes.lookup(label: $0.label, unit: $0.unit)?.loinc)
      }
      let printed = "\(String(format: "%02d", sheet.day)).\(String(format: "%02d", sheet.month)).\(sheet.year)"
      let page = SyntheticSheet.render(
        rows: rows,
        header: SyntheticSheet.Header(
          collected: printed, received: printed, reported: printed))
      let tables = sheet.tables.enumerated().map { index, table in
        SyntheticSheet.renderTable(
          title: table.title, columns: table.columns, rows: table.rows, page: index + 2,
          footer: "\(sheet.title), Messung vom \(printed)")
      }
      return try? ScanDocument.pdf(pages: [page] + tables)
    }

    // ---- The corpus -------------------------------------------------------
    //
    // Three years, seven reports, four sources. Chosen so that every screen
    // has something to show: lipids and HbA1c across five dates for a trend
    // with shape, a body-composition reading whose visceral fat LOINC has no
    // code for, two lines nobody could read, and one analyte the dictionary
    // does not know.
    //
    // Every laboratory is invented. Every value is made up.
    static let sheets: [Sheet] = [
      Sheet(
        id: "00000000-0000-0000-0000-00000000D001", year: 2024, month: 3, day: 22,
        title: "Check-up, Praxis Dr. Muster", laboratory: "Praxis Dr. Muster",
        source: .ocrTranscribed,
        rows: [
          Row("Cholesterin gesamt", 231, "mg/dl", nil, 200),
          Row("LDL-Cholesterin", 158, "mg/dl", nil, 116),
          Row("HDL-Cholesterin", 44, "mg/dl", 40, nil),
          Row("Triglyceride", 194, "mg/dl", nil, 150),
          Row("HbA1c", 5.7, "%", 4, 6),
          Row("Glukose", 102, "mg/dl", 74, 106),
          Row("Kreatinin", 0.95, "mg/dl", 0.7, 1.2),
          Row("Hämoglobin", 15.1, "g/dl", 13.5, 17.2),
          Row("Leukozyten", 5.55, "/nl", 3.9, 10.2),
          Row("Ferritin", 165, "ug/l", 30, 400),
        ],
        unread: ["Befund freigegeben durch Dr. med. Muster", "Seite 1 von 2"]),

      Sheet(
        id: "00000000-0000-0000-0000-00000000D002", year: 2025, month: 3, day: 3,
        title: "Großes Blutbild, Labor Musterstadt", laboratory: "Labor Musterstadt",
        source: .labIssuedDigital,
        rows: [
          Row("Cholesterin gesamt", 224, "mg/dl", nil, 200),
          Row("LDL-Cholesterin", 149, "mg/dl", nil, 116),
          Row("HDL-Cholesterin", 46, "mg/dl", 40, nil),
          Row("Triglyceride", 181, "mg/dl", nil, 150),
          Row("HbA1c", 5.6, "%", 4, 6),
          Row("Kreatinin", 0.93, "mg/dl", 0.7, 1.2),
          Row("Harnstoff", 34, "mg/dl", 17, 43),
          Row("Hämoglobin", 15.4, "g/dl", 13.5, 17.2),
          Row("Leukozyten", 5.1, "/nl", 3.9, 10.2),
          Row("Thrombozyten", 244, "/nl", 150, 370),
          Row("Ferritin", 178, "ug/l", 30, 400),
          Row("TSH", 1.8, "mU/l", 0.27, 4.2),
          Row("GPT", 28, "U/l", nil, 50),
          Row("GOT", 24, "U/l", nil, 50),
          Row("Gamma-GT", 31, "U/l", nil, 60),
          Row("CRP", 1.2, "mg/l", nil, 5),
          Row("Vitamin D", 24, "ng/ml", 30, 100),
        ]),

      Sheet(
        id: "00000000-0000-0000-0000-00000000D003", year: 2025, month: 9, day: 14,
        title: "Studienlabor, Studienzentrum Musterklinik",
        laboratory: "Studienzentrum Musterklinik", source: .ocrTranscribed,
        rows: [
          Row("LDL-Cholesterin", 144, "mg/dl", nil, 116),
          Row("HbA1c", 5.5, "%", 4, 6),
          Row("Ferritin", 188, "ug/l", 30, 400),
          Row("Vitamin B12", 412, "pg/ml", 191, 663),
          Row("Homocystein", 11.4, "umol/l", nil, 12),
          // An analyte the dictionary does not know: it lands in the
          // unmatched list, which is where the screen that shows unmatched
          // values gets something to show.
          Row("Zonulin", 48, "ng/ml", nil, 55),
        ],
        unread: ["Probeneingang 14.09.2025 08:12"]),

      Sheet(
        id: "00000000-0000-0000-0000-00000000D004", year: 2026, month: 3, day: 11,
        title: "Check-up, Praxis Dr. Muster", laboratory: "Praxis Dr. Muster",
        source: .ocrTranscribed,
        rows: [
          Row("Cholesterin gesamt", 218, "mg/dl", nil, 200),
          Row("LDL-Cholesterin", 138, "mg/dl", nil, 116),
          Row("HDL-Cholesterin", 49, "mg/dl", 40, nil),
          Row("Triglyceride", 162, "mg/dl", nil, 150),
          Row("HbA1c", 5.4, "%", 4, 6),
          Row("Glukose", 96, "mg/dl", 74, 106),
          Row("Hämoglobin", 15.2, "g/dl", 13.5, 17.2),
          Row("Ferritin", 195, "ug/l", 30, 400),
          Row("Vitamin D", 31, "ng/ml", 30, 100),
        ]),

      // A gym scale, photographed. `self-tracked` because the enum defines
      // that as a value from a consumer device, which is what this is.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D005", year: 2026, month: 5, day: 14,
        title: "Körperzusammensetzung", laboratory: "Körperanalysewaage",
        source: .selfTracked,
        rows: [
          Row("Körpergewicht", 72.4, "kg"),
          Row("Körperfett", 11.8, "kg"),
          Row("Muskelmasse", 57.1, "kg"),
          // LOINC codes visceral fat as an area and has no term for the mass
          // a scale prints, so this one is carried with no code at all.
          Row("Viszeralfett", 1.9, "kg"),
          Row("ECW/TBW", 38.4, "%"),
        ]),

      Sheet(
        id: "00000000-0000-0000-0000-00000000D006", year: 2026, month: 6, day: 15,
        title: "Körperzusammensetzung", laboratory: "Körperanalysewaage",
        source: .selfTracked,
        rows: [
          Row("Körpergewicht", 71.1, "kg"),
          Row("Körperfett", 10.6, "kg"),
          Row("Muskelmasse", 57.4, "kg"),
          Row("Viszeralfett", 1.6, "kg"),
          Row("ECW/TBW", 38.2, "%"),
          Row("Taillenumfang", 86, "cm"),
        ]),

      // What one card's chart gives up when the scale prints a number beside
      // each point: a year of readings, each precise to the month it sits
      // over and to nothing finer. Six months of the extracellular water
      // share, recovered from a single photograph.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D101", year: 2025, month: 10, day: 1,
        title: "Körperzusammensetzung, aus dem Verlauf",
        laboratory: "Körperanalysewaage", source: .selfTracked,
        rows: [Row("ECW/TBW", 38.1, "%")], monthOnly: true),
      Sheet(
        id: "00000000-0000-0000-0000-00000000D102", year: 2025, month: 11, day: 1,
        title: "Körperzusammensetzung, aus dem Verlauf",
        laboratory: "Körperanalysewaage", source: .selfTracked,
        rows: [Row("ECW/TBW", 38.3, "%")], monthOnly: true),
      Sheet(
        id: "00000000-0000-0000-0000-00000000D103", year: 2026, month: 1, day: 1,
        title: "Körperzusammensetzung, aus dem Verlauf",
        laboratory: "Körperanalysewaage", source: .selfTracked,
        rows: [Row("ECW/TBW", 38.4, "%")], monthOnly: true),
      Sheet(
        id: "00000000-0000-0000-0000-00000000D104", year: 2026, month: 2, day: 1,
        title: "Körperzusammensetzung, aus dem Verlauf",
        laboratory: "Körperanalysewaage", source: .selfTracked,
        rows: [Row("ECW/TBW", 38.2, "%")], monthOnly: true),
      Sheet(
        id: "00000000-0000-0000-0000-00000000D105", year: 2026, month: 3, day: 1,
        title: "Körperzusammensetzung, aus dem Verlauf",
        laboratory: "Körperanalysewaage", source: .selfTracked,
        rows: [Row("ECW/TBW", 38.0, "%")], monthOnly: true),
      Sheet(
        id: "00000000-0000-0000-0000-00000000D106", year: 2026, month: 4, day: 1,
        title: "Körperzusammensetzung, aus dem Verlauf",
        laboratory: "Körperanalysewaage", source: .selfTracked,
        rows: [Row("ECW/TBW", 38.3, "%")], monthOnly: true),

      // The five cards a gym scale shows on one morning, as photographed on
      // 15 June 2026: body fat as a share and as a mass, muscle mass, visceral
      // fat and the body-mass index. One card each, one value each named in
      // words, and a year of them drawn behind.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D008", year: 2026, month: 6, day: 15,
        title: "Körperzusammensetzung", laboratory: "Körperanalysewaage",
        source: .selfTracked,
        rows: [
          Row("Körperfett %", 14.8, "%"),
          Row("Muskelmasse", 29, "kg"),
          Row("Body-Mass-Index", 23.8, "kg/m2"),
        ]),


      // Twelve months of three metrics, measured off the circles on three of
      // the scale's cards. The scale prints no number beside these points, so
      // each is an estimate taken from where the circle sits against the
      // printed axis, and each is known to its month and no finer.
      //
      // The fourth card, visceral fat, gives nothing: its axis is printed too
      // small for the recogniser, and a height without a scale is not a
      // measurement.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D201", year: 2025, month: 10, day: 1,
        title: "Körperzusammensetzung, aus dem Verlauf",
        laboratory: "Körperanalysewaage", source: .selfTracked,
        rows: [
          Row("Body-Mass-Index", 24.24, "kg/m2"),
          Row("Muskelmasse", 29.18, "kg"),
          Row("Körperfett %", 17.93, "%"),
        ], monthOnly: true, estimated: true),

      Sheet(
        id: "00000000-0000-0000-0000-00000000D202", year: 2025, month: 11, day: 1,
        title: "Körperzusammensetzung, aus dem Verlauf",
        laboratory: "Körperanalysewaage", source: .selfTracked,
        rows: [
          Row("Body-Mass-Index", 23.89, "kg/m2"),
          Row("Muskelmasse", 29.36, "kg"),
          Row("Körperfett %", 13.67, "%"),
        ], monthOnly: true, estimated: true),

      Sheet(
        id: "00000000-0000-0000-0000-00000000D203", year: 2026, month: 1, day: 1,
        title: "Körperzusammensetzung, aus dem Verlauf",
        laboratory: "Körperanalysewaage", source: .selfTracked,
        rows: [
          Row("Body-Mass-Index", 24.47, "kg/m2"),
          Row("Muskelmasse", 29.84, "kg"),
          Row("Körperfett %", 17.0, "%"),
        ], monthOnly: true, estimated: true),

      Sheet(
        id: "00000000-0000-0000-0000-00000000D204", year: 2026, month: 2, day: 1,
        title: "Körperzusammensetzung, aus dem Verlauf",
        laboratory: "Körperanalysewaage", source: .selfTracked,
        rows: [
          Row("Body-Mass-Index", 23.78, "kg/m2"),
          Row("Muskelmasse", 29.17, "kg"),
          Row("Körperfett %", 16.06, "%"),
        ], monthOnly: true, estimated: true),

      Sheet(
        id: "00000000-0000-0000-0000-00000000D205", year: 2026, month: 3, day: 1,
        title: "Körperzusammensetzung, aus dem Verlauf",
        laboratory: "Körperanalysewaage", source: .selfTracked,
        rows: [
          Row("Body-Mass-Index", 24.55, "kg/m2"),
          Row("Muskelmasse", 29.52, "kg"),
          Row("Körperfett %", 16.49, "%"),
        ], monthOnly: true, estimated: true),

      Sheet(
        id: "00000000-0000-0000-0000-00000000D206", year: 2026, month: 4, day: 1,
        title: "Körperzusammensetzung, aus dem Verlauf",
        laboratory: "Körperanalysewaage", source: .selfTracked,
        rows: [
          Row("Body-Mass-Index", 23.15, "kg/m2"),
          Row("Muskelmasse", 28.77, "kg"),
          Row("Körperfett %", 12.36, "%"),
        ], monthOnly: true, estimated: true),

      Sheet(
        id: "00000000-0000-0000-0000-00000000D207", year: 2026, month: 5, day: 1,
        title: "Körperzusammensetzung, aus dem Verlauf",
        laboratory: "Körperanalysewaage", source: .selfTracked,
        rows: [
          Row("Body-Mass-Index", 23.92, "kg/m2"),
          Row("Muskelmasse", 29.38, "kg"),
        ], monthOnly: true, estimated: true),

      // A stool microbiome report. Relative abundances, in percent, which
      // LOINC does not code: checked against the NLM clinical tables API,
      // there is a term for the pH of stool and none for the abundance of a
      // genus. So every organism here arrives in the unmatched list with its
      // name and its value intact, which is the honest place for it until
      // there is a way to identify an organism rather than a test.
      //
      // Invented organisms would be worse than useless in a test fixture, so
      // the names are the real genera and the numbers are made up.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D010", year: 2026, month: 8, day: 19,
        title: "Mikrobiom-Analyse, Labor Musterstadt", laboratory: "Labor Musterstadt",
        source: .labIssuedDigital,
        rows: [
          Row("Firmicutes", 41.238, "%"),
          Row("Bacteroidetes", 38.114, "%"),
          Row("Proteobacteria", 4.271, "%"),
          Row("Actinobacteria", 6.903, "%"),
          Row("Verrucomicrobia", 1.482, "%"),
          Row("Akkermansia muciniphila", 1.402, "%"),
          Row("Faecalibacterium prausnitzii", 5.118, "%"),
          Row("Bifidobacterium adolescentis", 2.264, "%"),
          Row("Prevotella copri", 11.873, "%"),
          Row("Bilophila wadsworthia", 0.318, "%"),
          Row("Clostridium difficile", 0.004, "%"),
          Row("Candida albicans", 0.011, "%"),
        ]),

      // A 24-hour ambulatory blood pressure report: the means of the summary
      // grid for the whole recording, the day and the night, the night-time
      // fall, and the height and weight its header prints. What
      // `AmbulatoryBloodPressure` reads from such a page, by the labels it
      // gives them. Only the 24-hour means have LOINC codes of their own; a
      // day or night mean carries the plain mean code, and the dipping
      // figures carry none. A normotensive dipper whose maxima, not shown
      // here, came from a bicycle ride; the means are what ESC/ESH judge by.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D011", year: 2026, month: 8, day: 27,
        title: "24-h-Blutdruckmessung, Praxis Dr. Muster", laboratory: "Praxis Dr. Muster",
        source: .ocrTranscribed,
        rows: [
          Row("Systolischer Blutdruck 24-h-Mittel", 122, "mmHg"),
          Row("Systolischer Blutdruck Tagesmittel", 128, "mmHg"),
          Row("Systolischer Blutdruck Nachtmittel", 110, "mmHg"),
          Row("Diastolischer Blutdruck 24-h-Mittel", 72, "mmHg"),
          Row("Diastolischer Blutdruck Tagesmittel", 78, "mmHg"),
          Row("Diastolischer Blutdruck Nachtmittel", 60, "mmHg"),
          Row("Puls 24-h-Mittel", 64, "/min"),
          Row("Puls Tagesmittel", 68, "/min"),
          Row("Puls Nachtmittel", 58, "/min"),
          Row("Mittlerer arterieller Druck 24-h-Mittel", 88, "mmHg"),
          Row("Pulsdruck 24-h-Mittel", 50, "mmHg"),
          Row("Nächtliche Absenkung systolisch", -14.1, "%"),
          Row("Nächtliche Absenkung diastolisch", -23, "%"),
          Row("Nächtliche Absenkung Puls", -14.7, "%"),
          Row("Körpergröße", 182, "cm"),
          Row("Körpergewicht", 80, "kg"),
          Row("Body-Mass-Index", 24.2, "kg/m2"),
        ],
        unread: ["Limit : SYS=135, DIA=85, Puls=80, MAD=100, PP=50"],
        tables: [
          Table(
            title: "Blutdruck-Tabelle",
            columns: ["Zeit", "Sys [mmHg]", "MAD [mmHg]", "Dia [mmHg]", "PP [mmHg]", "Puls [bpm]", "Akt [mg]"],
            rows: abpmReadings),
          Table(
            title: "Durchschnittlicher Blutdruck nach Aktivitätslevel",
            columns: ["Aktivitätslevel", "Sys [mmHg]", "MAD [mmHg]", "Dia [mmHg]", "PP [mmHg]", "Puls [bpm]", "# Messungen"],
            rows: [
              ["niedrig", "121", "95", "71", "50", "61", "31"],
              ["mittel", "136", "104", "77", "59", "102", "4"],
              ["hoch", "", "", "", "", "", "0"],
            ]),
        ]),

      // A practice system's printed lab sheet, as a family doctor hands it
      // over: trace elements and vitamins next to the blood count, a fasting
      // glucose with its own LOINC code, vitamin B6 in whole blood carried
      // uncoded rather than under a serum code, and a value printed only as
      // a result text above the measuring range.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D014", year: 2026, month: 5, day: 5,
        title: "Laborblatt, Praxis Muster", laboratory: "Labor Muster",
        source: .ocrTranscribed,
        rows: [
          Row("Magnesium", 0.86, "mmol/l", 0.75, 1.10),
          Row("Vitamin B6 i. Blut", 21.4, "ng/ml", 4.4, 40.0),
          Row("25-OH Vitamin D", 38.2, "ng/ml", 30, 60),
          Row("Holotranscobalamin", 96, "pmol/l", 50, nil),
          Row("Kupfer", 14.2, "µmol/l", 10.7, 26.6),
          Row("Zink", 84, "µg/dl", 60, 120),
          Row("Selen", 101, "µg/l", 50, 120),
          Row("Mangan im Serum", 0.92, "µg/l", 0.6, 1.3),
          Row("Hämoglobin", 13.4, "g/dl", 12, 16),
          Row("HbA1c", 34, "mmol/mol", 20, 40),
          Row("Glukose nüchtern", 88, "mg/dl", 60, 100),
          Row("Ferritin", 64, "ng/ml", 13, 140),
        ],
        unread: ["Folsäure  ng/ml  > 25.0  1.8 - 9.0"]),

      // The synthetic three-column practice list the scan tests import
      // (`Tests/SharedTests/Fixtures/three-column-practice-sheet.pdf`, drawn by
      // `Tools/SampleSheet`): the same 22 results, so what the import reads
      // from that file can be compared with a report that is already here.
      // The red cell indices follow from haemoglobin, haematocrit and the
      // count, and LDL from Friedewald. The page shown is drawn like every
      // other page of this dataset, not in the file's three columns.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D022", year: 2026, month: 5, day: 14,
        title: "Auftragsblatt, Praxis Dr. Beispiel", laboratory: "Praxis Dr. med. Erika Beispiel",
        source: .labIssuedDigital,
        rows: [
          Row("Cholesterin", 228, "mg/dl", nil, 200),
          Row("Triglyceride", 142, "mg/dl", nil, 150),
          Row("HDL-Cholesterin", 54, "mg/dl", 40, nil),
          Row("Non-HDL-Cholesterin", 174, "mg/dl", nil, 145),
          Row("LDL-Cholesterin", 146, "mg/dl", nil, 116),
          Row("Leukozyten", 6.4, "G/l", 3.9, 10.2),
          Row("Erythrozyten", 4.91, "T/l", 4.3, 5.75),
          Row("Hämoglobin", 14.8, "g/dl", 13.5, 17.2),
          Row("Hämatokrit", 44.2, "%", 39.5, 50.5),
          Row("MCV", 90, "fl", 80, 99),
          Row("MCH/HBE", 30.1, "pg", 27, 33.5),
          Row("MCHC", 33.5, "g/dl", 31.5, 36),
          Row("RDW (EVB)", 13.1, "%", 11.5, 15),
          Row("Thrombozyten", 251, "G/l", 150, 370),
          Row("Glukose", 94, "mg/dl", 70, 99),
          Row("HbA1c", 5.4, "%", nil, 5.7),
          Row("Kreatinin", 0.92, "mg/dl", 0.7, 1.2),
          Row("GOT (AST)", 27, "U/l", nil, 50),
          Row("GPT (ALT)", 31, "U/l", nil, 50),
          Row("Gamma-GT", 38, "U/l", nil, 60),
          Row("TSH", 1.84, "mU/l", 0.27, 4.2),
          Row("CRP", 1.2, "mg/l", nil, 5),
        ]),

      // The five synthetic reports the import tests read as PDFs and as scans
      // (`Tests/SharedTests/Fixtures/sample-reports`, drawn by
      // `swift run SampleSheet --all`), each with the values its truth file
      // holds, so what an import reads from one of those files can be compared
      // with a report that is already here.

      // Name, result, flag, unit, range: the order most laboratories print.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D023", year: 2026, month: 5, day: 14,
        title: "Laborbefund, Labor Beispielstadt", laboratory: "Labor Beispielstadt MVZ",
        source: .labIssuedDigital,
        rows: [
          Row("Leukozyten", 7.2, "/nl", 3.9, 10.2),
          Row("Erythrozyten", 4.35, "/pl", 3.9, 5.2),
          Row("Hämoglobin", 12.9, "g/dl", 12, 15.6),
          Row("Hämatokrit", 38.7, "%", 35.5, 45.5),
          Row("MCV", 89, "fl", 80, 99),
          Row("MCH", 29.7, "pg", 27, 33.5),
          Row("MCHC", 33.3, "g/dl", 31.5, 36),
          Row("Thrombozyten", 388, "/nl", 150, 370),
          Row("Natrium", 140, "mmol/l", 136, 145),
          Row("Kalium", 4.3, "mmol/l", 3.5, 5.1),
          Row("Calcium", 2.38, "mmol/l", 2.15, 2.5),
          Row("Magnesium", 0.84, "mmol/l", 0.66, 1.07),
          Row("Kreatinin", 0.78, "mg/dl", 0.5, 0.9),
          Row("Harnstoff", 31, "mg/dl", 17, 43),
          Row("Harnsäure", 6.3, "mg/dl", 2.4, 5.7),
          Row("GOT (AST)", 22, "U/l", nil, 35),
          Row("GPT (ALT)", 19, "U/l", nil, 35),
          Row("Gamma-GT", 44, "U/l", nil, 40),
          Row("Alkalische Phosphatase", 71, "U/l", 35, 105),
          Row("Bilirubin gesamt", 0.6, "mg/dl", nil, 1.2),
          Row("Glukose nüchtern", 101, "mg/dl", 74, 99),
          Row("HbA1c", 5.8, "%", nil, 5.7),
          Row("Cholesterin gesamt", 214, "mg/dl", nil, 200),
          Row("HDL-Cholesterin", 62, "mg/dl", 45, nil),
          Row("LDL-Cholesterin", 131, "mg/dl", nil, 116),
          Row("Triglyceride", 104, "mg/dl", nil, 150),
          Row("TSH basal", 2.41, "mU/l", 0.27, 4.2),
          Row("Ferritin", 18, "µg/l", 15, 150),
          Row("CRP", 0.6, "mg/l", nil, 5, comparator: .lessThan),
        ]),

      // The unit and the range stand before the value. fT3 and fT4 are not in the
      // dictionary, so they land in the unmatched list.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D024", year: 2026, month: 3, day: 9,
        title: "Laborwerte, Praxis am Beispielpark", laboratory: "Hausarztpraxis am Beispielpark",
        source: .labIssuedDigital,
        rows: [
          Row("Ferritin", 34, "µg/l", 30, 400),
          Row("Eisen", 88, "µg/dl", 59, 158),
          Row("Transferrin", 2.9, "g/l", 2, 3.6),
          Row("Transferrinsättigung", 22, "%", 16, 45),
          Row("Vitamin B12", 412, "pg/ml", 197, 771),
          Row("Folsäure", 7.8, "ng/ml", 3.9, 26.8),
          Row("25-OH-Vitamin D", 19.4, "ng/ml", 30, 100),
          Row("Zink", 82, "µg/dl", 60, 120),
          Row("Selen", 96, "µg/l", 50, 120),
          Row("Magnesium", 0.79, "mmol/l", 0.66, 1.07),
          Row("Calcium", 2.31, "mmol/l", 2.15, 2.5),
          Row("Homocystein", 13.1, "µmol/l", nil, 12),
          Row("Lp(a)", 41, "nmol/l", nil, 75),
          Row("Apolipoprotein B", 96, "mg/dl", nil, 100),
          Row("NT-proBNP", 48, "pg/ml", nil, 125),
          Row("hs-CRP", 0.8, "mg/l", nil, 3),
          Row("TSH", 1.12, "mU/l", 0.27, 4.2),
          Row("fT3", 3.1, "pg/ml", 2, 4.4),
          Row("fT4", 1.2, "ng/dl", 0.9, 1.7),
          Row("Cortisol", 14.2, "µg/dl", 6.2, 19.4),
        ]),

      // A cumulative report, filed under its newest date with that column's
      // values. Vitamin B12 was not measured at that visit, so its row has
      // nothing to read.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D025", year: 2026, month: 5, day: 14,
        title: "Kumulativbefund, Labor Beispielstadt", laboratory: "Labor Beispielstadt MVZ",
        source: .labIssuedDigital,
        rows: [
          Row("Glukose nüchtern", 124, "mg/dl", 74, 99),
          Row("HbA1c", 6.8, "%", nil, 5.7),
          Row("Kreatinin", 0.86, "mg/dl", 0.5, 0.9),
          Row("eGFR (CKD-EPI)", 70, "ml/min/1,73m²", 60, nil),
          Row("Natrium", 140, "mmol/l", 136, 145),
          Row("Kalium", 4.5, "mmol/l", 3.5, 5.1),
          Row("Cholesterin gesamt", 178, "mg/dl", nil, 200),
          Row("HDL-Cholesterin", 53, "mg/dl", 45, nil),
          Row("LDL-Cholesterin", 96, "mg/dl", nil, 116),
          Row("Triglyceride", 145, "mg/dl", nil, 150),
          Row("GOT (AST)", 24, "U/l", nil, 35),
          Row("GPT (ALT)", 27, "U/l", nil, 35),
          Row("Gamma-GT", 39, "U/l", nil, 40),
          Row("Hämoglobin", 13.3, "g/dl", 12, 15.6),
          Row("CRP", 1.9, "mg/l", nil, 5),
          Row("TSH basal", 2.05, "mU/l", 0.27, 4.2),
        ],
        unread: ["Vitamin B12  pg/ml  197 - 771"]),

      // Two pages, the unit last, H and L as flags.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D026", year: 2026, month: 6, day: 22,
        title: "Laborbefund, Labor Musterhausen", laboratory: "Medizinisches Labor Musterhausen",
        source: .labIssuedDigital,
        rows: [
          Row("Leukozyten", 8.9, "Tsd/µl", 4, 10),
          Row("Erythrozyten", 5.12, "Mio/µl", 4.5, 5.9),
          Row("Hämoglobin", 15.6, "g/dl", 13.5, 17.5),
          Row("Hämatokrit", 46.1, "%", 40, 52),
          Row("MCV", 90, "fl", 80, 96),
          Row("MCH", 30.5, "pg", 27, 33),
          Row("MCHC", 33.8, "g/dl", 32, 36),
          Row("RDW", 13.4, "%", 11.5, 14.5),
          Row("Thrombozyten", 142, "Tsd/µl", 150, 400),
          Row("MPV", 10.8, "fl", 7.8, 11.5),
          Row("Neutrophile", 61.2, "%", 40, 75),
          Row("Lymphozyten", 27.4, "%", 20, 45),
          Row("Monozyten", 8.1, "%", 2, 12),
          Row("Eosinophile", 2.6, "%", nil, 5),
          Row("Basophile", 0.7, "%", nil, 2),
          Row("Quick", 98, "%", 70, 130),
          Row("PTT", 29, "s", 25, 36),
          Row("Natrium", 139, "mmol/l", 135, 145),
          Row("Kalium", 4.8, "mmol/l", 3.5, 5.1),
          Row("Calcium", 2.29, "mmol/l", 2.15, 2.55),
          Row("Kreatinin", 1.31, "mg/dl", 0.7, 1.2),
          Row("Harnstoff", 52, "mg/dl", 17, 48),
          Row("Harnsäure", 7.4, "mg/dl", 3.4, 7),
          Row("Gesamteiweiß", 7.1, "g/dl", 6.4, 8.3),
          Row("Albumin", 4.3, "g/dl", 3.5, 5.2),
          Row("Bilirubin gesamt", 0.9, "mg/dl", nil, 1.2),
          Row("GOT (AST)", 31, "U/l", nil, 50),
          Row("GPT (ALT)", 36, "U/l", nil, 50),
          Row("GGT", 71, "U/l", nil, 60),
          Row("AP", 88, "U/l", 40, 130),
          Row("LDH", 204, "U/l", nil, 250),
          Row("CK", 164, "U/l", nil, 190),
          Row("Lipase", 37, "U/l", 13, 60),
          Row("Glukose", 112, "mg/dl", 70, 99),
          Row("Cholesterin", 187, "mg/dl", nil, 200),
          Row("HDL-Cholesterin", 41, "mg/dl", 40, nil),
          Row("LDL-Cholesterin", 108, "mg/dl", nil, 116),
          Row("Triglyceride", 190, "mg/dl", nil, 150),
          Row("CRP", 6.8, "mg/l", nil, 5),
          Row("TSH", 3.02, "mU/l", 0.27, 4.2),
        ]),

      // An English report. Sodium, Potassium, Creatinine and Cholesterol are not
      // in the dictionary under those names, so they land in the unmatched list.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D027", year: 2026, month: 4, day: 17,
        title: "Pathology report, Example City", laboratory: "Example City Pathology Laboratory",
        source: .labIssuedDigital,
        rows: [
          Row("Haemoglobin", 141, "g/L", 130, 170),
          Row("WBC", 5.8, "10^9/L", 4, 11),
          Row("Platelets", 264, "10^9/L", 150, 400),
          Row("RBC", 4.72, "10^12/L", 4.5, 5.5),
          Row("Haematocrit", 0.42, "L/L", 0.4, 0.5),
          Row("MCV", 89, "fL", 83, 101),
          Row("MCH", 29.9, "pg", 27, 32),
          Row("MCHC", 336, "g/L", 315, 345),
          Row("Sodium", 140, "mmol/L", 133, 146),
          Row("Potassium", 4.4, "mmol/L", 3.5, 5.3),
          Row("Urea", 5.4, "mmol/L", 2.5, 7.8),
          Row("Creatinine", 82, "µmol/L", 59, 104),
          Row("Calcium", 2.36, "mmol/L", 2.2, 2.6),
          Row("Albumin", 44, "g/L", 35, 50),
          Row("Bilirubin", 11, "µmol/L", nil, 21),
          Row("ALT", 52, "U/L", nil, 41),
          Row("AST", 24, "U/L", nil, 40),
          Row("ALP", 78, "U/L", 30, 130),
          Row("GGT", 31, "U/L", nil, 60),
          Row("Glucose", 5.1, "mmol/L", 3, 6),
          Row("HbA1c", 37, "mmol/mol", 20, 41),
          Row("Cholesterol", 5.6, "mmol/L", nil, 5),
          Row("TSH", 1.9, "mIU/L", 0.27, 4.2),
          Row("Ferritin", 112, "µg/L", 30, 400),
          Row("Vitamin B12", 131, "pmol/L", 145, 569),
          Row("CRP", 1, "mg/L", nil, 5, comparator: .lessThan),
        ]),

      // A 24-hour Holter recording's summary, as `HolterReport` reads it: the
      // heart rate's minimum, mean and maximum, the beats counted, the
      // recording's length and the ectopic beats. A report of ECG values, so
      // the FHIR export files it as a Holter study. The counts LOINC has only
      // as rates are carried uncoded.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D015", year: 2026, month: 8, day: 27,
        title: "Langzeit-EKG, Praxis Dr. Muster", laboratory: "Praxis Dr. Muster",
        source: .ocrTranscribed,
        rows: [
          Row("Aufzeichnungsdauer", 1438, "minutes"),
          Row("Herzschläge gesamt", 94212, "{beats}"),
          Row("Herzfrequenz 24-h-Minimum", 47, "/min"),
          Row("Herzfrequenz 24-h-Mittel", 68, "/min"),
          Row("Herzfrequenz 24-h-Maximum", 136, "/min"),
          Row("Ventrikuläre Extrasystolen", 3, "{beats}"),
          Row("Supraventrikuläre Extrasystolen", 6, "{beats}"),
          Row("Pausen", 0, "{beats}"),
          Row("Zeit über der Tachykardiegrenze", 4.85, "minutes"),
          Row("Zeit unter der Bradykardiegrenze", 72.15, "minutes"),
          Row("Artefakte", 2, "%"),
        ]),

      // A performance diagnostics morning, five documents from one practice,
      // as their readers read them (BodyComposition, ExerciseECG,
      // CardiopulmonaryExercise, LactateTest, GlucoseProfile). Most of a
      // lactate test and much of a DXA scan has no LOINC term and is
      // carried uncoded with the reason; an ergometry is not an ECG study.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D016", year: 2026, month: 5, day: 12,
        title: "Körperzusammensetzung (DXA), Praxis Muster", laboratory: "Praxis Muster - Sportmedizin",
        source: .ocrTranscribed,
        rows: [
          Row("Körperfettanteil", 23.4, "%"),
          Row("Körperfettmasse", 14.28, "kg"),
          Row("Mager-Weichteilmasse", 46.74, "kg"),
          Row("Knochenmineralgehalt", 2.15, "kg"),
          Row("Android-Fettanteil", 28.1, "%"),
          Row("Gynoid-Fettanteil", 20.8, "%"),
          Row("Android/Gynoid-Verhältnis", 1.35, "{ratio}"),
          Row("Viszerales Fett", 0.508, "kg"),
          Row("Viszerales Fett", 57, "cm2"),
          Row("Knochendichte Ganzkörper", 1.153, "g/cm2"),
          Row("Knochendichte Ganzkörper, T-Wert", -0.6, "{SD}"),
          Row("Knochendichte Ganzkörper, Z-Wert", -0.2, "{SD}"),
          Row("Relativer Skelettmuskelindex", 7.85, "kg/m2"),
        ]),
      Sheet(
        id: "00000000-0000-0000-0000-00000000D017", year: 2026, month: 5, day: 12,
        title: "Belastungs-EKG, Praxis Muster", laboratory: "Praxis Muster - Sportmedizin",
        source: .ocrTranscribed,
        rows: [
          Row("Maximale Belastung", 225, "watts"),
          Row("Belastungsdauer", 11.87, "minutes"),
          Row("Ruheherzfrequenz", 71, "/min"),
          Row("Maximale Herzfrequenz unter Belastung", 158, "/min"),
          Row("Systolischer Blutdruck unter Belastung, maximal", 196, "mmHg"),
          Row("Diastolischer Blutdruck unter Belastung", 88, "mmHg"),
          Row("MET, maximal", 11.4, "{MET}"),
          Row("PWC 170", 200, "watts"),
          Row("PWC 150", 170, "watts"),
          Row("PWC 130", 132, "watts"),
          Row("Ventrikuläre Extrasystolen", 2, "{beats}"),
        ]),
      Sheet(
        id: "00000000-0000-0000-0000-00000000D018", year: 2026, month: 5, day: 12,
        title: "Spiroergometrie, Praxis Muster", laboratory: "Praxis Muster - Sportmedizin",
        source: .ocrTranscribed,
        rows: [
          Row("Forcierte Vitalkapazität", 3.92, "litres"),
          Row("Einsekundenkapazität", 3.21, "litres"),
          Row("FEV1/FVC", 81.9, "%"),
          Row("Maximale Sauerstoffaufnahme", 2650, "ml/min"),
          Row("Maximale Sauerstoffaufnahme pro kg", 41.1, "ml/min/kg"),
          Row("Sauerstoffpuls, maximal", 15.8, "ml/beat"),
          Row("Erste ventilatorische Schwelle pro kg", 29.3, "ml/min/kg"),
          Row("VE/VCO2-Steigung", 25.1, "{ratio}"),
          Row("Atemreserve", 38.2, "%"),
          Row("Respiratorischer Quotient, maximal", 1.08, "{ratio}"),
          Row("Maximale Herzfrequenz unter Belastung", 168, "/min"),
          Row("Herzfrequenzerholung nach 1 Minute", 31, "/min"),
        ]),
      Sheet(
        id: "00000000-0000-0000-0000-00000000D019", year: 2026, month: 5, day: 12,
        title: "Leistungsdiagnostik, Praxis Muster", laboratory: "Praxis Muster - Sportmedizin",
        source: .ocrTranscribed,
        rows: [
          Row("Leistung an der Laktatschwelle", 103.7, "watts"),
          Row("Leistung an der individuellen anaeroben Schwelle", 162, "watts"),
          Row("Leistung an der individuellen anaeroben Schwelle pro kg", 2.38, "watts/kg"),
          Row("Herzfrequenz an der individuellen anaeroben Schwelle", 152, "/min"),
          Row("Leistung bei 4 mmol/l Laktat", 194.2, "watts"),
          Row("Maximale glykolytische Leistung (VLaMax)", 0.31, "mmol/l/s"),
          Row("Maximale Sauerstoffaufnahme pro kg (berechnet)", 45.9, "ml/min/kg"),
        ]),
      Sheet(
        id: "00000000-0000-0000-0000-00000000D020", year: 2026, month: 3, day: 3,
        title: "Glukoseprofil (Sensor), Praxis Muster", laboratory: "Praxis Muster - Sportmedizin",
        source: .ocrTranscribed,
        // The AGP summary's consensus figures (Battelino et al. 2019).
        rows: [
          Row("Durchschnittliche Glukose (Sensor)", 128, "mg/dL"),
          Row("Zeit im Zielbereich", 86, "%"),
          Row("Zeit über dem Zielbereich", 9, "%"),
          Row("Zeit deutlich über dem Zielbereich", 1, "%"),
          Row("Zeit unter dem Zielbereich", 3, "%"),
          Row("Zeit deutlich unter dem Zielbereich", 1, "%"),
          Row("Glukosemanagement-Indikator (GMI)", 6.4, "%"),
          Row("Glukosevariabilität (VK)", 31.2, "%"),
          Row("Sensor aktiv", 97.8, "%"),
        ]),

      // A resting 12-lead ECG: the measurements the electrocardiograph prints
      // above its tracing, as `Electrocardiogram` reads them. Every one has
      // a LOINC ECG term; the report is filed as an ECG, not a lab report.
      // The device's written interpretation is not carried: it is
      // unconfirmed until a physician signs it.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D012", year: 2026, month: 8, day: 26,
        title: "Ruhe-EKG, Praxis Dr. Muster", laboratory: "Praxis Dr. Muster",
        source: .ocrTranscribed,
        rows: [
          Row("Ventrikuläre Frequenz", 62, "/min"),
          Row("PQ-Intervall", 148, "ms"),
          Row("QRS-Dauer", 98, "ms"),
          Row("QT-Intervall", 392, "ms"),
          Row("QTc nach Bazett", 398, "ms"),
          Row("P-Achse", -12, "deg"),
          Row("QRS-Achse", 41, "deg"),
          Row("T-Achse", 18, "deg"),
        ]),

      // A home aminogram: eight essential amino acids, in micromoles per
      // litre, with the ranges such a test prints. Invented values on a real
      // layout, like everything else here.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D009", year: 2026, month: 7, day: 8,
        title: "Aminogramm, Labor Musterstadt", laboratory: "Labor Musterstadt",
        source: .labIssuedDigital,
        rows: [
          Row("Isoleucin", 67.2, "µmol/l", 35, 100),
          Row("Leucin", 134, "µmol/l", 70, 180),
          Row("Lysin", 147, "µmol/l", 120, 280),
          Row("Methionin", 24.6, "µmol/l", 15, 45),
          Row("Phenylalanin", 58, "µmol/l", 35, 85),
          Row("Threonin", 96.4, "µmol/l", 70, 200),
          Row("Tryptophan", 48.9, "µmol/l", 30, 90),
          Row("Valin", 212, "µmol/l", 150, 330),
        ]),

      // A home amino acid test: the whole panel, essential and non-essential,
      // in nanomoles per millilitre, which is the same quantity as the
      // aminogram's micromoles per litre, so the eight essentials continue
      // its trend. One value below its range. Invented values and ranges.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D021", year: 2026, month: 10, day: 14,
        title: "Aminosäuren-Test, Labor Nordstadt", laboratory: "Labor Nordstadt",
        source: .labIssuedDigital,
        rows: [
          Row("Isoleucin", 61.4, "nmol/ml", 30, 110),
          Row("Leucin", 121.8, "nmol/ml", 55, 185),
          Row("Lysin", 104.5, "nmol/ml", 70, 165),
          Row("Methionin", 21.7, "nmol/ml", 12, 35),
          Row("Phenylalanin", 54.3, "nmol/ml", 35, 80),
          Row("Threonin", 102.6, "nmol/ml", 55, 150),
          Row("Tryptophan", 41.2, "nmol/ml", 20, 50),
          Row("Valin", 231.5, "nmol/ml", 100, 280),
          Row("Histidin", 66.1, "nmol/ml", 15, 75),
          Row("Arginin", 38.4, "nmol/ml", 2, 48),
          Row("Asparagin", 47.9, "nmol/ml", 35, 70),
          Row("Glutamin", 352.6, "nmol/ml", 10, 520),
          Row("Glycin", 241.3, "nmol/ml", 150, 400),
          Row("Prolin", 168.9, "nmol/ml", 85, 300),
          Row("Tyrosin", 58.7, "nmol/ml", 25, 95),
          Row("Alanin", 312.4, "nmol/ml", 170, 440),
          Row("Asparaginsäure", 24.2, "nmol/ml", 30, 160),
          Row("Beta-Alanin", 6.4, "nmol/ml", 4, 18),
          Row("Citrullin", 28.3, "nmol/ml", 14, 38),
          Row("Gamma-Aminobuttersäure", 0.82, "nmol/ml", 0.1, 1.6),
          Row("Glutaminsäure", 186.5, "nmol/ml", 120, 300),
          Row("Homoarginin", 1.9, "nmol/ml", 0.6, 3),
          Row("Ornithin", 98.2, "nmol/ml", 50, 150),
          Row("Sarkosin", 1.7, "nmol/ml", 0.5, 3.5),
          Row("Serin", 197.3, "nmol/ml", 120, 290),
          Row("Taurin", 168.4, "nmol/ml", 90, 250),
        ]),

      // The first page of the lipid profile below, scanned again on its own:
      // every value is already in the whole report, so "Find duplicate
      // reports" has something to find.
      Sheet(
        id: "00000000-0000-0000-0000-00000000D013", year: 2026, month: 9, day: 4,
        title: "Lipidprofil, Seite 1", laboratory: "Labor Musterstadt",
        source: .labIssuedDigital,
        rows: [
          Row("Cholesterin gesamt", 212, "mg/dl", nil, 200),
          Row("LDL-Cholesterin", 141, "mg/dl", nil, 116),
          Row("HDL-Cholesterin", 48, "mg/dl", 40, nil),
          Row("Triglyceride", 168, "mg/dl", nil, 150),
        ]),

      Sheet(
        id: "00000000-0000-0000-0000-00000000D007", year: 2026, month: 9, day: 4,
        title: "Lipidprofil, Labor Musterstadt", laboratory: "Labor Musterstadt",
        source: .labIssuedDigital,
        rows: [
          Row("Cholesterin gesamt", 212, "mg/dl", nil, 200),
          Row("LDL-Cholesterin", 141, "mg/dl", nil, 116),
          Row("HDL-Cholesterin", 48, "mg/dl", 40, nil),
          Row("Triglyceride", 168, "mg/dl", nil, 150),
          Row("HbA1c", 5.4, "%", 4, 6),
          Row("Kreatinin", 0.92, "mg/dl", 0.7, 1.2),
          Row("Ferritin", 210, "ug/l", 30, 400),
          Row("Lipoprotein (a)", 0.3, "g/l", nil, 0.5),
        ]),
    ]

    /// The single readings of the 24-hour report: every 30 minutes by day and
    /// every hour by night, four failed cuff inflations (`E14`), a bicycle
    /// ride in the evening and exercise in the morning. Invented; generated
    /// once with a fixed seed and kept here so a diff shows every number.
    static let abpmReadings: [[String]] = [
      ["09:12", "133", "98", "71", "62", "62", "94"],
      ["09:42", "134", "105", "76", "58", "64", "44"],
      ["10:12", "120", "97", "75", "45", "63", "26"],
      ["10:42", "E14", "", "", "", "", "100"],
      ["11:12", "120", "99", "74", "46", "61", "160"],
      ["11:42", "133", "107", "77", "56", "63", "152"],
      ["12:12", "133", "97", "73", "60", "68", "153"],
      ["12:42", "125", "102", "78", "47", "63", "152"],
      ["13:12", "E14", "", "", "", "", "98"],
      ["13:42", "135", "106", "74", "61", "69", "104"],
      ["14:12", "133", "108", "84", "49", "71", "59"],
      ["14:42", "123", "107", "83", "40", "65", "77"],
      ["15:12", "131", "103", "81", "50", "75", "132"],
      ["15:42", "130", "101", "72", "58", "64", "107"],
      ["16:12", "125", "108", "85", "40", "76", "20"],
      ["16:42", "134", "107", "85", "49", "69", "16"],
      ["17:12", "118", "97", "77", "41", "74", "136"],
      ["17:42", "148", "107", "80", "68", "117", "368"],
      ["18:12", "148", "112", "82", "66", "116", "382"],
      ["18:42", "137", "106", "73", "64", "68", "43"],
      ["19:12", "123", "92", "71", "52", "65", "93"],
      ["19:42", "E14", "", "", "", "", "277"],
      ["20:12", "125", "109", "84", "41", "69", "50"],
      ["20:42", "135", "104", "70", "65", "71", "45"],
      ["21:12", "129", "99", "70", "59", "68", "40"],
      ["21:42", "130", "103", "83", "47", "76", "102"],
      ["22:12", "120", "97", "75", "45", "75", "77"],
      ["22:42", "135", "102", "73", "62", "65", "94"],
      ["23:12", "106", "88", "63", "43", "58", "5"],
      ["00:12", "108", "85", "56", "52", "60", "6"],
      ["01:12", "105", "78", "59", "46", "57", "23"],
      ["02:12", "E14", "", "", "", "", "257"],
      ["03:12", "107", "85", "58", "49", "61", "9"],
      ["04:12", "106", "83", "61", "45", "61", "25"],
      ["05:12", "111", "84", "64", "47", "55", "25"],
      ["06:12", "119", "94", "76", "43", "68", "44"],
      ["06:42", "122", "98", "73", "49", "75", "45"],
      ["07:12", "137", "107", "85", "52", "66", "110"],
      ["07:42", "138", "103", "76", "62", "99", "268"],
      ["08:12", "119", "104", "83", "36", "65", "42"],
      ["08:42", "130", "99", "76", "54", "73", "133"],
    ]

    /// The corpus, newest first, as the app lists reports.
    @MainActor static let reports: [LabReport] =
      sheets.map(report).sorted { $0.effectiveDate > $1.effectiveDate }

    /// Pages per report id, built once.
    @MainActor static let scans: [UUID: Data] = {
      var pages: [UUID: Data] = [:]
      for sheet in sheets {
        guard let id = UUID(uuidString: sheet.id), let data = scan(for: sheet) else { continue }
        pages[id] = data
      }
      return pages
    }()
  }

#endif
