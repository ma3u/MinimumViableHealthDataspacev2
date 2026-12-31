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
import {
  matchesVariable,
  variableChoices,
  type VariableTable,
} from "@/lib/catalog-variables";
import VariableFilter from "@/components/VariableFilter";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import PageIntro from "@/components/PageIntro";
import { useT } from "@/lib/i18n/translate";
import {
  Loader2,
  Search,
  Database,
  BookOpen,
  ChevronDown,
  ChevronUp,
  FileSignature,
  Network,
  ExternalLink,
} from "lucide-react";

interface Asset {
  "@id": string;
  "edc:name"?: string;
  "edc:description"?: string;
  "edc:contenttype"?: string;
  name?: string;
  description?: string;
  contenttype?: string;
  properties?: {
    name?: string;
    description?: string;
    contenttype?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/** Resolve an asset field checking normalised, edc:*, and properties.* locations. */
function assetField(
  a: Asset,
  field: "name" | "description" | "contenttype",
): string {
  return (
    ((a[field] as string) ||
      (a[`edc:${field}`] as string) ||
      a.properties?.[field] ||
      (field === "name" ? a["@id"] : "")) ??
    ""
  );
}

interface ParticipantAssets {
  participantId: string;
  identity: string;
  assets: Asset[];
}

interface CatalogEntry {
  id: string;
  title: string;
  description: string;
  license: string;
  conformsTo: string;
  publisher: string;
  theme: string;
  datasetType: string;
  legalBasis: string;
  recordCount: number;
  /** healthdcatap:hasVariables: the tables and columns of the dataset. */
  variables?: VariableTable[];
}

type Tab = "all" | "assets" | "catalog";

/** Keyword-based matching: every non-date keyword in the query must appear in the text. */
function keywordMatch(text: string, query: string): boolean {
  const words = query
    .toLowerCase()
    .split(/[\s,;]+/)
    .filter((w) => w.length >= 2 && !/^\d{4}-\d{2}/.test(w));
  if (words.length === 0) return true;
  const lc = text.toLowerCase();
  return words.some((w) => lc.includes(w));
}

export default function DataDiscoverPage() {
  const tc = useT("common");
  return (
    <Suspense
      fallback={
        <div className="flex items-center gap-2 text-(--text-secondary) p-10">
          <Loader2 size={16} className="animate-spin" />
          {tc("Loading…")}
        </div>
      }
    >
      <DataDiscoverContent />
    </Suspense>
  );
}

function DataDiscoverContent() {
  const t = useT("research");
  const tn = useT("nav");
  const [groups, setGroups] = useState<ParticipantAssets[]>([]);
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const searchParams = useSearchParams();
  const [filter, setFilter] = useState(searchParams.get("search") ?? "");
  // A variable the dataset must offer (HealthDCAT-AP Release 9, #1480).
  const [variable, setVariable] = useState(searchParams.get("variable") ?? "");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("all");

  useEffect(() => {
    Promise.all([
      fetchApi("/api/assets")
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
      fetchApi("/api/catalog")
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
    ]).then(([assetData, catalogData]) => {
      setGroups(
        Array.isArray(assetData) ? assetData : assetData.participants || [],
      );
      setCatalog(Array.isArray(catalogData) ? catalogData : []);
      setLoading(false);
    });
  }, []);

  // Flatten all assets for filtering
  const allAssets = groups.flatMap((g) =>
    (g.assets || []).map((a) => ({
      ...a,
      _participantId: g.participantId,
      _identity: g.identity,
    })),
  );

  // An EDC asset declares no variables, so a variable filter leaves only
  // the HealthDCAT-AP datasets that offer it.
  const visibleAssets = variable.trim()
    ? []
    : filter
      ? allAssets.filter(
          (a) =>
            keywordMatch(assetField(a, "name"), filter) ||
            keywordMatch(assetField(a, "description"), filter) ||
            keywordMatch(a["@id"] ?? "", filter),
        )
      : allAssets;

  const visibleCatalog = (
    filter
      ? catalog.filter(
          (c) =>
            keywordMatch(c.title ?? "", filter) ||
            keywordMatch(c.description ?? "", filter) ||
            keywordMatch(c.theme ?? "", filter) ||
            keywordMatch(c.publisher ?? "", filter),
        )
      : catalog
  ).filter((c) => matchesVariable(c.variables, variable));
  const variableChoicesList = variableChoices(catalog);

  const showAssets = tab === "all" || tab === "assets";
  const showCatalog = tab === "all" || tab === "catalog";
  const totalMatching =
    (showAssets ? visibleAssets.length : 0) +
    (showCatalog ? visibleCatalog.length : 0);

  return (
    <div className="min-h-screen bg-(--bg)">
      <div className="max-w-5xl mx-auto px-6 py-10">
        <PageIntro
          title={t("Discover Data")}
          icon={Search}
          description={t(
            "Browse available data assets and HealthDCAT-AP datasets across all dataspace participants. Search by name, description, theme, or FHIR resource type to find datasets, then negotiate access.",
          )}
          prevStep={{ href: "/data/share", label: tn("Share Data") }}
          nextStep={{ href: "/negotiate", label: t("Negotiate Contract") }}
          infoText={t(
            "EDC assets come from the federated catalog; HealthDCAT-AP entries describe datasets using the European health metadata standard. Search uses keyword matching: each word is matched independently.",
          )}
          docLink={{ href: "/docs/user-guide", label: tn("User Guide") }}
        />

        {/* Search bar */}
        <div className="relative mb-4">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-(--text-secondary)"
          />
          <input
            type="search"
            placeholder={t("Search by name, theme, FHIR type, publisher…")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="w-full pl-10 pr-3 py-2 bg-(--surface-2) border border-(--border-ui) rounded-sm text-sm outline-hidden focus:border-layer2"
          />
        </div>

        {/* Variable filter (healthdcatap:hasVariables) */}
        <div className="mb-4">
          <VariableFilter
            id="discover-variable"
            choices={variableChoicesList}
            value={variable}
            onChange={setVariable}
            labelClassName="block text-xs font-medium text-(--text-secondary) mb-1"
            selectClassName="w-full px-3 py-2 bg-(--surface-2) border border-(--border-ui) rounded-sm text-sm outline-hidden focus:border-layer2"
          />
          {variable.trim() && (
            <p
              className="mt-1 text-xs text-(--text-secondary)"
              data-testid="variable-filter-note"
            >
              {t(
                "Only HealthDCAT-AP datasets are shown: EDC assets do not say which data they contain.",
              )}
            </p>
          )}
        </div>

        {/* Tabs */}
        <div className="flex gap-1 mb-4 border-b border-(--border)">
          {(
            [
              { key: "all", label: t("All") },
              { key: "assets", label: t("EDC Assets") },
              { key: "catalog", label: "HealthDCAT-AP" },
            ] as { key: Tab; label: string }[]
          ).map((item) => (
            <button
              key={item.key}
              onClick={() => setTab(item.key)}
              className={`px-4 py-2 text-xs font-medium border-b-2 -mb-px transition-colors ${
                tab === item.key
                  ? "border-layer2 text-teal-800 dark:text-teal-300"
                  : "border-transparent text-(--text-secondary) hover:text-(--text-primary)"
              }`}
            >
              {item.label}
              {!loading && (
                <span className="ml-1 text-(--text-secondary)">
                  (
                  {item.key === "all"
                    ? totalMatching
                    : item.key === "assets"
                      ? visibleAssets.length
                      : visibleCatalog.length}
                  )
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Stats bar */}
        {!loading && (
          <div className="flex gap-4 mb-6 text-xs text-(--text-secondary)">
            <span>
              {groups.length === 1
                ? t("{n} participant", { n: groups.length })
                : t("{n} participants", { n: groups.length })}
            </span>
            <span>·</span>
            <span>{t("{n} EDC assets", { n: allAssets.length })}</span>
            <span>·</span>
            <span>
              {t("{n} HealthDCAT-AP datasets", { n: catalog.length })}
            </span>
            {(filter || variable.trim()) && (
              <>
                <span>·</span>
                <span>{t("{n} matching", { n: totalMatching })}</span>
              </>
            )}
          </div>
        )}

        {loading ? (
          <div className="flex items-center gap-2 text-(--text-secondary)">
            <Loader2 size={16} className="animate-spin" />
            {t("Querying federated catalog…")}
          </div>
        ) : totalMatching === 0 ? (
          <div className="text-center py-12">
            <Database
              size={40}
              className="text-(--text-secondary) mx-auto mb-4"
            />
            <p className="text-(--text-secondary)">
              {filter || variable.trim()
                ? t("No datasets match your search")
                : t("No datasets available")}
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {/* HealthDCAT-AP Catalog Section */}
            {showCatalog && visibleCatalog.length > 0 && (
              <div>
                {tab === "all" && (
                  <h2 className="text-xs font-semibold uppercase text-(--text-secondary) mb-3 flex items-center gap-1.5">
                    <BookOpen size={12} />
                    {t("HealthDCAT-AP Datasets ({n})", {
                      n: visibleCatalog.length,
                    })}
                  </h2>
                )}
                <div className="grid gap-3">
                  {visibleCatalog.map((c) => {
                    const isOpen = expanded === c.id;
                    return (
                      <div
                        key={c.id}
                        className={`border rounded-xl transition-colors ${
                          isOpen
                            ? "border-purple-500 bg-(--surface)/60"
                            : "border-(--border) hover:border-purple-500"
                        }`}
                      >
                        <button
                          className="w-full text-left p-4"
                          aria-expanded={isOpen}
                          onClick={() => setExpanded(isOpen ? null : c.id)}
                        >
                          <div className="flex items-start justify-between gap-4">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <BookOpen
                                  size={14}
                                  className="text-(--accent) shrink-0"
                                />
                                <h3 className="font-semibold text-sm text-(--accent)">
                                  {c.title}
                                </h3>
                              </div>
                              {c.description && (
                                <p className="text-xs text-(--text-secondary) mt-0.5 ml-5 line-clamp-2">
                                  {c.description}
                                </p>
                              )}
                              <div className="flex flex-wrap gap-2 mt-1.5 ml-5">
                                {c.publisher && (
                                  <span className="text-xs text-(--text-secondary)">
                                    {c.publisher}
                                  </span>
                                )}
                                {c.theme && (
                                  <span className="text-xs bg-purple-100 dark:bg-purple-900/40 text-purple-800 dark:text-purple-300 px-1.5 py-0.5 rounded-sm">
                                    {c.theme}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {c.datasetType && (
                                <span className="text-xs bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 px-2 py-0.5 rounded-full">
                                  {c.datasetType}
                                </span>
                              )}
                              {isOpen ? (
                                <ChevronUp
                                  size={16}
                                  className="text-(--text-secondary)"
                                />
                              ) : (
                                <ChevronDown
                                  size={16}
                                  className="text-(--text-secondary)"
                                />
                              )}
                            </div>
                          </div>
                        </button>

                        {isOpen && (
                          <div className="px-4 pb-4 border-t border-(--border) pt-3">
                            <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 mb-3">
                              {c.license && (
                                <div className="text-xs">
                                  <span className="text-(--text-secondary)">
                                    {t("License:")}
                                  </span>{" "}
                                  <span className="text-(--text-primary)">
                                    {c.license}
                                  </span>
                                </div>
                              )}
                              {c.legalBasis && (
                                <div className="text-xs">
                                  <span className="text-(--text-secondary)">
                                    {t("Legal Basis:")}
                                  </span>{" "}
                                  <span className="text-(--text-primary)">
                                    {c.legalBasis}
                                  </span>
                                </div>
                              )}
                              {c.conformsTo && (
                                <div className="text-xs">
                                  <span className="text-(--text-secondary)">
                                    {t("Conforms To:")}
                                  </span>{" "}
                                  <a
                                    href={c.conformsTo}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-(--accent) hover:underline inline-flex items-center gap-0.5"
                                  >
                                    {c.conformsTo
                                      .replace(/^https?:\/\//, "")
                                      .slice(0, 40)}
                                    <ExternalLink size={10} />
                                  </a>
                                </div>
                              )}
                              {c.recordCount != null && (
                                <div className="text-xs">
                                  <span className="text-(--text-secondary)">
                                    {t("Records:")}
                                  </span>{" "}
                                  <span className="text-(--text-primary)">
                                    {c.recordCount.toLocaleString()}
                                  </span>
                                </div>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-3">
                              <Link
                                href={`/catalog?search=${encodeURIComponent(
                                  c.title,
                                )}`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-purple-600 text-white rounded-sm text-xs font-medium hover:bg-purple-500"
                              >
                                <BookOpen size={14} />
                                {t("View in Catalog")}
                              </Link>
                              <Link
                                href={`/graph?highlight=${encodeURIComponent(
                                  c.title,
                                )}`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-(--border-ui) text-(--text-primary) rounded-sm text-xs font-medium hover:border-purple-500 hover:text-(--accent) transition-colors"
                              >
                                <Network size={14} />
                                {t("View in Graph")}
                              </Link>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* EDC Assets Section */}
            {showAssets && visibleAssets.length > 0 && (
              <div>
                {tab === "all" && (
                  <h2 className="text-xs font-semibold uppercase text-(--text-secondary) mb-3 flex items-center gap-1.5">
                    <Database size={12} />
                    {t("EDC Data Assets ({n})", { n: visibleAssets.length })}
                  </h2>
                )}
                <div className="grid gap-3">
                  {visibleAssets.map((a, idx) => {
                    const id = a["@id"] || `asset-${idx}`;
                    const uniqueKey = `${a._participantId ?? idx}-${id}`;
                    const isOpen = expanded === id;
                    return (
                      <div
                        key={uniqueKey}
                        className={`border rounded-xl transition-colors ${
                          isOpen
                            ? "border-layer2 bg-(--surface)/60"
                            : "border-(--border) hover:border-layer2"
                        }`}
                      >
                        <button
                          className="w-full text-left p-4"
                          aria-expanded={isOpen}
                          onClick={() => setExpanded(isOpen ? null : id)}
                        >
                          <div className="flex items-start justify-between gap-4">
                            <div className="flex-1 min-w-0">
                              <h3 className="font-semibold text-sm text-teal-800 dark:text-teal-300">
                                {assetField(a, "name")}
                              </h3>
                              {assetField(a, "description") && (
                                <p className="text-xs text-(--text-secondary) mt-0.5 line-clamp-2">
                                  {assetField(a, "description")}
                                </p>
                              )}
                              <p className="text-xs text-(--text-secondary) mt-1">
                                {t("Provider:")}{" "}
                                {a._identity
                                  ?.replace("did:web:", "")
                                  .replace(/%3A/g, ":") ||
                                  a._participantId?.slice(0, 12)}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {assetField(a, "contenttype") && (
                                <span className="text-xs bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 px-2 py-0.5 rounded-full">
                                  {assetField(a, "contenttype")}
                                </span>
                              )}
                              {isOpen ? (
                                <ChevronUp
                                  size={16}
                                  className="text-(--text-secondary)"
                                />
                              ) : (
                                <ChevronDown
                                  size={16}
                                  className="text-(--text-secondary)"
                                />
                              )}
                            </div>
                          </div>
                        </button>

                        {isOpen && (
                          <div className="px-4 pb-4 border-t border-(--border) pt-3">
                            <pre className="text-xs text-(--text-secondary) overflow-auto max-h-48 mb-3">
                              {JSON.stringify(a, null, 2)}
                            </pre>
                            <div className="flex flex-wrap gap-3">
                              <Link
                                // The DID goes with the context id: the
                                // negotiate page asks the provider by its
                                // identity, and a context id (a UUID on the
                                // EDC 1.0 stack) does not give it.
                                href={`/negotiate?${new URLSearchParams({
                                  assetId: a["@id"],
                                  providerId: a._participantId,
                                  ...(a._identity
                                    ? { providerDid: a._identity }
                                    : {}),
                                })}`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-(--accent) text-white dark:text-gray-900 rounded-sm text-xs font-medium hover:bg-(--accent-hover)"
                              >
                                <FileSignature size={14} />
                                {t("Negotiate Access")}
                              </Link>
                              <Link
                                href={`/graph?highlight=${encodeURIComponent(
                                  assetField(a, "name"),
                                )}`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-(--border-ui) text-(--text-primary) rounded-sm text-xs font-medium hover:border-layer2 hover:text-teal-800 dark:hover:text-teal-300 transition-colors"
                              >
                                <Network size={14} />
                                {t("View in Graph")}
                              </Link>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
