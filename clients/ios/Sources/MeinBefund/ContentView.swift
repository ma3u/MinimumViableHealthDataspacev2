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
import UIKit
import Shared
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

@main
struct KlarbefundApp: App {
  @Environment(\.scenePhase) private var scenePhase
  @StateObject private var lock = AppLock()

  var body: some Scene {
    WindowGroup {
      ContentView()
        .environmentObject(lock)
        // Every klarbefund:// link goes through the lock: one that arrives
        // while it is locked waits until the person has unlocked (ADR-060).
        .onOpenURL { lock.open($0) }
    }
      .onChange(of: scenePhase) { _, phase in
        // `.inactive` is the moment the switcher snapshot is taken;
        // `.background` is already too late to cover it.
        switch phase {
        case .active:
          if lock.locked {
            // The cover stays, now with an Unlock button, until the person
            // proves it is them (ADR-060). The system prompt makes the scene
            // inactive and active again; `didBecomeActive` is idempotent.
            PrivacyCover.show { Task { await lock.authenticate() } }
            Task { await lock.didBecomeActive() }
          } else {
            PrivacyCover.hide()
          }
        case .background:
          lock.didEnterBackground()
          PrivacyCover.show()
        default:
          if !lock.locked { PrivacyCover.show() }
        }
      }
      .onChange(of: lock.locked) { _, locked in
        if !locked, scenePhase == .active { PrivacyCover.hide() }
      }
  }
}

@MainActor
final class AppModel: ObservableObject {
  @Published var reports: [LabReport] = []
  @Published var pending: ScanProduct?
  @Published var busy = false
  @Published var importing = false
  /// Photographs chosen from the library, waiting to be read.
  @Published var photos: [PhotosPickerItem] = []
  @Published var pickingPhotos = false
  @Published var picking = false
  @Published var error: String?
  /// Good news worth a moment of attention, never an error.
  @Published var notice: String?
  /// Counts "Delete all my data": what lives outside the report store (the Mac pairing) follows it.
  @Published private(set) var erased = 0
  /// A report without stored pages whose paper is being scanned again.
  @Published var rescanning: LabReport?
  @Published var viewingScan: Data?
  @Published var diagnosticsRequest: DiagnosticsExport.Request?
  @Published var buildingDiagnostics = false
  @Published var sharingDiagnostics: URL?
  /// The person's own copy of everything, once built.
  @Published var sharingData: URL?
  @Published var buildingData = false
  /// True while the "delete everything" question is on screen.
  @Published var erasing = false
  /// The report whose name and laboratory are being edited.
  @Published var editingReport: LabReport?
  /// The report a GitHub issue about missing values is being drafted for.
  @Published var feedbackReport: LabReport?
  /// A report the person asked to delete, and whether to scan the paper
  /// again afterwards. Asked about in an alert before anything is deleted.
  @Published var deleteRequest: (report: LabReport, rescan: Bool)?
  /// The stored duplicate being asked about, from "Possible duplicates".
  @Published var duplicatePair: DuplicateReports.Match?
  /// Pairs the person chose to keep, so the search moves on to the next.
  private var keptDuplicates = Set<UUID>()
  /// Whether two reports look like the same one and the person has not said
  /// to keep both: the home list offers the review only then.
  var hasDuplicates: Bool {
    DuplicateReports.pairs(in: reports).contains { !keptDuplicates.contains($0.redundant.id) }
  }

  /// Internal rather than private so the DEBUG self-test can reach it, and a
  /// `let` set once at init so the self-test's own store cannot be swapped in
  /// later by anything else.
  let store: ReportStore

  /// True when the app is running against the self-test's own store rather
  /// than the person's reports.
  ///
  /// Shown in the title, because a store swap that is invisible looks exactly
  /// like data loss: a verification run left the app listing one synthetic
  /// report, and the reports it was hiding looked deleted.
  let isSelfTestStore: Bool

  init() {
    // The self-test writes a fictional report through the real save path. It
    // gets its own directory, so even if the argument were somehow passed on a
    // real device it could not touch a person's own reports.
    #if DEBUG
      if ProcessInfo.processInfo.arguments.contains("-MBSelfTest") {
        store = ReportStore(
          directory: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("SelfTestReports", isDirectory: true))
        isSelfTestStore = true
        return
      }
    #endif
    store = ReportStore()
    isSelfTestStore = false
  }

  func refresh() async {
    #if DEBUG
      // Screenshot mode: fictional reports, never persisted, so nothing here
      // can reach a real store or a real person's device.
      if DevDataset.isRequested {
        if DemoSeed.live.count <= DemoSeed.reports.count {
          DemoSeed.live = DevDataset.reports
        }
        reports = DemoSeed.live
        profile = DemoSeed.liveProfile
        consents = DemoSeed.liveConsents
        return
      }
      if DemoSeed.isRequested {
        reports = DemoSeed.live
        profile = DemoSeed.liveProfile
        consents = DemoSeed.liveConsents
        return
      }
    #endif
    do {
      reports = try await recodeAfterUpdate(try await store.load())
      var loaded = try await store.profile()
      // One migration: the sex used to be a preference in UserDefaults.
      if loaded.sex == .any, let legacy = LegacyRangePreference.take() {
        loaded.sex = legacy
        try await store.saveProfile(loaded)
      }
      profile = loaded
      consents = try await store.consents()
    } catch { self.error = error.localizedDescription }
  }

  /// Records one decision on one consent. Only ever one: the ledger has no
  /// way to change two at once, and neither does this (#186 criterion 6).
  func recordConsent(_ kind: ConsentKind, active: Bool, effective: Date, holder: String?) async {
    var next = consents
    next.record(kind, active: active, effective: effective, holder: holder)
    #if DEBUG
      if DemoSeed.isRequested || DevDataset.isRequested {
        DemoSeed.liveConsents = next
        consents = next
        return
      }
    #endif
    do {
      try await store.saveConsents(next)
      consents = next
    } catch { self.error = error.localizedDescription }
  }

  func saveProfile(_ updated: Profile) async {
    var next = updated
    next.updatedAt = Date()
    #if DEBUG
      if DemoSeed.isRequested {
        DemoSeed.liveProfile = next
        profile = next
        return
      }
    #endif
    do {
      try await store.saveProfile(next)
      profile = next
    } catch { self.error = error.localizedDescription }
  }

  /// Stores entered body measurements as a report of their own.
  ///
  /// The same shape a scan produces, with `self-tracked` provenance, so they
  /// join the timeline, the doctor's document and the OMOP export without a
  /// second path to keep in step. A tape measure is not a laboratory, and the
  /// provenance already says so.
  func saveBodyMeasurements(
    waist: BodyMeasurements.Reading?, weight: BodyMeasurements.Reading?,
    visceralFat: BodyMeasurements.Reading?,
    visceralFatUnit: BodyMeasurements.VisceralFatUnit
  ) async {
    await writeMeasurements(
      BodyMeasurements.entriesByDay(
        waist: waist, weight: weight, visceralFat: visceralFat,
        visceralFatUnit: visceralFatUnit, profile: profile))
  }

  /// Stores a run of past days entered at once.
  ///
  /// A year of weights read off a notebook is one save, not one save per
  /// morning with the date changed in between.
  func saveMeasurementHistory(
    _ days: [BodyMeasurements.DayReading],
    visceralFatUnit: BodyMeasurements.VisceralFatUnit = .area
  ) async {
    await writeMeasurements(
      BodyMeasurements.entriesByDay(days, visceralFatUnit: visceralFatUnit, profile: profile))
  }

  /// One report per day, corrected in place where that day already has one.
  private func writeMeasurements(_ byDay: [(day: Date, entries: [BodyMeasurements.Entry])]) async {
    guard !byDay.isEmpty else { return }
    let title = String(localized: "Body measurements")
    var saved = 0
    do {
      for (day, entries) in byDay {
        // Saving the same day again corrects that measurement instead of
        // stacking a second one beside it. Without this, opening the profile,
        // changing one figure and saving left two reports for one morning,
        // and the trend drew both.
        let existing = reports.first {
          $0.extraction.source == .selfTracked && $0.title == title
            && ReportMetadata.calendarDay($0.effectiveDate) == day
        }
        guard
          let report = BodyMeasurements.report(
            entries: BodyMeasurements.carryForward(existing, replacedBy: entries),
            on: day, id: existing?.id ?? UUID(), title: title)
        else { continue }
        #if DEBUG
          if DemoSeed.isRequested {
            DemoSeed.keep(report)
            saved += 1
            continue
          }
        #endif
        try await store.save(report)
        saved += 1
      }
      Log.store.notice("body measurements saved across \(saved, privacy: .public) day(s)")
      await refresh()
    } catch { self.error = error.localizedDescription }
  }

