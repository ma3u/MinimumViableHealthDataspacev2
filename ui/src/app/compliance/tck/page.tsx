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

import { fetchApi } from "@/lib/api";
import { useEffect, useState } from "react";
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  MinusCircle,
  RefreshCw,
  ExternalLink,
} from "lucide-react";
import Link from "next/link";
import PageIntro from "@/components/PageIntro";
import { T, useT } from "@/lib/i18n/translate";

/* ── Types ─────────────────────────────────────────────────────── */

interface TestResult {
  id: string;
  category: string;
  suite: "DSP" | "DCP" | "EHDS";
  name: string;
  status: "pass" | "fail" | "skip";
  detail: string;
}

interface SuiteResult {
  results: TestResult[];
  passed: number;
  total: number;
  skipped?: number;
}

interface TckData {
  timestamp: string;
  summary: { total: number; passed: number; failed: number; skipped: number };
  suites: Record<"DSP" | "DCP" | "EHDS", SuiteResult>;
}

/* ── Badge helpers ─────────────────────────────────────────────── */

function StatusIcon({ status }: { status: string }) {
  if (status === "pass")
    return (
      <CheckCircle2 size={16} className="text-(--success-text) shrink-0" />
    );
  if (status === "fail")
    return <XCircle size={16} className="text-(--danger-text) shrink-0" />;
  // skip: distinctly *neutral* (blue), not warning-yellow — so users don't
  // confuse "intentionally skipped on this deployment" with "test failed".
  return (
    <MinusCircle
      size={16}
      className="text-blue-600 dark:text-blue-400 shrink-0"
    />
  );
}

function ScoreBadge({
  passed,
  total,
  skipped = 0,
}: {
  passed: number;
  total: number;
  skipped?: number;
}) {
  const t = useT("explore");
  // When all tests are skipped, render a neutral "Skipped" badge instead of
  // a red "0/N (0%)" that visually screams failure even though nothing
  // actually failed.
  if (skipped > 0 && skipped === total) {
    return (
      <span className="text-xs font-mono px-2 py-0.5 rounded-sm border bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300 border-blue-300 dark:border-blue-700">
        {t("{n} skipped", { n: skipped })}
      </span>
    );
  }
  const pct = total > 0 ? Math.round((passed / total) * 100) : 0;
  const color =
    pct === 100
      ? "bg-(--badge-active-bg) text-(--badge-active-text) border-(--badge-active-border)"
      : pct >= 80
        ? "bg-(--role-hdab-bg) text-(--role-hdab-text) border-(--role-hdab-border)"
        : "bg-(--badge-inactive-bg) text-(--badge-inactive-text) border-(--badge-inactive-border)";
  return (
    <span
      className={`text-xs font-mono px-2 py-0.5 rounded-sm border ${color}`}
    >
      {passed}/{total} ({pct}%)
    </span>
  );
}

/* ── Suite card ────────────────────────────────────────────────── */

const suiteLabels: Record<string, { title: string; description: string }> = {
  DSP: {
    title: "DSP 2025-1 Protocol",
    description:
      "Dataspace Protocol: catalog, negotiation, transfer process, schema compliance",
  },
  DCP: {
    title: "DCP v1.0 Identity",
    description:
      "Decentralized Claims Protocol: DIDs, key pairs, verifiable credentials, issuer service",
  },
  EHDS: {
    title: "EHDS Health Domain",
    description:
      "European Health Data Space: HealthDCAT-AP, EEHRxF, OMOP CDM, Article 53 enforcement",
  },
};

