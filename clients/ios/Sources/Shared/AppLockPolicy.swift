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

/// When the app asks the person to prove it is them before showing the
/// results (BSI TR-03161 O.Auth, ADR-060). The rule is pure so it can be
/// tested without a device: the app target decides *how* to challenge
/// (Face ID, Touch ID or the passcode, through LocalAuthentication); this
/// decides *whether* a challenge is due.
///
/// The lock is on by default. A person who switches it off relies on the
/// device lock alone, which the settings screen says in as many words.
public struct AppLockPolicy: Sendable, Equatable {
  /// The person's choice; on unless switched off.
  public var enabled: Bool
  /// How long the app may stay in the background before it locks again.
  /// Zero means every return from the background asks again.
  public var graceSeconds: TimeInterval

  public static let defaultsKey = "appLock.enabled"

  public init(enabled: Bool = true, graceSeconds: TimeInterval = 0) {
    self.enabled = enabled
    self.graceSeconds = max(0, graceSeconds)
  }

  /// Whether the app must challenge before showing anything, given when it
  /// last left the foreground (`nil` at a cold start) and the time now.
  public func challengeDue(leftAt: Date?, now: Date = Date()) -> Bool {
    guard enabled else { return false }
    guard let leftAt else { return true }
    return now.timeIntervalSince(leftAt) >= graceSeconds
  }

  /// The state to start in: locked when the policy is on, open otherwise.
  public var locksAtLaunch: Bool { enabled }
}

/// What a `klarbefund://` link may do while the app is locked: nothing yet.
/// A link that arrives under the lock waits here, the latest one only, and is
/// acted on once the person has unlocked. It is dropped when the app leaves
/// the foreground still locked, so a link nobody followed up does not fire a
/// day later. The rule is pure so it can be tested without a device.
public struct LockedLinks: Sendable, Equatable {
  public private(set) var held: URL?

  public init() {}

  /// The link to act on now, or nil when it has to wait for the unlock.
  public mutating func receive(_ url: URL, locked: Bool) -> URL? {
    guard locked else { return url }
    held = url
    return nil
  }

  /// The link that waited, once the app is unlocked; nil when none did.
  public mutating func unlocked() -> URL? {
    defer { held = nil }
    return held
  }

  /// The app left the foreground: a waiting link goes.
  public mutating func drop() { held = nil }
}