  /// Attaches a new scan of the paper to a report that has no pages, the
  /// ones imported before the app kept them.
  ///
  /// The pages are kept either way, so the person can see the scan. The new
  /// reading replaces the stored values only when it codes at least as many:
  /// a worse photograph must not cost values. The title and a date the person
  /// confirmed stay as they are.
  func attachScan(_ images: [UIImage], to report: LabReport) async {
    busy = true
    defer {
      busy = false
      rescanning = nil
    }
    do {
      let product = try await TextRecognizer.extract(from: images)
      let better = product.extraction.coded.count >= report.extraction.coded.count
      var metadata = better ? product.metadata : report.metadata
      metadata.labDate = report.collectedOn
      metadata.dateSource = report.metadata.dateSource
      let updated = LabReport(
        id: report.id, scannedAt: report.scannedAt, collectedOn: report.collectedOn,
        title: report.title,
        extraction: better
          ? product.extraction.keepingChecks(of: report.extraction.coded) : report.extraction,
        metadata: metadata, pageTexts: product.pageTexts,
        scan: LabReport.ScanAttachment(
          pageCount: product.pages.count, bytes: product.pdf.count,
          sourcePixelWidth: product.sourcePixelWidth),
        hasDiagnostics: true)
      try await store.save(updated)
      try await store.saveScan(product.pdf, for: report.id)
      try await store.saveDiagnostics(
        ScanDiagnostics(
          reportId: report.id, createdAt: Date(),
          environment: ScanDiagnostics.Environment.current, pages: product.pages,
          extraction: product.extraction, metadata: metadata),
        for: report.id)
      let before = report.extraction.coded.count
      let after = product.extraction.coded.count
      Log.store.notice(
        "scan attached: \(after, privacy: .public) read, \(before, privacy: .public) stored, kept \(better ? "new" : "stored", privacy: .public)"
      )
      notice =
        better
        ? String(localized: "The scan is attached and read: \(after) values.")
        : String(
          localized:
            "The scan is attached. It read \(after) values where \(before) are stored, so the stored values were kept."
        )
      await refresh()
    } catch {
      self.error = error.localizedDescription
    }
  }

  func process(_ images: [UIImage]) async {
    busy = true
    defer { busy = false }
    do {
      pending = try await TextRecognizer.extract(from: images)
    } catch {
      self.error = error.localizedDescription
    }
  }

  /// Imports a document the person already has: a laboratory's PDF, a
  /// download from a portal, a photograph in the library.
  ///
  /// The file is read inside its security scope and only the bytes survive it.
  /// A PDF with the laboratory's own text layer is `lab-issued-digital` and
  /// its values are `final`; anything else goes through the recogniser and
  /// stays `preliminary`. The file is never copied anywhere but the sealed
  /// store.
  /// Reads photographs straight from the library.
  ///
  /// The file picker does not show the photo library at all, so a card
  /// photographed with the Camera app could only be imported by first saving
  /// it into Files. Several at once, because a shelf of body-composition
  /// cards is one scan of several pages and the app already groups them by
  /// the day each was measured.
  ///
  /// `PhotosPicker` runs outside this app, so it needs no access to the
  /// library and asks for no permission: what comes back is only what was
  /// chosen.
  func importPhotos(_ items: [PhotosPickerItem]) async {
    guard !items.isEmpty else { return }
    importing = true
    defer {
      importing = false
      photos = []
    }
    do {
      var images: [CGImage] = []
      for item in items {
        guard let data = try await item.loadTransferable(type: Data.self) else { continue }
        guard let image = LabImport.decodeImage(data) else { continue }
        images.append(image)
      }
      guard !images.isEmpty else {
        error = String(localized: "Those photographs could not be read.")
        return
      }
      pending = try await LabImport.images(images)
    } catch {
      self.error = error.localizedDescription
    }
  }

  func importFile(_ url: URL) async {
    importing = true
    defer { importing = false }
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    do {
      let data = try Data(contentsOf: url)
      pending = try await LabImport.data(
        data, fileExtension: url.pathExtension, name: url.lastPathComponent)
    } catch {
      self.error = error.localizedDescription
    }
  }

  /// Stores what the person confirmed: the values, the sheet's own date and
  /// details, the recognised text, the pages, and the scan's diagnostics.
  ///
  /// The date is always the one confirmed on the review screen. Where it
  /// matches what was read from the sheet its provenance stays `printed`;
  /// where the person changed it, or nothing was found, it is `user`.
  func confirm(title: String, labDate: Date, laboratory: String, removing: UUID? = nil) async {
    guard let product = pending else { return }
    let day = ReportMetadata.calendarDay(labDate)
    var metadata = product.metadata
    let lab = laboratory.trimmingCharacters(in: .whitespaces)
    metadata.laboratory = lab.isEmpty ? nil : lab
    metadata.dateSource = metadata.labDate == day ? .printed : .user
    metadata.labDate = day

    let id = UUID()
    let report = LabReport(
      id: id, scannedAt: Date(), collectedOn: day,
      title: title.isEmpty ? String(localized: "Lab report") : title,
      extraction: product.extraction, metadata: metadata, pageTexts: product.pageTexts,
      scan: LabReport.ScanAttachment(
              pageCount: product.pages.count, bytes: product.pdf.count,
              sourcePixelWidth: product.sourcePixelWidth),
      hasDiagnostics: true)
    let diagnostics = ScanDiagnostics(
      reportId: id, createdAt: Date(), environment: ScanDiagnostics.Environment.current,
      pages: product.pages, extraction: product.extraction, metadata: metadata)
    do {
      try await store.save(report)
      try await store.saveScan(product.pdf, for: id)
      try await store.saveDiagnostics(diagnostics, for: id)
      // One scan of a scale's screens can carry a year of measurement days,
      // and a value belongs to the day it was measured on rather than to the
      // day the photographs were taken.
      //
      // A scale offers the same year again on the next photograph, and five
      // cards photographed one morning offer the same months five times over,
      // so anything already on the phone is dropped rather than stored twice.
      var known = Duplicates.keys(of: reports)
      known.formUnion(Duplicates.keys(of: report))
      var saved = 0
      var skipped = 0
      for extra in product.extraReports {
        guard let fresh = Duplicates.strip(extra, known: known) else {
          skipped += 1
          continue
        }
        try await store.save(fresh)
        known.formUnion(Duplicates.keys(of: fresh))
        saved += 1
      }
      Log.store.notice(
        "further measurement dates: \(saved, privacy: .public) saved, \(skipped, privacy: .public) already known"
      )
      // The older scan this one supersedes, deleted only because the person
      // chose to on the review screen.
      if let removing {
        try await store.delete(removing)
        Log.store.notice("an older duplicate scan deleted on request")
      }
      pending = nil
      await refresh()
    } catch {
      self.error = error.localizedDescription
    }
  }

  /// Reads a stored report again with the current version of the app.
  ///
  /// The pages are kept precisely so that a value can be recovered when the
  /// parser improves. An audit of seven real reports found a reference bound
  /// stored as 50 where the sheet printed 0.050, and a chemistry panel that
  /// read nothing because its column order was refused; both are fixed in
  /// code, and neither correction reaches a record that was extracted before.
  ///
  /// What the person decided is kept: the title, and the lab date they
  /// confirmed. What the machine read is replaced.
  func reextract(_ report: LabReport) async {
    busy = true
    defer { busy = false }
    do {
      guard let pdf = try await store.scan(for: report.id) else {
        // Imported before the app kept pages: code its own stored rows again.
        try await recode(report)
        return
      }
      // At the resolution the values were first read at.
      //
      // A stored PDF carries no resolution of its own, so a re-read has to
      // choose one. Measured on a real practice printout: rasterising its
      // stored pages at a fixed 300 dpi upsamples a 1206 pixel photograph and
      // reads *worse*, 11 coded values where 19 were stored. Records written
      // from now on say what resolution they were read at; older ones are
      // tried at two, and the better reading wins.
      let attempts: [CGFloat] =
        report.scan?.sourcePixelWidth.map { width in
          [max(72, min(600, CGFloat(width) / (ScanDocument.pageWidth / 72)))]
        } ?? [150, 300]

      var best: LabImport.Result?
      for dpi in attempts {
        let attempt = try await LabImport.pdf(pdf, dpi: dpi)
        if attempt.extraction.coded.count > (best?.extraction.coded.count ?? -1) {
          best = attempt
        }
      }
      guard let product = best else {
        error = String(localized: "This report could not be read again.")
        return
      }

      // A re-read must never cost the person values. The pages that survive a
      // round trip through PDF and back are not always the pages the
      // recogniser first saw, so a worse reading is discarded rather than
      // saved over a better one.
      // What the person checked against the paper outranks a new reading.
      let kept = product.extraction.keepingChecksReporting(of: report.extraction.coded)
      let extraction = kept.extraction
      let before = report.extraction.coded.count
      let after = extraction.coded.count
      guard after >= before else {
        Log.store.notice(
          "re-read discarded: \(after, privacy: .public) coded against \(before, privacy: .public) stored"
        )
        // The pages read worse than they first did; the stored rows can still
        // take what the parser and dictionary learned since.
        try await recode(report)
        return
      }

      var metadata = product.metadata
      // A laboratory the person typed, where the sheet names none.
      if metadata.laboratory == nil { metadata.laboratory = report.metadata.laboratory }
      // A date the person confirmed outranks one read from the sheet again,
      // unless it is the day of the scan and the sheet now gives a date:
      // with no date found, the review offers the scan day, and a person who
      // saves it has confirmed nothing (measured: a glucose sensor's report
      // filed under the day it was photographed, months after it was worn).
      let acceptedFallback =
        report.metadata.dateSource == .user && metadata.dateSource == .printed
        && report.collectedOn.map { ReportMetadata.calendarDay($0) }
          == ReportMetadata.calendarDay(report.scannedAt)
      if report.metadata.dateSource == .user && !acceptedFallback {
        metadata.labDate = report.collectedOn
        metadata.dateSource = .user
      }
      let updated = LabReport(
        id: report.id, scannedAt: report.scannedAt, collectedOn: metadata.labDate ?? report.collectedOn,
        title: report.title, extraction: extraction, metadata: metadata,
        pageTexts: product.pageTexts,
        scan: report.scan.map {
          LabReport.ScanAttachment(
            pageCount: $0.pageCount, bytes: $0.bytes, contentType: $0.contentType,
            sourcePixelWidth: $0.sourcePixelWidth ?? product.sourcePixelWidth)
        },
        hasDiagnostics: true)
      try await store.save(updated)
      try await store.saveDiagnostics(
        ScanDiagnostics(
          reportId: report.id, createdAt: Date(),
          environment: ScanDiagnostics.Environment.current, pages: product.pages,
          extraction: product.extraction, metadata: metadata),
        for: report.id)
      Log.store.notice(
        "re-read: \(report.extraction.coded.count, privacy: .public) coded before, \(product.extraction.coded.count, privacy: .public) now"
      )
      notice = Self.conflictNotice(kept.conflicts)
      await refresh()
    } catch {
      self.error = error.localizedDescription
    }
  }

