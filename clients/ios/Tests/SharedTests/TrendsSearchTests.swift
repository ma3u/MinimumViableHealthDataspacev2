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

@Suite("Trends: search and suggestions")
struct TrendsSearchTests {
  static func s(_ key: String, _ label: String, _ loinc: String) -> TrendSeries {
    TrendSeries(analyteKey: key, loinc: loinc, ucum: "mmol/L", label: label, points: [], range: nil)
  }
  let all = [
    s("cholesterol-total", "Cholesterin gesamt", "2093-3"),
    s("ldl", "LDL-Cholesterin", "2089-1"),
    s("hdl", "HDL-Cholesterin", "2085-9"),
    s("hba1c", "HbA1c", "4548-4"),
    s("haemoglobin", "Hämoglobin", "718-7"),
  ]
  let titles = ["cholesterol-total": "Total cholesterol", "ldl": "LDL cholesterol", "hdl": "HDL cholesterol",
                "hba1c": "HbA1c", "haemoglobin": "Haemoglobin"]
  func title(_ s: TrendSeries) -> String { titles[s.analyteKey] ?? s.analyteKey }

  @Test("an empty query keeps every series")
  func empty() { #expect(Trends.matching(all, query: "  ", title: title).count == all.count) }

  @Test("by name, by the printed label, by LOINC code")
  func fields() {
    #expect(Trends.matching(all, query: "ldl", title: title).map(\.analyteKey) == ["ldl"])
    #expect(Trends.matching(all, query: "cholesterin", title: title).count == 3)
    #expect(Trends.matching(all, query: "4548", title: title).map(\.analyteKey) == ["hba1c"])
  }

  @Test("case and accents do not matter; every word must match")
  func folding() {
    #expect(Trends.matching(all, query: "HÄMO", title: title).map(\.analyteKey) == ["haemoglobin"])
    #expect(Trends.matching(all, query: "hamoglobin", title: title).map(\.analyteKey) == ["haemoglobin"])
    #expect(Trends.matching(all, query: "hdl chol", title: title).map(\.analyteKey) == ["hdl"])
  }

  @Test("suggestions: names that start with the query first, at most the limit")
  func suggestions() {
    #expect(Trends.suggestions(all, query: "chol", title: title).first == "Total cholesterol")
    #expect(Trends.suggestions(all, query: "hdl", title: title) == ["HDL cholesterol"])
    #expect(Trends.suggestions(all, query: "", title: title, limit: 2) == ["Total cholesterol", "LDL cholesterol"])
    #expect(Trends.suggestions(all, query: "xyz", title: title).isEmpty)
  }
}
