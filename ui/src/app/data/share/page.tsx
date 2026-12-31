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
import { useCallback, useEffect, useState } from "react";
import {
  Loader2,
  Upload,
  Database,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  FileJson2,
  Copy,
  Network,
  Activity,
} from "lucide-react";
import AssetDatasetLink from "@/components/AssetDatasetLink";
import PageIntro from "@/components/PageIntro";
import FhirResourceViewer from "@/components/FhirResourceViewer";
import { T, useT } from "@/lib/i18n/translate";
import { actableContexts } from "@/lib/actable-contexts";
import { assetIdFromName } from "@/lib/asset-id";
import {
  DEFAULT_OFFER_TERMS,
  SHARED_SOURCES,
  isOfferTerms,
  isSharedSource,
  type NotOffered,
  type OfferTerms,
  type SharedSource,
} from "@/lib/offer-options";

interface ParticipantCtx {
  "@id": string;
  identity: string;
  state: string;
  /** Whether the session may act as this context (ADR-129). */
  mayActAs?: boolean;
}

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

/** A dataset an asset can be linked to, as /api/assets/datasets lists it. */
interface LinkableDataset {
  datasetId: string;
  title: string;
}

/** The datasets of one participant context; `list` is null when unreadable. */
interface ContextDatasets {
  participantId: string;
  list: LinkableDataset[] | null;
}

type Tab = "existing" | "create";

/* ── Collapsible JSON Tree (syntax-highlighted) ── */

