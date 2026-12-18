/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import CryptoKit
import DeviceCheck
import Foundation
import Shared
import UIKit

/// The phone's connection to the patient's record on the EHDS hub (#473, ADR-049).
///
/// Holds what a connection is made of: the hub, the Keycloak tokens, and a
/// device id generated once. Tokens and the device id live in the Keychain as
/// `ThisDeviceOnly`, like the store key: unavailable while the phone is locked
/// and never restored onto another device. Nothing read from the hub is
/// stored; the record is fetched when the person asks to see it.
@MainActor
final class EHDSConnection: ObservableObject {

  enum State: Equatable {
    case disconnected
    /// Waiting for the patient to approve in their browser.
    case waiting(ConnectLink)
    /// Connected, until the person says the account is theirs.
    case confirming(hub: TrustedHub, username: String)
    case connected(hub: TrustedHub, username: String)
    /// Creating an account, or signing in with a password (ADR-054).
    case signingIn
    case failed(String)
  }

  @Published private(set) var state: State = .disconnected
  /// A problem with a link that arrived while already connected. Shown, but it
  /// never replaces the connection: a stale or foreign code opened later must
  /// not undo one that works (measured: an expired link the system offered to
  /// open after the real one had connected turned a connected phone into
  /// "the code expired").
  @Published var notice: String?
  @Published private(set) var record: DataspaceRecord?
  @Published private(set) var loadingRecord = false
  /// The account whose password this phone holds, when it holds one: one
  /// the app created, or one the person signed in with (ADR-054).
  @Published private(set) var account: EHDSAccount?
  /// Since when the person's reports go to their own record (#473 phase 3),
  /// or nil while they do not. Decided once, not per report.
  @Published private(set) var sendsReportsSince: Date?
  /// What the last send did, for a line under the switch.
  @Published private(set) var lastSend: String?
  /// True while reports are being sent.
  @Published private(set) var syncing = false
  /// When the app last tried to catch up on its own (`catchUp`).
  private var lastCatchUp: Date?
  /// The reports to send, handed over by the app so the Connect screen can
  /// offer "Sync all reports now" without owning the store.
  var reportsToSync: () -> [LabReport] = { [] }
  /// Since when the person's weekly device trends go to their own record
  /// (ADR-057), or nil while they do not. A switch of its own, apart from
  /// the reports: device data is a different kind of data.
  @Published private(set) var sendsWearablesSince: Date?
  /// What the last device send did, for a line under its switch.
  @Published private(set) var lastWearableSend: String?
  /// True while device trends are being sent.
  @Published private(set) var syncingWearables = false
  /// The bonus programs on offer and the person's consents to them (#934,
  /// step 4), fetched when the screen opens and kept nowhere.
  @Published private(set) var programmes: ProgrammeOffer?
  @Published private(set) var loadingProgrammes = false
  /// Why the programs could not be loaded, for the screen to say.
  @Published private(set) var programmesError: String?
  /// The member's own result per program year (#934 step 6, ADR-087), by
  /// program id, fetched when a joined program is shown. Kept nowhere.
  @Published private(set) var evaluations: [String: ProgrammeEvaluation] = [:]
  /// Why a program's result could not be worked out, by program id.
  @Published private(set) var evaluationErrors: [String: String] = [:]

  /// Hubs a link may name: the live one, and in a debug build the local stack.
  static var trusted: [TrustedHub] {
    #if DEBUG
      return TrustedHub.production + TrustedHub.development
    #else
      return TrustedHub.production
    #endif
  }

  private let transport: any EHDSTransport
  private let attestor: any AppAttestor
  private var tokens: TokenSet?
  /// The client the tokens were issued to, which a refresh must name.
  private var client = "klarbefund-app"
  private var hub: TrustedHub?
  private var polling: Task<Void, Never>?

  init(transport: (any EHDSTransport)? = nil, attestor: (any AppAttestor)? = nil) {
    #if DEBUG
      if DemoSeed.isRequested {
        self.transport = transport ?? DemoEHDSTransport()
        self.attestor = attestor ?? DemoAttestor()
        return
      }
    #endif
    self.transport = transport ?? URLSessionEHDSTransport()
    self.attestor = attestor ?? DeviceAppAttestor()
    restore()
  }

  #if DEBUG
    /// Connected to the demo hub as `patient1` at once, for `-MBShot
    /// programmes`: a screen that needs a connection opens without a test
    /// tapping through the device grant. Demo transport only, nothing kept.
    func connectForDemo() {
      guard DemoSeed.isRequested else { return }
      let hub = Self.trusted[0]
      self.hub = hub
      tokens = TokenSet.from(json: [
        "access_token": DemoEHDSTransport.token, "refresh_token": "demo",
        "expires_in": 3600, "refresh_expires_in": 3600,
      ])
      state = .connected(hub: hub, username: "patient1")
    }
  #endif

  // MARK: - Connecting

  /// Starts from a scanned, tapped or pasted link. Refuses an untrusted one
  /// before anything leaves the phone.
  func connect(with text: String) {
    let link: ConnectLink
    do {
      link = try ConnectLink.parse(text, trusted: Self.trusted)
    } catch {
      if isConnected {
        notice = Self.explain(error)
      } else {
        state = .failed(Self.explain(error))
      }
      return
    }
    notice = nil
    polling?.cancel()
    state = .waiting(link)
    polling = Task { [transport] in
      do {
        let tokens = try await DeviceGrant.poll(link, transport: transport)
        try await self.register(link: link, tokens: tokens)
      } catch is CancellationError {
        return
      } catch {
        self.state = .failed(Self.explain(error))
      }
    }
  }

