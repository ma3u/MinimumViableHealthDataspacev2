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
import { PURPOSE_LABELS, type Purpose } from "@/lib/permits";
import { T, useT } from "@/lib/i18n/translate";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ScrollText, ShieldCheck, AlertCircle } from "lucide-react";

/**
 * The public register of the health data access body. Regulation (EU)
 * 2025/327 requires it to be public (Art. 57(1)(j)(ii) to (iv), Art.
 * 58(1)(f)); this demo shows it to any signed-in participant, since every
 * route needs a session (ADR-044). The access body works on /compliance;
 * this page is what the public and the natural persons concerned get to
 * see. Issue #206, M2.
 */

interface Entry {
  kind?: "application" | "request";
  applicationId: string;
  applicant: string | null;
  applicantDid: string | null;
  applicantCountry: string | null;
  accessBody: string | null;
  purpose: string | null;
  datasetId: string | null;
  datasetTitle: string | null;
  submittedAt: string | null;
  outcome:
    | "permit issued"
    | "refused"
    | "permit revoked"
    | "request approved"
    | "pending";
  permitId: string | null;
  decidedAt: string | null;
  validUntil: string | null;
  conditions: string[];
  justification: string | null;
  publishBy: string | null;
  revokedAt: string | null;
  revocationReason: string | null;
  decisionDue: string | null;
  daysToDecision: number | null;
  decidedUnder?: string | null;
  feeEur?: number | null;
  results?: {
    deadline: string | null;
    communicatedAt: string | null;
    count: number;
    onTime: boolean | null;
  } | null;
}

interface ResultEntry {
  resultId: string;
  permitId: string | null;
  applicantName: string | null;
  datasetTitle: string | null;
  datasetId: string | null;
  kind: string;
  title: string;
  summary: string | null;
  url: string | null;
  communicatedAt: string | null;
  deadline: string | null;
  onTime: boolean | null;
}

interface MeasureEntry {
  findingId: string;
  party: string | null;
  partyDid: string | null;
  permitId: string | null;
  measure: string;
  note: string | null;
  exclusionMonths: number | null;
  fineEur: number | null;
  notifiedAt: string | null;
  closedAt: string | null;
  accessBody: string | null;
}

interface Register {
  generatedAt: string;
  entries: Entry[];
  measures?: MeasureEntry[];
  results?: ResultEntry[];
}

const RESULT_WORDS: Record<string, string> = {
  PUBLICATION: "publication",
  POLICY_DOCUMENT: "policy document",
  REGULATORY_PROCEDURE: "regulatory procedure",
  IT_PRODUCT: "IT product",
  OTHER: "other result",
};

const MEASURE_WORDS: Record<string, string> = {
  WARNING: "written warning",
  REVOCATION: "data permit revoked",
  EXCLUSION: "excluded from access",
  FINE: "administrative fine",
};

function shortDate(iso: string | null | undefined): string {
  return iso ? iso.slice(0, 10) : "—";
}

function purposeLabel(p: string | null, t?: (s: string) => string): string {
  if (!p) return "—";
  const label = (PURPOSE_LABELS as Record<string, string>)[p as Purpose];
  return label ? (t ? t(label) : label) : p;
}

