// swift-tools-version: 6.0
/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import PackageDescription

// Evaluation harness only, see ../README.md. Not shipped, not a product target.
let package = Package(
  name: "fm-extract",
  platforms: [.macOS("26.0")],
  targets: [
    .executableTarget(name: "fm-extract", path: "Sources/fm-extract")
  ]
)