  /// Codes a report again from its own stored rows (`LabRecoder`): refused
  /// rows and unread lines through the current parser and dictionary, coded
  /// values to their current code. Never loses a coded value.
  private func recode(_ report: LabReport) async throws {
    // The text of the first recognition, parsed again, when it reads more
    // than the stored rows do. What the person checked is kept, and a check
    // the new parse reads differently is named, not overwritten.
    if !report.pageTexts.isEmpty {
      let reparsed = LabRecoder.fromPageTexts(report.pageTexts, source: report.extraction.source)
        .keepingChecksReporting(of: report.extraction.coded)
      let rows = LabRecoder.recode(report.extraction).extraction.coded.count
      if reparsed.extraction.coded.count > max(report.extraction.coded.count, rows) {
        try await store.save(
          LabReport(
            id: report.id, scannedAt: report.scannedAt, collectedOn: report.collectedOn,
            title: report.title, extraction: reparsed.extraction, metadata: report.metadata,
            pageTexts: report.pageTexts, scan: report.scan, hasDiagnostics: report.hasDiagnostics))
        Log.store.notice(
          "re-read from the stored text: \(report.extraction.coded.count, privacy: .public) coded before, \(reparsed.extraction.coded.count, privacy: .public) now, \(reparsed.conflicts.count, privacy: .public) checked value(s) read differently"
        )
        notice = Self.conflictNotice(reparsed.conflicts)
        await refresh()
        return
      }
    }
    let outcome = LabRecoder.recode(report.extraction)
    guard outcome.recovered + outcome.recoded > 0 else {
      error = String(localized: "This version reads nothing more from this report.")
      return
    }
    let updated = LabReport(
      id: report.id, scannedAt: report.scannedAt, collectedOn: report.collectedOn,
      title: report.title, extraction: outcome.extraction, metadata: report.metadata,
      pageTexts: report.pageTexts, scan: report.scan, hasDiagnostics: report.hasDiagnostics)
    try await store.save(updated)
    Log.store.notice(
      "re-coded from stored rows: \(outcome.recovered, privacy: .public) recovered, \(outcome.recoded, privacy: .public) recoded"
    )
    await refresh()
  }

  /// What to tell the person when a value they checked now reads differently.
  static func conflictNotice(_ conflicts: [ExtractionResult.CheckConflict]) -> String? {
    guard !conflicts.isEmpty else { return nil }
    let list = conflicts.map {
      "\($0.label): \(Measurement.text($0.checked)) → \(Measurement.text($0.readNow)) \(UnitText.display($0.unit))"
    }.joined(separator: "\n")
    return String(
      localized:
        "Read again. These values you checked now read differently; your checked value is kept. Please compare them with the paper:\n\(list)"
    )
  }

  /// Once per dictionary and build: every stored report's own rows through
  /// the current parser and dictionary (`LabRecoder`).
  ///
  /// A person who updates the app should see what this version can read
  /// without asking for it report by report: on 2026-10-05 the phone held
  /// three reports with 22, 39 and 76 refused rows that the new dictionary
  /// codes. Never loses a value, and does not read the pages again; that stays
  /// with "Read again", which can also take longer.
  private func recodeAfterUpdate(_ loaded: [LabReport]) async throws -> [LabReport] {
    // v2: the first run multiplied a microbiome panel's rows; this one repairs it.
    let marker = "recodedWithDictionary.v2"
    let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""
    let current = "\(Analytes.codings.count)-\(build)"
    guard UserDefaults.standard.string(forKey: marker) != current else { return loaded }
    var updated = loaded
    var recovered = 0
    for (index, report) in loaded.enumerated() {
      let outcome = LabRecoder.recode(report.extraction)
      guard outcome.recovered + outcome.recoded > 0 else { continue }
      let next = LabReport(
        id: report.id, scannedAt: report.scannedAt, collectedOn: report.collectedOn,
        title: report.title, extraction: outcome.extraction, metadata: report.metadata,
        pageTexts: report.pageTexts, scan: report.scan, hasDiagnostics: report.hasDiagnostics)
      try await store.save(next)
      updated[index] = next
      recovered += max(0, outcome.extraction.coded.count - report.extraction.coded.count)
    }
    UserDefaults.standard.set(current, forKey: marker)
    Log.store.notice("re-coded after an update: \(recovered, privacy: .public) more values")
    if recovered > 0 {
      notice = String(localized: "This version reads \(recovered) more values from your stored reports.")
    }
    return updated
  }

  /// Every stored report as OMOP CDM v5.4 tables, zipped for the share sheet.
  ///
  /// A research format rather than a clinical one, so it is a separate action
  /// from the document for a doctor. Concept ids are 0 and the LOINC codes
  /// travel as source values, which is the convention the graph in this
  /// repository already follows: mapping belongs where the vocabulary is, and
  /// doing it twice is how two mappings drift apart.
  func exportOmop() async {
    busy = true
    defer { busy = false }
    do {
      let bundle = OmopExport.bundle(from: reports, profile: profile)
      let count = reports.count
      let day = ISO8601DateFormatter()
      day.formatOptions = [.withYear, .withMonth, .withDay, .withDashSeparatorInDate]
      let name = "klarbefund-omop-\(day.string(from: Date()))"
      let folder = FileManager.default.temporaryDirectory
        .appendingPathComponent(name, isDirectory: true)
      try? FileManager.default.removeItem(at: folder)
      try FileManager.default.createDirectory(
        at: folder, withIntermediateDirectories: true,
        attributes: [.protectionKey: FileProtectionType.complete])
      for (file, contents) in bundle.files {
        try Data(contents.utf8).write(
          to: folder.appendingPathComponent(file), options: [.atomic, .completeFileProtection])
      }
      let zip = FileManager.default.temporaryDirectory.appendingPathComponent("\(name).zip")
      try DiagnosticsBundle.zip(directory: folder, to: zip)
      try? FileManager.default.removeItem(at: folder)
      Log.export.notice(
        "omop export: \(bundle.measurementCount, privacy: .public) measurements from \(count, privacy: .public) report(s)"
      )
      sharingOmop = zip
    } catch {
      self.error = error.localizedDescription
    }
  }

  /// The scanned pages of a report, from wherever they are kept.
  ///
  /// The store, for a report a person scanned. A debug build's demo reports
  /// never reached the store, so their pages come from the seed beside it.
  func pages(of report: LabReport) async throws -> Data? {
    #if DEBUG
      if DevDataset.isRequested, let pages = DevDataset.scans[report.id] { return pages }
      if DemoSeed.isRequested, let pages = DemoSeed.scanPDF { return pages }
    #endif
    return try await store.scan(for: report.id)
  }

  func openScan(_ report: LabReport) async {
    do {
      guard let pdf = try await pages(of: report) else {
        error = String(localized: "The scanned pages of this report are not stored.")
        return
      }
      viewingScan = pdf
    } catch {
      self.error = error.localizedDescription
    }
  }

  /// Builds the diagnostics archive the person has just confirmed.
  func exportDiagnostics(_ request: DiagnosticsExport.Request) async {
    buildingDiagnostics = true
    defer { buildingDiagnostics = false }
    let selected: [LabReport]
    switch request {
    case .everything: selected = reports
    case .report(let id): selected = reports.filter { $0.id == id }
    }
    do {
      sharingDiagnostics = try await DiagnosticsExport.build(reports: selected, store: store)
    } catch {
      self.error = error.localizedDescription
    }
  }

