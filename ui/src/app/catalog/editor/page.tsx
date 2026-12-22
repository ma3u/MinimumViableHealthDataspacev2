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
import {
  QualityBadge,
  QualityDetails,
  qualityOf,
  type CatalogQuality,
  type DatasetQuality,
} from "@/components/catalog/QualityScore";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Loader2,
  Save,
  Plus,
  Trash2,
  Edit3,
  BookOpen,
  CheckCircle2,
  AlertCircle,
  Download,
  ExternalLink,
} from "lucide-react";
import PageIntro from "@/components/PageIntro";
import { IS_STATIC } from "@/lib/static-export";
import {
  HEALTH_CATEGORIES,
  minimalDescription,
  toTurtle,
} from "@/lib/healthdcat-ap";
import { useT } from "@/lib/i18n/translate";

/* ── Types ─────────────────────────────────────────── */

interface DatasetEntry {
  id: string;
  title: string;
  description: string;
  license: string;
  conformsTo: string;
  publisher: string;
  theme: string;
  datasetType: string;
  legalBasis: string;
  recordCount: number | null;
  // Extended HealthDCAT-AP fields
  personalData?: boolean;
  sensitiveData?: boolean;
  purpose?: string;
  populationCoverage?: string;
  numberOfUniqueIndividuals?: number | null;
  healthCategories?: string[];
  minTypicalAge?: number | null;
  maxTypicalAge?: number | null;
  publisherType?: string;
  language?: string;
  spatial?: string;
}

type Tab = "browse" | "create";

const EMPTY_ENTRY: Omit<DatasetEntry, "id"> = {
  title: "",
  description: "",
  license: "CC-BY-4.0",
  conformsTo: "http://hl7.org/fhir/R4",
  publisher: "",
  theme: "",
  datasetType: "",
  legalBasis: "EHDS Art. 68 data permit (secondary use)",
  recordCount: null,
  personalData: false,
  sensitiveData: false,
  purpose: "",
  populationCoverage: "",
  numberOfUniqueIndividuals: null,
  healthCategories: [],
  minTypicalAge: null,
  maxTypicalAge: null,
  publisherType: "",
  language: "en",
  spatial: "",
};

// The kinds the graph uses; the seed derives Art. 51 categories from them
// when a holder states none (neo4j/register-healthdcat-ap-r9.cypher).
const DATASET_TYPES = [
  "RegistryData",
  "ClinicalTrial",
  "ObservationalStudy",
  "CohortStudy",
  "OutcomeStudy",
  "SurveyData",
  "SurveillanceData",
  "ResourceData",
  "SafetyData",
  "GenomicData",
  "ImagingData",
  "AnalyticsData",
  "SecondaryUse",
];

const PUBLISHER_TYPES = ["DataHolder", "HDAB", "Researcher", "DataUser"];

// Article numbers of the adopted Regulation (EU) 2025/327
// (docs/ehds-article-numbering.md).
const LEGAL_BASIS_OPTIONS = [
  "EHDS Art. 68 data permit (secondary use)",
  "EHDS Art. 69 health data request (anonymised statistics)",
  "GDPR Art. 9(2)(j) research",
];

// The clinical areas the graph uses; the seed maps them to the HealthDCAT-AP
// health-theme vocabulary.
const THEMES = [
  "Cardiology",
  "Clinical Research",
  "Dentistry",
  "Genomics",
  "Geriatrics",
  "Infectious Disease",
  "Maternal Health",
  "Neurology",
  "Occupational Health",
  "Oncology",
  "Ophthalmology",
  "Paediatrics",
  "Pharmacovigilance",
  "Psychiatry",
  "Rare Diseases",
  "Transplant Medicine",
];

const LICENSES = [
  "CC-BY-4.0",
  "CC-BY-SA-4.0",
  "CC-BY-NC-4.0",
  "CC-BY-NC-SA-4.0",
  "CC0-1.0",
  "MIT",
];