  /// Connected or about to confirm: there is a working connection to keep.
  var isConnected: Bool {
    switch state {
    case .connected, .confirming: return true
    default: return false
    }
  }

  func cancel() {
    polling?.cancel()
    polling = nil
    state = tokens == nil ? .disconnected : state
  }

  private func register(link: ConnectLink, tokens: TokenSet) async throws {
    let claims = AccessTokenClaims.decode(tokens.accessToken)
    let deviceId = Self.deviceId()
    let (status, body) = try await transport.send(
      method: "POST", url: URL(string: "\(link.hub.ehds)/api/patient/app-devices")!,
      bearer: tokens.accessToken, device: nil,
      json: [
        "pairingId": link.pairingID, "deviceId": deviceId,
        "deviceName": UIDevice.current.name,
      ])
    guard status == 201 else { throw HubError(status: status, body: body) }
    self.tokens = tokens
    self.hub = link.hub
    persist()
    state = .confirming(hub: link.hub, username: claims?.username ?? "?")
  }

  /// The person confirmed the account is theirs.
  func confirm() {
    if case let .confirming(hub, username) = state {
      state = .connected(hub: hub, username: username)
    }
  }

  // MARK: - An account of its own (ADR-054)

  /// False in the simulator and on devices without the Secure Enclave, where
  /// the hub could not tell this app from a script.
  var canCreateAccount: Bool { attestor.isSupported }

  /// Creates a sandbox account on the hub, keeps its password, and signs in.
  ///
  /// The hub creates an account only for a request Apple attests comes from
  /// this app on a real device: a challenge from the hub, a key from the
  /// Secure Enclave, and Apple's certificate binding the two.
  func createAccount() async {
    let hub = Self.trusted[0]
    state = .signingIn
    notice = nil
    do {
      let (status, body) = try await transport.postJSON(
        URL(string: "\(hub.ehds)/api/app-accounts/challenge")!, json: [:])
      let json = (try? JSONSerialization.jsonObject(with: body) as? [String: Any]) ?? [:]
      guard status == 200, let challenge = json["challenge"] as? String else {
        throw HubError(status: status, body: body)
      }
      let deviceId = Self.deviceId()
      let attested = try await attestor.attest(
        clientDataHash: EHDSAccount.clientDataHash(challenge: challenge, deviceId: deviceId))
      let (created, answer) = try await transport.postJSON(
        URL(string: "\(hub.ehds)/api/app-accounts")!,
        json: [
          "challenge": challenge, "keyId": attested.keyId,
          "attestation": attested.attestation.base64EncodedString(),
          "deviceId": deviceId, "deviceName": UIDevice.current.name,
        ])
      guard created == 201 else { throw HubError(status: created, body: answer) }
      let account = try EHDSAccount.created(from: answer, trusted: Self.trusted)
      keep(account)
      try await signIn(account)
    } catch {
      state = .failed(Self.explain(error))
    }
  }

  /// Signs in with a username and password the person typed. When they are
  /// the ones of the account the app made ("Sign in again"), it stays that
  /// account, sending switch included (`EHDSAccount.signedIn`).
  func signIn(username: String, password: String) async {
    let hub = Self.trusted[0]
    let account = EHDSAccount.signedIn(
      ehds: hub.ehds, issuer: hub.issuer, username: username, password: password,
      kept: self.account)
    state = .signingIn
    notice = nil
    do {
      try await signIn(account)
      keep(account)
    } catch {
      state = .failed(Self.explain(error))
    }
  }

  /// The password grant, then registering this phone under the login. Used
  /// for a new account, a typed one, and again whenever the session ends, so
  /// the phone stays connected without asking the person.
  private func signIn(_ account: EHDSAccount) async throws {
    guard account.travelsEncrypted else { throw EHDSAccount.Problem.unencrypted }
    let (status, body) = try await transport.post(
      URL(string: "\(account.issuer)/protocol/openid-connect/token")!, form: account.passwordGrant)
    let json = (try? JSONSerialization.jsonObject(with: body) as? [String: Any]) ?? [:]
    guard status == 200, let tokens = TokenSet.from(json: json) else {
      throw SignInError(keycloak: json["error_description"] as? String ?? json["error"] as? String)
    }
    let (registered, answer) = try await transport.send(
      method: "POST", url: URL(string: "\(account.ehds)/api/patient/app-devices")!,
      bearer: tokens.accessToken, device: nil,
      json: ["deviceId": Self.deviceId(), "deviceName": UIDevice.current.name])
    guard registered == 201 else { throw HubError(status: registered, body: answer) }
    self.tokens = tokens
    self.client = account.client
    self.hub = account.hub
    persist()
    state = .connected(hub: account.hub, username: account.username)
  }

  /// What deleting the account on the hub came to.
  enum AccountDeletion: Equatable {
    /// No account the app created: nothing on the hub is this phone's to delete.
    case none
    case deleted(username: String)
    /// The hub could not be reached or refused. The password stays on this
    /// phone, so the deletion can be tried again; forgetting it would leave
    /// an account nobody can delete any more.
    case failed(username: String, reason: String)
  }