  /// Builds the person's own copy of everything the app holds.
  ///
  /// Not gated behind a confirmation dialog the way diagnostics are. The
  /// dialog there exists because a tester exporting a bug report does not
  /// expect to be handing over their scans; somebody asking for all their data
  /// is asking for exactly that, and being warned about it would be strange.
  /// What it is and that it leaves the encryption behind is written on the
  /// first page of the archive instead.
  func exportData() async {
    buildingData = true
    defer { buildingData = false }
    do {
      sharingData = try await DataExport.build(
        reports: reports, profile: profile, consents: consents, provider: providerConfig.kind,
        pages: pages(of:))
    } catch {
      self.error = error.localizedDescription
    }
  }

  /// Article 17, locally: every sealed file and the key that opens them.
  func eraseEverything() async {
    do {
      try await store.deleteEverything()
      profile = .empty
      erased += 1
      await refresh()
      Log.store.notice("all data erased on request")
    } catch { self.error = error.localizedDescription }
  }

  /// Stores a report with corrected or confirmed values.
  func update(_ report: LabReport, extraction: ExtractionResult) async {
    await persist(
      LabReport(
        id: report.id, scannedAt: report.scannedAt, collectedOn: report.collectedOn,
        title: report.title, extraction: extraction, metadata: report.metadata,
        pageTexts: report.pageTexts, scan: report.scan, hasDiagnostics: report.hasDiagnostics))
    Log.store.notice(
      "values checked: \(extraction.coded.filter { $0.verification != nil }.count, privacy: .public) of \(extraction.coded.count, privacy: .public)"
    )
  }

  /// Stores a report under the name and laboratory the person gave it.
  func update(_ report: LabReport, title: String, laboratory: String) async {
    var metadata = report.metadata
    let lab = laboratory.trimmingCharacters(in: .whitespaces)
    metadata.laboratory = lab.isEmpty ? nil : lab
    await persist(
      LabReport(
        id: report.id, scannedAt: report.scannedAt, collectedOn: report.collectedOn,
        title: title.trimmingCharacters(in: .whitespaces), extraction: report.extraction,
        metadata: metadata, pageTexts: report.pageTexts, scan: report.scan,
        hasDiagnostics: report.hasDiagnostics))
  }

  private func persist(_ report: LabReport) async {
    #if DEBUG
      if DemoSeed.isRequested {
        DemoSeed.keep(report)
        await refresh()
        return
      }
    #endif
    do {
      try await store.save(report)
      await refresh()
    } catch { self.error = error.localizedDescription }
  }

  /// Looks for a stored report that another one makes redundant and asks
  /// about the first; each answer moves on to the next.
  func findDuplicates(startingOver: Bool = true) {
    if startingOver { keptDuplicates = [] }
    duplicatePair = DuplicateReports.pairs(in: reports)
      .first { !keptDuplicates.contains($0.redundant.id) }
    if duplicatePair == nil, startingOver {
      notice = String(localized: "No duplicate reports found.")
    }
    Log.store.notice("duplicate search: \(self.duplicatePair == nil ? "none" : "one found", privacy: .public)")
  }

  /// The match is passed in, not read back: dismissing the alert clears
  /// `duplicatePair` before the button's action runs.
  func resolveDuplicate(_ match: DuplicateReports.Match, delete: Bool) async {
    duplicatePair = nil
    if delete {
      await self.delete(match.redundant.id)
    } else {
      keptDuplicates.insert(match.redundant.id)
    }
    findDuplicates(startingOver: false)
  }

  func delete(_ id: UUID) async {
    #if DEBUG
      // Demo data lives in memory and never reaches the store.
      if DemoSeed.isRequested {
        DemoSeed.forget(id)
        await refresh()
        return
      }
    #endif
    do {
      try await store.delete(id)
      await refresh()
    } catch { self.error = error.localizedDescription }
  }

  #if DEBUG
    /// `-MBExportDiagnostics`: builds the archive and leaves it in the
    /// container's temporary directory for `Scripts/pull-diagnostics.sh` to
    /// fetch over USB, so a tester's Mac can read a scan without the share
    /// sheet. Debug builds only; the argument does not exist in a release.
    ///
    /// The one deliberate downgrade of file protection in the app: a paired
    /// Mac's file service cannot open a file under complete protection
    /// (measured, `EPERM` on the store), so this file is
    /// `completeUntilFirstUserAuthentication`, the iOS default class. It holds
    /// the person's health data in the clear for as long as it exists, which
    /// is until the pull finishes or the app next launches, whichever is first.
    func debugExportIfRequested() async {
      guard ProcessInfo.processInfo.arguments.contains("-MBExportDiagnostics") else { return }
      do {
        let zip = try await DiagnosticsExport.build(reports: reports, store: store)
        let pulled = DiagnosticsExport.pullURL
        try? FileManager.default.removeItem(at: pulled)
        try FileManager.default.moveItem(at: zip, to: pulled)
        try FileManager.default.setAttributes(
          [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
          ofItemAtPath: pulled.path)
        Log.diagnostics.notice("diagnostics archive ready for pull")
      } catch {
        self.error = error.localizedDescription
      }
    }

    /// `-MBDeleteReport <id>`: deletes one stored report, its pages and its
    /// diagnostics, as a swipe in the list does, so a duplicate scan can be
    /// removed from the Mac over the network. Debug builds only. It takes the
    /// full id and nothing shorter, so a typo deletes nothing, and it does
    /// nothing in demo mode, whose reports are not in the store.
    func debugDeleteIfRequested() async {
      let arguments = ProcessInfo.processInfo.arguments
      guard let flag = arguments.firstIndex(of: "-MBDeleteReport"), flag + 1 < arguments.count,
        !DemoSeed.isRequested
      else { return }
      guard let id = UUID(uuidString: arguments[flag + 1]),
        reports.contains(where: { $0.id == id })
      else {
        Log.store.notice("delete on request: no report with that id, nothing deleted")
        return
      }
      await delete(id)
      Log.store.notice("delete on request: one report deleted")
    }

    /// `-MBExportData`: the same for the person's own archive, so that a test
    /// can open what a share sheet would have handed over and check that
    /// every report, every page and the profile are really in it. Debug builds
    /// only.
    func debugExportDataIfRequested() async {
      guard ProcessInfo.processInfo.arguments.contains("-MBExportData") else { return }
      do {
        let zip = try await DataExport.build(
          reports: reports, profile: profile, consents: consents, provider: providerConfig.kind,
          pages: pages(of:))
        let pulled = FileManager.default.temporaryDirectory
          .appendingPathComponent("pull-my-data.zip")
        try? FileManager.default.removeItem(at: pulled)
        try FileManager.default.moveItem(at: zip, to: pulled)
        try FileManager.default.setAttributes(
          [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
          ofItemAtPath: pulled.path)
        Log.export.notice("data archive ready for pull")
      } catch {
        self.error = error.localizedDescription
      }
    }
  #endif

  // MARK: - Cloud analysis (ADR-034)

  @Published var consenting: [CodedLabValue]?
  @Published var reply: CloudAnalysis.Reply?
  @Published var asking = false

  let signIn = OIDCSession()

  /// True only when both halves are configured. Without either, the button is
  /// not offered at all rather than shown and then failing: an action that
  /// cannot work should not look available.
  /// Whether asking a question is possible at all right now.
  ///
  /// Deliberately not "is the operator's service configured". On-device needs
  /// nothing from anyone, so on a phone with Apple Intelligence the feature is
  /// available even with no network, no account and no backend deployed.
  var analysisAvailable: Bool {
    if providerConfig.kind != .hosted { return providerConfig.isUsable }
    return OIDCSession.Configuration.fromBundle() != nil
      && CloudClient.Configuration.fromBundle() != nil
  }

  @Published var providerConfig = BringYourOwnProvider.configuration()
  @Published var showingSettings = false
  @Published var showingPrivacy = false
  @Published var showingTrends = false
  @Published var showingReference = false
  @Published var sharingOmop: URL?
  @Published var profile: Profile = .empty
  @Published var showingProfile = false
  @Published var consents: ConsentLedger = .empty
  @Published var showingConsents = false
  /// The Connect to EHDS sheet (#473).
  @Published var showingConnect = false
  /// The Export to my Mac (Relate) sheet.
  @Published var showingLocalRelate = false
  /// The Health graph on this iPhone (Relate) sheet.
  @Published var showingOnDeviceGraph = false
  /// The research export, held until the person confirms it, when no
  /// registry consent is recorded.
  @Published var confirmingResearchExport = false
  /// A report about to be shared for a doctor, held while the person is told
  /// that they recorded an objection to the ePA.
  @Published var confirmingEpaShare: LabReport?
  /// The sheet for entering a run of past measurements at once.
  @Published var showingHistory = false
  /// A report the person asked to see, from a point on a chart.
  @Published var openReport: UUID?
  @Published var sharing: ReportExport.Artefacts?

  /// Builds the PDF and FHIR bundle for one report. Entirely local: this is
  /// the step that has to work in a GP's waiting room, where the cluster and
  /// often the network are irrelevant.
  func export(_ report: LabReport) async {
    do {
      let scan = try await store.scan(for: report.id)
      sharing = try ReportExport.write(report, scan: scan)
    } catch {
      self.error = error.localizedDescription
    }
  }

  func askCloud(_ values: [CloudAnalysis.SharedValue], question: String) async {
    consenting = nil
    asking = true
    defer { asking = false }

    // On device: no network at all. This is the path that keeps working when
    // the cluster is down, which is most of the reason it is the default.
    if providerConfig.kind == .onDevice {
      do {
        if #available(iOS 26.0, *) {
          reply = try await OnDeviceAnalysis.analyse(values: values, question: question)
        } else {
          self.error = OnDeviceAnalysis.Availability.unsupportedOS.explanation
        }
      } catch {
        self.error = error.localizedDescription
      }
      return
    }

    // Your own provider: no sign-in, no backend, no quota.
    //
    // Signing in exists for one reason, to tell people apart so the daily limit
    // can be applied per person. On this path there is no limit, because the
    // operator is not paying for anything, so asking someone to authenticate
    // would be collecting an identity for no purpose. The call goes straight
    // from the phone to the endpoint they configured.
    if providerConfig.kind != .hosted {
      do {
        reply = try await BringYourOwnProvider.analyse(
          values: values, question: question, configuration: providerConfig)
      } catch {
        self.error = error.localizedDescription
      }
      return
    }

    guard let clientConfig = CloudClient.Configuration.fromBundle(),
      let oidcConfig = OIDCSession.Configuration.fromBundle()
    else {
      error = CloudClient.ClientError.notConfigured.localizedDescription
      return
    }

    do {
      // Sign in lazily, and only when the user has already chosen to send
      // something. Asking someone to authenticate before they have decided
      // what they want is how a consent step becomes a habit.
      if signIn.currentIdentityToken() == nil {
        try await signIn.signIn(configuration: oidcConfig)
      }
      guard let token = signIn.currentIdentityToken() else {
        error = CloudClient.ClientError.notSignedIn.localizedDescription
        return
      }
      reply = try await CloudClient(configuration: clientConfig)
        .analyse(values: values, question: question, identityToken: token)
    } catch {
      self.error = error.localizedDescription
    }
  }
}

struct ContentView: View {
  @StateObject private var model = AppModel()
  /// The phone's connection to the patient's record on the hub (#473).
  @StateObject private var connection = EHDSConnection()
  @Environment(\.scenePhase) private var scenePhase
  @StateObject private var localRelate = LocalRelateExport()
  @StateObject private var onDeviceGraph = OnDeviceGraph()
  @State private var scanning = false
  @State private var path: [UUID] = []

