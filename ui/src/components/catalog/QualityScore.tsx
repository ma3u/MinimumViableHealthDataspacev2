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

/**
 * The metadata quality score the EU Dataset Catalogue gives a dataset
 * (HealthData@EU Release 9, ADR-118). The number comes from DG SANTE's own
 * evaluator, hdeu-mqa-evaluator, through GET /api/catalog/quality; nothing
 * here computes or estimates it.
 */
import { useT } from "@/lib/i18n/translate";

export type QualityRating = "excellent" | "good" | "sufficient";

export interface QualityImprovement {
  indicator: string;
  label: string;
  entity: string;
  property: string;
  pointsLost: number;
}

export interface DatasetQuality {
  id: string;
  aliases?: string[];
  title?: string;
  error?: string;
  profile?: string;
  score?: number;
  display?: string;
  rating?: QualityRating;
  isFinal?: boolean;
  groups?: Record<string, number>;
  preconditions?: {
    met: boolean;
    missing: { indicator?: string; entity?: string; property: string }[];
  };
  improvements?: QualityImprovement[];
  improvementsTotal?: number;
  methodology?: { version: string; iri: string; hash: string };
  assessedAt?: string;
}

export interface CatalogQuality {
  available: boolean;
  reason?: string;
  methodology?: { version: string; iri: string; hash: string };
  datasets: DatasetQuality[];
}

/** The methodology DG SANTE approved, in the evaluator's repository. */
export const MQA_METHODOLOGY_URL =
  "https://code.europa.eu/healthdataeu/healthdataeu-eu-dataset-catalogue/hdeu-mqa/-/blob/main/hdeu-mqa-evaluator/src/main/resources/methodology/methodology-1.0.yaml";

const RATING_STYLE: Record<QualityRating, string> = {
  excellent:
    "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-700",
  good: "bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-900/40 dark:text-sky-300 dark:border-sky-700",
  sufficient:
    "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-700",
};

/** The score of a dataset, found by any id the hub knows it by. */
export function qualityOf(
  quality: CatalogQuality | null,
  datasetId: string,
): DatasetQuality | undefined {
  return quality?.datasets.find(
    (q) => q.id === datasetId || q.aliases?.includes(datasetId),
  );
}

/** A small pill with the score and its rating, for a dataset card. */
export function QualityBadge({ quality }: { quality?: DatasetQuality }) {
  const t = useT("catalog");
  if (!quality?.rating || !quality.display) return null;
  const tip = quality.isFinal
    ? t("EU Dataset Catalogue metadata quality, methodology {version}", {
        version: quality.methodology?.version ?? "1.0",
      })
    : t(
        "EU Dataset Catalogue metadata quality, methodology {version}. Not final: the URLs have not been tested.",
        { version: quality.methodology?.version ?? "1.0" },
      );
  return (
    <span
      data-testid="quality-badge"
      title={tip}
      aria-label={`${t("Metadata quality")} ${quality.display}, ${t(
        quality.rating,
      )}`}
      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border tabular-nums ${
        RATING_STYLE[quality.rating]
      }`}
    >
      {t("Quality")} {quality.display} · {t(quality.rating)}
    </span>
  );
}

/** Score, missing required fields and the improvements worth most points. */
export function QualityDetails({
  quality,
  available,
  reason,
}: {
  quality?: DatasetQuality;
  available: boolean;
  reason?: string;
}) {
  const t = useT("catalog");
  return (
    <section data-testid="quality-details" className="mb-5">
      <h3 className="text-xs font-bold uppercase tracking-wider text-(--text-secondary) mb-2">
        {t("Metadata quality (EU Dataset Catalogue)")}
      </h3>
      {!available ? (
        <p className="text-xs text-(--text-secondary)">
          {t("No quality evaluator runs on this hub.")}
          {reason ? (
            <span className="block mt-1 font-mono">{reason}</span>
          ) : null}
        </p>
      ) : !quality ? (
        <p className="text-xs text-(--text-secondary)">
          {t("This dataset has not been scored.")}
        </p>
      ) : quality.error ? (
        <p className="text-xs text-(--text-secondary)">{quality.error}</p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <QualityBadge quality={quality} />
            {quality.profile && (
              <span className="text-[10px] font-mono text-(--text-secondary)">
                {t("Profile")}: {quality.profile}
              </span>
            )}
            {!quality.isFinal && (
              <span className="text-[10px] text-(--text-secondary)">
                {t("Not final: the URLs have not been tested.")}
              </span>
            )}
          </div>
          {quality.preconditions && !quality.preconditions.met && (
            <div className="text-xs text-amber-800 dark:text-amber-300">
              {t("The EU catalogue would not accept this record yet. Missing:")}{" "}
              <span className="font-mono">
                {quality.preconditions.missing
                  .map((m) => m.property)
                  .join(", ")}
              </span>
            </div>
          )}
          {quality.improvements && quality.improvements.length > 0 && (
            <div>
              <p className="text-xs text-(--text-secondary) mb-1">
                {t("What would raise the score most ({shown} of {total}):", {
                  shown: quality.improvements.length,
                  total:
                    quality.improvementsTotal ?? quality.improvements.length,
                })}
              </p>
              <ul className="space-y-1" data-testid="quality-improvements">
                {quality.improvements.map((i) => (
                  <li
                    key={`${i.indicator}-${i.entity}-${i.property}`}
                    className="flex items-baseline gap-2 text-xs"
                  >
                    <span className="font-mono text-(--text-secondary) w-8 shrink-0">
                      {i.indicator}
                    </span>
                    <span className="text-(--text-primary)">{i.label}</span>
                    <span className="font-mono text-(--text-secondary) break-all">
                      {i.property}
                    </span>
                    <span className="ml-auto tabular-nums text-(--text-secondary) shrink-0">
                      −{Number(i.pointsLost.toFixed(2))}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-[10px] text-(--text-secondary)">
            {t("Scored by DG SANTE's hdeu-mqa-evaluator with")}{" "}
            <a
              href={MQA_METHODOLOGY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-(--accent) hover:underline"
            >
              {t("methodology {version}", {
                version: quality.methodology?.version ?? "1.0",
              })}
            </a>
          </p>
        </div>
      )}
    </section>
  );
}
