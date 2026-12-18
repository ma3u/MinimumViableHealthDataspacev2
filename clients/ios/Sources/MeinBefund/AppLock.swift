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
import LocalAuthentication
import Shared

/// Face ID, Touch ID or the passcode in front of the results (ADR-060,
/// TR-03161 O.Auth). `AppLockPolicy` says when a challenge is due; this
/// asks the system for it and keeps the `locked` state the cover reads.
///
/// `deviceOwnerAuthentication` falls back from biometrics to the passcode by
/// itself. A phone with no passcode at all has nothing to check against and
/// nothing the device lock would have protected either; the lock then opens,
/// which is the same posture as before the lock existed.
///
/// A `klarbefund://` link pairs a Mac or connects an EHDS account, so it is
/// held while the app is locked (`LockedLinks`) and handed on in `opened`
/// once the person has unlocked. The views act on `opened`, never on the URL
/// itself.
@MainActor
final class AppLock: ObservableObject {
  @Published private(set) var locked: Bool {
    didSet {
      if !locked, let url = links.unlocked() { opened = OpenedLink(url: url) }
    }
  }
  /// The latest link the app may act on: passed the lock, or arrived while open.
  @Published private(set) var opened: OpenedLink?
  private var links = LockedLinks()
  private var leftAt: Date?
  private var authenticating = false

  /// A link, with an identity of its own so the same URL twice is two events.
  struct OpenedLink: Equatable {
    let id = UUID()
    let url: URL
  }

  var policy: AppLockPolicy {
    AppLockPolicy(enabled: Self.enabledByDefaults, graceSeconds: 0)
  }

  init() {
    locked = AppLockPolicy(enabled: Self.enabledByDefaults).locksAtLaunch
  }

  /// The person's choice, on unless switched off. A demo launch (the UI
  /// tests and the screenshots, `-MBDemoSeed` or `-MBDevData`) shows
  /// fictional data only and runs where nobody can answer a passcode
  /// prompt, so it is never locked; the check is compiled out of a release
  /// build with the seed itself.
  private static var enabledByDefaults: Bool {
    #if DEBUG
      if testing { return true }
      if DemoSeed.isRequested { return false }
    #endif
    return UserDefaults.standard.object(forKey: AppLockPolicy.defaultsKey) as? Bool ?? true
  }

  #if DEBUG
    /// `-MBAppLockTest`: the UI tests' lock. On even with the demo data, no
    /// system prompt (a simulator has no passcode to ask for), and Unlock
    /// opens. Compiled out of a release build.
    private static var testing: Bool {
      ProcessInfo.processInfo.arguments.contains("-MBAppLockTest")
    }
  #endif

  /// Every `klarbefund://` link comes in here; it is acted on now, or after the unlock.
  func open(_ url: URL) {
    if let url = links.receive(url, locked: locked) { opened = OpenedLink(url: url) }
  }

  /// The app left the foreground: note when, lock if the policy is on, and
  /// drop a link that was still waiting for the unlock.
  func didEnterBackground() {
    leftAt = Date()
    if policy.enabled { locked = true }
    links.drop()
  }

  /// The app is in front again: challenge if one is due, open if the lock is off.
  func didBecomeActive() async {
    if !policy.enabled {
      locked = false
      return
    }
    guard locked, !authenticating else { return }
    #if DEBUG
      if Self.testing { return }  // waits for Unlock, as after a cancelled prompt
    #endif
    guard policy.challengeDue(leftAt: leftAt, now: Date()) else {
      locked = false
      return
    }
    await authenticate()
  }

  /// Ask the system. Also what the Unlock button on the cover calls after a
  /// cancelled or failed attempt.
  func authenticate() async {
    guard !authenticating else { return }
    #if DEBUG
      if Self.testing {
        locked = false
        return
      }
    #endif
    authenticating = true
    defer { authenticating = false }
    let context = LAContext()
    context.localizedCancelTitle = String(localized: "Not now")
    var unavailable: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &unavailable) else {
      // No passcode on the device: see the type comment.
      locked = false
      return
    }
    do {
      let ok = try await context.evaluatePolicy(
        .deviceOwnerAuthentication,
        localizedReason: String(localized: "Unlock your results"))
      locked = !ok
    } catch {
      locked = true
    }
  }
}