  /// Deletes the account the app created: its login, its record with every
  /// value and consent, and its phones on the hub (App Store 5.1.1(v)), then
  /// the password and the session on this phone. The hub's address comes from
  /// the account itself, so this works before the app has signed in again
  /// since it started; it used to return without a word in that state.
  @discardableResult
  func deleteAccount() async -> AccountDeletion {
    guard let account, account.createdByApp else { return .none }
    do {
      let token = try await freshToken()
      let (status, body) = try await transport.send(
        method: "DELETE", url: URL(string: "\(account.ehds)/api/patient/app/account")!,
        bearer: token, device: Self.deviceId(), json: nil)
      guard status == 200 else { throw HubError(status: status, body: body) }
      forget()
      forgetAccount()
      lastSend = nil
      state = .disconnected
      notice = String(localized: "The account \(account.username) and its record were deleted.")
      return .deleted(username: account.username)
    } catch {
      let reason = Self.explain(error)
      notice = reason
      return .failed(username: account.username, reason: reason)
    }
  }

  /// Removes the stored password from this phone. The account stays on the hub.
  func forgetAccount() {
    account = nil
    Keychain.delete(Self.accountTag)
    setSendsReports(false)
    setSendsWearables(false)
    UserDefaults.standard.removeObject(forKey: Self.sentTag)
  }

  // MARK: - My values into my record (#473 phase 3)

  /// True when this phone may send values: an account the app created, so a
  /// record of the person's own and never a synthetic demo record.
  var canSendReports: Bool {
    // Only once the person has said "This is my account": a connect link can start a pairing with
    // someone else's account, and nothing may reach it before the person has seen whose it is.
    guard account?.createdByApp == true, case .connected = state else { return false }
    return true
  }

  /// The person's one decision: their reports go to their record, or not.
  func setSendsReports(_ on: Bool) {
    sendsReportsSince = on ? Date() : nil
    if let since = sendsReportsSince {
      UserDefaults.standard.set(since, forKey: Self.sendsTag)
    } else {
      UserDefaults.standard.removeObject(forKey: Self.sendsTag)
    }
  }

  /// Brings the record up to date when the app comes up (`RecordCatchUp`):
  /// signs in again with the kept password if the connection dropped, then
  /// sends the reports the hub has not had. A sign-in the hub cannot answer,
  /// as every evening (ADR-053), is quiet and the next time the app comes up
  /// tries again; a send that fails says so under the switch, as any send does.
  func catchUp(_ reports: [LabReport]) async {
    guard
      RecordCatchUp().due(
        account: account, sending: sendsReportsSince != nil, busy: syncing,
        lastAttempt: lastCatchUp)
    else { return }
    lastCatchUp = Date()
    if !isConnected, let account {
      do { try await signIn(account) } catch { return }
    }
    await sync(reports)
  }

  /// Sends every report whose values changed since it was last sent, while
  /// the person has switched sending on. The hub replaces a report's values
  /// when it is sent again, so a resend never doubles anything.
  ///
  /// `all` sends every stored report again, the older ones included, as the
  /// "Sync all reports now" button asks: safe, because the hub replaces a
  /// report's values rather than adding to them. One report that fails does
  /// not stop the others; the line under the switch says how many did.
  func sync(_ reports: [LabReport], all: Bool = false) async {
    guard sendsReportsSince != nil, canSendReports, let hub else { return }
    syncing = true
    defer { syncing = false }
    var sent = SentRecord.load(Self.sentTag)
    var reportsSent = 0
    var values = 0
    var refused = 0
    var failed: [String] = []
    for report in reports where !report.extraction.coded.isEmpty {
      let key = report.id.uuidString.lowercased()
      let print = SentRecord.digest(Self.fingerprint(report))
      guard all || sent[key] != print else { continue }
      do {
        let token = try await freshToken()
        let (status, body) = try await transport.sendBody(
          method: "POST", url: URL(string: "\(hub.ehds)/api/patient/app/record")!,
          bearer: token, device: Self.deviceId(), body: Data(ReportExport.fhirJSON(report).utf8),
          headers: ["X-Klarbefund-Report": key])
        guard status == 201 else { throw HubError(status: status, body: body) }
        let json = (try? JSONSerialization.jsonObject(with: body) as? [String: Any]) ?? [:]
        values += (json["stored"] as? Int) ?? 0
        refused += ((json["skipped"] as? [Any]) ?? []).count
        sent[key] = print
        reportsSent += 1
        UserDefaults.standard.set(sent, forKey: Self.sentTag)
      } catch {
        failed.append("\(report.title): \(Self.explain(error))")
      }
    }
    var lines: [String] = []
    if reportsSent > 0 || all {
      lines.append(
        String(
          localized: "Sent \(values) values from \(reportsSent) reports to your EHDS record; \(refused) without a LOINC code stay on this phone."))
    }
    if !failed.isEmpty {
      lines.append(String(localized: "Not sent (\(failed.count)): \(failed.joined(separator: "; "))"))
    }
    if !lines.isEmpty { lastSend = lines.joined(separator: "\n") }
  }

  // MARK: - My device trends into my record (ADR-057)

  /// The person's decision for device data, apart from the reports.
  func setSendsWearables(_ on: Bool) {
    sendsWearablesSince = on ? Date() : nil
    if let since = sendsWearablesSince {
      UserDefaults.standard.set(since, forKey: Self.sendsWearablesTag)
    } else {
      UserDefaults.standard.removeObject(forKey: Self.sendsWearablesTag)
      UserDefaults.standard.removeObject(forKey: Self.wearablesSentTag)
    }
  }

