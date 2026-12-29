/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // The shared query rules from their source, so a test needs no build of
    // the package first (packages/query-rules, ADR-100 decision 2).
    alias: {
      "@health-dataspace/query-rules": fileURLToPath(
        new URL("../../packages/query-rules/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    globals: true,
    include: ["__tests__/**/*.{test,spec}.ts"],
    exclude: ["node_modules", "dist"],
    coverage: {
      provider: "v8",
      // coverage.txt is the table of the workflow's summary (test.yml, #1578).
      reporter: ["text", ["text", { file: "coverage.txt" }], "json", "html"],
      include: ["src/**/*.ts", "../../packages/query-rules/src/**/*.ts"],
    },
  },
});
