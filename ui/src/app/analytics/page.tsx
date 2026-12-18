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
  Activity,
  Pill,
  FlaskConical,
  Users,
  Calendar,
  BarChart2,
  Scissors,
} from "lucide-react";
import PageIntro from "@/components/PageIntro";
import { useT } from "@/lib/i18n/translate";

interface AnalyticsData {
  summary: {
    persons: number;
    conditions: number;
    drugs: number;
    measurements: number;
    procedures: number;
    visits: number;
  };
  topConditions: { label: string; count: number }[];
  topDrugs: { label: string; count: number }[];
  topMeasurements: { label: string; count: number }[];
  topProcedures: { label: string; count: number }[];
  genderBreakdown: { gender: string; count: number }[];
  /** The data permit a data user's analysis ran under (Art. 68); null for exempt roles. */
  permit?: {
    permitId: string | null;
    datasetId: string | null;
    purpose: string | null;
    validUntil: string | null;
    article: string;
  } | null;
}

/** The message of a refusal at the permit gate, or the plain status. */
async function describeFailure(r: Response): Promise<string> {
  const body = (await r.json().catch(() => null)) as {
    error?: string;
    reason?: string;
    article?: string;
  } | null;
  if (body?.error && body.reason) {
    return `${body.error}. ${body.reason}${
      body.article ? ` (${body.article})` : ""
    }`;
  }
  return body?.error ?? `HTTP ${r.status}`;
}

const LAYER_COLORS = {
  condition: "bg-layer3",
  drug: "bg-layer4",
  measurement: "bg-layer5",
  procedure: "bg-layer1",
  neutral: "bg-layer2",
};

