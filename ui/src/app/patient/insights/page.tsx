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
import { Lightbulb, Shield, TrendingUp, Activity } from "lucide-react";
import PageIntro from "@/components/PageIntro";
import { useT } from "@/lib/i18n/translate";
import { useOwnRecord } from "@/lib/patient/use-own-record";

interface Finding {
  insightId: string;
  studyId: string;
  finding: string;
  relevantConditions: string[];
  recommendation: string;
  evidenceLevel: string;
}

interface Recommendation {
  category: string;
  action: string;
  priority: "high" | "medium" | "low";
  basedOn: string;
  ehdsArticle: string;
}

interface DonatedStudy {
  studyId: string;
  studyName: string;
  grantedAt: string;
  status: string;
}

interface Insights {
  activeDonations: number;
  activeStudies: number;
  donatedStudies: DonatedStudy[];
  findings: Finding[];
  recommendations: Recommendation[];
  privacyNote: string;
}

const PRIORITY_COLORS = {
  high: "border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-900/10",
  medium:
    "border-yellow-300 dark:border-yellow-700 bg-yellow-50 dark:bg-yellow-900/10",
  low: "border-(--border) bg-(--surface-2)/50",
};

const EVIDENCE_BADGE: Record<string, string> = {
  high: "bg-(--badge-active-bg) text-(--badge-active-text)",
  moderate:
    "bg-yellow-50 dark:bg-yellow-900/40 text-yellow-800 dark:text-yellow-300",
  low: "bg-(--surface-2) text-(--text-secondary)",
};

/**
 * The record an operator (EDC_ADMIN) sees here: P1, the demo cohort's first
 * patient, which every seed carries. A patient sees their own: the route
 * refuses any other record with a 403 (#475).
 */
const DEMO_PATIENT_ID = "P1";

/** Why the insights did not load: refused (401, 403) or failed (anything else). */
type LoadError =
  | { kind: "refused" }
  | { kind: "failed"; status: number | null };

