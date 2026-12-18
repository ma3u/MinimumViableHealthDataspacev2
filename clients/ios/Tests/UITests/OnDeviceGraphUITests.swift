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

/// Health graph on this iPhone: Relate runs in the app, builds the graph from
/// the reports on the phone and answers Cypher queries there. Demo data only
/// (`-MBDemoSeed`), in the demo's own folder.
final class OnDeviceGraphUITests: XCTestCase {

  override func setUp() {
    continueAfterFailure = false
  }

  func testSwitchingOnBuildsTheGraphAndOffDeletesIt() {
    let app = AppDriver.launch(.graph)
    let enabled = AppDriver.require(app.switches["graph-enabled"], "the graph switch")
    if enabled.value as? String == "1" {  // left on by an earlier run: start clean
      enabled.switches.firstMatch.tap()
      XCTAssertFalse(app.staticTexts["graph-values"].waitForExistence(timeout: 2))
    }
    enabled.switches.firstMatch.tap()

    // Built on the phone: the demo's two reports, and their values.
    let reports = AppDriver.require(
      app.descendants(matching: .any).matching(identifier: "graph-reports").firstMatch,
      "the report count", timeout: 20)
    XCTAssertTrue(reports.label.contains("2"), reports.label)
    let values = app.descendants(matching: .any).matching(identifier: "graph-values").firstMatch
    XCTAssertTrue(values.exists)
    XCTAssertFalse(values.label.hasSuffix(" 0"), values.label)

    // A trend is a Cypher query answered on the phone.
    let analyte = AppDriver.scrollTo(
      app.descendants(matching: .any).matching(identifier: "graph-analyte").firstMatch, in: app)
    analyte.tap()
    AppDriver.require(
      app.descendants(matching: .any).matching(identifier: "graph-trend-row").firstMatch,
      "a trend row", timeout: 5)
    app.navigationBars.buttons.firstMatch.tap()

    for _ in 0..<6 where !enabled.isHittable { app.swipeDown() }
    enabled.switches.firstMatch.tap()
    XCTAssertFalse(
      app.descendants(matching: .any).matching(identifier: "graph-reports").firstMatch
        .waitForExistence(timeout: 2), "switching off removes the graph")
  }

  /// The graph in 3D: the Mac's page, built on the phone from its own graph, with the bundled
  /// library. The page's risk overview proves the data and the library both loaded.
  func testTheGraphOpensIn3D() {
    let app = AppDriver.launch(.graph)
    let enabled = AppDriver.require(app.switches["graph-enabled"], "the graph switch")
    if enabled.value as? String != "1" { enabled.switches.firstMatch.tap() }
    AppDriver.require(
      app.descendants(matching: .any).matching(identifier: "graph-reports").firstMatch,
      "the report count", timeout: 20)
    AppDriver.require(app.descendants(matching: .any).matching(identifier: "graph-3d").firstMatch, "the 3D link")
      .tap()
    let web = app.webViews.firstMatch
    XCTAssertTrue(web.waitForExistence(timeout: 10), "the 3D view")
    XCTAssertTrue(
      web.staticTexts["Your risk overview"].waitForExistence(timeout: 20)
        || web.staticTexts["YOUR RISK OVERVIEW"].exists,
      "the page built its risk overview")
    app.navigationBars.buttons.firstMatch.tap()
    for _ in 0..<6 where !enabled.isHittable { app.swipeDown() }
    enabled.switches.firstMatch.tap()  // leave the demo graph off for the next run
  }

  /// The development dataset has one lipid panel in two reports of the same
  /// day (fictional): each of those values is counted once, and the copies
  /// are shown as such instead of as more lab values.
  func testAValueInTwoReportsIsCountedOnce() {
    let app = XCUIApplication()
    app.launchArguments = ["-MBDevData", "-MBShot", "graph"]
    app.launch()
    let enabled = AppDriver.require(app.switches["graph-enabled"], "the graph switch")
    if enabled.value as? String != "1" { enabled.switches.firstMatch.tap() }

    // Built first (the report count), then scrolled to: the row sits below the 3D link, and a
    // form creates a row only when it comes near the screen.
    AppDriver.require(
      app.descendants(matching: .any).matching(identifier: "graph-reports").firstMatch,
      "the report count", timeout: 30)
    let copies = AppDriver.scrollTo(
      app.descendants(matching: .any).matching(identifier: "graph-copies").firstMatch, in: app)
    XCTAssertFalse(copies.label.hasSuffix(" 0"), copies.label)

    for _ in 0..<6 where !enabled.isHittable { app.swipeDown() }
    enabled.switches.firstMatch.tap()  // leave the demo graph off for the next run
  }
}