function HorizontalBar({
  label,
  count,
  maxCount,
  colorClass,
}: {
  label: string;
  count: number;
  maxCount: number;
  colorClass: string;
}) {
  const pct = maxCount > 0 ? Math.round((count / maxCount) * 100) : 0;
  const shortLabel = label.length > 55 ? label.slice(0, 52) + "…" : label;
  return (
    <div className="flex items-center gap-3 py-1">
      <span
        className="text-xs text-(--text-secondary) text-right shrink-0"
        style={{ width: "260px", minWidth: "260px" }}
        title={label}
      >
        {shortLabel}
      </span>
      <div className="flex-1 bg-(--surface-2) rounded-full h-4 overflow-hidden">
        <div
          className={`${colorClass} h-4 rounded-full transition-all`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="text-xs text-(--text-primary) shrink-0 w-12 text-right">
        {count.toLocaleString()}
      </span>
    </div>
  );
}

function BarSection({
  title,
  icon: Icon,
  data,
  colorClass,
  loading,
}: {
  title: string;
  icon: React.ElementType;
  data: { label: string; count: number }[];
  colorClass: string;
  loading: boolean;
}) {
  const t = useT("research");
  const tc = useT("common");
  const maxCount = data[0]?.count ?? 1;
  return (
    <section className="bg-(--surface) border border-(--border) rounded-xl p-5">
      <div className="flex items-center gap-2 mb-4">
        <Icon size={16} className="text-(--text-secondary)" />
        <h2 className="font-semibold text-sm text-(--text-primary)">{title}</h2>
      </div>
      {loading ? (
        <div className="text-(--text-secondary) text-xs">{tc("Loading…")}</div>
      ) : data.length === 0 ? (
        <div className="text-(--text-secondary) text-xs">{t("No data")}</div>
      ) : (
        <div className="flex flex-col gap-1">
          {data.map((d, i) => (
            <HorizontalBar
              key={i}
              label={d.label}
              count={d.count}
              maxCount={maxCount}
              colorClass={colorClass}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export default function AnalyticsPage() {
  const t = useT("research");
  const tn = useT("nav");
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchApi("/api/analytics")
      .then(async (r) => {
        if (!r.ok) throw new Error(await describeFailure(r));
        return r.json();
      })
      .then((d) => {
        setData(d);
        setLoading(false);
      })
      .catch((e) => {
        setError(e.message);
        setLoading(false);
      });
  }, []);

  const summary = data?.summary;

  const statCards = [
    {
      label: t("Patients"),
      value: summary?.persons,
      icon: Users,
      color: "text-blue-800 dark:text-blue-300",
    },
    {
      label: t("Conditions"),
      value: summary?.conditions,
      icon: Activity,
      color: "text-green-800 dark:text-green-300",
    },
    {
      label: t("Drug Exposures"),
      value: summary?.drugs,
      icon: Pill,
      color: "text-amber-800 dark:text-amber-300",
    },
    {
      label: t("Procedures"),
      value: summary?.procedures,
      icon: Scissors,
      color: "text-blue-800 dark:text-blue-300",
    },
    {
      label: t("Measurements"),
      value: summary?.measurements,
      icon: FlaskConical,
      color: "text-purple-800 dark:text-purple-300",
    },
    {
      label: t("Visits"),
      value: summary?.visits,
      icon: Calendar,
      color: "text-teal-800 dark:text-teal-300",
    },
  ];

  return (
    <div className="min-h-screen bg-(--bg)">
      <div className="max-w-5xl mx-auto px-6 py-10">
        <PageIntro
          title={t("OMOP Research Analytics")}
          icon={BarChart2}
          description={t(
            "Layer 4: OMOP CDM cohort statistics from the Synthea-generated dataset, supporting EHDS Art. 53 secondary-use research. View aggregate counts for persons, conditions, drugs, measurements, and procedures.",
          )}
          prevStep={{ href: "/patient", label: tn("Patient Journey") }}
          nextStep={{ href: "/query", label: t("Natural Language Query") }}
          infoText={t(
            "Analytics are computed from OMOP CDM nodes in Neo4j. The OMOP Common Data Model standardises clinical data across institutions, enabling federated cohort analysis without moving patient-level data.",
          )}
          docLink={{
            href: "https://ohdsi.github.io/CommonDataModel/",
            label: t("OMOP CDM Documentation"),
            external: true,
          }}
        />

        {error && (
          <div
            className="mb-6 p-3 rounded-sm bg-(--role-admin-bg) border border-(--role-admin-border) text-(--role-admin-text) text-sm"
            data-testid="analytics-error"
          >
            {error}
          </div>
        )}

        {data?.permit && (
          <div
            className="mb-6 p-3 rounded-sm bg-(--surface) border border-(--border) text-xs text-(--text-secondary)"
            data-testid="analytics-permit"
          >
            {t("Under data permit")}{" "}
            <span className="font-mono text-(--text-primary)">
              {data.permit.permitId}
            </span>
            {data.permit.datasetId && (
              <> {t("for {dataset}", { dataset: data.permit.datasetId })}</>
            )}
            {data.permit.validUntil && (
              <>
                ,{" "}
                {t("valid until {date}", {
                  date: data.permit.validUntil.slice(0, 10),
                })}
              </>
            )}{" "}
            ({data.permit.article})
          </div>
        )}

        {/* Stat cards */}
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-3 mb-8">
          {statCards.map(({ label, value, icon: Icon, color }) => (
            <div
              key={label}
              className="bg-(--surface) border border-(--border) rounded-xl p-4 flex flex-col gap-1"
            >
              <Icon size={16} className={color} />
              <span className="text-2xl font-bold">
                {loading ? "—" : (value ?? 0).toLocaleString()}
              </span>
              <span className="text-xs text-(--text-secondary)">{label}</span>
            </div>
          ))}
        </div>

        {/* Gender breakdown */}
        {!loading && data?.genderBreakdown && (
          <div className="mb-8 bg-(--surface) border border-(--border) rounded-xl p-5">
            <div className="flex items-center gap-2 mb-3">
              <Users size={16} className="text-(--text-secondary)" />
              <h2 className="font-semibold text-sm text-(--text-primary)">
                {t("Gender Distribution")}
              </h2>
            </div>
            <div className="flex gap-6">
              {data.genderBreakdown.map((g) => {
                const total = data.genderBreakdown.reduce(
                  (s, x) => s + x.count,
                  0,
                );
                const pct = total > 0 ? Math.round((g.count / total) * 100) : 0;
                return (
                  <div
                    key={g.gender}
                    className="flex items-center gap-2 text-sm"
                  >
                    <span
                      className={`inline-block w-3 h-3 rounded-full ${
                        g.gender === "Female" ? "bg-layer3" : "bg-layer4"
                      }`}
                    />
                    <span className="text-(--text-primary)">{t(g.gender)}</span>
                    <span className="text-(--text-secondary)">
                      {g.count.toLocaleString()} ({pct}%)
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Bar chart sections */}
        <div className="flex flex-col gap-6">
          <BarSection
            title={t("Top Conditions (OMOPConditionOccurrence)")}
            icon={Activity}
            data={data?.topConditions ?? []}
            colorClass={LAYER_COLORS.condition}
            loading={loading}
          />
          <BarSection
            title={t("Top Drug Exposures (OMOPDrugExposure)")}
            icon={Pill}
            data={data?.topDrugs ?? []}
            colorClass={LAYER_COLORS.drug}
            loading={loading}
          />
          <BarSection
            title={t("Top Measurements (OMOPMeasurement)")}
            icon={FlaskConical}
            data={data?.topMeasurements ?? []}
            colorClass={LAYER_COLORS.measurement}
            loading={loading}
          />
          <BarSection
            title={t("Top Procedures (OMOPProcedureOccurrence)")}
            icon={Scissors}
            data={data?.topProcedures ?? []}
            colorClass={LAYER_COLORS.procedure}
            loading={loading}
          />
        </div>
      </div>
    </div>
  );
}