  /// Sends the weekly means the Trends screen draws, for the same period,
  /// while the person has switched this on. The hub replaces the previous
  /// sync, so sending again never doubles anything. `force` sends even when
  /// the series did not change since the last send.
  func syncWearables(reportDates: [Date], force: Bool = false) async {
    guard sendsWearablesSince != nil, canSendReports, let hub else { return }
    syncingWearables = true
    defer { syncingWearables = false }
    do {
      let period = WearableSeries.period(reportDates: reportDates)
      let series = try await WearableSources.current.series(in: period)
      let body = WearableFHIR.json(series)
      // A digest, not hashValue: that one is seeded anew at every launch.
      let print = SHA256.hash(data: body).map { String(format: "%02x", $0) }.joined()
      if !force, UserDefaults.standard.string(forKey: Self.wearablesSentTag) == print { return }
      let token = try await freshToken()
      let (status, answer) = try await transport.sendBody(
        method: "POST", url: URL(string: "\(hub.ehds)/api/patient/app/wearables")!,
        bearer: token, device: Self.deviceId(), body: body, headers: [:])
      guard status == 201 else { throw HubError(status: status, body: answer) }
      let json = (try? JSONSerialization.jsonObject(with: answer) as? [String: Any]) ?? [:]
      let stored = (json["stored"] as? Int) ?? 0
      UserDefaults.standard.set(print, forKey: Self.wearablesSentTag)
      lastWearableSend = String(
        localized: "Sent \(stored) weekly values from \(series.count) device trends to your EHDS record.")
    } catch {
      lastWearableSend = String(localized: "Device trends not sent: \(Self.explain(error))")
    }
  }

  /// What a report's values are, so an unchanged report is not sent again.
  static func fingerprint(_ report: LabReport) -> String {
    let values = report.extraction.coded.map {
      "\($0.coding.loinc ?? $0.coding.analyteKey)=\($0.raw.value)\($0.coding.ucum)"
    }
    return "\(report.effectiveDate.timeIntervalSince1970)|" + values.joined(separator: ";")
  }

  private func keep(_ account: EHDSAccount) {
    self.account = account
    if let data = try? JSONEncoder().encode(account) { Keychain.set(data, for: Self.accountTag) }
  }

  // MARK: - The record

  func loadRecord(attemptsLeft: Int = 1) async {
    guard let hub else { return }
    loadingRecord = true
    defer { loadingRecord = false }
    do {
      let token = try await freshToken()
      let (status, body) = try await transport.send(
        method: "GET", url: URL(string: "\(hub.ehds)/api/patient/app/record")!,
        bearer: token, device: Self.deviceId(), json: nil)
      if status == 401, let account, attemptsLeft > 0 {
        // The phone holds the password, so it connects itself again rather
        // than asking the person to scan a code.
        try await signIn(account)
        await loadRecord(attemptsLeft: attemptsLeft - 1)
        return
      }
      if status == 401 {
        // Disconnected on the website, or the session ended: either way this
        // phone is no longer connected, and saying so is the honest answer.
        forget()
        state = .failed(String(localized: "This phone is no longer connected. Scan a new code to connect again."))
        return
      }
      guard status == 200, let parsed = DataspaceRecord.parse(body) else {
        throw HubError(status: status, body: body)
      }
      record = parsed
    } catch {
      state = .failed(Self.explain(error))
    }
  }

  // MARK: - Bonus programs (#934, step 4)

  /// The offer and the person's own consents, from the app-token twin of the
  /// portal's `/api/patient/programmes`: the same queries, the same answer.
  ///
  /// A program consent is held by the hub and given from here, so it is kept
  /// apart from `ConsentLedger`, the person's note of decisions held
  /// elsewhere, and from the opt-out (ADR-080, decision 6).
  func loadProgrammes() async {
    loadingProgrammes = true
    defer { loadingProgrammes = false }
    do {
      let (status, body) = try await programmeCall("GET", "/api/patient/app/programmes")
      guard status == 200, let offer = ProgrammeOffer.parse(body) else {
        programmesError = String(
          localized: "The bonus programs could not be loaded (HTTP \(status)). Please try again later.")
        return
      }
      programmes = offer
      programmesError = nil
    } catch {
      programmesError = Self.explain(error)
    }
  }

  /// The member's own result for the program's year, worked out by the hub
  /// inside their record. Only read, never sent: the screen shows it before
  /// "Send my answer" can be tapped (ADR-080, decision 3).
  func loadEvaluation(_ programme: BonusProgramme) async {
    var query = URLComponents()
    query.queryItems = [
      URLQueryItem(name: "programmeId", value: programme.programmeId),
      URLQueryItem(name: "year", value: String(programme.ruleYear())),
    ]
    do {
      let (status, body) = try await programmeCall(
        "GET", "/api/patient/app/programmes/evaluation?\(query.percentEncodedQuery ?? "")")
      guard status == 200, let evaluation = ProgrammeEvaluation.parse(body) else {
        evaluationErrors[programme.programmeId] = String(
          localized: "Your result could not be worked out (HTTP \(status)).")
        return
      }
      evaluations[programme.programmeId] = evaluation
      evaluationErrors[programme.programmeId] = nil
    } catch {
      evaluationErrors[programme.programmeId] = Self.explain(error)
    }
  }

  /// Joins one program: the person's consent to it alone, GDPR Art. 9(2)(a).
  func joinProgramme(_ programme: BonusProgramme) async -> ProgrammeAnswer {
    let answer = await programmeAction(
      "POST", "/api/patient/app/programmes/consent",
      json: ["programmeId": programme.programmeId, "source": "klarbefund"],
      read: ProgrammeAnswer.join)
    if case let .consent(consent) = answer { programmes?.apply(consent) }
    return answer
  }

  /// Withdraws it, GDPR Art. 7(3). From then on the hub sends nothing.
  func withdrawProgramme(_ programme: BonusProgramme) async -> ProgrammeAnswer {
    var query = URLComponents()
    query.queryItems = [URLQueryItem(name: "programmeId", value: programme.programmeId)]
    let answer = await programmeAction(
      "DELETE", "/api/patient/app/programmes/consent?\(query.percentEncodedQuery ?? "")",
      json: nil, read: ProgrammeAnswer.withdraw)
    if case let .consent(consent) = answer { programmes?.apply(consent) }
    return answer
  }