  var body: some View {
    NavigationStack(path: $path) {
      Group {
        if model.reports.isEmpty {
          EmptyStateView()
        } else {
          List {
            HomeShortcuts(model: model, connection: connection)
            Section("Reports") {
              ForEach(model.reports) { report in
                NavigationLink(value: report.id) {
                  ReportRow(report: report)
                }
              }
              .onDelete { offsets in
                let ids = offsets.map { model.reports[$0].id }
                Task { for id in ids { await model.delete(id) } }
              }
            }
          }
          .navigationDestination(for: UUID.self) { id in
            if let report = model.reports.first(where: { $0.id == id }) {
              ResultList(
                report: report, sex: model.profile.sex,
                onOpenScan: report.scan == nil ? nil : { Task { await model.openScan(report) } },
                onChange: { extraction in Task { await model.update(report, extraction: extraction) } }
              )
              .toolbar {
                if !report.extraction.coded.isEmpty {
                  ToolbarItem(placement: .primaryAction) {
                    Button {
                      // The objection is the person's, recorded by them. It
                      // does not stop a document for a practice, which needs
                      // no ePA, but uploading it to one they objected to would
                      // be working against their own decision, so say so once.
                      if model.consents.isActive(.epaObjection) {
                        model.confirmingEpaShare = report
                      } else {
                        Task { await model.export(report) }
                      }
                    } label: {
                      Label("Share for my doctor", systemImage: "square.and.arrow.up")
                    }
                  }
                }
                // One menu in four groups (2026-10-29), where there were
                // eight entries in a row: ask, correct, help improve, delete.
                ToolbarItem(placement: .topBarTrailing) {
                  Menu {
                    if model.analysisAvailable, !report.extraction.coded.isEmpty {
                      Section {
                        Button {
                          model.consenting = report.extraction.coded
                        } label: {
                          Label("Ask about these values", systemImage: "sparkles")
                        }
                      }
                    }
                    Section("Correct") {
                      Button {
                        model.editingReport = report
                      } label: {
                        Label("Edit name and laboratory", systemImage: "pencil")
                      }
                      // Every report: one with pages is read again, one
                      // without is coded again from its stored rows.
                      Button {
                        Task { await model.reextract(report) }
                      } label: {
                        Label("Read again with this version", systemImage: "arrow.clockwise")
                      }
                      if report.scan == nil {
                        Button {
                          model.rescanning = report
                        } label: {
                          Label("Scan the paper again", systemImage: "doc.viewfinder")
                        }
                      }
                    }
                    Section("Help improve Klarbefund") {
                      Button {
                        model.feedbackReport = report
                      } label: {
                        Label("Report missing values", systemImage: "exclamationmark.bubble")
                      }
                      Button {
                        model.diagnosticsRequest = .report(report.id)
                      } label: {
                        Label("Export diagnostics for this report", systemImage: "ladybug")
                      }
                    }
                    Section {
                      Button(role: .destructive) {
                        model.deleteRequest = (report, true)
                      } label: {
                        Label("Delete and scan again", systemImage: "doc.viewfinder")
                      }
                      Button(role: .destructive) {
                        model.deleteRequest = (report, false)
                      } label: {
                        Label("Delete report", systemImage: "trash")
                      }
                    }
                  } label: {
                    Label("More", systemImage: "ellipsis.circle")
                  }
                }
              }
            }
          }
        }
      }
      .navigationTitle(model.isSelfTestStore ? "Self-test store" : "Klarbefund")
      .toolbar {
        ToolbarItem(placement: .primaryAction) {
          Menu {
            Button {
              scanning = true
            } label: {
              Label("Scan report", systemImage: "doc.viewfinder")
            }
            // Paper is the starting condition, not the only one: a laboratory
            // may already have sent a PDF, and that document carries its own
            // characters rather than our reading of them.
            Button {
              model.picking = true
            } label: {
              Label("Import a PDF or photo", systemImage: "folder")
            }
            // The file picker does not show the photo library, so a card
            // photographed with the Camera app needed saving into Files
            // first. Several at once: a shelf of cards is one scan.
            Button {
              model.pickingPhotos = true
            } label: {
              Label("Import from Photos", systemImage: "photo.on.rectangle")
            }
            // Values from a notebook are data coming in too, so they are
            // added where reports are added, not from the settings menu.
            Section {
              Button {
                model.showingHistory = true
              } label: {
                Label("Earlier measurements", systemImage: "calendar.badge.plus")
              }
            }
          } label: {
            Label("Add report", systemImage: "plus")
          }
        }
        // Settings and the rights over your data, grouped (2026-10-29). Trends,
        // the EHDS record and duplicates moved into the list (HomeShortcuts),
        // earlier measurements into the + menu.
        ToolbarItem(placement: .topBarLeading) {
          Menu {
            Section("About you") {
              Button {
                model.showingProfile = true
              } label: {
                Label("Profile", systemImage: "person.text.rectangle")
              }
              Button {
                model.showingReference = true
              } label: {
                Label("Reference values", systemImage: "text.book.closed")
              }
            }
            Section("Privacy and sharing") {
              Button {
                model.showingConsents = true
              } label: {
                Label("Consents", systemImage: "checkmark.seal")
              }
              Button {
                model.showingOnDeviceGraph = true
              } label: {
                Label("Health graph on this iPhone", systemImage: "point.3.connected.trianglepath.dotted")
              }
              Button {
                model.showingLocalRelate = true
              } label: {
                Label("Export to my Mac (Relate)", systemImage: "desktopcomputer.and.arrow.down")
              }
              Button {
                model.showingSettings = true
              } label: {
                Label("Analysis provider", systemImage: "gearshape")
              }
              Button {
                model.showingPrivacy = true
              } label: {
                Label("Privacy and safety", systemImage: "hand.raised")
              }
            }
            if !model.reports.isEmpty {
              // Article 15 and 17 stay one tap from the menu; the two exports
              // for somebody else share a submenu.
              Section("Your data") {
                Button {
                  Task { await model.exportData() }
                } label: {
                  Label("Export all my data", systemImage: "square.and.arrow.up.on.square")
                }
                Menu {
                  Button {
                    // Research is what a registry consent is for. Without one
                    // the export still works, it is the person's own data, but
                    // they are asked once whether they mean it (#186 criterion 6).
                    if model.consents.isActive(.registry) {
                      Task { await model.exportOmop() }
                    } else {
                      model.confirmingResearchExport = true
                    }
                  } label: {
                    Label("Export for research (OMOP)", systemImage: "tablecells")
                  }
                  Button {
                    model.diagnosticsRequest = .everything
                  } label: {
                    Label("Export diagnostics", systemImage: "ladybug")
                  }
                } label: {
                  Label("Research and support", systemImage: "shippingbox")
                }
                Button(role: .destructive) {
                  model.erasing = true
                } label: {
                  Label("Delete all my data", systemImage: "trash")
                }
              }
            }
          } label: {
            Label("More", systemImage: "ellipsis.circle")
          }
        }
      }
    }
    .fullScreenCover(isPresented: $scanning) {
      DocumentScanner(
        onScan: { images in
          scanning = false
          Task { await model.process(images) }
        },
        onCancel: { scanning = false }
      )
      .ignoresSafeArea()
    }
    .fullScreenCover(item: $model.rescanning) { report in
      DocumentScanner(
        onScan: { images in
          Task { await model.attachScan(images, to: report) }
        },
        onCancel: { model.rescanning = nil }
      )
      .ignoresSafeArea()
    }
    .modifier(AppSheets(model: model, connection: connection))
    .modifier(ReportActions(model: model, path: $path, scanning: $scanning))
    .modifier(ConnectSheet(model: model, connection: connection))
    .modifier(LocalRelateSheet(model: model, export: localRelate))
    .onChange(of: model.profile, initial: true) { _, profile in localRelate.person = profile }
    #if DEBUG
      .task { localRelate.startUSBSelfTest() }
    #endif
    .modifier(
      OnDeviceGraphSheet(
        isPresented: $model.showingOnDeviceGraph, graph: onDeviceGraph, reports: model.reports))
    // My values into my record (#473 phase 3): whenever the reports change,
    // and when the person switches sending on, while it is on.
    .onChange(of: model.reports) { _, reports in
      connection.reportsToSync = { reports }
      Task { await connection.sync(reports) }
      Task { await localRelate.export(reports) }
    }
    .onAppear { connection.reportsToSync = { [model] in model.reports } }
    // Erasing everything forgets the Mac too; the graph follows the (now empty) reports.
    .onChange(of: model.erased) { _, _ in localRelate.forget() }
    .onChange(of: connection.sendsReportsSince) { _, since in
      guard since != nil else { return }
      Task { await connection.sync(model.reports) }
    }
    // And each time the app comes up: what waited while the hub slept, or
    // while the session had ended, goes now (RecordCatchUp).
    .task { await connection.catchUp(model.reports) }
    .onChange(of: scenePhase) { _, phase in
      guard phase == .active else { return }
      Task { await connection.catchUp(model.reports) }
    }
    // My device trends into my record (ADR-057): when the person switches
    // sending on, and each time the app comes up while it is on. A series
    // that did not change since the last send is not sent again.
    .onChange(of: connection.sendsWearablesSince) { _, since in
      guard since != nil else { return }
      Task { await connection.syncWearables(reportDates: model.reports.map(\.effectiveDate)) }
    }
    .task {
      await connection.syncWearables(reportDates: model.reports.map(\.effectiveDate))
      await localRelate.exportWearables(reportDates: model.reports.map(\.effectiveDate))
    }
    .onChange(of: model.openReport) { _, id in
      // Following a point on a chart back to the document it was read from.
      guard let id else { return }
      path = [id]
      model.openReport = nil
    }
    .task {
      // Plain archives from an interrupted share, or a pull that never came,
      // have no reason to survive a launch.
      DiagnosticsExport.removeLeftovers()
      DataExport.removeLeftovers()
      await model.refresh()
      // Once per version: the reports on the phone into the graph on the phone (OnDeviceGraph).
      await onDeviceGraph.migrateIfNeeded(reports: model.reports)
      #if DEBUG
        // The self-test first: with `-MBSelfTest` the report it saves is the
        // one a screenshot should open, and it does not exist until it has run.
        await model.runSelfTestIfRequested()
        await model.debugDeleteIfRequested()
        await model.debugImportIfRequested()
        await model.reextractAllIfRequested()
        await model.restoreChecksIfRequested()
        await openScreenshotScreen()
        await model.debugExportIfRequested()
        await model.debugExportDataIfRequested()
      #endif
    }
  }

