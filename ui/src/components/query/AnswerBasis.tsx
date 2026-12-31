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

import { Info } from "lucide-react";
import { useT } from "@/lib/i18n/translate";
import { useLanguage } from "@/lib/use-language";

/** A count, or "<5" when it is below the limit for small groups. */
type Count = number | string;

interface RecordBasis {
  kind: string;
  /** "2026-12", or null when the records carry no date. */
  newest: string | null;
  /** "2026-12-30", or null when the import time is not known (ADR-140). */
  imported?: string | null;
  codedPct: number | null;
  withheldBelow?: number;
}

/** What an answer rests on (services/neo4j-proxy/src/nlq/basis.ts, #1581). */
export type AnswerBasisData =
  | { scope: "none" }
  | { scope: "workspaces" }
  | {
      scope: "hub";
      records: RecordBasis[];
      leftOut: {
        optedOut: Count | null;
        ownUse: Count;
        notRealised: Count;
      };
    };

const KINDS: Record<string, string> = {
  Condition: "Diagnoses",
  Observation: "Observations",
  MedicationRequest: "Prescriptions",
  Procedure: "Procedures",
  Encounter: "Visits",
  OMOPConditionOccurrence: "Diagnoses (OMOP)",
  OMOPMeasurement: "Measurements (OMOP)",
  OMOPDrugExposure: "Drug exposures (OMOP)",
  OMOPProcedureOccurrence: "Procedures (OMOP)",
  OMOPVisitOccurrence: "Visits (OMOP)",
};

/** "2026-12" as "December 2026" in the interface language. */
function monthName(month: string, lang: string): string {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m - 1, 1)).toLocaleDateString(lang, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "2026-12-30" as "December 30, 2026" in the interface language. */
function dayName(day: string, lang: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(lang, {
    dateStyle: "long",
    timeZone: "UTC",
  });
}

export function AnswerBasis({ basis }: { basis: AnswerBasisData }) {
  const t = useT("research");
  const lang = useLanguage();

  const factsOf = (r: RecordBasis): string => {
    if (r.withheldBelow !== undefined)
      return t("fewer than {k} people have one, so no figures are shown", {
        k: r.withheldBelow,
      });
    const facts = [
      r.newest
        ? t("up to {month}", { month: monthName(r.newest, lang) })
        : t("without a date"),
    ];
    if (r.codedPct !== null) {
      const pct = r.codedPct.toLocaleString(lang);
      facts.push(
        r.kind.startsWith("OMOP")
          ? t("{pct}% mapped to a standard concept", { pct })
          : t("{pct}% carry a code", { pct }),
      );
    }
    if (r.imported)
      facts.push(
        t("last read in on {date}", { date: dayName(r.imported, lang) }),
      );
    return facts.join(", ");
  };

  return (
    <section
      aria-label={t("What this answer rests on")}
      data-testid="answer-basis"
      className="bg-(--surface) border border-(--border) rounded-lg p-4 text-xs text-(--text-secondary)"
    >
      <h3 className="flex items-center gap-2 mb-2 text-sm font-medium text-(--text-primary)">
        <Info size={14} aria-hidden="true" />
        {t("What this answer rests on")}
      </h3>
      {basis.scope === "none" && (
        <p>{t("This answer reads no patient records.")}</p>
      )}
      {basis.scope === "workspaces" && (
        <p>
          {t(
            "Each secure processing environment answered from its own data. How recent that data is, and what was left out, is not reported yet.",
          )}
        </p>
      )}
      {basis.scope === "hub" && (
        <div className="grid gap-4 md:grid-cols-2">
          {basis.records.length > 0 && (
            <div>
              <p className="mb-1">
                {t("All records of these kinds on the hub:")}
              </p>
              <ul className="space-y-0.5">
                {basis.records.map((r) => (
                  <li key={r.kind}>
                    <span className="text-(--text-primary)">
                      {t(KINDS[r.kind] ?? r.kind)}
                    </span>
                    : {factsOf(r)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <p className="mb-1">{t("Left out of the answer:")}</p>
            <ul className="space-y-0.5">
              <li>
                {basis.leftOut.optedOut === null
                  ? t(
                      "Nobody who opted out: this permit includes them (Art. 71(4)).",
                    )
                  : t("People who opted out (Art. 71): {n}", {
                      n: basis.leftOut.optedOut,
                    })}
              </li>
              <li>
                {t("App accounts, kept for their owner only: {n}", {
                  n: basis.leftOut.ownUse,
                })}
              </li>
              {basis.records.length > 0 && (
                <li>
                  {t(
                    "Records of events that did not happen or were not confirmed: {n}",
                    { n: basis.leftOut.notRealised },
                  )}
                </li>
              )}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
