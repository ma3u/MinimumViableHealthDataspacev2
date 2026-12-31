/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { DocsLastUpdated } from "@/components/docs/DocsLastUpdated";
import { useT } from "@/lib/i18n/translate";

// What each release brought, one line each, newest first (ADR-143). The
// release pull request adds its line here in all five languages (ADR-075);
// the full list of changes is the GitHub Release the version links to.

const REPO = "https://github.com/ma3u/MinimumViableHealthDataspacev2";
const LINK = "text-(--accent) underline hover:opacity-80";

export default function ReleaseNotesPage() {
  const t = useT("docsDeveloper");

  const releases: [string, string, string][] = [
    [
      "v2.3.0",
      "2026-12-31",
      t(
        "openEHR as an optional source, with a discharge report the hub writes itself; SPE workspaces that receive only what the data permit allows; HealthDCAT-AP release 9 and the EU quality score",
      ),
    ],
    [
      "v2.2.0",
      "2026-11-13",
      t(
        "EDC 1.0 (RC6) on Azure, in CI and on the local stack; a second data space with Klarbefund bonus programmes; an interactive roadmap and site search",
      ),
    ],
    [
      "v2.1.0",
      "2026-11-04",
      t(
        "Confidential SPE workspaces that start on demand, EUDI Wallet sign-in, the interface and documentation in five languages, Klarbefund connects to the hub",
      ),
    ],
    [
      "v2.0.0",
      "2026-09-29",
      t(
        "Klarbefund iPhone app, an overview per persona, the access body's tasks, compliance suites that can fail",
      ),
    ],
    [
      "v1.5.0",
      "2026-04-18",
      t(
        "GraphRAG for natural-language queries (GDS, FastRP, reranking), releases published automatically",
      ),
    ],
    [
      "v1.2.0",
      "2026-04-12",
      t(
        "Azure Container Apps deployment, SIMPL-Open gap analysis, nightly demo reset, 14 ADRs, quality gates documentation",
      ),
    ],
    [
      "v1.1.0",
      "2026-04-11",
      t(
        "WCAG 2.2 AA zero violations, ODRL policy enforcement, OWASP/BSI security pentest, 778 Playwright assertions",
      ),
    ],
    [
      "v1.0.0",
      "2026-03-30",
      t(
        "Initial release: 5-layer Neo4j knowledge graph, 127 synthetic patients, DSP 2025-1 + DCP v1.0, 7 personas, GitHub Pages demo",
      ),
    ],
  ];

  return (
    <div className="max-w-5xl mx-auto px-6 py-12">
      <Link
        href="/docs/developer"
        className="inline-flex items-center gap-1 text-sm text-(--text-secondary) hover:text-(--text-primary) mb-6"
      >
        <ArrowLeft size={14} /> {t("Back to Developer Guide")}
      </Link>
      <h1 className="text-3xl font-bold mb-2">{t("Release Notes")}</h1>
      <DocsLastUpdated page="/docs/developer/releases" />
      <p className="text-(--text-secondary) text-lg mb-10">
        {t(
          "What each release of the hub brought, newest first. Each version links to its full list of changes on GitHub.",
        )}
      </p>
      <ul className="text-sm text-(--text-secondary) space-y-2">
        {releases.map(([version, date, highlights]) => (
          <li key={version}>
            <a
              href={`${REPO}/releases/tag/${version}`}
              target="_blank"
              rel="noopener noreferrer"
              className={LINK}
            >
              {version}
            </a>{" "}
            ({date}): {highlights}
          </li>
        ))}
      </ul>
    </div>
  );
}
