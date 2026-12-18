/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import XCTest

/// The app lock (ADR-060) with `-MBAppLockTest`: on with the demo data, no
/// system prompt, Unlock opens. What is under the lock is hidden rather than
/// covered, and a klarbefund:// link that arrives under it waits for the
/// unlock instead of opening its sheet behind the cover.
final class AppLockUITests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
  }

  private func launchLocked() -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-MBDemoSeed", "-MBAppLockTest"]
    app.launch()
    AppDriver.require(app.buttons["appLock.unlock"], "the lock screen")
    return app
  }

  func testTheLockHidesTheApp() {
    let app = launchLocked()
    XCTAssertFalse(app.buttons["home-ehds"].exists, "the list is not reachable under the lock")
    app.buttons["appLock.unlock"].tap()
    AppDriver.require(app.buttons["home-ehds"], "the list after unlocking")
    XCTAssertFalse(app.buttons["appLock.unlock"].exists, "the lock screen is gone")
  }

  func testALinkWaitsForTheUnlock() {
    let app = launchLocked()
    let expires = Int(Date().addingTimeInterval(120).timeIntervalSince1970)
    let link =
      "klarbefund://connect?ehds=https%3A%2F%2Fehds.mabu.red&issuer=https%3A%2F%2Fauth.ehds.mabu.red%2Frealms%2Fedcv&client=klarbefund-app&pairing=demo&device_code=demo&user_code=DEMO-CODE&interval=1&expires=\(expires)"
    // As the camera app reading the QR code would open it.
    XCUIDevice.shared.system.open(URL(string: link)!)
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    if springboard.buttons["Open"].waitForExistence(timeout: 5) { springboard.buttons["Open"].tap() }

    AppDriver.require(app.buttons["appLock.unlock"], "still locked")
    XCTAssertFalse(
      app.navigationBars["Connect to EHDS"].waitForExistence(timeout: 3),
      "the link did nothing while locked")

    app.buttons["appLock.unlock"].tap()
    AppDriver.require(app.navigationBars["Connect to EHDS"], "the link, acted on after unlocking")
  }
}