function JsonNode({ data, depth = 0 }: { data: unknown; depth?: number }) {
  const [collapsed, setCollapsed] = useState(depth > 1);

  if (data === null || data === undefined) {
    return <span className="text-(--text-secondary)">null</span>;
  }
  if (typeof data === "boolean") {
    return <span className="text-(--role-hdab-text)">{String(data)}</span>;
  }
  if (typeof data === "number") {
    return <span className="text-(--role-holder-text)">{data}</span>;
  }
  if (typeof data === "string") {
    return <span className="text-(--role-user-text)">&quot;{data}&quot;</span>;
  }

  if (Array.isArray(data)) {
    if (data.length === 0)
      return <span className="text-(--text-secondary)">[]</span>;
    return (
      <span>
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="text-(--text-secondary) hover:text-(--text-primary) inline-flex items-center"
        >
          {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          <span className="text-(--text-secondary) text-xs ml-0.5">
            [{data.length}]
          </span>
        </button>
        {!collapsed && (
          <div className="ml-4 border-l border-(--border) pl-2">
            {data.map((item, i) => (
              <div key={i}>
                <span className="text-gray-600 text-xs mr-1">{i}:</span>
                <JsonNode data={item} depth={depth + 1} />
              </div>
            ))}
          </div>
        )}
      </span>
    );
  }

  if (typeof data === "object") {
    const entries = Object.entries(data as Record<string, unknown>);
    if (entries.length === 0) {
      return <span className="text-(--text-secondary)">{"{}"}</span>;
    }
    return (
      <span>
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="text-(--text-secondary) hover:text-(--text-primary) inline-flex items-center"
        >
          {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          <span className="text-(--text-secondary) text-xs ml-0.5">
            {"{"}
            {entries.length}
            {"}"}
          </span>
        </button>
        {!collapsed && (
          <div className="ml-4 border-l border-(--border) pl-2">
            {entries.map(([key, val]) => (
              <div key={key}>
                <span className="text-(--accent)">{key}</span>
                <span className="text-(--text-secondary)">: </span>
                <JsonNode data={val} depth={depth + 1} />
              </div>
            ))}
          </div>
        )}
      </span>
    );
  }

  return <span>{String(data)}</span>;
}

/* ── Asset Detail Panel ── */

function AssetDetailPanel({
  asset,
  holder,
}: {
  asset: Asset;
  /** The context that holds it, when the session may act as that context. */
  holder?: string;
}) {
  const t = useT("holder");
  const tc = useT("catalog");
  const [viewMode, setViewMode] = useState<"details" | "json" | "fhir">(
    "details",
  );
  const [copied, setCopied] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [fhirBundle, setFhirBundle] = useState<any>(null);
  const [fhirLoading, setFhirLoading] = useState(false);

  const name =
    asset.name || asset["edc:name"] || asset.properties?.name || asset["@id"];
  const desc =
    asset.description ||
    asset["edc:description"] ||
    asset.properties?.description;
  const ct =
    asset.contenttype ||
    asset["edc:contenttype"] ||
    asset.properties?.contenttype;

  const isFhir = String(ct ?? "").includes("fhir");

  // Load FHIR bundle when switching to fhir tab
  const loadFhirBundle = useCallback(async () => {
    if (fhirBundle || fhirLoading) return;
    setFhirLoading(true);
    try {
      // Try to match asset ID to a known FHIR bundle key
      const assetId = String(asset["@id"] ?? "");
      const bundleKey =
        assetId || name?.toString().toLowerCase().replace(/\s+/g, "-");
      const res = await fetch("/mock/fhir_bundles.json");
      if (res.ok) {
        const bundles = await res.json();
        // Try exact match, then prefix match
        const bundle =
          bundles[bundleKey] ??
          bundles[assetId.replace(/^asset:/, "")] ??
          Object.values(bundles).find(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (b: any) => b?.resourceType === "Bundle",
          );
        if (bundle) setFhirBundle(bundle);
      }
    } catch {
      /* ignore — FHIR data unavailable */
    } finally {
      setFhirLoading(false);
    }
  }, [fhirBundle, fhirLoading, asset, name]);

  const copyJson = useCallback(() => {
    navigator.clipboard.writeText(JSON.stringify(asset, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [asset]);

  // Collect extra properties (skip already-displayed ones)
  const skipKeys = new Set([
    "@id",
    "@type",
    "name",
    "description",
    "contenttype",
    "edc:name",
    "edc:description",
    "edc:contenttype",
    "properties",
  ]);
  const extraEntries = Object.entries(asset).filter(([k]) => !skipKeys.has(k));
  const propEntries = asset.properties
    ? Object.entries(asset.properties).filter(
        ([k]) => !["name", "description", "contenttype"].includes(k),
      )
    : [];

  return (
    <div className="border-t border-layer2/30 bg-(--surface)/80">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2 bg-layer2/10 border-b border-layer2/30">
        <div className="flex items-center gap-2">
          <FileJson2 size={14} className="text-teal-800 dark:text-teal-300" />
          <span className="text-xs font-medium text-(--text-primary)">
            {t("Asset Details: {name}", { name: String(name) })}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/graph?highlight=${encodeURIComponent(String(name))}`}
            className="flex items-center gap-1 text-[11px] text-(--accent) hover:underline transition-colors"
          >
            {tc("View in Graph")} <Network size={10} />
          </Link>
        </div>
      </div>

      {/* Summary metadata */}
      <div className="px-4 py-3 border-b border-(--border) grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div>
          <div className="text-[10px] text-(--text-secondary) uppercase tracking-wide">
            {t("Asset ID")}
          </div>
          <div className="text-sm text-(--text-primary) font-mono truncate">
            {asset["@id"]}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-(--text-secondary) uppercase tracking-wide">
            {t("Type")}
          </div>
          <div className="text-sm text-(--text-primary)">
            {String(asset["@type"] || "Asset")}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-(--text-secondary) uppercase tracking-wide">
            {t("Content Type")}
          </div>
          <div className="text-sm text-(--text-primary)">{ct || "—"}</div>
        </div>
        <div>
          <div className="text-[10px] text-(--text-secondary) uppercase tracking-wide">
            {t("Properties")}
          </div>
          <div className="text-sm text-(--text-primary)">
            {t("{n} fields", {
              n: Object.keys(asset.properties || {}).length,
            })}
          </div>
        </div>
      </div>

      {holder && asset["@id"] && (
        <AssetDatasetLink participantId={holder} assetId={asset["@id"]} />
      )}

      {/* Description */}
      {desc && (
        <div className="px-4 py-2 border-b border-(--border)">
          <div className="text-[10px] text-(--text-secondary) uppercase tracking-wide mb-1">
            {t("Description")}
          </div>
          <p className="text-xs text-(--text-primary)">{desc as string}</p>
        </div>
      )}

      {/* View mode tabs & copy */}
      <div className="px-4 py-2 border-b border-(--border) flex items-center justify-between">
        <div className="flex gap-1">
          <button
            onClick={() => setViewMode("details")}
            className={`text-xs px-2.5 py-1 rounded ${
              viewMode === "details"
                ? "bg-layer2/20 text-teal-800 dark:text-teal-300"
                : "text-(--text-secondary) hover:text-(--text-primary)"
            }`}
          >
            {t("Details")}
          </button>
          <button
            onClick={() => setViewMode("json")}
            className={`text-xs px-2.5 py-1 rounded ${
              viewMode === "json"
                ? "bg-layer2/20 text-teal-800 dark:text-teal-300"
                : "text-(--text-secondary) hover:text-(--text-primary)"
            }`}
          >
            {t("Raw JSON")}
          </button>
          {isFhir && (
            <button
              onClick={() => {
                setViewMode("fhir");
                loadFhirBundle();
              }}
              className={`text-xs px-2.5 py-1 rounded inline-flex items-center gap-1 ${
                viewMode === "fhir"
                  ? "bg-(--role-user-bg) text-(--role-user-text)"
                  : "text-(--text-secondary) hover:text-(--text-primary)"
              }`}
            >
              <Activity size={10} />
              {t("FHIR Viewer")}
            </button>
          )}
        </div>
        <button
          onClick={copyJson}
          className="flex items-center gap-1 text-[11px] text-(--text-secondary) hover:text-(--text-primary)"
        >
          <Copy size={10} />
          {copied ? t("Copied!") : t("Copy")}
        </button>
      </div>

      {/* Content */}
      <div className="max-h-[500px] overflow-y-auto">
        {viewMode === "fhir" ? (
          <div className="p-4">
            {fhirLoading ? (
              <div className="flex items-center gap-2 text-(--text-secondary) py-6 justify-center">
                <Loader2 size={14} className="animate-spin" />
                {t("Loading FHIR bundle…")}
              </div>
            ) : fhirBundle ? (
              <FhirResourceViewer
                bundle={fhirBundle}
                title={t("FHIR Resources: {name}", { name: String(name) })}
              />
            ) : (
              <p className="text-(--text-secondary) text-xs text-center py-6">
                {t("No FHIR bundle data available for this asset.")}
              </p>
            )}
          </div>
        ) : viewMode === "details" ? (
          <div className="p-4 space-y-3">
            {/* Extra top-level properties */}
            {extraEntries.length > 0 && (
              <div>
                <div className="text-[10px] text-(--text-secondary) uppercase tracking-wide mb-1.5">
                  {t("EDC Metadata")}
                </div>
                <div className="space-y-1 font-mono text-xs">
                  {extraEntries.map(([k, v]) => (
                    <div key={k} className="flex gap-2">
                      <span className="text-(--accent) shrink-0">{k}:</span>
                      <span className="text-(--role-user-text) truncate">
                        {typeof v === "string" ? v : JSON.stringify(v)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {/* Nested properties */}
            {propEntries.length > 0 && (
              <div>
                <div className="text-[10px] text-(--text-secondary) uppercase tracking-wide mb-1.5">
                  {t("Properties")}
                </div>
                <div className="space-y-1 font-mono text-xs">
                  {propEntries.map(([k, v]) => (
                    <div key={k} className="flex gap-2">
                      <span className="text-(--accent) shrink-0">{k}:</span>
                      <span className="text-(--role-user-text) truncate">
                        {typeof v === "string" ? v : JSON.stringify(v)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="p-4 font-mono text-xs">
            <JsonNode data={asset} depth={0} />
          </div>
        )}
      </div>
    </div>
  );
}

type CreateResult =
  | { ok: true; id: string; offered: boolean; notOffered: NotOffered | null }
  | { ok: false; detail: string };

const assetLabel = (a: Asset) =>
  String(a.name || a["edc:name"] || a.properties?.name || a["@id"]);

/** An asset and its list key, which names the holder too. */
interface HeldAsset {
  key: string;
  participantId?: string;
  asset: Asset;
}

/** One participant context's assets, as /api/assets lists them. */
interface AssetGroup {
  participantId?: string;
  assets?: Asset[];
}

/**
 * Every participant's assets, flattened. /api/assets answers a list of
 * { participantId, identity, assets[] }, or { participants: [...] }.
 * Every clinic is seeded with the same ids (fhir-patient-search), so a list
 * keyed by the id alone left cards behind in the Register New box and
 * opened two panels for one click.
 */
async function loadAssets(): Promise<HeldAsset[]> {
  const res = await fetchApi("/api/assets");
  const data = res.ok ? await res.json() : [];
  const groups: AssetGroup[] = Array.isArray(data)
    ? data
    : data.participants || [];
  const all: HeldAsset[] = [];
  groups.forEach((p, g) => {
    if (!Array.isArray(p.assets)) return;
    p.assets.forEach((asset, i) => {
      const holder = p.participantId ?? `holder-${g}`;
      all.push({
        key: `${holder}/${asset["@id"] ?? i}`,
        participantId: p.participantId,
        asset,
      });
    });
  });
  return all;
}

export default function DataSharePage() {
  const t = useT("holder");
  const tn = useT("nav");
  const th = useT("home");
  const [tab, setTab] = useState<Tab>("existing");
  const [participants, setParticipants] = useState<ParticipantCtx[]>([]);
  const [assets, setAssets] = useState<HeldAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);

  // Form state
  const [selectedCtx, setSelectedCtx] = useState("");
  const [assetName, setAssetName] = useState("");
  const [assetDesc, setAssetDesc] = useState("");
  const [contentType, setContentType] = useState("application/fhir+json");
  // A search of the hub's neo4j-proxy, and the terms of the offer (ADR-141).
  const [source, setSource] = useState<SharedSource>(SHARED_SOURCES[0]);
  const [terms, setTerms] = useState<OfferTerms>(DEFAULT_OFFER_TERMS);
  const [datasets, setDatasets] = useState<ContextDatasets | null>(null);
  const [datasetId, setDatasetId] = useState("");
  const [creating, setCreating] = useState(false);
  const [createResult, setCreateResult] = useState<CreateResult | null>(null);
  // The id the asset will have; the connector keeps it for good.
  const assetId = assetIdFromName(assetName);

  useEffect(() => {
    Promise.all([
      fetchApi("/api/participants").then((r) => (r.ok ? r.json() : [])),
      loadAssets(),
    ])
      .then(([ctx, allAssets]) => {
        // /api/participants returns flat array or { participants: [...] }
        // An asset is registered in a context the session may act as.
        const list: ParticipantCtx[] = actableContexts(
          Array.isArray(ctx) ? ctx : ctx.participants || [],
        );
        setParticipants(list);
        if (list.length > 0) setSelectedCtx(list[0]["@id"]);
        setAssets(allAssets);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  // The datasets the chosen context publishes: an asset is linked to one of
  // them, and a transfer needs a data permit for it (ADR-130).
  useEffect(() => {
    if (!selectedCtx) return;
    let current = true;
    setDatasetId("");
    fetchApi(
      `/api/assets/datasets?participantId=${encodeURIComponent(selectedCtx)}`,
    )
      .then(async (r) => {
        const list: unknown = r.ok ? await r.json() : null;
        return Array.isArray(list) ? (list as LinkableDataset[]) : null;
      })
      .catch(() => null)
      .then((list) => {
        if (current) setDatasets({ participantId: selectedCtx, list });
      });
    return () => {
      current = false;
    };
  }, [selectedCtx]);
  // The answer for another context is not this one's.
  const datasetsLoading = datasets?.participantId !== selectedCtx;
  const ownDatasets = datasetsLoading ? [] : datasets?.list ?? [];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setCreateResult(null);

    try {
      const res = await fetchApi("/api/assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantId: selectedCtx,
          assetId,
          name: assetName.trim(),
          description: assetDesc,
          contentType,
          baseUrl: source,
          policyId: terms,
          datasetId: datasetId || undefined,
        }),
      });

      if (res.ok) {
        // The static build answers { ok: true } and offers nothing.
        const created = await res.json().catch(() => ({}));
        setCreateResult({
          ok: true,
          id: assetId,
          offered: Boolean(created?.offer),
          notOffered:
            created?.notOffered === "no-dataset" ||
            created?.notOffered === "source-not-served"
              ? created.notOffered
              : null,
        });
        setAssetName("");
        setAssetDesc("");
        setDatasetId("");
        // The same list the page opened with, so My Assets shows the new
        // one. It used to read `assets` off the one-participant answer,
        // which is a plain array, and emptied the list instead. A refresh
        // that fails leaves the list as it was: the asset is registered.
        try {
          setAssets(await loadAssets());
        } catch {
          /* keep the list */
        }
      } else {
        const err = await res.json().catch(() => ({}));
        // The API's error stays as it is; only the fallback is ours. The role
        // gate's 403 says no more than "Forbidden": a holder or the operator
        // registers (ADR-137). A refused dataset link keeps its own text.
        const roleRefused =
          res.status === 403 && err.error === "Forbidden" && !err.reason;
        setCreateResult({
          ok: false,
          detail: roleRefused
            ? t(
                "Only a health data holder or the dataspace operator registers data assets.",
              )
            : err.error || t("Creation failed"),
        });
      }
    } catch {
      setCreateResult({ ok: false, detail: t("Failed to create asset") });
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="min-h-screen bg-(--bg)">
      <div className="max-w-5xl mx-auto px-6 py-10">
        <PageIntro
          title={tn("Share Data")}
          icon={Upload}
          description={t(
            "Register data assets for sharing in the EHDS dataspace. An asset linked to a dataset you publish is offered in your dataspace catalogue, where other participants discover it and negotiate access.",
          )}
          prevStep={{
            href: "/credentials",
            label: t("Verifiable Credentials"),
          }}
          nextStep={{ href: "/data/discover", label: th("Discover Data") }}
          infoText={t(
            "Each asset is registered via the EDC management API, with a contract definition that offers it under a standard ODRL policy. A transfer of it needs a data permit for its dataset.",
          )}
          docLink={{ href: "/docs/developer", label: tn("Developer Guide") }}
        />

        {/* Tabs */}
        <div className="flex gap-1 mb-6 border-b border-(--border)">
          {(["existing", "create"] as Tab[]).map((k) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                tab === k
                  ? "border-layer2 text-teal-800 dark:text-teal-300"
                  : "border-transparent text-(--text-secondary) hover:text-(--text-primary)"
              }`}
            >
              {k === "existing" ? t("My Assets") : t("Register New")}
            </button>
          ))}
        </div>

        {tab === "existing" ? (
          loading ? (
            <div className="flex items-center gap-2 text-(--text-secondary)">
              <Loader2 size={16} className="animate-spin" />
              {t("Loading assets…")}
            </div>
          ) : assets.length === 0 ? (
            <div className="text-center py-12">
              <Database size={40} className="text-gray-600 mx-auto mb-4" />
              <p className="text-(--text-secondary)">
                {t("No data assets registered yet")}
              </p>
              <button
                onClick={() => setTab("create")}
                className="mt-3 text-sm text-teal-800 dark:text-teal-300 hover:underline"
              >
                {t("Register your first asset →")}
              </button>
            </div>
          ) : (
            <div className="grid gap-3">
              {assets.map(({ key, participantId, asset: a }) => {
                const isOpen = expanded === key;
                return (
                  <div
                    key={key}
                    className={`border rounded-xl transition-colors ${
                      isOpen
                        ? "border-layer2 bg-(--surface)/60"
                        : "border-(--border) hover:border-layer2"
                    }`}
                  >
                    <button
                      className="w-full text-left p-4"
                      aria-expanded={isOpen}
                      onClick={() => setExpanded(isOpen ? null : key)}
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-medium text-sm text-teal-800 dark:text-teal-300">
                            {a.name ||
                              a["edc:name"] ||
                              a.properties?.name ||
                              a["@id"]}
                          </p>
                          {(a.description ||
                            a["edc:description"] ||
                            a.properties?.description) && (
                            <p className="text-xs text-(--text-secondary) mt-0.5 line-clamp-1">
                              {
                                (a.description ||
                                  a["edc:description"] ||
                                  a.properties?.description) as string
                              }
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {(a.contenttype ||
                            a["edc:contenttype"] ||
                            a.properties?.contenttype) && (
                            <span className="text-xs bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 px-2 py-0.5 rounded-full">
                              {
                                (a.contenttype ||
                                  a["edc:contenttype"] ||
                                  a.properties?.contenttype) as string
                              }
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
                      <AssetDetailPanel
                        asset={a}
                        holder={
                          participants.find(
                            (p) => p["@id"] === participantId,
                          )?.["@id"]
                        }
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : (
          /* Create new asset form */
          <div className="border border-(--border) rounded-xl p-6">
            <div className="flex items-center gap-2 mb-6">
              <Upload size={18} className="text-teal-800 dark:text-teal-300" />
              <h2 className="font-semibold text-sm">
                {t("Register Data Asset")}
              </h2>
            </div>

            {createResult && (
              <div
                className={`mb-4 p-3 rounded text-sm ${
                  createResult.ok
                    ? "bg-(--role-user-bg) border border-(--role-user-border) text-(--role-user-text)"
                    : "bg-(--role-admin-bg) border border-(--role-admin-border) text-(--role-admin-text)"
                }`}
              >
                {createResult.ok ? (
                  <>
                    <CheckCircle2 size={14} className="inline mr-1" />
                    {createResult.offered
                      ? t(
                          "Asset created and offered in the dataspace catalogue:",
                        )
                      : createResult.notOffered === "no-dataset"
                        ? t(
                            "Asset created. Link it to a dataset you publish to offer it:",
                          )
                        : createResult.notOffered === "source-not-served"
                          ? t(
                              "Asset created. Its data source is not a search of the hub, so it is not offered:",
                            )
                          : t("Asset created successfully!")}{" "}
                    <code className="font-mono">{createResult.id}</code>
                  </>
                ) : (
                  t("Error: {detail}", { detail: createResult.detail })
                )}
              </div>
            )}

            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="text-xs text-(--text-secondary) mb-1 block">
                  {t("Participant Context")}
                </label>
                <select
                  aria-label={t("Participant Context")}
                  value={selectedCtx}
                  onChange={(e) => setSelectedCtx(e.target.value)}
                  className="w-full px-3 py-2 bg-(--surface-2) border border-gray-600 rounded-sm text-sm"
                >
                  {participants.map((p) => (
                    <option key={p["@id"]} value={p["@id"]}>
                      {p.identity
                        ?.replace("did:web:", "")
                        .replace(/%3A/g, ":") || p["@id"].slice(0, 16)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="asset-dataset"
                  className="text-xs text-(--text-secondary) mb-1 block"
                >
                  {t("Dataset")}
                </label>
                <select
                  id="asset-dataset"
                  aria-describedby="asset-dataset-hint"
                  value={datasetId}
                  disabled={ownDatasets.length === 0}
                  onChange={(e) => setDatasetId(e.target.value)}
                  className="w-full px-3 py-2 bg-(--surface-2) border border-gray-600 rounded-sm text-sm disabled:opacity-60"
                >
                  <option value="">
                    {datasetsLoading ? t("Loading datasets…") : t("No dataset")}
                  </option>
                  {ownDatasets.map((d) => (
                    <option key={d.datasetId} value={d.datasetId}>
                      {`${d.title} (${d.datasetId})`}
                    </option>
                  ))}
                </select>
                <p
                  id="asset-dataset-hint"
                  data-testid="asset-dataset-hint"
                  className="mt-1 text-xs text-(--text-secondary)"
                >
                  {datasetId
                    ? t(
                        "A transfer of this offer needs a data permit for this dataset. The link cannot be changed here after registering.",
                      )
                    : t(
                        "Without a dataset the asset is registered but not offered, because no data permit can cover a transfer.",
                      )}
                  {!datasetsLoading && datasets?.list === null && (
                    <> {t("Your datasets could not be loaded.")}</>
                  )}
                  {!datasetsLoading && datasets?.list?.length === 0 && (
                    <>
                      {" "}
                      {t(
                        "This participant publishes no dataset in the catalogue yet.",
                      )}
                    </>
                  )}
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-(--text-secondary) mb-1 block">
                    {t("Asset Name")}
                  </label>
                  <input
                    aria-label={t("Asset Name")}
                    type="text"
                    required
                    value={assetName}
                    onChange={(e) => setAssetName(e.target.value)}
                    placeholder={t("e.g. {example}", {
                      example: "fhir-patient-cohort",
                    })}
                    className="w-full px-3 py-2 bg-(--surface-2) border border-gray-600 rounded-sm text-sm outline-hidden focus:border-layer2"
                  />
                  {assetId && (
                    <p
                      data-testid="asset-id-preview"
                      className="mt-1 text-xs text-(--text-secondary)"
                    >
                      <T
                        area="holder"
                        tags={{ code: <code className="font-mono" /> }}
                        vars={{ id: assetId }}
                      >
                        {"Asset ID: <code>{id}</code>"}
                      </T>{" "}
                      {t(
                        "Made from the name. It cannot be changed after registering.",
                      )}
                    </p>
                  )}
                </div>
                <div>
                  <label className="text-xs text-(--text-secondary) mb-1 block">
                    {t("Content Type")}
                  </label>
                  <select
                    aria-label={t("Content Type")}
                    value={contentType}
                    onChange={(e) => setContentType(e.target.value)}
                    className="w-full px-3 py-2 bg-(--surface-2) border border-gray-600 rounded-sm text-sm"
                  >
                    <option value="application/fhir+json">
                      FHIR R4 (application/fhir+json)
                    </option>
                    <option value="application/json">JSON</option>
                    <option value="text/csv">CSV</option>
                    <option value="application/x-ndjson">NDJSON</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs text-(--text-secondary) mb-1 block">
                  {t("Description")}
                </label>
                <textarea
                  value={assetDesc}
                  onChange={(e) => setAssetDesc(e.target.value)}
                  rows={2}
                  placeholder={t("Describe the dataset…")}
                  className="w-full px-3 py-2 bg-(--surface-2) border border-gray-600 rounded-sm text-sm outline-hidden focus:border-layer2"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="asset-source"
                    className="text-xs text-(--text-secondary) mb-1 block"
                  >
                    {t("Data source")}
                  </label>
                  <select
                    id="asset-source"
                    aria-describedby="asset-source-hint"
                    value={source}
                    onChange={(e) => {
                      if (isSharedSource(e.target.value)) {
                        setSource(e.target.value);
                      }
                    }}
                    className="w-full px-3 py-2 bg-(--surface-2) border border-gray-600 rounded-sm text-sm"
                  >
                    <option value="/fhir/Patient">
                      {t("FHIR R4 patients of the dataset")}
                    </option>
                    <option value="/fhir/Observation">
                      {t(
                        "FHIR R4 observations of the dataset, with their patients",
                      )}
                    </option>
                  </select>
                  <p
                    id="asset-source-hint"
                    className="text-xs text-(--text-secondary) mt-1"
                  >
                    {t(
                      "The hub serves the asset from its own search: the patients of the asset's dataset, pseudonymised. It fetches no other address.",
                    )}
                  </p>
                </div>
                <div>
                  <label
                    htmlFor="asset-terms"
                    className="text-xs text-(--text-secondary) mb-1 block"
                  >
                    {t("Terms of the offer")}
                  </label>
                  <select
                    id="asset-terms"
                    aria-describedby="asset-terms-hint"
                    value={terms}
                    onChange={(e) => {
                      if (isOfferTerms(e.target.value)) {
                        setTerms(e.target.value);
                      }
                    }}
                    className="w-full px-3 py-2 bg-(--surface-2) border border-gray-600 rounded-sm text-sm"
                  >
                    <option value="mvhd-ehds-permit-spe">
                      {t("Data permit, in a secure processing environment")}
                    </option>
                    <option value="mvhd-ehds-ai-training">
                      {t(
                        "Data permit for training an AI system, in a secure processing environment",
                      )}
                    </option>
                  </select>
                  <p
                    id="asset-terms-hint"
                    className="text-xs text-(--text-secondary) mt-1"
                  >
                    {t(
                      "Any participant sees the offer. A contract binds these terms, and each transfer needs a data permit for the dataset.",
                    )}
                  </p>
                </div>
              </div>

              <button
                type="submit"
                // The contexts can arrive seconds after the form opens; a
                // submit before that sends no participantId and gets a 400.
                disabled={creating || !selectedCtx}
                className="flex items-center gap-2 px-5 py-2.5 bg-(--accent) text-white dark:text-gray-900 rounded-lg text-sm font-medium hover:bg-(--accent-hover) disabled:opacity-50"
              >
                {creating ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Upload size={16} />
                )}
                {t("Register Asset")}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
