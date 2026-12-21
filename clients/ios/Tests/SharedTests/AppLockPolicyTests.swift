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
import Testing

@testable import Shared

@Suite("App lock policy (ADR-060)")
struct AppLockPolicyTests {
  @Test("on by default, locked at launch, challenges at a cold start")
  func defaults() {
    let p = AppLockPolicy()
    #expect(p.enabled)
    #expect(p.locksAtLaunch)
    #expect(p.challengeDue(leftAt: nil, now: Date()))
  }

  @Test("switched off: never locks, never challenges")
  func off() {
    let p = AppLockPolicy(enabled: false)
    #expect(!p.locksAtLaunch)
    #expect(!p.challengeDue(leftAt: nil))
    #expect(!p.challengeDue(leftAt: Date(timeIntervalSinceNow: -3600)))
  }

  @Test("no grace: every return from the background challenges")
  func noGrace() {
    let p = AppLockPolicy(enabled: true, graceSeconds: 0)
    let now = Date()
    #expect(p.challengeDue(leftAt: now, now: now))
    #expect(p.challengeDue(leftAt: now.addingTimeInterval(-1), now: now))
  }

  @Test("with a grace period, a quick switch back does not challenge, a long one does")
  func grace() {
    let p = AppLockPolicy(enabled: true, graceSeconds: 60)
    let now = Date()
    #expect(!p.challengeDue(leftAt: now.addingTimeInterval(-10), now: now))
    #expect(p.challengeDue(leftAt: now.addingTimeInterval(-60), now: now))
    #expect(p.challengeDue(leftAt: now.addingTimeInterval(-600), now: now))
  }

  @Test("a negative grace is treated as zero")
  func negativeGrace() {
    #expect(AppLockPolicy(graceSeconds: -5).graceSeconds == 0)
  }
}

@Suite("Links under the app lock")
struct LockedLinksTests {
  let pair = URL(string: "klarbefund://relate?host=192.168.1.20")!
  let connect = URL(string: "klarbefund://connect?ehds=https%3A%2F%2Fehds.mabu.red")!

  @Test("open: a link is acted on at once")
  func open() {
    var links = LockedLinks()
    #expect(links.receive(pair, locked: false) == pair)
    #expect(links.unlocked() == nil)
  }

  @Test("locked: a link waits for the unlock, and is acted on once")
  func waits() {
    var links = LockedLinks()
    #expect(links.receive(pair, locked: true) == nil)
    #expect(links.held == pair)
    #expect(links.unlocked() == pair)
    #expect(links.unlocked() == nil)
  }

  @Test("locked: only the latest link waits")
  func latest() {
    var links = LockedLinks()
    _ = links.receive(pair, locked: true)
    _ = links.receive(connect, locked: true)
    #expect(links.unlocked() == connect)
  }

  @Test("leaving the app still locked drops the waiting link")
  func dropped() {
    var links = LockedLinks()
    _ = links.receive(pair, locked: true)
    links.drop()
    #expect(links.unlocked() == nil)
  }
}
