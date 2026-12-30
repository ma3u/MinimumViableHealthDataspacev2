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

import { fetchApi } from "@/lib/api";
import { useEffect, useState, useRef } from "react";
import {
  Search,
  Database,
  Loader2,
  Send,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Globe,
  Shield,
  Zap,
  Info,
  Pill,
  Stethoscope,
  AlertTriangle,
} from "lucide-react";
import { useT } from "@/lib/i18n/translate";
import { isSpeColdStart, type SpeColdStartBody } from "@/lib/spe";
import { SpeColdStartNotice } from "@/components/spe/SpeColdStartNotice";
import {
  AnswerBasis,
  type AnswerBasisData,
} from "@/components/query/AnswerBasis";

interface ScopePermit {
  permitId: string;
  datasetId: string | null;
  datasetTitle: string | null;
  purpose: string | null;
  validUntil: string | null;
}

interface OdrlScope {
  participantId: string;
  permissions: string[];
  prohibitions: string[];
  accessibleDatasets: string[];
  temporalLimit: string | null;
  policyIds: string[];
  hasActiveContract: boolean;
  hdabApproved: boolean;
  /** The data permits the scope is derived from (Art. 68), issue #206. */
  permits?: ScopePermit[];
}

interface PharmaRole {
  term: string;
  code: string;
  system: string;
  display: string;
  generic?: string;
  icd10?: string;
}

interface NlqInterpretation {
  drug?: PharmaRole;
  indication?: PharmaRole;
  sideEffect?: PharmaRole;
  unresolved?: {
    drug?: boolean | string;
    indication?: boolean | string;
    sideEffect?: boolean | string;
  };
  raw?: {
    drugText?: string;
    indicationText?: string;
    sideEffectText?: string;
  };
}

interface NlqDataQuality {
  snomedCoveragePct: number;
  rxnormCoveragePct: number;
  totalConditions: number;
  totalMedicationRequests: number;
  cohortSize?: number;
  cohortConditions?: number;
  cohortMedicationRequests?: number;
  cohortSnomedCoveragePct?: number;
  cohortRxnormCoveragePct?: number;
  /** Set in place of the cohort figures when the cohort is below k. */
  cohortWithheldBelow?: number;
}

type GraphLayerId = "L1" | "L2" | "L3" | "L4" | "L5";

interface GraphLayerInfo {
  id: GraphLayerId;
  label: string;
  short: string;
}

interface NlqCypherSection {
  label: string;
  cypher: string;
  layer?: GraphLayerId;
}

interface NlqResult {
  question: string;
  cypher: string;
  method: "template" | "fulltext" | "graphrag" | "llm" | "none";
  templateName?: string;
  federated: boolean;
  results: Record<string, any>[];
  totalRows: number;
  error?: string;
  /** Why the gate refused, with the article (Art. 61(1)), issue #206. */
  reason?: string;
  article?: string;
  message?: string;
  odrlEnforced?: boolean;
  interpretation?: NlqInterpretation;
  dataQuality?: NlqDataQuality;
  basis?: AnswerBasisData;
  graphLayers?: GraphLayerInfo[];
  cypherSections?: NlqCypherSection[];
  /** k-anonymity as the proxy applied it (0: the answer is not about persons). */
  minKApplied?: number;
  filtered?: number;
  aggregateSuppressed?: boolean;
  suppressionReason?:
    | "contributor_k_violation"
    | "small_cells"
    | "row_level_in_federation"
    | null;
}

const LAYER_ACCENT: Record<GraphLayerId, string> = {
  L1: "bg-(--accent-l1)/20 text-(--accent-l1) border-(--accent-l1)/50",
  L2: "bg-(--accent-l2)/20 text-(--accent-l2) border-(--accent-l2)/50",
  L3: "bg-(--accent-l3)/20 text-(--accent-l3) border-(--accent-l3)/50",
  L4: "bg-(--accent-l4)/20 text-(--accent-l4) border-(--accent-l4)/50",
  L5: "bg-(--accent-l5)/20 text-(--accent-l5) border-(--accent-l5)/50",
};

const ALL_LAYERS: GraphLayerId[] = ["L1", "L2", "L3", "L4", "L5"];

interface NlqTemplate {
  name: string;
  description: string;
  examplePatterns: string[];
}

/** A feasibility count: a number, or "<k" when it is below k (ADR-094). */
type Count = number | string;

/** /api/federated, as the proxy's /federated/stats answers it. */
interface FederatedStats {
  speCount: number;
  totals: {
    patients: Count;
    encounters: Count;
    conditions: Count;
    observations: Count;
  };
  aggregatedConditions: { name: string; count: Count }[];
  aggregatedGenders: { gender: string; count: Count }[];
  perSpe?: {
    source: string;
    patients: Count;
    encounters: Count;
    conditions: Count;
    observations: Count;
  }[];
  minKApplied?: number;
  /** How many counts were suppressed. */
  filtered?: number;
}