  #if DEBUG
    /// Opens the screen named by `-MBShot`, once the reports are loaded.
    ///
    /// Screenshots are taken this way rather than by scripting taps, so a
    /// re-shoot after a layout change needs no new coordinates.
    private func openScreenshotScreen() async {
      switch DemoSeed.screen {
      case .detail:
        if let first = model.reports.first { path = [first.id] }
      case .scan:
        if let first = model.reports.first {
          path = [first.id]
          await model.openScan(first)
        }
      case .consent:
        model.consenting = model.reports.first?.extraction.coded
      case .settings:
        model.showingSettings = true
      case .privacy:
        model.showingPrivacy = true
      case .trends:
        model.showingTrends = true
      case .reference:
        model.showingReference = true
      case .history:
        model.showingHistory = true
      case .profile:
        model.showingProfile = true
      case .consents:
        model.showingConsents = true
      case .connect, .programmes:
        model.showingConnect = true
      case .graph:
        // Switched on, so the shot shows the counts. Demo launches keep the
        // switch and the store under their own names (HealthGraphDemo).
        if DemoSeed.isRequested { await onDeviceGraph.setEnabled(true, reports: model.reports) }
        model.showingOnDeviceGraph = true
      case .relate:
        model.showingLocalRelate = true
      case .relatePaired, .relateUSB, .relateUSBDone:
        localRelate.showFictionalPairing(DemoSeed.screen!)
        model.showingLocalRelate = true
      case .list, nil:
        break
      }
    }
  #endif
}

private struct ShareBox: Identifiable {
  let artefacts: ReportExport.Artefacts
  var id: String { artefacts.pdf.lastPathComponent }
  init(_ artefacts: ReportExport.Artefacts) { self.artefacts = artefacts }
}

/// The system share sheet, so the files can go wherever the person's insurer
/// wants them: the ePA app, Files, AirDrop to a desktop client, or mail.
///
/// Deliberately not a bespoke upload. There is no API into the ePA for a
/// non-DiGA, so the citizen is the integration point, and the share sheet is
/// what respects that rather than pretending otherwise.
private struct ShareSheet: UIViewControllerRepresentable {
  let items: [Any]
  let onDismiss: () -> Void

  func makeUIViewController(context: Context) -> UIActivityViewController {
    let controller = UIActivityViewController(activityItems: items, applicationActivities: nil)
    controller.completionWithItemsHandler = { _, _, _, _ in onDismiss() }
    return controller
  }

  func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

private struct ConsentBox: Identifiable {
  let values: [CodedLabValue]
  var id: Int { values.count }
  init(_ values: [CodedLabValue]) { self.values = values }
}

private struct ReplyBox: Identifiable {
  let reply: CloudAnalysis.Reply
  var id: String { reply.text }
  init(_ reply: CloudAnalysis.Reply) { self.reply = reply }
}

private struct PendingBox: Identifiable {
  let product: ScanProduct
  var id: Int { product.pdf.count &* 1000 &+ product.extraction.coded.count }
  init(_ product: ScanProduct) { self.product = product }
}

private struct ScanBox: Identifiable {
  let pdf: Data
  var id: Int { pdf.count }
  init(_ pdf: Data) { self.pdf = pdf }
}

private struct ArchiveBox: Identifiable {
  let url: URL
  var id: String { url.path }
  init(_ url: URL) { self.url = url }
}

private struct EmptyStateView: View {
  var body: some View {
    ContentUnavailableView {
      Label("No reports yet", systemImage: "doc.text.magnifyingglass")
    } description: {
      Text("Scan a lab report. The values stay encrypted on this device.")
    }
  }
}

private struct ReportRow: View {
  let report: LabReport

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(report.title).font(.headline)
      if let laboratory = report.metadata.laboratory, laboratory != report.title {
        Text(laboratory).font(.subheadline).foregroundStyle(.secondary)
      }
      HStack(spacing: 8) {
        // The report's own date. Only a record from before dates were read
        // from the sheet falls back to the day it was scanned, and says so.
        Text(report.effectiveDate.formatted(date: .abbreviated, time: .omitted))
        if report.dateIsScanFallback { Text("scanned") }
        Text("·")
        Text("\(report.extraction.coded.count) values")
        if report.extraction.needsReview > 0 {
          Text("·")
          Text("\(report.extraction.needsReview) to review").foregroundStyle(.orange)
        }
      }
      .font(.caption)
      .foregroundStyle(.secondary)
      HStack(spacing: 8) {
        ProvenanceBadge(source: report.extraction.source)
        CheckedBadge(checked: report.extraction.checkedCount, of: report.extraction.coded.count)
      }
    }
    .padding(.vertical, 2)
  }
}

