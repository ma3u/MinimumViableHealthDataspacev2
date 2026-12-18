/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// The rules a secondary-use query meets, in one place for the coordinator
// (services/neo4j-proxy) and each workspace's gateway (services/spe-loader,
// ADR-100 decision 2), so the two cannot drift apart. Both build from this
// source; neither keeps a copy. README.md says how.
export * from "./cypher-guard.js";
export * from "./k-anonymity.js";
export * from "./opt-out.js";
export * from "./answer-shape.js";
export * from "./patient-identity.js";