const PUBLISHERS = [
  "AlphaKlinik Berlin",
  "PharmaCo Research AG",
  "MedReg DE",
  "Limburg Medical Centre",
  "Institut de Recherche Santé",
];

/* ── Helpers ───────────────────────────────────────── */

function generateId(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `dataset:${slug || "untitled"}-${Date.now().toString(36)}`;
}

/* ── RDF Turtle export ─────────────────────────────── */

// The Turtle is the proxy's HealthDCAT-AP Release 9 document, the one CI
// validates with the official SHACL, in another syntax (#700). The static
// export has no proxy and writes the page's minimal description instead.

function save(ttl: string, name: string) {
  const blob = new Blob([ttl], { type: "text/turtle" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

async function releaseEight(
  path: string,
): Promise<Record<string, unknown> | null> {
  if (IS_STATIC) return null;
  try {
    const r = await fetchApi(path);
    return r.ok ? ((await r.json()) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Download one dataset's description as RDF Turtle */
async function downloadTurtle(entry: DatasetEntry) {
  const doc =
    (await releaseEight(
      `/api/catalog/jsonld?id=${encodeURIComponent(entry.id)}`,
    )) ?? minimalDescription(entry);
  const slug = entry.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  save(toTurtle(doc), `healthDCATAP_${slug || "dataset"}.ttl`);
}

/** Download the whole catalogue as one RDF Turtle file */
async function downloadAllTurtle(entries: DatasetEntry[]) {
  const doc = (await releaseEight("/api/catalog/jsonld")) ?? {
    ...minimalDescription(entries[0]),
    "@graph": entries.map((e) => {
      const { "@context": _context, ...node } = minimalDescription(e);
      return node;
    }),
  };
  const ts = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z/, "");
  save(toTurtle(doc), `healthDCATAP_RDF_${ts}.ttl`);
}

/* ── Components ────────────────────────────────────── */

function FormField({
  label,
  required,
  help,
  children,
}: {
  label: string;
  required?: boolean;
  help?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="block text-xs font-semibold text-(--text-primary) mb-1">
        {label}
        {required && <span className="text-(--danger-text) ml-1">*</span>}
      </label>
      {children}
      {help && <p className="text-xs text-(--text-secondary) mt-0.5">{help}</p>}
    </div>
  );
}

function SelectField({
  value,
  onChange,
  options,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[];
  placeholder?: string;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full px-3 py-2 bg-(--surface-2) border border-(--border-ui) rounded-sm text-sm text-(--text-primary) outline-hidden focus:border-purple-500"
    >
      {placeholder && (
        <option value="" disabled>
          {placeholder}
        </option>
      )}
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}

function InputField({
  value,
  onChange,
  placeholder,
  type = "text",
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="w-full px-3 py-2 bg-(--surface-2) border border-(--border-ui) rounded-sm text-sm text-(--text-primary) outline-hidden focus:border-purple-500"
    />
  );
}

/* ── Main Page ─────────────────────────────────────── */

export default function DcatApEditorPage() {
  const tm = useT("common");
  return (
    <Suspense
      fallback={
        <div className="flex items-center gap-2 text-(--text-secondary) p-10">
          <Loader2 size={16} className="animate-spin" />
          {tm("Loading…")}
        </div>
      }
    >
      <EditorContent />
    </Suspense>
  );
}

function EditorContent() {
  const t = useT("holder");
  const tc = useT("catalog");
  const tn = useT("nav");
  const th = useT("home");
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<Tab>("browse");
  const [datasets, setDatasets] = useState<DatasetEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Omit<DatasetEntry, "id">>(EMPTY_ENTRY);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  // The score the EU Dataset Catalogue would give each entry (ADR-118).
  const [quality, setQuality] = useState<CatalogQuality | null>(null);
  const [editQuality, setEditQuality] = useState<DatasetQuality | null>(null);

  const loadQuality = useCallback(() => {
    fetchApi("/api/catalog/quality")
      .then((r) => (r.ok ? r.json() : null))
      .then((q: CatalogQuality | null) => {
        if (q && Array.isArray(q.datasets)) setQuality(q);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadQuality();
  }, [loadQuality]);

  // Editing an entry shows every improvement the evaluator lists for it.
  useEffect(() => {
    setEditQuality(null);
    if (!editingId || IS_STATIC || !quality?.available) return;
    let cancelled = false;
    fetchApi(`/api/catalog/quality?id=${encodeURIComponent(editingId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((q: DatasetQuality | null) => {
        if (!cancelled && q && q.rating) setEditQuality(q);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [editingId, quality?.available]);

  const loadCatalog = useCallback(() => {
    fetchApi("/api/catalog")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d) => {
        setDatasets(Array.isArray(d) ? d : []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  // Deep-link: ?edit=<id>
  useEffect(() => {
    const editId = searchParams.get("edit");
    if (editId && datasets.length > 0) {
      const existing = datasets.find((d) => d.id === editId);
      if (existing) {
        startEdit(existing);
      }
    }
  }, [searchParams, datasets]); // eslint-disable-line react-hooks/exhaustive-deps

  function setField<K extends keyof Omit<DatasetEntry, "id">>(
    key: K,
    value: Omit<DatasetEntry, "id">[K],
  ) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function startEdit(entry: DatasetEntry) {
    setEditingId(entry.id);
    setForm({
      title: entry.title ?? "",
      description: entry.description ?? "",
      license: entry.license ?? "CC-BY-4.0",
      conformsTo: entry.conformsTo ?? "",
      publisher: entry.publisher ?? "",
      theme: entry.theme ?? "",
      datasetType: entry.datasetType ?? "",
      legalBasis: entry.legalBasis ?? "",
      recordCount: entry.recordCount ?? null,
      personalData: entry.personalData ?? false,
      sensitiveData: entry.sensitiveData ?? false,
      purpose: entry.purpose ?? "",
      populationCoverage: entry.populationCoverage ?? "",
      numberOfUniqueIndividuals: entry.numberOfUniqueIndividuals ?? null,
      healthCategories: entry.healthCategories ?? [],
      minTypicalAge: entry.minTypicalAge ?? null,
      maxTypicalAge: entry.maxTypicalAge ?? null,
      publisherType: entry.publisherType ?? "",
      language: entry.language ?? "en",
      spatial: entry.spatial ?? "",
    });
    setTab("create");
    setResult(null);
  }

  function startNew() {
    setEditingId(null);
    setForm({ ...EMPTY_ENTRY });
    setTab("create");
    setResult(null);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) return;

    setSaving(true);
    setResult(null);

    const payload = {
      ...(editingId ? { id: editingId } : { id: generateId(form.title) }),
      ...form,
      recordCount: form.recordCount ? Number(form.recordCount) : null,
      numberOfUniqueIndividuals: form.numberOfUniqueIndividuals
        ? Number(form.numberOfUniqueIndividuals)
        : null,
      minTypicalAge: form.minTypicalAge ? Number(form.minTypicalAge) : null,
      maxTypicalAge: form.maxTypicalAge ? Number(form.maxTypicalAge) : null,
    };

    try {
      const res = await fetchApi("/api/catalog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        setResult({
          ok: true,
          message: editingId
            ? t("Dataset metadata updated successfully.")
            : t("Dataset metadata created successfully."),
        });
        setEditingId(null);
        setForm({ ...EMPTY_ENTRY });
        loadCatalog();
        loadQuality();
        setTimeout(() => setTab("browse"), 1500);
      } else {
        const body = await res.text();
        // The API's answer stays as it is; only the fallback is ours.
        setResult({ ok: false, message: body || t("Failed to save.") });
      }
    } catch (err) {
      setResult({
        ok: false,
        message: t("Network error: {message}", {
          message: err instanceof Error ? err.message : String(err),
        }),
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      const res = await fetchApi(`/api/catalog?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        loadCatalog();
      }
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="min-h-screen bg-(--bg)">
      <div className="max-w-5xl mx-auto px-6 py-10">
        <PageIntro
          title={t("HealthDCAT-AP Editor")}
          icon={BookOpen}
          description={t(
            "Create and edit dataset descriptions for EHDS secondary use. The hub serves them in HealthDCAT-AP Release 9, the DCAT-AP 3.0 profile for health data that Implementing Regulation (EU) 2026/2098 makes the form of every dataset description.",
          )}
          prevStep={{ href: "/catalog", label: tn("Dataset Catalog") }}
          nextStep={{ href: "/data/discover", label: th("Discover Data") }}
          infoText={t(
            "Fields marked with * are mandatory in HealthDCAT-AP Release 9. A saved entry gets what Release 9 requires of every dataset (access body, distribution, variables, contact point), so it passes the official validation at once.",
          )}
          docLink={{
            href: "https://data.health.europa.eu/healthdcat-ap/releases/release-9/",
            label: "HealthDCAT-AP Release 9",
            external: true,
          }}
        />

        {/* Tabs + Export actions */}
        <div className="flex items-center gap-2 mb-6 flex-wrap">
          <button
            onClick={() => setTab("browse")}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              tab === "browse"
                ? "bg-purple-600 text-white"
                : "bg-(--surface-2) text-(--text-secondary) hover:text-(--text-primary)"
            }`}
          >
            {t("Browse ({n})", { n: datasets.length })}
          </button>
          <button
            onClick={startNew}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors inline-flex items-center gap-1.5 ${
              tab === "create" && !editingId
                ? "bg-purple-600 text-white"
                : "bg-(--surface-2) text-(--text-secondary) hover:text-(--text-primary)"
            }`}
          >
            <Plus size={14} />
            {t("New Entry")}
          </button>

          <div className="flex-1" />

          {datasets.length > 0 && (
            <button
              onClick={() => downloadAllTurtle(datasets)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-(--badge-active-bg) text-(--badge-active-text) border border-(--badge-active-border) hover:opacity-80 transition-colors"
              title={t(
                "Export the catalogue in HealthDCAT-AP Release 9, as RDF Turtle",
              )}
            >
              <Download size={14} />
              {t("Export All (.ttl)")}
            </button>
          )}
          <a
            href="https://ehds.healthdataportal.eu/editor2/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-(--surface-2) text-(--text-secondary) hover:text-(--text-primary) transition-colors"
            title={t("Open the official EHDS HealthDCAT-AP editor")}
          >
            <ExternalLink size={14} />
            {t("EHDS Editor")}
          </a>
        </div>

        {/* Browse Tab */}
        {tab === "browse" && (
          <div>
            {loading ? (
              <div className="flex items-center gap-2 text-(--text-secondary)">
                <Loader2 size={16} className="animate-spin" />
                {t("Loading catalog…")}
              </div>
            ) : datasets.length === 0 ? (
              <p className="text-(--text-secondary)">
                {t("No HealthDCAT-AP entries yet.")}{" "}
                <button
                  onClick={startNew}
                  className="text-(--accent) hover:underline"
                >
                  {t("Create one")}
                </button>
              </p>
            ) : (
              <div className="grid gap-3">
                {datasets.map((d, idx) => (
                  <div
                    key={d.id ?? `entry-${idx}`}
                    className="border border-(--border) rounded-xl p-4 hover:border-purple-500/50 transition-colors group"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <h3 className="font-semibold text-(--accent) truncate">
                          {d.title || d.id}
                        </h3>
                        <p className="text-xs text-(--text-secondary) mt-0.5 line-clamp-2">
                          {d.description}
                        </p>
                        <div className="flex flex-wrap gap-3 mt-2 text-xs text-(--text-secondary)">
                          {d.publisher && <span>{d.publisher}</span>}
                          {d.theme && (
                            <span className="bg-purple-100 dark:bg-purple-900/30 text-purple-800 dark:text-purple-300 px-1.5 py-0.5 rounded-sm">
                              {d.theme}
                            </span>
                          )}
                          {d.datasetType && (
                            <span className="bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 px-1.5 py-0.5 rounded-sm">
                              {d.datasetType}
                            </span>
                          )}
                          {d.recordCount != null && (
                            <span>
                              {t("{n} records", {
                                n: Number(d.recordCount).toLocaleString(),
                              })}
                            </span>
                          )}
                          <QualityBadge quality={qualityOf(quality, d.id)} />
                        </div>
                      </div>
                      <div className="flex gap-2 shrink-0 opacity-50 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={() => downloadTurtle(d)}
                          className="p-1.5 rounded-sm hover:bg-(--surface-2) text-(--text-secondary) hover:text-green-300"
                          title={t(
                            "Download in HealthDCAT-AP Release 9, as RDF Turtle (.ttl)",
                          )}
                        >
                          <Download size={14} />
                        </button>
                        <button
                          onClick={() => startEdit(d)}
                          className="p-1.5 rounded-sm hover:bg-(--surface-2) text-(--text-secondary) hover:text-(--accent)"
                          title={t("Edit entry")}
                        >
                          <Edit3 size={14} />
                        </button>
                        <button
                          onClick={() => handleDelete(d.id)}
                          className="p-1.5 rounded-sm hover:bg-(--surface-2) text-(--text-secondary) hover:text-(--danger-text)"
                          title={t("Delete entry")}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Create / Edit Tab */}
        {tab === "create" && (
          <form onSubmit={handleSave} className="space-y-6">
            {editingId && (
              <div className="text-xs text-(--text-secondary) bg-(--surface-2)/50 rounded-sm px-3 py-2">
                {t("Editing:")}{" "}
                <span className="text-(--text-primary)">{editingId}</span>
              </div>
            )}

            {/* Section: DCAT-AP Mandatory */}
            <fieldset className="space-y-4">
              <legend className="text-sm font-semibold text-(--accent) border-b border-(--border) pb-1 mb-2">
                {t("DCAT-AP Mandatory Fields")}
              </legend>

              <FormField label={t("Title")} required>
                <InputField
                  value={form.title}
                  onChange={(v) => setField("title", v)}
                  placeholder={t("e.g. Synthetic FHIR R4 Patient Cohort")}
                />
              </FormField>

              <FormField label={t("Description")}>
                <textarea
                  value={form.description}
                  onChange={(e) => setField("description", e.target.value)}
                  placeholder={t(
                    "Describe the dataset contents, coverage and purpose…",
                  )}
                  rows={3}
                  className="w-full px-3 py-2 bg-(--surface-2) border border-(--border-ui) rounded-sm text-sm text-(--text-primary) outline-hidden focus:border-purple-500 resize-y"
                />
              </FormField>

              <div className="grid grid-cols-2 gap-4">
                <FormField label={tc("Publisher")} required>
                  <SelectField
                    value={form.publisher}
                    onChange={(v) => setField("publisher", v)}
                    options={PUBLISHERS}
                    placeholder={t("Select publisher…")}
                  />
                </FormField>

                <FormField
                  label={tc("Theme")}
                  help={t(
                    "Clinical area, mapped to the HealthDCAT-AP health theme",
                  )}
                >
                  <SelectField
                    value={form.theme}
                    onChange={(v) => setField("theme", v)}
                    options={THEMES}
                    placeholder={t("Select theme…")}
                  />
                </FormField>
              </div>

              <FormField
                label={t("Language")}
                help={t("ISO 639-1 code (e.g. en, de, nl, fr)")}
              >
                <InputField
                  value={form.language ?? ""}
                  onChange={(v) => setField("language", v)}
                  placeholder="en"
                />
              </FormField>
            </fieldset>

            {/* Section: DCAT-AP Recommended */}
            <fieldset className="space-y-4">
              <legend className="text-sm font-semibold text-(--accent) border-b border-(--border) pb-1 mb-2">
                {t("DCAT-AP Recommended Fields")}
              </legend>

              <div className="grid grid-cols-2 gap-4">
                <FormField
                  label={tc("Conforms To")}
                  help={t("Standard URI (e.g. {uri})", {
                    uri: "http://hl7.org/fhir/R4",
                  })}
                >
                  <InputField
                    value={form.conformsTo}
                    onChange={(v) => setField("conformsTo", v)}
                    placeholder="http://hl7.org/fhir/R4"
                  />
                </FormField>

                <FormField
                  label={t("Spatial Coverage")}
                  help={t("ISO 3166 country code (e.g. DE, NL, FR)")}
                >
                  <InputField
                    value={form.spatial ?? ""}
                    onChange={(v) => setField("spatial", v)}
                    placeholder="DE"
                  />
                </FormField>
              </div>

              <FormField label={tc("License")}>
                <SelectField
                  value={form.license}
                  onChange={(v) => setField("license", v)}
                  options={LICENSES}
                />
              </FormField>
            </fieldset>

            {/* Section: HealthDCAT-AP Extensions */}
            <fieldset className="space-y-4">
              <legend className="text-sm font-semibold text-(--accent) border-b border-(--border) pb-1 mb-2">
                {t("HealthDCAT-AP Extensions")}
              </legend>

              <div className="grid grid-cols-2 gap-4">
                <FormField label={tc("Dataset Type")}>
                  <SelectField
                    value={form.datasetType}
                    onChange={(v) => setField("datasetType", v)}
                    options={DATASET_TYPES}
                    placeholder={t("Select type…")}
                  />
                </FormField>

                <FormField label={t("Publisher Type")}>
                  <SelectField
                    value={form.publisherType ?? ""}
                    onChange={(v) => setField("publisherType", v)}
                    options={PUBLISHER_TYPES}
                    placeholder={t("Select role…")}
                  />
                </FormField>
              </div>

              <FormField label={t("Legal Basis for Access")}>
                <SelectField
                  value={form.legalBasis}
                  onChange={(v) => setField("legalBasis", v)}
                  options={LEGAL_BASIS_OPTIONS}
                />
              </FormField>

              <FormField
                label={t("Purpose")}
                help={t("Permitted purpose description")}
              >
                <InputField
                  value={form.purpose ?? ""}
                  onChange={(v) => setField("purpose", v)}
                  placeholder={t(
                    "e.g. Secondary use for public health research",
                  )}
                />
              </FormField>

              <FormField label={t("Population Coverage")}>
                <InputField
                  value={form.populationCoverage ?? ""}
                  onChange={(v) => setField("populationCoverage", v)}
                  placeholder={t("e.g. Adult patients (18+) in Berlin region")}
                />
              </FormField>

              <FormField
                label={t("Health categories (Art. 51(1))")}
                required
                help={t(
                  "The categories of electronic health data the dataset holds, as the health data holder states them. Without one, the hub chooses from the dataset type.",
                )}
              >
                <div className="grid sm:grid-cols-2 gap-x-4 gap-y-1 mt-1">
                  {HEALTH_CATEGORIES.map((c) => {
                    const chosen = form.healthCategories ?? [];
                    return (
                      <label
                        key={c.code}
                        className="flex items-start gap-2 text-xs text-(--text-primary)"
                      >
                        <input
                          type="checkbox"
                          checked={chosen.includes(c.code)}
                          onChange={(e) =>
                            setField(
                              "healthCategories",
                              e.target.checked
                                ? [...chosen, c.code]
                                : chosen.filter((x) => x !== c.code),
                            )
                          }
                          className="w-4 h-4 mt-0.5 rounded-sm bg-(--surface-2) border-(--border-ui)"
                        />
                        <span>
                          <span className="font-mono">{c.code}</span>{" "}
                          {/* A library label: __tests__/unit/lib/i18n-holder.test.ts lists them. */}
                          {t(c.label)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </FormField>

              <div className="grid grid-cols-2 gap-4">
                <FormField label={t("Contains Personal Data")}>
                  <div className="flex items-center gap-2 mt-1">
                    <input
                      type="checkbox"
                      checked={form.personalData ?? false}
                      onChange={(e) =>
                        setField("personalData", e.target.checked)
                      }
                      className="w-4 h-4 rounded-sm bg-(--surface-2) border-(--border-ui)"
                    />
                    <span className="text-sm text-(--text-primary)">
                      {t("Yes")}
                    </span>
                  </div>
                </FormField>

                <FormField label={t("Contains Sensitive Data")}>
                  <div className="flex items-center gap-2 mt-1">
                    <input
                      type="checkbox"
                      checked={form.sensitiveData ?? false}
                      onChange={(e) =>
                        setField("sensitiveData", e.target.checked)
                      }
                      className="w-4 h-4 rounded-sm bg-(--surface-2) border-(--border-ui)"
                    />
                    <span className="text-sm text-(--text-primary)">
                      {t("Yes")}
                    </span>
                  </div>
                </FormField>
              </div>
            </fieldset>

            {/* Section: Statistics */}
            <fieldset className="space-y-4">
              <legend className="text-sm font-semibold text-(--accent) border-b border-(--border) pb-1 mb-2">
                {t("Statistics")}
              </legend>

              <div className="grid grid-cols-2 gap-4">
                <FormField label={t("Number of Records")}>
                  <InputField
                    value={form.recordCount?.toString() ?? ""}
                    onChange={(v) =>
                      setField("recordCount", v ? parseInt(v, 10) : null)
                    }
                    placeholder={t("e.g. {example}", { example: "10000" })}
                    type="number"
                  />
                </FormField>

                <FormField label={t("Unique Individuals")}>
                  <InputField
                    value={form.numberOfUniqueIndividuals?.toString() ?? ""}
                    onChange={(v) =>
                      setField(
                        "numberOfUniqueIndividuals",
                        v ? parseInt(v, 10) : null,
                      )
                    }
                    placeholder={t("e.g. {example}", { example: "500" })}
                    type="number"
                  />
                </FormField>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <FormField label={t("Min Typical Age")}>
                  <InputField
                    value={form.minTypicalAge?.toString() ?? ""}
                    onChange={(v) =>
                      setField("minTypicalAge", v ? parseInt(v, 10) : null)
                    }
                    placeholder={t("e.g. {example}", { example: "18" })}
                    type="number"
                  />
                </FormField>

                <FormField label={t("Max Typical Age")}>
                  <InputField
                    value={form.maxTypicalAge?.toString() ?? ""}
                    onChange={(v) =>
                      setField("maxTypicalAge", v ? parseInt(v, 10) : null)
                    }
                    placeholder={t("e.g. {example}", { example: "90" })}
                    type="number"
                  />
                </FormField>
              </div>
            </fieldset>

            {editingId && quality && (
              <QualityDetails
                available={quality.available}
                reason={quality.reason}
                quality={editQuality ?? qualityOf(quality, editingId)}
              />
            )}

            {/* Result message */}
            {result && (
              <div
                className={`flex items-center gap-2 p-3 rounded text-sm ${
                  result.ok
                    ? "bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-300"
                    : "bg-red-100 dark:bg-red-900/30 text-red-800 dark:text-red-300"
                }`}
              >
                {result.ok ? (
                  <CheckCircle2 size={16} />
                ) : (
                  <AlertCircle size={16} />
                )}
                {result.message}
              </div>
            )}

            {/* Actions */}
            <div className="flex gap-3">
              <button
                type="submit"
                disabled={saving || !form.title.trim()}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white rounded-lg text-sm font-medium transition-colors"
              >
                {saving ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Save size={14} />
                )}
                {editingId ? t("Update Entry") : t("Create Entry")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("browse");
                  setEditingId(null);
                  setForm({ ...EMPTY_ENTRY });
                  setResult(null);
                }}
                className="px-5 py-2.5 bg-gray-700 hover:bg-gray-600 text-(--text-primary) rounded-lg text-sm transition-colors"
              >
                {t("Cancel")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