function SuiteCard({
  suiteKey,
  data,
}: {
  suiteKey: "DSP" | "DCP" | "EHDS";
  data: SuiteResult;
}) {
  const t = useT("explore");
  const [expanded, setExpanded] = useState(true);
  const meta = suiteLabels[suiteKey];
  const skipped = data.results.filter((r) => r.status === "skip").length;

  // Group by category
  const categories = data.results.reduce(
    (acc, r) => {
      (acc[r.category] ??= []).push(r);
      return acc;
    },
    {} as Record<string, TestResult[]>,
  );

  return (
    <div className="bg-(--surface-2) rounded-lg border border-(--border) overflow-hidden">
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center justify-between px-5 py-4 hover:bg-(--surface-2)/40 transition-colors"
      >
        <div className="flex items-center gap-3">
          <ShieldCheck
            size={18}
            className="text-blue-800 dark:text-blue-300 shrink-0"
          />
          <div className="text-left">
            <span className="font-semibold text-(--text-primary)">
              {t(meta.title)}
            </span>
            <span className="block text-xs text-(--text-secondary)">
              {t(meta.description)}
            </span>
          </div>
        </div>
        <ScoreBadge passed={data.passed} total={data.total} skipped={skipped} />
      </button>

      {expanded && (
        <div className="border-t border-(--border) divide-y divide-(--border)">
          {Object.entries(categories).map(([cat, tests]) => (
            <div key={cat} className="px-5 py-3">
              <h4 className="text-xs font-semibold text-(--text-secondary) uppercase tracking-wider mb-2">
                {cat}
              </h4>
              <ul className="space-y-1.5">
                {tests.map((test) => (
                  <li key={test.id} className="flex items-start gap-2 text-sm">
                    <StatusIcon status={test.status} />
                    <div>
                      <span className="text-(--text-primary)">
                        <span className="font-mono text-xs text-(--text-secondary) mr-1.5">
                          {test.id}
                        </span>
                        {test.name}
                      </span>
                      <span className="block text-xs text-(--text-secondary) mt-0.5">
                        {test.detail}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Page ──────────────────────────────────────────────────────── */

export default function ComplianceTckPage() {
  const t = useT("explore");
  const [data, setData] = useState<TckData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    fetchApi("/api/compliance/tck")
      .then((r) => r.json())
      .then((d: TckData) => setData(d))
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="min-h-screen bg-(--bg)">
      <div className="max-w-4xl mx-auto px-6 py-10">
        {/* Header */}
        <div className="flex items-center justify-between mb-1">
          <PageIntro
            title={t("Protocol Compliance Dashboard")}
            icon={ShieldCheck}
            description={t(
              "Run the DSP 2025-1 and DCP v1.0 Technology Compatibility Kit against your connectors. This dashboard validates that your EDC-V deployment correctly implements the Dataspace Protocol and Decentralized Claims Protocol.",
            )}
            prevStep={{ href: "/compliance", label: t("EHDS Compliance") }}
            nextStep={{
              href: "/credentials",
              label: t("Verifiable Credentials"),
            }}
            infoText={t(
              "The TCK executes protocol-level tests covering catalog, negotiation, transfer, and identity resolution. Results indicate whether your connectors are interoperable with other EHDS participants.",
            )}
            docLink={{
              href: "https://eclipse-dataspace-protocol-base.github.io/DataspaceProtocol/2025-1/",
              label: t("Dataspace Protocol Spec"),
              external: true,
            }}
          />
          <button
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-sm bg-(--surface-2) border border-(--border) text-(--text-primary) hover:bg-(--surface-2) disabled:opacity-50 transition-colors"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            {loading ? t("Running…") : t("Re-run")}
          </button>
        </div>
        <div className="flex items-center gap-3 mb-8 text-xs text-(--text-secondary)">
          <Link
            href="/compliance"
            className="flex items-center gap-1 hover:text-(--text-primary) transition-colors"
          >
            <ExternalLink size={12} />
            {t("EHDS Approval Checker")}
          </Link>
          {data && (
            <span>
              {t("Last run: {when}", {
                when: new Date(data.timestamp).toLocaleString(),
              })}
            </span>
          )}
        </div>

        {/* Error state */}
        {error && (
          <div className="bg-(--badge-inactive-bg) border border-(--badge-inactive-border) rounded-lg p-4 mb-6 text-(--danger-text) text-sm">
            {error}
          </div>
        )}

        {/* Loading skeleton — cold start only */}
        {loading && !data && (
          <>
            <div className="flex items-center gap-3 mb-6 text-sm text-(--text-secondary)">
              <RefreshCw size={16} className="animate-spin" />
              <span>
                {t(
                  "Running 20 protocol probes against the live deployment; this takes up to a minute on first load…",
                )}
              </span>
            </div>
            <div className="space-y-4">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-32 bg-(--surface-2) rounded-lg animate-pulse border border-(--border)"
                />
              ))}
            </div>
          </>
        )}

        {/* Re-run overlay — keeps stale data visible but signals refresh */}
        {loading && data && (
          <div className="flex items-center gap-2 mb-4 px-3 py-2 rounded-lg bg-(--surface-2) border border-(--border) text-xs text-(--text-secondary)">
            <RefreshCw
              size={14}
              className="animate-spin text-(--text-primary)"
            />
            <span>
              {t(
                "Re-running probes; current results may be stale until this completes (typically 30-60 s).",
              )}
            </span>
          </div>
        )}

        {/* Summary bar */}
        {data && (
          <>
            <div className="grid grid-cols-4 gap-4 mb-8">
              {[
                {
                  label: t("Total"),
                  value: data.summary.total,
                  color: "text-(--text-primary)",
                },
                {
                  label: t("Passed"),
                  value: data.summary.passed,
                  color: "text-(--success-text)",
                },
                {
                  label: t("Failed"),
                  value: data.summary.failed,
                  color: "text-(--danger-text)",
                },
                {
                  label: t("Skipped"),
                  value: data.summary.skipped,
                  color: "text-(--warning-text)",
                },
              ].map((s) => (
                <div
                  key={s.label}
                  className="bg-(--surface-2) border border-(--border) rounded-lg px-4 py-3 text-center"
                >
                  <div className={`text-2xl font-bold ${s.color}`}>
                    {s.value}
                  </div>
                  <div className="text-xs text-(--text-secondary) mt-0.5">
                    {s.label}
                  </div>
                </div>
              ))}
            </div>

            {/* Skip explainer — appears when DSP/DCP suites can't reach the
                EDC services (typical for Azure deployments where multi-port
                ACA ingress isn't configured; the local Docker stack has them
                all green). */}
            {data.summary.skipped > 0 && (
              <div className="mb-6 px-4 py-3 rounded-lg border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-900/20 text-sm text-(--text-primary)">
                <p className="font-medium mb-1">
                  {data.summary.skipped === 1
                    ? t(
                        "1 test skipped: EDC services not provisioned in this environment",
                      )
                    : t(
                        "{n} tests skipped: EDC services not provisioned in this environment",
                        { n: data.summary.skipped },
                      )}
                </p>
                <p className="text-xs text-(--text-secondary) leading-relaxed">
                  <T
                    area="explore"
                    tags={{
                      code: (
                        <code className="font-mono text-[11px] bg-(--surface-2) px-1 py-0.5 rounded-sm" />
                      ),
                    }}
                  >
                    {
                      "The Azure Container Apps deployment doesn't currently host the EDC controlplane / IdentityHub / IssuerService (single-port ingress vs EDC's 4-port architecture, see ADR-012 follow-up). For full DSP/DCP validation, run the local Docker stack: <code>docker compose -f docker-compose.yml -f docker-compose.jad.yml up -d</code>."
                    }
                  </T>{" "}
                  <a
                    href="https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/25"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-700 dark:text-blue-300 underline hover:no-underline"
                  >
                    {t("Tracking issue #25 ↗")}
                  </a>
                </p>
              </div>
            )}

            {/* Suite cards */}
            <div className="space-y-4">
              {(["DSP", "DCP", "EHDS"] as const).map((key) => (
                <SuiteCard key={key} suiteKey={key} data={data.suites[key]} />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