  /// "Send my answer for <year>". Only under an open consent: the hub
  /// answers 403 otherwise, and the screen then shows what the hub holds.
  func sendProgrammeAnswer(_ programme: BonusProgramme, year: Int) async -> ProgrammeAnswer {
    let answer = await programmeAction(
      "POST", "/api/patient/app/programmes/transfer",
      json: ["programmeId": programme.programmeId, "year": String(year)],
      read: ProgrammeAnswer.transfer)
    if answer == .noOpenConsent {
      // Withdrawn on the portal while this screen still showed "joined".
      await loadProgrammes()
    }
    return answer
  }

  private func programmeAction(
    _ method: String, _ path: String, json: [String: String]?,
    read: (Int, Data) -> ProgrammeAnswer
  ) async -> ProgrammeAnswer {
    do {
      let (status, body) = try await programmeCall(method, path, json: json)
      return read(status, body)
    } catch {
      return .failed(status: (error as? HubError)?.status ?? 0, reason: Self.explain(error))
    }
  }

  /// One request to a program route, signed in again once on a 401 when the
  /// phone holds the password, as `loadRecord` does.
  private func programmeCall(
    _ method: String, _ path: String, json: [String: String]? = nil, attemptsLeft: Int = 1
  ) async throws -> (status: Int, body: Data) {
    guard let hub else { throw HubError(status: 401, body: Data()) }
    let token = try await freshToken()
    let (status, body) = try await transport.send(
      method: method, url: URL(string: "\(hub.ehds)\(path)")!,
      bearer: token, device: Self.deviceId(), json: json)
    if status == 401, let account, attemptsLeft > 0 {
      try await signIn(account)
      return try await programmeCall(method, path, json: json, attemptsLeft: attemptsLeft - 1)
    }
    if status == 401 {
      forget()
      state = .failed(String(localized: "This phone is no longer connected. Scan a new code to connect again."))
      throw HubError(status: status, body: body)
    }
    return (status, body)
  }

  /// A token valid for the next request, refreshing it when needed.
  private func freshToken() async throws -> String {
    if tokens == nil, let account {
      try await signIn(account)
    }
    guard let tokens, let hub else { throw HubError(status: 401, body: Data()) }
    if tokens.isFresh() { return tokens.accessToken }
    let refreshed: TokenSet? = await {
      guard let refresh = tokens.refreshToken,
        let (status, body) = try? await transport.post(
          URL(string: "\(hub.issuer)/protocol/openid-connect/token")!,
          form: ["grant_type": "refresh_token", "client_id": client, "refresh_token": refresh]),
        status == 200,
        let json = try? JSONSerialization.jsonObject(with: body) as? [String: Any]
      else { return nil }
      return TokenSet.from(json: json)
    }()
    guard let next = refreshed else {
      // The session ended. With the password on the phone, sign in again.
      if let account {
        try await signIn(account)
        if let again = self.tokens { return again.accessToken }
      }
      forget()
      throw HubError(status: 401, body: Data())
    }
    self.tokens = next
    persist()
    return next.accessToken
  }

  // MARK: - Disconnecting

  /// Tells the hub, revokes the refresh token at Keycloak, and forgets
  /// everything. Each step is best effort: being offline must not leave a
  /// phone that believes it is connected.
  func disconnect() async {
    if let hub, let tokens {
      let device = Self.deviceId()
      _ = try? await transport.send(
        method: "DELETE", url: URL(string: "\(hub.ehds)/api/patient/app-devices/\(device)")!,
        bearer: tokens.accessToken, device: device, json: nil)
      if let refresh = tokens.refreshToken {
        _ = try? await transport.post(
          URL(string: "\(hub.issuer)/protocol/openid-connect/revoke")!,
          form: ["client_id": client, "token": refresh, "token_type_hint": "refresh_token"])
      }
    }
    forget()
    state = .disconnected
  }

  private func forget() {
    tokens = nil
    hub = nil
    record = nil
    programmes = nil
    evaluations = [:]
    evaluationErrors = [:]
    Keychain.delete(Self.tokensTag)
  }

  // MARK: - Keeping it

  private static let tokensTag = "red.mabu.meinbefund.ehds.connection"
  private static let deviceTag = "red.mabu.meinbefund.ehds.device"
  private static let accountTag = "red.mabu.meinbefund.ehds.account"
  /// Not secrets: a date, and which reports were sent in which state.
  private static let sendsTag = "red.mabu.meinbefund.ehds.sendsReportsSince"
  private static let sentTag = "red.mabu.meinbefund.ehds.sentReports"
  private static let sendsWearablesTag = "red.mabu.meinbefund.ehds.sendsWearablesSince"
  private static let wearablesSentTag = "red.mabu.meinbefund.ehds.sentWearables"

  private struct Stored: Codable {
    let ehds: String
    let issuer: String
    let username: String
    let tokens: TokenSet
    /// Absent in a connection stored before ADR-054: the QR code's client.
    let client: String?
  }

  private func persist() {
    guard let hub, let tokens else { return }
    let stored = Stored(
      ehds: hub.ehds, issuer: hub.issuer,
      username: AccessTokenClaims.decode(tokens.accessToken)?.username ?? "", tokens: tokens,
      client: client)
    if let data = try? JSONEncoder().encode(stored) { Keychain.set(data, for: Self.tokensTag) }
  }