/** A count as the page shows it: grouped digits, or "<k" as it came. */
function formatCount(value: Count): string {
  return typeof value === "number" ? value.toLocaleString() : value;
}

// The example questions stay English in every language: the query engine
// matches English patterns (#782, ADR-070).
const EXAMPLE_QUESTIONS = [
  "How many patients are there?",
  "Show me patients by gender",
  "What are the top 10 conditions?",
  "What are the most prescribed medications?",
  "Show me encounters by type",
  "What is the age distribution?",
  "Patients with diabetes",
  "How prevalent is hypertension?",
  "Is tendon rupture frequently observed in patients treated with ciprofloxacin diagnosed with UTI?",
];

const SCORE_COLUMNS = new Set(["score", "frequencyPct"]);

function formatCellValue(col: string, value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "number" && SCORE_COLUMNS.has(col)) {
    return value.toFixed(2);
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function codeBadge(system: string | undefined): {
  label: string;
  className: string;
} {
  switch ((system ?? "").toLowerCase()) {
    case "snomed":
      return {
        label: "SNOMED",
        className: "bg-purple-500/20 text-purple-300",
      };
    case "rxnorm":
      return {
        label: "RxNorm",
        className: "bg-amber-500/20 text-amber-300",
      };
    case "loinc":
      return { label: "LOINC", className: "bg-cyan-500/20 text-cyan-300" };
    case "icd10":
      return { label: "ICD-10", className: "bg-red-500/20 text-red-300" };
    default:
      return {
        label: system ?? "?",
        className: "bg-gray-500/20 text-gray-300",
      };
  }
}

export default function NlqPage() {
  const t = useT("research");
  const tn = useT("nav");
  const [question, setQuestion] = useState("");
  const [federated, setFederated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<NlqResult | null>(null);
  const [templates, setTemplates] = useState<NlqTemplate[]>([]);
  const [stats, setStats] = useState<FederatedStats | null>(null);
  const [showCypher, setShowCypher] = useState(false);
  const [history, setHistory] = useState<NlqResult[]>([]);
  const [odrlScope, setOdrlScope] = useState<OdrlScope | null>(null);
  // A federated answer that needs a workspace still starting (ADR-072).
  const [coldStart, setColdStart] = useState<SpeColdStartBody | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Load templates, federated stats, and ODRL scope on mount
    fetchApi("/api/nlq")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setTemplates(d?.templates ?? []))
      .catch(() => {});
    fetchApi("/api/federated")
      .then(async (r) => {
        if (r.ok) return r.json();
        const body: unknown = await r.json().catch(() => null);
        if (isSpeColdStart(body)) setColdStart(body);
        return null;
      })
      .then((d) => {
        if (d?.totals) setStats(d);
      })
      .catch(() => {});
    fetchApi("/api/odrl/scope")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.participantId) setOdrlScope(d);
      })
      .catch(() => {});
  }, []);

  async function handleQuery(q?: string) {
    const query = q ?? question;
    if (!query.trim()) return;
    setLoading(true);
    setResult(null);
    setColdStart(null);
    try {
      const resp = await fetchApi("/api/nlq", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: query, federated }),
      });
      const raw: unknown = await resp.json();
      if (!resp.ok && isSpeColdStart(raw)) {
        setColdStart(raw);
        return;
      }
      const data = raw as NlqResult;
      // Normalize: NLQ "none" responses may lack results/totalRows
      const normalized: NlqResult = {
        ...data,
        results: data.results ?? [],
        totalRows: data.totalRows ?? 0,
        cypher: data.cypher ?? "",
      };
      setResult(normalized);
      setHistory((prev) => [normalized, ...prev.slice(0, 9)]);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : t("Query failed");
      setResult({
        question: query,
        cypher: "",
        method: "none",
        federated,
        results: [],
        totalRows: 0,
        error: message,
      });
    } finally {
      setLoading(false);
    }
  }

  function handleExampleClick(q: string) {
    setQuestion(q);
    handleQuery(q);
  }

  const columns =
    result?.results && result.results.length > 0
      ? Object.keys(result.results[0])
      : [];

  return (
    <div className="min-h-screen bg-(--bg) text-(--text-primary)">
      {/* Header with federated stats */}
      <div className="border-b border-(--border) bg-(--surface)/50">
        <div className="max-w-6xl mx-auto px-6 py-5">
          <div className="flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <Search size={20} className="text-(--accent-l1)" />
                <h1 className="text-xl font-semibold">
                  {t("Natural Language Query")}
                </h1>
              </div>
              <p className="text-sm text-(--text-secondary) mt-1">
                {t(
                  "Ask questions about the Health Dataspace knowledge graph in plain language. The query engine translates your question into Cypher and returns structured results from all five graph layers.",
                )}
              </p>
              {/* The theme token, not gray-500: on the light header gray-500
                  was 4.49:1, just under WCAG 1.4.3. */}
              <div className="flex items-center gap-4 text-xs text-(--text-secondary) mt-2">
                <Link
                  href="/analytics"
                  className="hover:text-(--text-primary) transition-colors"
                >
                  ← {tn("OMOP Analytics")}
                </Link>
                <span>|</span>
                <Link
                  href="/eehrxf"
                  className="hover:text-(--text-primary) transition-colors"
                >
                  {tn("EEHRxF Profiles")} →
                </Link>
              </div>
            </div>
            {stats?.totals && (
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                <div className="text-center">
                  <div className="text-lg font-semibold text-(--accent-l1)">
                    {stats.speCount}
                  </div>
                  <div className="text-(--text-secondary) text-xs">
                    {t("SPEs")}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-lg font-semibold text-(--accent-l3)">
                    {formatCount(stats.totals.patients)}
                  </div>
                  <div className="text-(--text-secondary) text-xs">
                    {t("Patients")}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-lg font-semibold text-(--accent-l4)">
                    {formatCount(stats.totals.encounters)}
                  </div>
                  <div className="text-(--text-secondary) text-xs">
                    {t("Encounters")}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-lg font-semibold text-(--accent-l5)">
                    {formatCount(stats.totals.conditions)}
                  </div>
                  <div className="text-(--text-secondary) text-xs">
                    {t("Conditions")}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-6 py-6 space-y-6">
        {coldStart && <SpeColdStartNotice body={coldStart} />}

        {/* Query input */}
        <div className="bg-(--surface) border border-(--border) rounded-lg p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleQuery();
            }}
            className="flex gap-3"
          >
            <div className="flex-1 relative">
              <input
                ref={inputRef}
                aria-label={t("Ask a question about the health data")}
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={t("Ask a question about the health data...")}
                className="w-full bg-(--surface-2) border border-(--border) rounded-lg px-4 py-2.5 text-sm text-(--text-primary) placeholder-gray-500 focus:outline-hidden focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500"
                disabled={loading}
              />
            </div>
            <button
              type="button"
              onClick={() => setFederated(!federated)}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors border ${
                federated
                  ? "bg-blue-500/20 border-blue-500/50 text-(--accent)"
                  : "bg-(--surface-2) border-(--border) text-(--text-secondary) hover:text-(--text-primary)"
              }`}
              title={t("Query across all Secure Processing Environments")}
            >
              <Globe size={14} />
              {t("Federated")}
            </button>
            <button
              type="submit"
              disabled={loading || !question.trim()}
              className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-(--text-secondary) text-white rounded-lg text-sm font-medium transition-colors"
            >
              {loading ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Send size={14} />
              )}
              {t("Ask")}
            </button>
          </form>

          {/* Example questions */}
          <div className="mt-3 flex flex-wrap gap-2">
            {EXAMPLE_QUESTIONS.map((q) => (
              <button
                key={q}
                onClick={() => handleExampleClick(q)}
                className="px-3 py-1.5 rounded-full bg-(--surface) border border-(--border) text-xs font-medium text-(--text-primary) hover:bg-(--surface-2) hover:border-(--accent) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--accent) transition-colors"
                disabled={loading}
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        {/* ODRL Policy Scope Indicator */}
        {odrlScope && (
          <div className="bg-(--surface) border border-(--border) rounded-lg p-4">
            <div className="flex items-center gap-2 mb-3">
              <Shield size={14} className="text-(--accent-l1)" />
              <h3 className="text-sm font-medium text-(--text-primary)">
                {t("Policy Scope")}
              </h3>
              {odrlScope.hasActiveContract && (
                <span className="px-2 py-0.5 rounded-full text-xs bg-emerald-500/20 text-(--success-text)">
                  {t("Active Contract")}
                </span>
              )}
              {odrlScope.hdabApproved && (
                <span className="px-2 py-0.5 rounded-full text-xs bg-blue-500/20 text-(--accent)">
                  {t("HDAB Approved")}
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <div className="text-(--text-secondary) mb-1">
                  {t("Permissions")}
                </div>
                <div className="flex flex-wrap gap-1">
                  {odrlScope.permissions.length > 0 ? (
                    odrlScope.permissions.map((p) => (
                      <span
                        key={p}
                        className="px-1.5 py-0.5 rounded-sm bg-emerald-500/10 text-(--success-text)"
                      >
                        {p}
                      </span>
                    ))
                  ) : (
                    <span className="text-(--text-secondary)">{t("None")}</span>
                  )}
                </div>
              </div>
              <div>
                <div className="text-(--text-secondary) mb-1">
                  {t("Prohibitions")}
                </div>
                <div className="flex flex-wrap gap-1">
                  {odrlScope.prohibitions.length > 0 ? (
                    odrlScope.prohibitions.map((p) => (
                      <span
                        key={p}
                        className="px-1.5 py-0.5 rounded-sm bg-red-500/10 text-red-700 dark:text-red-300"
                      >
                        {p}
                      </span>
                    ))
                  ) : (
                    <span className="text-(--text-secondary)">{t("None")}</span>
                  )}
                </div>
              </div>
              <div>
                <div className="text-(--text-secondary) mb-1">
                  {t("Accessible Datasets")}
                </div>
                <div className="flex flex-wrap gap-1">
                  {odrlScope.accessibleDatasets.length > 0 ? (
                    odrlScope.accessibleDatasets.map((d) => (
                      <span
                        key={d}
                        className="px-1.5 py-0.5 rounded-sm bg-(--surface-2) text-(--text-primary)"
                      >
                        {d}
                      </span>
                    ))
                  ) : (
                    <span className="text-(--text-secondary)">{t("All")}</span>
                  )}
                </div>
                {odrlScope.temporalLimit && (
                  <div className="mt-1 text-(--text-secondary)">
                    {t("Valid until:")}{" "}
                    <span className="text-(--text-primary)">
                      {odrlScope.temporalLimit}
                    </span>
                  </div>
                )}
              </div>
            </div>
            {/* The permits the scope is derived from (Art. 68); a data user
                without one is refused at the gate (Art. 61(1)). */}
            {odrlScope.permits && odrlScope.permits.length > 0 && (
              <div
                className="mt-3 pt-3 border-t border-(--border) text-xs"
                data-testid="scope-permits"
              >
                <div className="text-(--text-secondary) mb-1">
                  {t("Data permits (Art. 68)")}
                </div>
                <ul className="space-y-0.5">
                  {odrlScope.permits.map((p) => (
                    <li key={p.permitId} className="text-(--text-primary)">
                      <span className="font-mono">{p.permitId}</span>
                      {p.datasetId && (
                        <span>
                          {" "}
                          {t("for {dataset}", {
                            dataset: p.datasetTitle ?? p.datasetId,
                          })}
                        </span>
                      )}
                      {p.validUntil && (
                        <span className="text-(--text-secondary)">
                          {" "}
                          ·{" "}
                          {t("valid until {date}", {
                            date: p.validUntil.slice(0, 10),
                          })}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Results */}
        {result && (
          <div className="space-y-4">
            {/* Method badge */}
            <div className="flex items-center gap-3">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium ${
                  result.method === "template"
                    ? "bg-emerald-500/20 text-(--success-text)"
                    : result.method === "fulltext"
                      ? "bg-amber-500/20 text-amber-300"
                      : result.method === "graphrag"
                        ? "bg-cyan-500/20 text-cyan-300"
                        : result.method === "llm"
                          ? "bg-purple-500/20 text-(--accent)"
                          : "bg-red-500/20 text-red-300"
                }`}
              >
                {result.method === "template" && <Database size={12} />}
                {result.method === "fulltext" && <Search size={12} />}
                {result.method === "graphrag" && <Zap size={12} />}
                {result.method === "llm" && <Sparkles size={12} />}
                {result.method === "template"
                  ? t("Template: {name}", { name: result.templateName ?? "" })
                  : result.method === "fulltext"
                    ? t("Fulltext Search")
                    : result.method === "graphrag"
                      ? "GraphRAG"
                      : result.method === "llm"
                        ? t("LLM Generated")
                        : t("No Match")}
              </span>
              {result.federated && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-blue-500/20 text-(--accent)">
                  <Globe size={12} />
                  {t("Federated")}
                </span>
              )}
              {(result.minKApplied ?? 0) > 0 && (
                <span
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/20 text-(--success-text)"
                  data-testid="k-anonymity-badge"
                >
                  <Shield size={12} />k = {result.minKApplied}
                  {result.aggregateSuppressed
                    ? `: ${t("answer suppressed")}`
                    : (result.filtered ?? 0) > 0
                      ? `: ${
                          result.filtered === 1
                            ? t("1 value suppressed")
                            : t("{n} values suppressed", {
                                n: result.filtered ?? 0,
                              })
                        }`
                      : ""}
                </span>
              )}
              {result.odrlEnforced && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-500/20 text-amber-300">
                  <Shield size={12} />
                  {t("ODRL Enforced")}
                </span>
              )}
              <span className="text-xs text-(--text-secondary)">
                {result.totalRows === 1
                  ? t("1 row")
                  : t("{n} rows", { n: result.totalRows })}
              </span>

              {/* Cypher toggle */}
              <button
                onClick={() => setShowCypher(!showCypher)}
                className="ml-auto flex items-center gap-1 text-xs text-(--text-secondary) hover:text-(--text-primary) transition-colors"
              >
                {showCypher ? (
                  <ChevronUp size={12} />
                ) : (
                  <ChevronDown size={12} />
                )}
                Cypher
              </button>
            </div>

            {((result.filtered ?? 0) > 0 ||
              result.suppressionReason === "row_level_in_federation") && (
              <p
                className="text-xs text-(--text-secondary)"
                data-testid="k-anonymity-note"
              >
                {result.suppressionReason === "row_level_in_federation"
                  ? t(
                      "Across several secure processing environments only counts are shared, so a list of records about persons is withheld. Ask for a count, or ask one environment.",
                    )
                  : result.aggregateSuppressed
                    ? t(
                        "One secure processing environment returned fewer than {k} records, so the whole answer is withheld: a missing contributor would identify people.",
                        { k: result.minKApplied ?? 0 },
                      )
                    : t(
                        "Counts below {k} are shown as <{k}, and a share computed from one goes with it, so no one can be singled out (k-anonymity).",
                        { k: result.minKApplied ?? 0 },
                      )}
              </p>
            )}

            {/* 5-layer graph breadcrumb — which layers answer this question */}
            {result.graphLayers && result.graphLayers.length > 0 && (
              <div className="bg-(--surface) border border-(--border) rounded-lg p-4">
                <div className="flex items-center gap-2 mb-3">
                  <Zap size={14} className="text-(--accent-l1)" />
                  <h3 className="text-sm font-medium text-(--text-primary)">
                    {t("Graph layers traversed")}
                  </h3>
                  <span
                    className="text-xs text-(--text-secondary) cursor-help"
                    title={t(
                      "The EHDS dataspace knowledge graph is built from five stacked layers. This breadcrumb shows which layers the generated Cypher reads from to answer your question.",
                    )}
                  >
                    {t("(5-layer model)")}
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {ALL_LAYERS.map((id, i) => {
                    const active = result.graphLayers!.find((l) => l.id === id);
                    return (
                      <div key={id} className="flex items-center gap-2">
                        <div
                          className={`px-2.5 py-1 rounded-md border text-xs font-medium ${
                            active
                              ? LAYER_ACCENT[id]
                              : "bg-(--surface-2) text-(--text-secondary) border-(--border) opacity-40"
                          }`}
                          title={
                            active
                              ? t("{layer}: touched by this query", {
                                  layer: active.label,
                                })
                              : t("{layer}: not touched", { layer: id })
                          }
                        >
                          <span className="font-mono mr-1">{id}</span>
                          <span>{active?.short ?? id}</span>
                        </div>
                        {i < ALL_LAYERS.length - 1 && (
                          <span className="text-(--text-secondary)">→</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Interpretation — how we parsed the question (issue #19) */}
            {result.interpretation && (
              <div className="bg-(--surface) border border-(--border) rounded-lg p-4">
                <div className="flex items-center gap-2 mb-3">
                  <Info size={14} className="text-(--accent-l1)" />
                  <h3 className="text-sm font-medium text-(--text-primary)">
                    {t("How we interpreted your question")}
                  </h3>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {/* Drug */}
                  <div className="bg-(--surface-2)/50 border border-(--border)/50 rounded-lg p-3">
                    <div className="flex items-center gap-1.5 text-xs text-(--text-secondary) mb-1">
                      <Pill size={12} className="text-amber-400" />
                      {t("Drug / product")}
                    </div>
                    {result.interpretation.drug ? (
                      <div className="space-y-1">
                        <div className="text-sm font-medium text-(--text-primary)">
                          {result.interpretation.drug.display}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs">
                          <span
                            className={`px-1.5 py-0.5 rounded ${
                              codeBadge(result.interpretation.drug.system)
                                .className
                            }`}
                          >
                            {codeBadge(result.interpretation.drug.system).label}
                          </span>
                          <span className="text-(--text-secondary) font-mono">
                            {result.interpretation.drug.code}
                          </span>
                        </div>
                        {result.interpretation.drug.generic && (
                          <div className="text-xs text-(--text-secondary)">
                            {t("generic:")}{" "}
                            <span className="text-(--text-primary)">
                              {result.interpretation.drug.generic}
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-xs text-red-300/80 flex items-center gap-1.5">
                        <AlertTriangle size={12} />
                        {result.interpretation.raw?.drugText
                          ? t('"{text}": not in glossary', {
                              text: result.interpretation.raw.drugText,
                            })
                          : t("No drug detected")}
                      </div>
                    )}
                  </div>
                  {/* Indication */}
                  <div className="bg-(--surface-2)/50 border border-(--border)/50 rounded-lg p-3">
                    <div className="flex items-center gap-1.5 text-xs text-(--text-secondary) mb-1">
                      <Stethoscope size={12} className="text-emerald-400" />
                      {t("Indication (diagnosis)")}
                    </div>
                    {result.interpretation.indication ? (
                      <div className="space-y-1">
                        <div className="text-sm font-medium text-(--text-primary)">
                          {result.interpretation.indication.display}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 rounded ${
                              codeBadge(result.interpretation.indication.system)
                                .className
                            }`}
                          >
                            {
                              codeBadge(result.interpretation.indication.system)
                                .label
                            }
                          </span>
                          <span className="text-(--text-secondary) font-mono">
                            {result.interpretation.indication.code}
                          </span>
                          {result.interpretation.indication.icd10 && (
                            <>
                              <span
                                className={`px-1.5 py-0.5 rounded ${
                                  codeBadge("icd10").className
                                }`}
                              >
                                ICD-10
                              </span>
                              <span className="text-(--text-secondary) font-mono">
                                {result.interpretation.indication.icd10}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-red-300/80 flex items-center gap-1.5">
                        <AlertTriangle size={12} />
                        {result.interpretation.raw?.indicationText
                          ? t('"{text}": not in glossary', {
                              text: result.interpretation.raw.indicationText,
                            })
                          : t("No indication detected")}
                      </div>
                    )}
                  </div>
                  {/* Side effect */}
                  <div className="bg-(--surface-2)/50 border border-(--border)/50 rounded-lg p-3">
                    <div className="flex items-center gap-1.5 text-xs text-(--text-secondary) mb-1">
                      <AlertTriangle size={12} className="text-red-400" />
                      {t("Side-effect (measured)")}
                    </div>
                    {result.interpretation.sideEffect ? (
                      <div className="space-y-1">
                        <div className="text-sm font-medium text-(--text-primary)">
                          {result.interpretation.sideEffect.display}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 rounded ${
                              codeBadge(result.interpretation.sideEffect.system)
                                .className
                            }`}
                          >
                            {
                              codeBadge(result.interpretation.sideEffect.system)
                                .label
                            }
                          </span>
                          <span className="text-(--text-secondary) font-mono">
                            {result.interpretation.sideEffect.code}
                          </span>
                          {result.interpretation.sideEffect.icd10 && (
                            <>
                              <span
                                className={`px-1.5 py-0.5 rounded ${
                                  codeBadge("icd10").className
                                }`}
                              >
                                ICD-10
                              </span>
                              <span className="text-(--text-secondary) font-mono">
                                {result.interpretation.sideEffect.icd10}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-red-300/80 flex items-center gap-1.5">
                        <AlertTriangle size={12} />
                        {result.interpretation.raw?.sideEffectText
                          ? t('"{text}": not in glossary', {
                              text: result.interpretation.raw.sideEffectText,
                            })
                          : t("No side-effect detected")}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Data quality snapshot (issue #19) — cohort + global */}
            {result.dataQuality && (
              <div className="bg-(--surface) border border-(--border) rounded-lg p-4">
                <div className="flex items-center gap-2 mb-3">
                  <Database size={14} className="text-(--accent-l5)" />
                  <h3 className="text-sm font-medium text-(--text-primary)">
                    {t("Data quality for this question")}
                  </h3>
                  <span
                    className="text-xs text-(--text-secondary) cursor-help"
                    title={t(
                      "Share of Condition nodes with a CODED_BY SnomedConcept link, and MedicationRequest nodes with a CODED_BY RxNormConcept link. High coverage means the cohort filter is reliable.",
                    )}
                  >
                    {t("(hover for details)")}
                  </span>
                </div>

                {/* Cohort-scoped (preferred when we have a cohort) */}
                {result.dataQuality.cohortSize !== undefined && (
                  <div className="mb-4">
                    <div className="text-xs text-(--text-secondary) mb-2 flex items-center gap-1.5">
                      <span className="inline-block w-1.5 h-1.5 rounded-full bg-(--accent-l3)"></span>
                      {t("In this cohort")}
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
                      <div>
                        <div className="text-(--text-secondary)">
                          {t("Cohort size")}
                        </div>
                        <div className="text-lg font-semibold text-(--accent-l3)">
                          {result.dataQuality.cohortSize.toLocaleString()}
                        </div>
                      </div>
                      <div>
                        <div className="text-(--text-secondary)">
                          {t("Conditions")}
                        </div>
                        <div className="text-lg font-semibold text-(--text-primary)">
                          {(
                            result.dataQuality.cohortConditions ?? 0
                          ).toLocaleString()}
                        </div>
                      </div>
                      <div>
                        <div className="text-(--text-secondary)">
                          {t("Med requests")}
                        </div>
                        <div className="text-lg font-semibold text-(--text-primary)">
                          {(
                            result.dataQuality.cohortMedicationRequests ?? 0
                          ).toLocaleString()}
                        </div>
                      </div>
                      <div>
                        <div className="text-(--text-secondary)">
                          {t("SNOMED coverage")}
                        </div>
                        <div className="text-lg font-semibold text-(--accent-l5)">
                          {(
                            result.dataQuality.cohortSnomedCoveragePct ?? 0
                          ).toFixed(1)}
                          %
                        </div>
                      </div>
                      <div>
                        <div className="text-(--text-secondary)">
                          {t("RxNorm coverage")}
                        </div>
                        <div className="text-lg font-semibold text-amber-300">
                          {(
                            result.dataQuality.cohortRxnormCoveragePct ?? 0
                          ).toFixed(1)}
                          %
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {result.dataQuality.cohortWithheldBelow !== undefined && (
                  <p
                    className="mb-4 text-xs text-(--text-secondary) flex items-start gap-1.5"
                    data-testid="cohort-withheld-note"
                  >
                    <Shield size={12} className="mt-0.5 shrink-0" />
                    {t(
                      "This cohort, or its records, number fewer than {k}, so its figures are withheld: they could identify people (k-anonymity).",
                      { k: result.dataQuality.cohortWithheldBelow },
                    )}
                  </p>
                )}

                {/* Global graph coverage — baseline */}
                <div>
                  <div className="text-xs text-(--text-secondary) mb-2 flex items-center gap-1.5">
                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-(--accent-l5)"></span>
                    {t("Across the whole graph")}
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                    <div>
                      <div className="text-(--text-secondary)">
                        {t("SNOMED coverage")}
                      </div>
                      <div className="text-lg font-semibold text-(--accent-l5)">
                        {result.dataQuality.snomedCoveragePct.toFixed(1)}%
                      </div>
                    </div>
                    <div>
                      <div className="text-(--text-secondary)">
                        {t("RxNorm coverage")}
                      </div>
                      <div className="text-lg font-semibold text-amber-300">
                        {result.dataQuality.rxnormCoveragePct.toFixed(1)}%
                      </div>
                    </div>
                    <div>
                      <div className="text-(--text-secondary)">
                        {t("Conditions")}
                      </div>
                      <div className="text-lg font-semibold text-(--text-primary)">
                        {result.dataQuality.totalConditions.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-(--text-secondary)">
                        {t("Medication requests")}
                      </div>
                      <div className="text-lg font-semibold text-(--text-primary)">
                        {result.dataQuality.totalMedicationRequests.toLocaleString()}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Cypher query — annotated sections when the template exposes
                them, otherwise the raw Cypher string. */}
            {showCypher &&
              (result.cypherSections && result.cypherSections.length > 0 ? (
                <div className="space-y-2">
                  {result.cypherSections.map((section, i) => (
                    <div
                      key={i}
                      className={`rounded-lg border p-3 ${
                        section.layer
                          ? LAYER_ACCENT[section.layer].replace(
                              "bg-",
                              "bg-opacity-10 bg-",
                            )
                          : "bg-(--surface) border-(--border)"
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-2">
                        {section.layer && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-xs font-mono border ${
                              LAYER_ACCENT[section.layer]
                            }`}
                          >
                            {section.layer}
                          </span>
                        )}
                        <span className="text-xs font-medium text-(--text-primary)">
                          {section.label}
                        </span>
                      </div>
                      <pre className="text-xs font-mono text-(--text-secondary) overflow-x-auto whitespace-pre-wrap">
                        {section.cypher}
                      </pre>
                    </div>
                  ))}
                </div>
              ) : (
                result.cypher && (
                  <pre className="bg-(--surface) border border-(--border) rounded-lg p-3 text-xs font-mono text-(--text-secondary) overflow-x-auto whitespace-pre-wrap">
                    {result.cypher}
                  </pre>
                )
              ))}

            {/* Error, with the gate's reason and article when it refused */}
            {result.error && (
              <div
                className="bg-red-500/10 border border-red-500/30 rounded-lg p-3 text-sm text-red-300"
                data-testid="nlq-error"
              >
                <div>{result.error}</div>
                {result.reason && (
                  <div className="mt-1 text-red-200/80">{result.reason}</div>
                )}
                {result.article && (
                  <div className="mt-1 text-xs text-red-200/60">
                    {result.article}
                  </div>
                )}
              </div>
            )}

            {/* No match message */}
            {!result.error && result.method === "none" && result.message && (
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 text-sm text-amber-300">
                {result.message}
              </div>
            )}

            {/* Results table */}
            {result.results && result.results.length > 0 && (
              <div className="border border-(--border) rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-(--surface) border-b border-(--border)">
                        {columns.map((col) => (
                          <th
                            key={col}
                            title={
                              col === "score"
                                ? t(
                                    "Lucene relevance score: higher means the node's indexed text matched the query terms more strongly. Not a statistical frequency.",
                                  )
                                : col === "frequencyPct"
                                  ? t(
                                      "Percentage of the cohort that has the side-effect recorded (0 to 100).",
                                    )
                                  : undefined
                            }
                            className="px-4 py-2.5 text-left text-xs font-medium text-(--text-secondary) uppercase tracking-wider"
                          >
                            {col}
                            {(col === "score" || col === "frequencyPct") && (
                              <span className="ml-1 text-gray-500 cursor-help">
                                ⓘ
                              </span>
                            )}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-800/50">
                      {result.results.map((row, i) => (
                        <tr
                          key={i}
                          className="hover:bg-(--surface)/50 transition-colors"
                        >
                          {columns.map((col) => (
                            <td
                              key={col}
                              className="px-4 py-2 text-(--text-primary) whitespace-nowrap"
                            >
                              {formatCellValue(col, row[col])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {result.basis && <AnswerBasis basis={result.basis} />}
          </div>
        )}

        {/* Available templates */}
        {!result && templates.length > 0 && (
          <div className="bg-(--surface)/50 border border-(--border) rounded-lg p-4">
            <h3 className="text-sm font-medium text-(--text-primary) mb-3 flex items-center gap-1.5">
              <Database size={14} className="text-(--accent-l3)" />
              {t("Available Query Templates")}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {templates.map((tpl) => (
                <div
                  key={tpl.name}
                  className="bg-(--surface-2)/50 border border-(--border)/50 rounded-lg p-3"
                >
                  <div className="text-sm font-medium text-(--text-primary)">
                    {tpl.name.replace(/_/g, " ")}
                  </div>
                  <div className="text-xs text-(--text-secondary) mt-1">
                    {tpl.description}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SPE breakdown */}
        {stats?.perSpe && (
          <div className="bg-(--surface)/50 border border-(--border) rounded-lg p-4">
            <h3 className="text-sm font-medium text-(--text-primary) mb-3 flex items-center gap-1.5">
              <Globe size={14} className="text-(--accent-l1)" />
              {t("Secure Processing Environments")}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {stats.perSpe.map((spe) => (
                <div
                  key={spe.source}
                  className="bg-(--surface-2)/50 border border-(--border)/50 rounded-lg p-3"
                >
                  <div className="text-sm font-semibold text-(--text-primary) mb-2">
                    {spe.source}
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-(--text-secondary)">
                        {t("Patients:")}{" "}
                      </span>
                      <span className="text-(--accent-l3)">
                        {formatCount(spe.patients)}
                      </span>
                    </div>
                    <div>
                      <span className="text-(--text-secondary)">
                        {t("Encounters:")}{" "}
                      </span>
                      <span className="text-(--accent-l4)">
                        {formatCount(spe.encounters)}
                      </span>
                    </div>
                    <div>
                      <span className="text-(--text-secondary)">
                        {t("Conditions:")}{" "}
                      </span>
                      <span className="text-(--accent-l5)">
                        {formatCount(spe.conditions)}
                      </span>
                    </div>
                    <div>
                      <span className="text-(--text-secondary)">
                        {t("Observations:")}{" "}
                      </span>
                      <span className="text-(--accent-l1)">
                        {formatCount(spe.observations)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {(stats.filtered ?? 0) > 0 && (
              <p
                className="text-xs text-(--text-secondary) mt-3"
                data-testid="stats-k-anonymity-note"
              >
                {t(
                  "Counts below {k} are shown as <{k}, and a share computed from one goes with it, so no one can be singled out (k-anonymity).",
                  { k: stats.minKApplied ?? 0 },
                )}
              </p>
            )}
          </div>
        )}

        {/* Query history */}
        {history.length > 1 && (
          <div className="bg-(--surface)/50 border border-(--border) rounded-lg p-4">
            <h3 className="text-sm font-medium text-(--text-primary) mb-3">
              {t("Recent Queries")}
            </h3>
            <div className="space-y-2">
              {history.slice(1).map((h, i) => (
                <button
                  key={i}
                  onClick={() => handleExampleClick(h.question)}
                  className="w-full text-left px-3 py-2 rounded-sm bg-(--surface-2)/50 border border-(--border)/50 text-xs text-(--text-secondary) hover:text-(--text-primary) hover:border-gray-600 transition-colors flex items-center justify-between"
                >
                  <span className="truncate">{h.question}</span>
                  <span className="text-gray-600 shrink-0 ml-2">
                    {h.totalRows === 1
                      ? t("1 row")
                      : t("{n} rows", { n: h.totalRows })}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
