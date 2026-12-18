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

@Suite("What the app remembers about a sent report")
struct SentRecordTests {
  @Test func keepsADigestNeverTheValues() {
    let print = "1773273600.0|2093-3=212mg/dL"  // fictional
    let digest = SentRecord.digest(print)
    #expect(SentRecord.isDigest(digest))
    #expect(!digest.contains("2093-3") && !digest.contains("212"))
    #expect(digest == SentRecord.digest(print))
  }

  @Test func replacesAnOldPlainRecordInPlace() throws {
    let defaults = try #require(UserDefaults(suiteName: "sent-record-test-\(UUID())"))
    let old = "1773273600.0|2093-3=212mg/dL"  // fictional
    let done = SentRecord.digest("already a digest")
    defaults.set(["a": old, "b": done], forKey: "sent")
    let loaded = SentRecord.load("sent", defaults: defaults)
    #expect(loaded == ["a": SentRecord.digest(old), "b": done])
    let stored = defaults.dictionary(forKey: "sent") as? [String: String]
    #expect(stored == loaded, "nothing readable stays behind")
  }
}