  private func restore() {
    sendsReportsSince = UserDefaults.standard.object(forKey: Self.sendsTag) as? Date
    sendsWearablesSince = UserDefaults.standard.object(forKey: Self.sendsWearablesTag) as? Date
    if let data = Keychain.get(Self.accountTag),
      let account = try? JSONDecoder().decode(EHDSAccount.self, from: data),
      Self.trusted.contains(account.hub)
    {
      self.account = account
    }
    guard let data = Keychain.get(Self.tokensTag),
      let stored = try? JSONDecoder().decode(Stored.self, from: data),
      let hub = Self.trusted.first(where: { $0.ehds == stored.ehds && $0.issuer == stored.issuer })
    else { return }
    if let refreshEnd = stored.tokens.refreshExpiresAt, refreshEnd < Date() {
      Keychain.delete(Self.tokensTag)
      // With the password kept, the session ending is not the connection
      // ending: the next request signs in again.
      guard let account, account.hub == hub else { return }
      self.hub = hub
      self.client = account.client
      state = .connected(hub: hub, username: account.username)
      return
    }
    self.hub = hub
    self.tokens = stored.tokens
    self.client = stored.client ?? "klarbefund-app"
    state = .connected(hub: hub, username: stored.username)
  }

  /// Generated once and kept, so the hub sees one phone, not one per connection.
  static func deviceId() -> String {
    if let data = Keychain.get(deviceTag) { return String(decoding: data, as: UTF8.self) }
    let id = UUID().uuidString.lowercased()
    Keychain.set(Data(id.utf8), for: deviceTag)
    return id
  }

  // MARK: - Words

  static func explain(_ error: Error) -> String {
    switch error {
    case ConnectLink.Problem.notAConnectLink:
      return String(localized: "This is not a Klarbefund connection code.")
    case let ConnectLink.Problem.untrustedHub(host):
      return String(localized: "Klarbefund does not connect to \(host). Only codes from the EHDS demo hub are accepted.")
    case ConnectLink.Problem.expired, DeviceGrant.Failure.expired:
      return String(localized: "The code expired. Show a new one on the patient screen and scan again.")
    case DeviceGrant.Failure.denied:
      return String(localized: "The connection was declined on the consent page.")
    case let ConnectLink.Problem.missing(field):
      return String(localized: "The code is incomplete (\(field) is missing).")
    case let ConnectLink.Problem.wrongClient(client):
      return String(localized: "The code is for another application (\(client)).")
    case let error as HubError:
      return error.localizedDescription
    case let error as SignInError:
      return error.localizedDescription
    case EHDSAccount.Problem.unencrypted:
      return String(localized: "Klarbefund sends a password only over an encrypted connection.")
    case EHDSAccount.Problem.incomplete:
      return String(localized: "The hub's answer was incomplete. Try again.")
    case let EHDSAccount.Problem.untrustedHub(host):
      return String(localized: "Klarbefund does not connect to \(host). Only the EHDS demo hub is accepted.")
    case let error as DCError where error.code == .featureUnsupported:
      return String(localized: "This device cannot prove to the hub that it runs Klarbefund, so it cannot create an account. Sign in with an existing account instead.")
    default:
      return error.localizedDescription
    }
  }
}

/// A refusal from the hub, with the reason it gave.
struct HubError: LocalizedError {
  let status: Int
  let body: Data
  var errorDescription: String? {
    let json = (try? JSONSerialization.jsonObject(with: body) as? [String: Any]) ?? [:]
    // Outside its hours the demo hub is stopped and every data route answers
    // 503 with a link to the static site (ADR-053). That is not a refusal and
    // nothing the person did wrong: say when to come back, in their language,
    // instead of quoting the hub's English sentence after "refused".
    if status == 503, json["staticSite"] != nil {
      return String(localized: "The EHDS demo hub is offline right now. It runs on weekdays, about 07:00 to 19:00 Berlin time. Try again then; everything else in Klarbefund works without it.")
    }
    let reason = json["reason"] as? String ?? json["error"] as? String ?? ""
    return String(localized: "The hub refused (\(status)): \(reason)")
  }
}

/// Keycloak refused the password grant.
struct SignInError: LocalizedError {
  let keycloak: String?
  var errorDescription: String? {
    if keycloak == "Invalid user credentials" {
      return String(localized: "The username or password is wrong.")
    }
    return String(localized: "Sign-in was refused: \(keycloak ?? "no reason given")")
  }
}

/// Everything the connection sends, so the demo can answer without a network.
protocol EHDSTransport: FormTransport {
  func send(
    method: String, url: URL, bearer: String, device: String?, json: [String: String]?
  ) async throws -> (status: Int, body: Data)
  /// A JSON request without a token: the two routes that create an account.
  func postJSON(_ url: URL, json: [String: String]) async throws -> (status: Int, body: Data)
  /// A request with a body of its own, a FHIR Bundle, and extra headers.
  func sendBody(
    method: String, url: URL, bearer: String, device: String, body: Data,
    headers: [String: String]
  ) async throws -> (status: Int, body: Data)
}

/// Apple's App Attest, behind a protocol so the simulator and the UI tests
/// can stand in for the Secure Enclave.
protocol AppAttestor: Sendable {
  var isSupported: Bool { get }
  /// A new key, attested over the hash: its id (base64) and Apple's attestation.
  func attest(clientDataHash: Data) async throws -> (keyId: String, attestation: Data)
}

/// The real one. A new key per account: a key may be attested once.
struct DeviceAppAttestor: AppAttestor {
  var isSupported: Bool { DCAppAttestService.shared.isSupported }