/// How much of a report the person has checked against the paper, so the
/// list shows it without opening every report. Nothing when nothing is.
struct CheckedBadge: View {
  let checked: Int
  let of: Int

  var body: some View {
    if checked > 0 {
      Label(
        checked == of
          ? String(localized: "Checked") : String(localized: "\(checked) of \(of) checked"),
        systemImage: checked == of ? "checkmark.seal.fill" : "checkmark.seal"
      )
      .font(.caption.weight(.medium))
      .foregroundStyle(.green)
      .padding(.horizontal, 8)
      .padding(.vertical, 3)
      .background(Color.green.opacity(0.15), in: RoundedRectangle(cornerRadius: 6))
      .accessibilityIdentifier("checked-badge")
    }
  }
}

/// The badge that must never be omitted.
///
/// A GP is under no obligation to adopt what the insured uploaded, and the app
/// must not present a transcription as a result. Colour alone is not the
/// signal. The text says it too, for anyone who cannot see the colour.
struct ProvenanceBadge: View {
  let source: SourceKind

  private var tint: Color {
    switch source {
    case .labIssuedDigital: .green
    case .ocrTranscribed: .orange
    case .selfTracked: .blue
    }
  }

  /// What the person reads.
  ///
  /// Deliberately not `source.shortLabel` interpolated into the `Text`.
  /// `shortLabel` and `observationStatus` are the stable wire words that go
  /// into a FHIR export and must not move, and interpolating them looked
  /// right while shipping English to every German phone: the string extractor
  /// only ever saw "%@ · %@", so there was nothing for a translation to
  /// attach to and nothing for the localisation gate to report.
  private var label: String {
    switch source {
    case .labIssuedDigital: String(localized: "Lab-issued, final")
    case .ocrTranscribed: String(localized: "Scanned, preliminary")
    case .selfTracked: String(localized: "Self-tracked, preliminary")
    }
  }

  var body: some View {
    Text(label)
      .font(.caption2.weight(.medium))
      .padding(.horizontal, 6)
      .padding(.vertical, 2)
      .background(tint.opacity(0.15), in: .rect(cornerRadius: 4))
      .foregroundStyle(tint)
  }
}

/// Every sheet, dialog, overlay and alert the model drives.
///
/// Pulled out of `ContentView.body` because the compiler gave up on it: a
/// chain of a dozen modifiers, each with a closure and a `Binding` built
/// inline, is more than the type checker will infer in reasonable time. The
/// error it gives ("unable to type-check this expression in reasonable time")
/// names no line, so the cure is structural rather than a smaller edit.
/// Connect to EHDS (#473): its sheet, and the link that opens it.
private struct ConnectSheet: ViewModifier {
  @EnvironmentObject private var lock: AppLock
  @ObservedObject var model: AppModel
  @ObservedObject var connection: EHDSConnection

  func body(content: Content) -> some View {
    content
      .sheet(isPresented: $model.showingConnect) {
        ConnectView(connection: connection) { model.showingConnect = false }
      }
      // The patient screen's "Open in Klarbefund", and the camera app reading
      // the QR code, both arrive here as a klarbefund://connect link, once
      // the app lock has let it through.
      .onChange(of: lock.opened) { _, link in
        guard let url = link?.url, url.scheme == "klarbefund", url.host == "connect" else { return }
        model.showingConnect = true
        connection.connect(with: url.absoluteString)
      }
  }
}

/// Export to my Mac (Relate): its sheet, and the klarbefund://relate link
/// the Mac's receiver shows as a QR code (the camera app opens it here too).
private struct LocalRelateSheet: ViewModifier {
  @EnvironmentObject private var lock: AppLock
  @ObservedObject var model: AppModel
  @ObservedObject var export: LocalRelateExport

  func body(content: Content) -> some View {
    content
      .sheet(isPresented: $model.showingLocalRelate) {
        LocalRelateView(export: export, reports: { [model] in model.reports }) {
          model.showingLocalRelate = false
        }
      }
      .onChange(of: lock.opened) { _, link in
        guard let url = link?.url, url.scheme == "klarbefund", url.host == "relate" else { return }
        model.showingLocalRelate = true
        export.offer(url.absoluteString)  // paired only once the person confirms the Mac it names
      }
  }
}

private struct AppSheets: ViewModifier {
  @ObservedObject var model: AppModel
  @ObservedObject var connection: EHDSConnection

  func body(content: Content) -> some View {
    content
      .photosPicker(
      isPresented: $model.pickingPhotos, selection: $model.photos, maxSelectionCount: 12,
      matching: .images
    )
      .onChange(of: model.photos) { _, chosen in
      Task { await model.importPhotos(chosen) }
    }
      .fileImporter(
      isPresented: $model.picking,
      allowedContentTypes: [.pdf, .image],
      allowsMultipleSelection: false
    ) { outcome in
      switch outcome {
      case .success(let urls):
        if let url = urls.first { Task { await model.importFile(url) } }
      case .failure(let error):
        model.error = error.localizedDescription
      }
    }
      .sheet(item: Binding(get: { model.pending.map(PendingBox.init) }, set: { _ in })) { box in
      ReviewSheet(product: box.product, existing: model.reports) { title, labDate, laboratory, removing in
        Task {
          await model.confirm(
            title: title, labDate: labDate, laboratory: laboratory, removing: removing)
        }
      } onDiscard: {
        model.pending = nil
      }
    }
      .sheet(item: Binding(get: { model.viewingScan.map(ScanBox.init) }, set: { _ in })) { box in
      ScanViewer(pdf: box.pdf) { model.viewingScan = nil }
    }
      .sheet(item: Binding(get: { model.sharingOmop.map(ArchiveBox.init) }, set: { _ in })) { box in
      ShareSheet(items: [box.url]) {
        // Plain health data in the temporary directory has no reason to
        // outlive the share sheet.
        try? FileManager.default.removeItem(at: box.url)
        model.sharingOmop = nil
      }
    }
      .sheet(item: Binding(get: { model.sharingData.map(ArchiveBox.init) }, set: { _ in })) { box in
      ShareSheet(items: [box.url]) {
        // Plain health data in the temporary directory has no reason to
        // outlive the share sheet.
        try? FileManager.default.removeItem(at: box.url)
        model.sharingData = nil
      }
    }
      .sheet(item: Binding(get: { model.sharingDiagnostics.map(ArchiveBox.init) }, set: { _ in })) {
      box in
      ShareSheet(items: [box.url]) {
        // Plain health data in the temporary directory has no reason to
        // outlive the share sheet.
        try? FileManager.default.removeItem(at: box.url)
        model.sharingDiagnostics = nil
      }
    }
      .modifier(AppDialogs(model: model, connection: connection))
  }
}

/// The dialog, the progress overlays and the error alert.
///
/// Split from `AppSheets` for the same reason that one was split from the
/// view: one chain of a dozen modifiers, each carrying a closure and an
/// inline `Binding`, is past what the type checker will infer.
private struct AppDialogs: ViewModifier {
  @ObservedObject var model: AppModel
  /// For "Delete all my data": the account the app created goes with it.
  @ObservedObject var connection: EHDSConnection

  /// Article 17 everywhere the app put your data (2026-10-29): the account
  /// the app created on the hub first, with its record, every value sent to
  /// it and its consents, then everything on this phone. When the hub cannot
  /// be reached the phone is still cleared, and the account's password is
  /// kept so its deletion can be tried again; it says which happened.
  /// The deletion says where it reaches: the hub too, when the app made an
  /// account there.
  private var eraseMessage: Text {
    if let account = connection.account, account.createdByApp {
      return Text(
        "Every report, every scanned page and your profile will be removed from this phone, along with the key that opens them. Your EHDS account \(account.username) is deleted on the hub as well: your record, every value sent to it and your research consents. This cannot be undone. Export your data first if you want to keep a copy."
      )
    }
    return Text(
      "Every report, every scanned page and your profile will be removed from this phone, along with the key that opens them. They are stored nowhere else, so this cannot be undone. Export your data first if you want to keep a copy."
    )
  }

  private func eraseEverywhere() async {
    let hub = await connection.deleteAccount()
    await model.eraseEverything()
    switch hub {
    case .none:
      break
    case .deleted(let username):
      model.notice = String(
        localized:
          "Deleted on this phone and on the hub: the account \(username), its record and every value sent to it.")
    case .failed(let username, let reason):
      model.notice = String(
        localized:
          "Deleted on this phone. The account \(username) on the hub could not be deleted; its password stays on this phone, so you can delete it under My EHDS record once the hub can be reached. Reason: \(reason)")
    }
  }