export default function ResearchInsightsPage() {
  const t = useT("patient");
  const tn = useT("nav");
  const evidenceLabel = (level: string) =>
    level === "high"
      ? t("high evidence")
      : level === "moderate"
        ? t("moderate evidence")
        : level === "low"
          ? t("low evidence")
          : `${level} evidence`;
  const priorityLabel = (p: Recommendation["priority"]) =>
    p === "high"
      ? t("high priority")
      : p === "medium"
        ? t("medium priority")
        : t("low priority");
  const [insights, setInsights] = useState<Insights | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<LoadError | null>(null);
  const subject = useOwnRecord();
  const patientId =
    subject.kind === "own"
      ? subject.patientId
      : subject.kind === "operator"
        ? DEMO_PATIENT_ID
        : null;

  useEffect(() => {
    if (subject.kind === "pending") return;
    let cancelled = false;
    setLoading(true);
    // A refusal (a patient asking for another record answers 403) or an error
    // is no insights, and the page says which; it is not an object without
    // findings that the page would crash on.
    fetchApi(
      patientId
        ? `/api/patient/insights?patientId=${encodeURIComponent(patientId)}`
        : "/api/patient/insights",
    )
      .then(async (r) => {
        if (cancelled) return;
        if (!r.ok) {
          setInsights(null);
          setLoadError(
            r.status === 401 || r.status === 403
              ? { kind: "refused" }
              : { kind: "failed", status: r.status },
          );
          return;
        }
        const d = await r.json();
        if (cancelled) return;
        setInsights(d);
        setLoadError(null);
      })
      .catch(() => {
        if (!cancelled) setLoadError({ kind: "failed", status: null });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subject.kind, patientId]);

  return (
    <div className="min-h-screen bg-(--bg)">
      <div className="max-w-3xl mx-auto px-6 py-10">
        <PageIntro
          title={t("Research Insights & Medical Recommendations")}
          icon={Lightbulb}
          description={t(
            "Anonymised findings from research studies that used your donated EHR data. Personalised medical recommendations derived from aggregate results, never individual-level data.",
          )}
          prevStep={{
            href: "/patient/research",
            label: tn("Research Programs"),
          }}
          nextStep={{ href: "/patient", label: t("Health Records") }}
          infoText={t(
            "All findings are from aggregate analyses (k ≥ 5 participants). Your data contributes to research that benefits everyone, including you.",
          )}
          docLink={{
            href: "/docs/user-guide",
            label: t("Patient Rights Guide"),
          }}
        />

        {/* Privacy guarantee */}
        <div className="mb-6 rounded-lg border border-violet-300 dark:border-violet-700 bg-violet-100 dark:bg-violet-900/20 p-3 flex items-start gap-2">
          <Shield
            size={16}
            className="mt-0.5 shrink-0 text-violet-600 dark:text-violet-400"
          />
          <div className="text-xs text-violet-800 dark:text-violet-300">
            {insights?.privacyNote ??
              t(
                "All findings are aggregate results (k ≥ 5). Your individual data is never shared with researchers: only pseudonymised summaries reach the Secure Processing Environment (EHDS Art. 73).",
              )}
          </div>
        </div>

        {loading ? (
          <div className="text-(--text-secondary) text-sm">
            {t("Loading insights…")}
          </div>
        ) : loadError ? (
          <div
            role="alert"
            data-testid="insights-load-error"
            className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-900 dark:text-amber-200"
          >
            {loadError.kind === "refused"
              ? t(
                  "You may not see these insights: a patient sees their own record only. If your session has ended, sign in again.",
                )
              : loadError.status
                ? t(
                    "The insights could not be loaded (HTTP {status}). Please try again later.",
                    { status: loadError.status },
                  )
                : t(
                    "The insights could not be loaded. Please try again later.",
                  )}
          </div>
        ) : !insights ? (
          <div className="text-(--text-secondary) text-sm">
            {t("No insights available.")}
          </div>
        ) : (
          <div className="space-y-8">
            {/* Stats */}
            <div className="grid grid-cols-3 gap-4">
              {[
                {
                  label: t("Active donations"),
                  value: insights.activeDonations,
                  icon: Activity,
                  color: "text-teal-800 dark:text-teal-400",
                },
                {
                  label: t("Active SPE studies"),
                  value: insights.activeStudies,
                  icon: TrendingUp,
                  color: "text-(--accent)",
                },
                {
                  label: t("Research findings"),
                  value: insights.findings.length,
                  icon: Lightbulb,
                  color: "text-(--warning-text)",
                },
              ].map(({ label, value, icon: Icon, color }) => (
                <div
                  key={label}
                  className="rounded-xl border border-(--border) bg-(--surface-2)/50 p-3 text-center"
                >
                  <Icon size={20} className={`mx-auto mb-1 ${color}`} />
                  <div className={`text-2xl font-bold ${color}`}>{value}</div>
                  <div className="text-xs text-(--text-secondary)">{label}</div>
                </div>
              ))}
            </div>

            {/* Research findings */}
            {insights.findings.length > 0 && (
              <div>
                <h2 className="text-lg font-semibold mb-3 flex items-center gap-2">
                  <TrendingUp size={18} className="text-(--accent)" />
                  {t("Aggregate Research Findings")}
                </h2>
                <div className="space-y-3">
                  {insights.findings.map((f) => (
                    <div
                      key={f.insightId}
                      data-testid="research-finding"
                      className="rounded-xl border border-(--border) bg-(--surface-2)/50 p-4"
                    >
                      <div className="flex items-start justify-between mb-2">
                        <span className="text-xs text-(--text-secondary) font-mono">
                          {f.studyId}
                        </span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded font-medium ${
                            EVIDENCE_BADGE[f.evidenceLevel] ??
                            EVIDENCE_BADGE.low
                          }`}
                        >
                          {evidenceLabel(f.evidenceLevel)}
                        </span>
                      </div>
                      <p className="text-sm text-(--text-primary) mb-2">
                        {f.finding}
                      </p>
                      {f.recommendation && (
                        <div className="rounded-sm bg-teal-100 dark:bg-teal-900/20 border border-teal-300 dark:border-teal-800 p-2 text-xs text-teal-800 dark:text-teal-300">
                          <strong>{t("For you:")}</strong> {f.recommendation}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Personalised recommendations */}
            {insights.recommendations.length > 0 && (
              <div>
                <h2 className="text-lg font-semibold mb-3 flex items-center gap-2">
                  <Lightbulb
                    size={18}
                    className="text-yellow-600 dark:text-yellow-400"
                  />
                  {t("Personalised Recommendations")}
                </h2>
                <div className="space-y-3">
                  {insights.recommendations.map((rec, i) => (
                    <div
                      key={i}
                      data-testid="recommendation-card"
                      className={`rounded-xl border p-4 ${
                        PRIORITY_COLORS[rec.priority]
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-medium text-sm capitalize">
                          {rec.category}
                        </span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded font-medium ${
                            rec.priority === "high"
                              ? "bg-red-50 dark:bg-red-950 text-red-800 dark:text-red-300"
                              : rec.priority === "medium"
                                ? "bg-yellow-50 dark:bg-yellow-900/40 text-yellow-800 dark:text-yellow-300"
                                : "bg-(--surface-2) text-(--text-secondary)"
                          }`}
                        >
                          {priorityLabel(rec.priority)}
                        </span>
                      </div>
                      <p className="text-sm text-(--text-primary) mb-1.5">
                        {rec.action}
                      </p>
                      <div className="text-xs text-(--text-secondary)">
                        {t("Based on:")} {rec.basedOn} ·{" "}
                        <span className="text-(--text-secondary)">
                          {rec.ehdsArticle}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Donated studies */}
            {insights.donatedStudies.length > 0 && (
              <div>
                <h2 className="text-lg font-semibold mb-3">
                  {t("Studies Using My Data")}
                </h2>
                <table className="text-xs w-full border-collapse">
                  <thead>
                    <tr className="border-b border-(--border) text-(--text-secondary)">
                      <th className="text-left pb-1">{t("Study")}</th>
                      <th className="text-left pb-1">{t("Consented")}</th>
                      <th className="text-left pb-1">{t("Status")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {insights.donatedStudies.map((s) => (
                      <tr
                        key={s.studyId}
                        className="border-b border-(--border)"
                      >
                        <td className="py-1.5 pr-3">
                          {s.studyName || s.studyId}
                        </td>
                        <td className="py-1.5 pr-3 text-(--text-secondary)">
                          {s.grantedAt?.slice(0, 10) || "—"}
                        </td>
                        <td className="py-1.5">
                          <span className="text-teal-800 dark:text-teal-400">
                            {s.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