  func attest(clientDataHash: Data) async throws -> (keyId: String, attestation: Data) {
    let service = DCAppAttestService.shared
    guard service.isSupported else { throw DCError(.featureUnsupported) }
    let keyId = try await service.generateKey()
    let attestation = try await service.attestKey(keyId, clientDataHash: clientDataHash)
    return (keyId, attestation)
  }
}

struct URLSessionEHDSTransport: EHDSTransport {
  func post(_ url: URL, form: [String: String]) async throws -> (status: Int, body: Data) {
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
    var components = URLComponents()
    components.queryItems = form.map { URLQueryItem(name: $0.key, value: $0.value) }
    request.httpBody = Data((components.percentEncodedQuery ?? "").utf8)
    return try await run(request)
  }

  func postJSON(_ url: URL, json: [String: String]) async throws -> (status: Int, body: Data) {
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONSerialization.data(withJSONObject: json)
    return try await run(request)
  }

  func sendBody(
    method: String, url: URL, bearer: String, device: String, body: Data,
    headers: [String: String]
  ) async throws -> (status: Int, body: Data) {
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization")
    request.setValue(device, forHTTPHeaderField: "X-Klarbefund-Device")
    request.setValue("application/fhir+json", forHTTPHeaderField: "Content-Type")
    for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
    request.httpBody = body
    return try await run(request)
  }

  func send(
    method: String, url: URL, bearer: String, device: String?, json: [String: String]?
  ) async throws -> (status: Int, body: Data) {
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization")
    if let device { request.setValue(device, forHTTPHeaderField: "X-Klarbefund-Device") }
    if let json {
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONSerialization.data(withJSONObject: json)
    }
    return try await run(request)
  }

  private func run(_ request: URLRequest) async throws -> (status: Int, body: Data) {
    var request = request
    request.timeoutInterval = 20
    let (data, response) = try await Self.session.data(for: request)
    return ((response as? HTTPURLResponse)?.statusCode ?? 0, data)
  }

  /// No cache, no cookies on disk: the hub's answers (the person's record among them) are never
  /// kept in `Caches/Cache.db`, outside the sealed store and outside "Delete all my data".
  private static let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.urlCache = nil
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    return URLSession(configuration: config)
  }()
}

/// The few Keychain calls the connection needs, all `ThisDeviceOnly`.
enum Keychain {
  static func set(_ data: Data, for account: String) {
    delete(account)
    let add: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrAccount as String: account,
      kSecValueData as String: data,
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
    ]
    SecItemAdd(add as CFDictionary, nil)
  }

  static func get(_ account: String) -> Data? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrAccount as String: account,
      kSecReturnData as String: true,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess else { return nil }
    return item as? Data
  }

  static func delete(_ account: String) {
    SecItemDelete(
      [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: account]
        as CFDictionary)
  }
}

