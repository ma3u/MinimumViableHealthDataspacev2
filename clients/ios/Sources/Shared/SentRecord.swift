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
import Foundation

/// What the app remembers about a report it has sent (to the EHDS hub, to the person's Mac): a
/// SHA-256 of the report's values, never the values. The record lives in UserDefaults, outside the
/// sealed report store, so it must say nothing about the person: a digest only tells whether a report
/// changed since it was sent.
public enum SentRecord {
  public static func digest(_ fingerprint: String) -> String {
    SHA256.hash(data: Data(fingerprint.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  public static func isDigest(_ value: String) -> Bool {
    value.count == 64 && value.allSatisfy { $0.isHexDigit && !$0.isUppercase }
  }

  /// The record under `key`. A record an earlier version kept in plain text is replaced by digests
  /// here, in place, so nothing is sent again and nothing readable stays behind.
  public static func load(_ key: String, defaults: UserDefaults = .standard) -> [String: String] {
    let stored = (defaults.dictionary(forKey: key) as? [String: String]) ?? [:]
    guard stored.values.contains(where: { !isDigest($0) }) else { return stored }
    let digests = stored.mapValues { isDigest($0) ? $0 : digest($0) }
    defaults.set(digests, forKey: key)
    return digests
  }
}
