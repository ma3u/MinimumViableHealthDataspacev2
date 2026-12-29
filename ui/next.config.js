/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/** @type {import('next').NextConfig} */
const { execSync } = require("child_process");
const pkg = require("./package.json");

const isStaticExport =
  process.env.NEXT_PUBLIC_STATIC_EXPORT === "true" ||
  (!!process.env.GITHUB_ACTIONS &&
    process.env.NEXT_PUBLIC_STATIC_EXPORT !== "false");
const isDocker = !!process.env.DOCKER_BUILD;

function safeExec(cmd) {
  try {
    return execSync(cmd, { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "";
  }
}
const buildSha =
  process.env.BUILD_SHA || safeExec("git rev-parse --short HEAD");
const buildTime = process.env.BUILD_TIME || new Date().toISOString();
const buildChannel = process.env.BUILD_CHANNEL || "local";

// The public static site, where the nightly test reports are published.
const PAGES_URL = "https://ma3u.github.io/MinimumViableHealthDataspacev2";

const nextConfig = {
  env: {
    NEXT_PUBLIC_APP_VERSION: pkg.version,
    NEXT_PUBLIC_BUILD_SHA: buildSha,
    NEXT_PUBLIC_BUILD_TIME: buildTime,
    NEXT_PUBLIC_BUILD_CHANNEL: buildChannel,
    NEXT_PUBLIC_REPO_URL:
      process.env.NEXT_PUBLIC_REPO_URL ||
      "https://github.com/ma3u/MinimumViableHealthDataspacev2",
  },
  // Suppress X-Powered-By header (OWASP A05 — security misconfiguration)
  poweredByHeader: false,
  // Static export for GitHub Pages, standalone for Docker, default for dev
  ...(isStaticExport
    ? { output: "export" }
    : isDocker
      ? { output: "standalone" }
      : {}),
  ...(isStaticExport && {
    basePath: "/MinimumViableHealthDataspacev2",
  }),
  // A self-contained deck under public/presentations/<name>/ is reached by
  // its folder URL on GitHub Pages, which serves directory indexes, but the
  // Next.js server does not, so the folder URL 404s on the live platform. A
  // rewrite does not help: a rewritten path is not matched against the public
  // folder (measured 2026-09-22, still 404 after deploy), so this is a
  // redirect, which the browser follows to the file itself. Skipped for the
  // static export, where it is neither supported nor needed.
  ...(!isStaticExport && {
    async redirects() {
      return [
        {
          source: "/presentations/:deck",
          destination: "/presentations/:deck/index.html",
          permanent: false,
        },
        {
          source: "/poc/:name",
          destination: "/poc/:name/index.html",
          permanent: false,
        },
        // The operational guideline moved from the security reports to the
        // Operations section on 2026-10-16; links to the old route still land.
        {
          source: "/docs/security/operational-guideline",
          destination: "/docs/operations/operational-guideline",
          permanent: true,
        },
        // The test reports are the nightly's, published on GitHub Pages
        // (#951, ADR-079). This server has no copy: public/e2e-report/ is
        // gone and public/test-reports/ never had its index.html. A copy it
        // served rendered blank anyway, since the report's inline scripts
        // carry no CSP nonce and middleware.ts's policy blocks them.
        ...["/e2e-report", "/ci-e2e-report", "/test-reports"].flatMap(
          (path) => [
            {
              source: path,
              destination: `${PAGES_URL}${path}/`,
              permanent: false,
            },
            {
              source: `${path}/:file*`,
              destination: `${PAGES_URL}${path}/:file*`,
              permanent: false,
            },
          ],
        ),
      ];
    },
  }),
  // Security headers (BSI C5:2020 OPS-23 system hardening / OWASP A05), see
  // https://www.bsi.bund.de/SharedDocs/Downloads/EN/BSI/CloudComputing/ComplianceControlsCatalogue/2020/C5_2020.pdf#page=73
  // Skipped for static export
  // because GitHub Pages serves pre-built HTML without a Next.js server.
  //
  // Content-Security-Policy is *not* set here — it's emitted by middleware.ts
  // with a per-request nonce so script-src / style-src can drop 'unsafe-inline'.
  ...(!isStaticExport && {
    async headers() {
      return [
        {
          source: "/(.*)",
          headers: [
            { key: "X-Frame-Options", value: "DENY" },
            { key: "X-Content-Type-Options", value: "nosniff" },
            {
              key: "Referrer-Policy",
              value: "strict-origin-when-cross-origin",
            },
            {
              key: "Permissions-Policy",
              value:
                "camera=(), microphone=(), geolocation=(), interest-cohort=()",
            },
            // HSTS — plugin 10035. 2-year max-age, preload-eligible.
            {
              key: "Strict-Transport-Security",
              value: "max-age=63072000; includeSubDomains; preload",
            },
            // Cross-Origin isolation — plugin 90004.
            // same-origin is the strictest value that still lets our own
            // static assets (Swagger UI, Mermaid) load.
            {
              key: "Cross-Origin-Resource-Policy",
              value: "same-origin",
            },
            {
              key: "Cross-Origin-Opener-Policy",
              value: "same-origin",
            },
            // credentialless is laxer than require-corp — it allows
            // cross-origin <img>/<script> without CORP headers, which
            // we need for Neo4j Browser + Keycloak iframes in dev.
            {
              key: "Cross-Origin-Embedder-Policy",
              value: "credentialless",
            },
          ],
        },
      ];
    },
  }),
  images: {
    unoptimized: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  // Read by `next dev --turbopack` only.
  turbopack: {
    rules: {
      "**/@scalar/api-reference-react/dist/style.css": {
        loaders: ["./scripts/tighten-view-transitions-loader.cjs"],
        as: "*.css",
      },
    },
  },
};

module.exports = nextConfig;