#if DEBUG
  /// App Attest for the simulator and the UI tests: no Secure Enclave, so a
  /// fixed key and an attestation only the demo transport accepts.
  struct DemoAttestor: AppAttestor {
    var isSupported: Bool { true }
    func attest(clientDataHash: Data) async throws -> (keyId: String, attestation: Data) {
      (Data(repeating: 1, count: 32).base64EncodedString(), Data("demo".utf8))
    }
  }

  /// The hub and Keycloak, played by the demo, so a UI test can connect
  /// without either. Approves at once, connects `patient1`, and answers with
  /// a small fictional record.
  struct DemoEHDSTransport: EHDSTransport {
    /// A token the phone only decodes for display; nothing verifies it here.
    static let token: String = {
      func encode(_ s: String) -> String {
        Data(s.utf8).base64EncodedString().replacingOccurrences(of: "=", with: "")
          .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
      }
      return encode(#"{"alg":"none"}"#) + "."
        + encode(#"{"preferred_username":"patient1","azp":"klarbefund-app"}"#) + ".demo"
    }()

    /// A link to paste in a UI test: the live hub's names, a demo device code.
    static var link: String {
      let expires = Int(Date().addingTimeInterval(120).timeIntervalSince1970)
      return "klarbefund://connect?ehds=https%3A%2F%2Fehds.mabu.red&issuer=https%3A%2F%2Fauth.ehds.mabu.red%2Frealms%2Fedcv&client=klarbefund-app&pairing=demo&device_code=demo&user_code=DEMO-CODE&interval=1&expires=\(expires)"
    }

    func post(_ url: URL, form: [String: String]) async throws -> (status: Int, body: Data) {
      if form["grant_type"] == "password", form["password"] != Self.demoPassword {
        return (401, Data(#"{"error":"invalid_grant","error_description":"Invalid user credentials"}"#.utf8))
      }
      let json = #"{"access_token":"\#(Self.token)","refresh_token":"demo","expires_in":300,"refresh_expires_in":1800}"#
      return (200, Data(json.utf8))
    }

    func sendBody(
      method: String, url: URL, bearer: String, device: String, body: Data,
      headers: [String: String]
    ) async throws -> (status: Int, body: Data) {
      (201, Data(#"{"stored":3,"skipped":[]}"#.utf8))
    }

    /// The fictional account the demo creates; never a real login.
    static let demoUsername = "kb-demo2345"
    static let demoPassword = "Demo2-Pass3-Word4-Only5"

    func postJSON(_ url: URL, json: [String: String]) async throws -> (status: Int, body: Data) {
      switch url.path {
      case "/api/app-accounts/challenge":
        return (200, Data(#"{"challenge":"1.demo.demo"}"#.utf8))
      case "/api/app-accounts":
        let answer = #"{"username":"\#(Self.demoUsername)","password":"\#(Self.demoPassword)","patientId":"KB-DEMO2345","ehds":"https://ehds.mabu.red","issuer":"https://auth.ehds.mabu.red/realms/edcv","client":"klarbefund-account"}"#
        return (201, Data(answer.utf8))
      default: return (404, Data("{}".utf8))
      }
    }

    func send(
      method: String, url: URL, bearer: String, device: String?, json: [String: String]?
    ) async throws -> (status: Int, body: Data) {
      switch (method, url.path) {
      case ("POST", "/api/patient/app-devices"): return (201, Data("{}".utf8))
      case ("DELETE", "/api/patient/app/account"): return (200, Data(#"{"deleted":"kb-demo2345"}"#.utf8))
      case ("GET", "/api/patient/app/programmes"), ("GET", "/api/patient/app/programmes/evaluation"),
        ("POST", "/api/patient/app/programmes/consent"),
        ("DELETE", "/api/patient/app/programmes/consent"),
        ("POST", "/api/patient/app/programmes/transfer"):
        return await DemoProgrammes.answer(method: method, url: url, json: json)
      case ("GET", "/api/patient/app/record"):
        let bundle = #"""
          {"resourceType":"Bundle","type":"searchset","meta":{"tag":[{"code":"fictional"}]},"entry":[
           {"resource":{"resourceType":"Observation","id":"d1","code":{"coding":[{"code":"2089-1"}],"text":"Cholesterol in LDL"},"effectiveDateTime":"2026-06-12","valueQuantity":{"value":128,"unit":"mg/dL"},"referenceRange":[{"high":{"value":116},"text":"< 116"}]}},
           {"resource":{"resourceType":"Observation","id":"d2","code":{"coding":[{"code":"4548-4"}],"text":"Hemoglobin A1c"},"effectiveDateTime":"2026-06-12","valueQuantity":{"value":5.6,"unit":"%"},"referenceRange":[{"low":{"value":4},"high":{"value":6}}]}}]}
          """#
        return (200, Data(bundle.utf8))
      default: return (200, Data("{}".utf8))
      }
    }
  }

  /// AlphaKasse DE's active year bonus for 2025, as the hub's mock fixture
  /// lists it (`ui/public/mock/patient_programmes.json`), with the result,
  /// the join, the withdrawal and the 403 after it played in memory. The
  /// demo's 2025 meets the rule, as patient1's seeded year does. Fictional
  /// throughout.
  @MainActor
  enum DemoProgrammes {
    static let programmeId = "urn:mvhd:programme:alphakasse:active-year-2025"

    static let programme = BonusProgramme(
      programmeId: programmeId, title: "Active year bonus 2025",
      description:
        "A bonus for members who stayed active through 2025 and went to their yearly check-up, claimed once the year is over. AlphaKasse receives the programme, the year and goal met yes or no. Steps, heart rate, diagnoses and visit details never leave the record.",
      publisherName: "AlphaKasse DE", publisherDid: "did:web:alphakasse.de:insurer",
      dataSpace: "insurance-wellbeing", ruleTitle: "Active year rule, version 2025.1",
      ruleDescription:
        "Goal met when, in the calendar year, the member was active for at least 150 minutes a week on average and went to one check-up.",
      ruleVersion: "2025.1")

    /// Empty at launch, so a test sees "Join this program" first.
    static var consents: [ProgrammeConsent] = []

    static func answer(method: String, url: URL, json: [String: String]?) -> (
      status: Int, body: Data
    ) {
      let now = ISO8601DateFormatter().string(from: Date())
      let open = consents.firstIndex { $0.isOpen }
      func encode<T: Encodable>(_ status: Int, _ value: T) -> (status: Int, body: Data) {
        (status, (try? JSONEncoder().encode(value)) ?? Data("{}".utf8))
      }
      switch (method, url.path) {
      case ("GET", "/api/patient/app/programmes/evaluation"):
        // 52 weeks at about 26 minutes a day and one check-up: goal met.
        let evaluation = #"{"programmeId":"\#(programmeId)","evaluation":{"year":2025,"status":"evaluated","goalMet":true,"activity":{"minutesPerWeek":181,"required":150,"weeksWithData":52,"met":true},"checkUp":{"count":1,"required":1,"met":true}}}"#
        return (200, Data(evaluation.utf8))
      case ("GET", _):
        return encode(200, ProgrammeOffer(programmes: [programme], consents: consents))
      case ("POST", "/api/patient/app/programmes/consent"):
        if let open { return encode(201, ["consent": consents[open]]) }
        let consent = ProgrammeConsent(
          consentId: UUID().uuidString, programmeId: programmeId, joinedAt: now, withdrawnAt: nil)
        consents.insert(consent, at: 0)
        return encode(201, ["consent": consent])
      case ("DELETE", _):
        guard let open else {
          return (404, Data(#"{"error":"There is no open consent to this program to withdraw"}"#.utf8))
        }
        let closed = ProgrammeConsent(
          consentId: consents[open].consentId, programmeId: programmeId,
          joinedAt: consents[open].joinedAt, withdrawnAt: now)
        consents[open] = closed
        return encode(200, ["consent": closed])
      default:
        guard open != nil else {
          return (403, Data(#"{"error":"No open consent to this program: join it first. After a withdrawal nothing is sent."}"#.utf8))
        }
        let year = json?["year"] ?? "2025"
        let transfer = #"{"transfer":{"transferId":"\#(UUID().uuidString)","programmeId":"\#(programmeId)","year":\#(year),"goalMet":true,"status":"evaluated","requestedAt":"\#(now)"}}"#
        return (202, Data(transfer.utf8))
      }
    }
  }
#endif
