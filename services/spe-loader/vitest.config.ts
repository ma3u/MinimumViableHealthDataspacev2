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
    include: ["__tests__/**/*.test.ts"],
    exclude: ["node_modules", "dist"],
  },
});