function OutcomeBadge({ outcome }: { outcome: Entry["outcome"] }) {
  const cls =
    outcome === "permit issued" || outcome === "request approved"
      ? "bg-(--badge-active-bg) text-(--badge-active-text) border-(--badge-active-border)"
      : outcome === "pending"
        ? "bg-(--role-hdab-bg) text-(--role-hdab-text) border-(--role-hdab-border)"
        : "bg-(--badge-inactive-bg) text-(--badge-inactive-text) border-(--badge-inactive-border)";
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-sm border whitespace-nowrap ${cls}`}
    >
      {outcome === "permit issued" || outcome === "request approved" ? (
        <ShieldCheck size={12} />
      ) : (
        <AlertCircle size={12} />
      )}
      {outcome}
    </span>
  );
}

export default function PermitsRegisterPage() {
  const [register, setRegister] = useState<Register | null>(null);
  const [error, setError] = useState<string | null>(null);
  const t = useT("public");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchApi("/api/permits")
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok || body?.error) {
          throw new Error(body?.detail || body?.error || `HTTP ${r.status}`);
        }
        return body as Register;
      })
      .then((d) => {
        setRegister(d);
        setError(null);
      })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => setLoading(false));
  }, []);

  const entries = register?.entries ?? [];
  const decided = entries.filter((e) => e.outcome !== "pending");
  const pending = entries.filter((e) => e.outcome === "pending");

  return (
    <div className="min-h-screen bg-(--bg)">
      <div className="max-w-5xl mx-auto px-6 py-10">
        <div className="mb-8">
          <h1 className="page-header flex items-center gap-2">
            <ScrollText size={28} />
            {t("Data permits register")}
          </h1>
          <p className="text-(--text-secondary) text-lg mt-1">
            {t(
              "Regulation (EU) 2025/327, Art. 57(1)(j) and Art. 58(1)(f) · public register",
            )}
          </p>
        </div>

        <div className="rounded-lg border border-(--border) bg-(--surface) p-4 mb-8 text-sm text-(--text-secondary) space-y-2">
          <p>
            {t(
              "The health data access body publishes every health data access application it receives (Art. 57(1)(j)(ii)), every data permit issued and every refusal with its justification within 30 working days of the decision (Art. 57(1)(j)(iii)), and the measures it takes against non-compliance, such as a revoked permit (Art. 57(1)(j)(iv), Art. 63(3)). Natural persons can see here who has been granted access to which datasets and for what purpose (Art. 58(1)(f)).",
            )}
          </p>
          <p>
            <T
              area="public"
              tags={{
                a: (
                  <Link
                    href="/compliance"
                    className="font-bold text-(--accent) hover:underline"
                  />
                ),
              }}
            >
              {
                "Participants are fictional. The access body decides on <a>EHDS Approval</a>; this register is the public face of those decisions."
              }
            </T>
          </p>
        </div>

        {loading ? (
          <p className="text-(--text-secondary) text-sm">
            {t("Reading the register…")}
          </p>
        ) : error ? (
          <div className="text-sm">
            <p className="text-(--text-secondary)">
              {t("The register could not be read")}
            </p>
            <p className="text-xs font-mono text-(--text-secondary)">{error}</p>
          </div>
        ) : (
          <>
            <section className="mb-10">
              <h2 className="text-sm font-semibold mb-3 text-(--text-primary)">
                {t("Decisions ({count})", { count: decided.length })}
              </h2>
              {decided.length === 0 ? (
                <p className="text-(--text-secondary) text-sm">
                  {t("No decision published yet")}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-(--border)">
                  <table className="text-xs w-full border-collapse">
                    <thead>
                      <tr className="bg-(--surface) text-(--text-secondary)">
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Applicant")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Dataset")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Purpose, Art. 53(1)")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Decision")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Decided")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Valid until")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Publish by")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {decided.map((e) => (
                        <tr
                          key={e.applicationId}
                          className="border-t border-(--border) align-top"
                        >
                          <td className="px-3 py-2 text-(--text-primary)">
                            <div className="font-medium">
                              {e.applicant ?? e.applicantDid ?? "—"}
                            </div>
                            <div className="text-(--text-secondary)">
                              {e.kind === "request"
                                ? t("statistical request, Art. 69")
                                : t("access application, Art. 67")}
                              {e.applicantCountry
                                ? ` · ${e.applicantCountry}`
                                : ""}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <span title={e.datasetId ?? ""}>
                              {e.datasetTitle ?? e.datasetId ?? "—"}
                            </span>
                          </td>
                          <td className="px-3 py-2">
                            {purposeLabel(e.purpose, t)}
                          </td>
                          <td className="px-3 py-2">
                            <OutcomeBadge outcome={e.outcome} />
                            {e.outcome === "permit revoked" && (
                              <div className="mt-1 text-(--danger-text)">
                                {t("revoked {date}", {
                                  date: shortDate(e.revokedAt),
                                })}
                                {e.revocationReason
                                  ? `: ${e.revocationReason}`
                                  : ""}
                              </div>
                            )}
                            {e.outcome === "refused" && e.justification && (
                              <div className="mt-1 text-(--text-secondary)">
                                {e.justification}
                              </div>
                            )}
                            {e.kind === "request" &&
                              e.decidedUnder === "Art. 72" && (
                                <div className="mt-1 text-(--text-secondary)">
                                  {t(
                                    "answered by the trusted data holder (Art. 72)",
                                  )}
                                </div>
                              )}
                            {e.feeEur ? (
                              <div className="mt-1 text-(--text-secondary)">
                                {t("fee {amount} EUR (Art. 62)", {
                                  amount: e.feeEur.toLocaleString("en-GB"),
                                })}
                              </div>
                            ) : null}
                            {e.results && (
                              <div
                                className="mt-1 text-(--text-secondary)"
                                data-testid="results-status"
                              >
                                {e.results.count > 0
                                  ? `results communicated ${shortDate(
                                      e.results.communicatedAt,
                                    )}${
                                      e.results.onTime === false
                                        ? ", after the 18 months"
                                        : ", within the 18 months"
                                    } (Art. 61(4))`
                                  : `results due by ${shortDate(
                                      e.results.deadline,
                                    )} (Art. 61(4))`}
                              </div>
                            )}
                            {(e.outcome === "permit issued" ||
                              e.outcome === "request approved") &&
                              e.conditions.length > 0 && (
                                <ul className="mt-1 list-disc list-inside text-(--text-secondary)">
                                  {e.conditions.map((c, i) => (
                                    <li key={i}>{c}</li>
                                  ))}
                                </ul>
                              )}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {shortDate(e.decidedAt)}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {e.outcome === "permit issued"
                              ? shortDate(e.validUntil)
                              : "—"}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {shortDate(e.publishBy)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section>
              <h2 className="text-sm font-semibold mb-3 text-(--text-primary)">
                {t("Applications received, awaiting a decision ({count})", {
                  count: pending.length,
                })}
              </h2>
              {pending.length === 0 ? (
                <p className="text-(--text-secondary) text-sm">
                  {t("No application awaiting a decision")}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-(--border)">
                  <table className="text-xs w-full border-collapse">
                    <thead>
                      <tr className="bg-(--surface) text-(--text-secondary)">
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Applicant")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Dataset")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Purpose, Art. 53(1)")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Received")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Decision due, Art. 68(4)")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {pending.map((e) => (
                        <tr
                          key={e.applicationId}
                          className="border-t border-(--border)"
                        >
                          <td className="px-3 py-2 font-medium text-(--text-primary)">
                            {e.applicant ?? e.applicantDid ?? "—"}
                          </td>
                          <td className="px-3 py-2">
                            {e.datasetTitle ?? e.datasetId ?? "—"}
                          </td>
                          <td className="px-3 py-2">
                            {purposeLabel(e.purpose, t)}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {shortDate(e.submittedAt)}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {shortDate(e.decisionDue)}
                            {typeof e.daysToDecision === "number" && (
                              <span
                                className={
                                  e.daysToDecision < 0
                                    ? " text-(--danger-text)"
                                    : " text-(--text-secondary)"
                                }
                              >
                                {e.daysToDecision < 0
                                  ? ` · ${-e.daysToDecision} days overdue`
                                  : ` · ${e.daysToDecision} days left`}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="mt-10" data-testid="results-section">
              <h2 className="text-sm font-semibold mb-3 text-(--text-primary)">
                {t("Results communicated by data users, Art. 61(4) ({count})", {
                  count: register?.results?.length ?? 0,
                })}
              </h2>
              {!register?.results || register.results.length === 0 ? (
                <p className="text-(--text-secondary) text-sm">
                  {t("No result communicated yet")}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-(--border)">
                  <table className="text-xs w-full border-collapse">
                    <thead>
                      <tr className="bg-(--surface) text-(--text-secondary)">
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Data user")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Result")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Dataset")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Communicated")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Deadline")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {register.results.map((r) => (
                        <tr
                          key={r.resultId}
                          className="border-t border-(--border) align-top"
                          data-testid="result-row"
                        >
                          <td className="px-3 py-2 font-medium text-(--text-primary)">
                            {r.applicantName ?? "—"}
                          </td>
                          <td className="px-3 py-2">
                            <div>
                              {RESULT_WORDS[r.kind] ?? r.kind}:{" "}
                              {r.url ? (
                                <a
                                  href={r.url}
                                  className="text-(--accent) hover:underline"
                                  rel="noopener noreferrer"
                                  target="_blank"
                                >
                                  {r.title}
                                </a>
                              ) : (
                                r.title
                              )}
                            </div>
                            {r.summary && (
                              <div className="text-(--text-secondary)">
                                {r.summary}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            {r.datasetTitle ?? r.datasetId ?? "—"}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {shortDate(r.communicatedAt)}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {shortDate(r.deadline)}
                            {r.onTime === false ? (
                              <span className="text-(--danger-text)">
                                {" "}
                                · {t("late")}
                              </span>
                            ) : r.onTime === true ? (
                              <span className="text-(--text-secondary)">
                                {" "}
                                · {t("met")}
                              </span>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="mt-10" data-testid="measures-section">
              <h2 className="text-sm font-semibold mb-3 text-(--text-primary)">
                {t("Measures taken on non-compliance, Art. 63 ({count})", {
                  count: register?.measures?.length ?? 0,
                })}
              </h2>
              {!register?.measures || register.measures.length === 0 ? (
                <p className="text-(--text-secondary) text-sm">
                  {t("No measure taken")}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-(--border)">
                  <table className="text-xs w-full border-collapse">
                    <thead>
                      <tr className="bg-(--surface) text-(--text-secondary)">
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Party")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Measure")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Reason")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Notified")}
                        </th>
                        <th className="text-left px-3 py-2 font-medium">
                          {t("Decided")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {register.measures.map((m) => (
                        <tr
                          key={m.findingId}
                          className="border-t border-(--border) align-top"
                          data-testid="measure-row"
                        >
                          <td className="px-3 py-2 font-medium text-(--text-primary)">
                            {m.party ?? m.partyDid ?? "—"}
                          </td>
                          <td className="px-3 py-2">
                            {MEASURE_WORDS[m.measure] ?? m.measure}
                            {m.measure === "EXCLUSION" && m.exclusionMonths
                              ? ` for ${m.exclusionMonths} months`
                              : ""}
                            {m.measure === "FINE" && m.fineEur
                              ? `, ${m.fineEur.toLocaleString("en-GB")} EUR`
                              : ""}
                            {m.permitId ? (
                              <div className="font-mono text-(--text-secondary)">
                                {m.permitId}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-3 py-2">{m.note ?? "—"}</td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {shortDate(m.notifiedAt)}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {shortDate(m.closedAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {register?.generatedAt && (
              <p className="mt-6 text-xs text-(--text-secondary)">
                {t("Register read on {time} UTC.", {
                  time: register.generatedAt.slice(0, 19).replace("T", " "),
                })}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
