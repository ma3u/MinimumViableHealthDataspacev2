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

// The iPhone client (#186). Today it holds the generated analyte table shared
// with services/epa-ingest, and a parity check that the generated Swift agrees
// with the TypeScript it came from. App targets land here as they are written.
let package = Package(
  name: "MVHDClient",
  platforms: [.macOS("26.0"), .iOS("26.0")],
  products: [
    .library(name: "Shared", targets: ["Shared"])
  ],
  targets: [
    .target(name: "Shared", path: "Sources/Shared"),
    .executableTarget(name: "AnalyteParity", dependencies: ["Shared"], path: "Tools/AnalyteParity"),
    .executableTarget(name: "ScanReplay", dependencies: ["Shared"], path: "Tools/ScanReplay"),
    .executableTarget(name: "LabFile", dependencies: ["Shared"], path: "Tools/LabFile"),
    .executableTarget(name: "SampleSheet", path: "Tools/SampleSheet"),
    .testTarget(name: "SharedTests", dependencies: ["Shared"], path: "Tests/SharedTests"),
    .executableTarget(name: "IconGen", path: "Tools/IconGen"),
  ]
)