  func body(content: Content) -> some View {
    content
    // Asked every time, in words: the archive is the person's health data in
    // the clear, and the share sheet cannot tell them that.
      .alert(
      "Export diagnostics?",
      isPresented: Binding(
        get: { model.diagnosticsRequest != nil },
        set: { if !$0 { model.diagnosticsRequest = nil } })
    ) {
      Button("Export") {
        if let request = model.diagnosticsRequest {
          model.diagnosticsRequest = nil
          Task { await model.exportDiagnostics(request) }
        }
      }
      Button("Cancel", role: .cancel) { model.diagnosticsRequest = nil }
    } message: {
      Text(
        "The archive contains your scanned pages, every value and the recognised text, unencrypted. Share it only with yourself."
      )
    }
      .sheet(item: Binding(get: { model.consenting.map(ConsentBox.init) }, set: { _ in })) { box in
      CloudConsentSheet(
        candidates: box.values,
        provider: model.providerConfig.kind,
        onSend: { values, question in
          Task { await model.askCloud(values, question: question) }
        },
        onCancel: { model.consenting = nil })
    }
      .sheet(item: Binding(get: { model.reply.map(ReplyBox.init) }, set: { _ in })) { box in
      CloudReplySheet(reply: box.reply) { model.reply = nil }
    }
      .sheet(isPresented: $model.showingSettings) {
      ProviderSettings(configuration: $model.providerConfig) {
        model.showingSettings = false
      }
    }
      .sheet(isPresented: $model.showingPrivacy) {
      PrivacySummary { model.showingPrivacy = false }
    }
      .sheet(isPresented: $model.showingTrends) {
      TrendsView(
        reports: model.reports, sex: model.profile.sex,
        onOpenReport: { id in
          model.showingTrends = false
          model.openReport = id
        }
      ) {
        model.showingTrends = false
      }
    }
      .sheet(isPresented: $model.showingHistory) {
      MeasurementHistoryView(
        profile: model.profile,
        onSave: { days in Task { await model.saveMeasurementHistory(days) } },
        onClose: { model.showingHistory = false })
    }
      .sheet(isPresented: $model.showingReference) {
      ReferenceValuesView(sex: model.profile.sex) { model.showingReference = false }
    }
      .sheet(isPresented: $model.showingProfile) {
      ProfileView(
        profile: model.profile,
        latest: BodyMeasurements.latest(from: model.reports),
        onSave: { updated in Task { await model.saveProfile(updated) } },
        onMeasurements: { waist, weight, visceral, unit in
          Task {
            await model.saveBodyMeasurements(
              waist: waist, weight: weight, visceralFat: visceral, visceralFatUnit: unit)
          }
        },
        onClose: { model.showingProfile = false })
    }
      .sheet(isPresented: $model.showingConsents) {
      ConsentsView(
        ledger: model.consents,
        onRecord: { kind, active, effective, holder in
          Task { await model.recordConsent(kind, active: active, effective: effective, holder: holder) }
        },
        onClose: { model.showingConsents = false })
    }
      .sheet(item: Binding(get: { model.sharing.map(ShareBox.init) }, set: { _ in })) { box in
      ShareSheet(items: [box.artefacts.pdf, box.artefacts.fhir]) {
        // The share sheet needs real files, so a lab report is written to the
        // container's temporary directory to be handed over. Found there,
        // days later, by a look inside the container: two reports still
        // sitting in `tmp/export-…`. Protected at rest, because the app's
        // entitlement puts every file it writes under complete protection,
        // and still one copy more of a person's results than anything needs.
        ReportExport.discard(model.sharing)
        model.sharing = nil
      }
    }
      .overlay { if model.asking { ProgressView("Waiting for an answer…").padding().background(.regularMaterial, in: .rect(cornerRadius: 12)) } }
      .overlay { if model.importing { ProgressView("Reading the document…").padding().background(.regularMaterial, in: .rect(cornerRadius: 12)) } }
      .overlay { if model.busy { ProgressView("Recognising text…").padding().background(.regularMaterial, in: .rect(cornerRadius: 12)) } }
      .overlay { if model.buildingDiagnostics { ProgressView("Building the diagnostics archive…").padding().background(.regularMaterial, in: .rect(cornerRadius: 12)) } }
      .overlay { if model.buildingData { ProgressView("Collecting your data…").padding().background(.regularMaterial, in: .rect(cornerRadius: 12)) } }
      // Asked in words, because there is no undo and no copy anywhere else.
      //
      // An alert and not a `confirmationDialog`. Raised from a menu, that one
      // renders the destructive action alone and leaves "Cancel" out of the
      // view hierarchy entirely (measured: the sheet holds one button), so
      // the only way back is to tap somewhere else and hope. For a deletion
      // with no undo, the way out has to be a button.
      .alert(
        "Delete all your data?", isPresented: $model.erasing
      ) {
        Button("Delete everything", role: .destructive) {
          Task { await eraseEverywhere() }
        }
        Button("Cancel", role: .cancel) {}
      } message: {
        eraseMessage
      }
      // Alerts rather than confirmation dialogs, for the reason given above:
      // raised from a menu, a dialog drops its Cancel button.
      .modifier(DuplicateAlert(model: model))
      .alert("No registry consent recorded", isPresented: $model.confirmingResearchExport) {
        Button("Export anyway") { Task { await model.exportOmop() } }
        Button("Cancel", role: .cancel) {}
      } message: {
        Text(
          "This file is for you. Give it to a registry or a study only under a consent you gave them, and record that consent under Consents."
        )
      }
      .alert(
        "You objected to the ePA",
        isPresented: Binding(
          get: { model.confirmingEpaShare != nil }, set: { if !$0 { model.confirmingEpaShare = nil } })
      ) {
        Button("Share anyway") {
          if let report = model.confirmingEpaShare { Task { await model.export(report) } }
          model.confirmingEpaShare = nil
        }
        Button("Cancel", role: .cancel) { model.confirmingEpaShare = nil }
      } message: {
        Text(
          "The document still works on paper, by email or in the practice. There is no ePA to upload it to while your objection stands."
        )
      }
      .alert("Error", isPresented: Binding(get: { model.error != nil }, set: { _ in model.error = nil })) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(model.error ?? "")
    }
      .alert(
        "Updated", isPresented: Binding(get: { model.notice != nil }, set: { _ in model.notice = nil })
      ) {
        Button("OK", role: .cancel) {}
      } message: {
        Text(model.notice ?? "")
      }
  }
}

/// "Find duplicate reports": one redundant report at a time, deleted or kept
/// by the person (`DuplicateReports`). Its own modifier, because the root
/// view's chain of alerts is already as long as the type checker allows.
struct DuplicateAlert: ViewModifier {
  @ObservedObject var model: AppModel

  func body(content: Content) -> some View {
    content.alert(
      "Duplicate report",
      isPresented: Binding(
        get: { model.duplicatePair != nil }, set: { if !$0 { model.duplicatePair = nil } }),
      presenting: model.duplicatePair
    ) { match in
      Button(Self.deleteLabel(match.redundant), role: .destructive) {
        Task { await model.resolveDuplicate(match, delete: true) }
      }
      Button("Keep both", role: .cancel) {
        Task { await model.resolveDuplicate(match, delete: false) }
      }
    } message: { match in
      Text(DuplicateReports.sentence(match))
    }
  }

  /// "Delete “Title”, scanned 4 Sep 2026": which copy goes, in words.
  static func deleteLabel(_ report: LabReport) -> String {
    let scanned = report.scannedAt.formatted(date: .abbreviated, time: .omitted)
    return String(localized: "Delete “\(report.title)”, scanned \(scanned)")
  }
}

/// The per-report actions that need a sheet or a confirmation: the name and
/// laboratory, a GitHub issue about missing values, and deleting the report,
/// with or without scanning the paper again. Its own modifier for the same
/// reason as `DuplicateAlert`.
struct ReportActions: ViewModifier {
  @ObservedObject var model: AppModel
  @Binding var path: [UUID]
  @Binding var scanning: Bool

  func body(content: Content) -> some View {
    content
      .sheet(item: $model.editingReport) { report in
        EditReportSheet(
          report: report,
          onSave: { title, laboratory in
            model.editingReport = nil
            Task { await model.update(report, title: title, laboratory: laboratory) }
          },
          onCancel: { model.editingReport = nil })
      }
      .sheet(item: $model.feedbackReport) { report in
        FeedbackSheet(report: report) { model.feedbackReport = nil }
      }
      // An alert, for the reason given at "Delete all your data?": there is no
      // undo, so the way out has to be a button.
      .alert(
        model.deleteRequest?.rescan == true ? "Delete and scan again?" : "Delete this report?",
        isPresented: Binding(
          get: { model.deleteRequest != nil }, set: { if !$0 { model.deleteRequest = nil } }),
        presenting: model.deleteRequest
      ) { request in
        Button(request.rescan ? "Delete and scan" : "Delete", role: .destructive) {
          let id = request.report.id
          path.removeAll()
          Task {
            await model.delete(id)
            if request.rescan { scanning = true }
          }
        }
        Button("Cancel", role: .cancel) {}
      } message: { request in
        Text(
          request.rescan
            ? "“\(request.report.title)”, its scanned pages and every value will be deleted from this phone, and the scanner opens for the paper. This cannot be undone."
            : "“\(request.report.title)”, its scanned pages and every value will be deleted from this phone. This cannot be undone."
        )
      }
  }
}
