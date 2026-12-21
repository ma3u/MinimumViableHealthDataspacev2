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
 * HealthDetailModal — the clickable detail view for a personal-health dashboard
 * card (fitness / labs / nutrition). Shows ~3-month weekly trends (TrendChart)
 * with an improving/declining chip, plus the weekly plan for nutrition.
 * Synthetic, illustrative data from journey-config, or the person's own
 * values for a record Klarbefund created (lib/patient/own-health.ts), whose
 * series carry their own period and a neutral chip.
 */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  X,
  TrendingUp,
  TrendingDown,
  CalendarDays,
  Target,
  Check,
  Leaf,
  Wheat,
  Drumstick,
} from "lucide-react";
import { TrendChart } from "@/components/charts/TrendChart";
import { useT } from "@/lib/i18n/translate";
import { useLanguage } from "@/lib/use-language";
import type { CatalogLanguage } from "@/lib/metadata-language";
import type {
  PersonalHealthSource,
  TrendSeries,
  WeeklyGoal,
} from "@/lib/journey-config";

/** Maps a weekly-goal icon key to its lucide glyph. */
const GOAL_ICON: Record<WeeklyGoal["icon"], typeof Leaf> = {
  plants: Leaf,
  fibre: Wheat,
  protein: Drumstick,
};

/** A trend's own period when it has one, as its two days ("12 Jul 2026"). */
function period(
  s: TrendSeries,
  lang: CatalogLanguage,
): { from: string; to: string } | null {
  if (!s.from || !s.to) return null;
  const day = (iso: string) =>
    new Date(iso).toLocaleDateString(lang === "en" ? "en-GB" : lang, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  return { from: day(s.from), to: day(s.to) };
}

function deltaChip(s: TrendSeries, threeMonths: string) {
  const first = s.points[0];
  const last = s.points[s.points.length - 1];
  const rising = last >= first;
  const improving = rising === (s.goodDirection === "up");
  const pct =
    first === 0 ? 0 : Math.round(((last - first) / Math.abs(first)) * 100);
  const Icon = rising ? TrendingUp : TrendingDown;
  // A person's own values move; whether that is good is not the portal's to
  // say, so a neutral series gets no green or orange.
  const colour =
    s.goodDirection === "neutral"
      ? "#6B7280"
      : improving
        ? "#1E8449"
        : "#CA6F1E";
  return (
    <span
      className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full"
      style={{ color: colour, background: `${colour}1a` }}
    >
      <Icon size={12} />
      {pct > 0 ? "+" : ""}
      {pct}%{s.from ? "" : ` · ${threeMonths}`}
    </span>
  );
}

export function HealthDetailModal({
  source,
  onClose,
}: {
  source: PersonalHealthSource;
  onClose: () => void;
}) {
  const t = useT("patient");
  const tc = useT("common");
  const lang = useLanguage();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  if (!mounted) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("{title} detail", { title: t(source.title) })}
      className="fixed inset-0 z-100 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/75 backdrop-blur-md" />
      <div
        className="relative z-10 w-full max-w-2xl rounded-2xl border-2 border-(--border) bg-(--surface) ring-1 ring-black/10 shadow-[0_24px_70px_rgba(0,0,0,0.45)] p-6 sm:p-8 max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label={tc("Close")}
          className="absolute top-3 right-3 grid place-items-center w-9 h-9 rounded-full text-(--text-secondary) hover:bg-(--surface-2) transition-colors"
        >
          <X size={18} />
        </button>

        <div className="flex items-center gap-3 mb-1 pr-8">
          <span
            className="w-2.5 h-8 rounded-full shrink-0"
            style={{ background: source.brand }}
          />
          <div>
            <h2 className="text-xl font-extrabold text-(--text-primary) leading-tight">
              {t(source.title)}
            </h2>
            <p className="text-xs text-(--text-secondary)">
              {t(source.source)}
            </p>
          </div>
        </div>
        <p className="text-sm text-(--text-secondary) mb-5">
          {t(source.detail)}
        </p>

        {/* Weekly nutrition goals — plant diversity / fibre / protein */}
        {source.weeklyGoals && (
          <div className="mb-5">
            <p className="flex items-center gap-1.5 text-sm font-bold text-(--text-primary) mb-2">
              <Target
                size={15}
                aria-hidden="true"
                style={{ color: source.brand }}
              />
              {t("Weekly goals")}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {source.weeklyGoals.map((g) => {
                const Icon = GOAL_ICON[g.icon];
                const met = g.current >= g.target;
                const ratio = Math.min(1, g.current / g.target);
                const accent = met ? "#1E8449" : "#CA6F1E";
                return (
                  <div
                    key={g.label}
                    className="rounded-xl border border-(--border) bg-(--surface-2) p-3"
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-(--text-primary)">
                        <Icon
                          size={14}
                          aria-hidden="true"
                          style={{ color: accent }}
                        />
                        {t(g.label)}
                      </span>
                      {/* Status chip in BOTH states — text cue, not colour alone (WCAG 1.4.1) */}
                      <span
                        className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full whitespace-nowrap"
                        style={{ color: accent, background: `${accent}1a` }}
                      >
                        {met ? (
                          <>
                            <Check size={10} aria-hidden="true" /> {t("met")}
                          </>
                        ) : (
                          t("{n} to go", { n: g.target - g.current })
                        )}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-1">
                      <span className="text-lg font-black text-(--text-primary) tabular-nums">
                        {g.current}
                      </span>
                      <span className="text-xs text-(--text-secondary)">
                        / {g.target} {t(g.unit)}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-valuenow={Math.min(g.current, g.target)}
                      aria-valuemin={0}
                      aria-valuemax={g.target}
                      aria-valuetext={t("{current} of {target} {unit}", {
                        current: g.current,
                        target: g.target,
                        unit: t(g.unit),
                      })}
                      aria-label={`${t(g.label)}: ${t(
                        "{current} of {target} {unit}",
                        {
                          current: g.current,
                          target: g.target,
                          unit: t(g.unit),
                        },
                      )}, ${
                        met
                          ? t("goal met")
                          : t("{n} to go", { n: g.target - g.current })
                      }`}
                      className="h-1.5 rounded-full bg-(--border) mt-2 overflow-hidden"
                    >
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${ratio * 100}%`, background: accent }}
                      />
                    </div>
                    <p className="text-[10px] text-(--text-secondary) mt-1">
                      {t(g.note)}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 3-month weekly trends */}
        <div className="space-y-4">
          {source.trends.map((s) => (
            <div
              key={s.label}
              className="rounded-xl border border-(--border) bg-(--surface-2) p-4"
            >
              <div className="flex items-baseline justify-between gap-3 mb-2">
                <div className="flex items-baseline gap-2">
                  <span className="text-sm font-bold text-(--text-primary)">
                    {t(s.label)}
                  </span>
                  <span className="text-lg font-black text-(--text-primary)">
                    {s.current}
                  </span>
                  <span className="text-xs text-(--text-secondary)">
                    {t(s.unit)}
                  </span>
                </div>
                {deltaChip(s, t("3 mo"))}
              </div>
              <TrendChart points={s.points} color={s.color} />
              <p className="text-[10px] text-(--text-secondary) mt-1 text-right">
                {(() => {
                  const p = period(s, lang);
                  return p ? t("{from} to {to}", p) : t("last 12 weeks");
                })()}
              </p>
            </div>
          ))}
        </div>

        {/* Nutrition weekly plan */}
        {source.weeklyPlan && (
          <div className="mt-5">
            <p className="flex items-center gap-1.5 text-sm font-bold text-(--text-primary) mb-2">
              <CalendarDays size={15} style={{ color: source.brand }} />
              {t("This week’s plan")}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {source.weeklyPlan.map((d) => (
                <div
                  key={d.day}
                  className="flex items-center justify-between gap-3 rounded-lg border border-(--border) bg-(--surface-2) px-3 py-2"
                >
                  <span className="text-xs font-bold text-(--text-primary) w-9 shrink-0">
                    {t(d.day)}
                  </span>
                  <span className="text-xs text-(--text-secondary) flex-1 truncate">
                    {t(d.focus)}
                  </span>
                  <span className="text-xs font-semibold text-(--text-primary) tabular-nums">
                    {d.kcal.toLocaleString()} kcal
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <p className="text-[11px] text-(--text-secondary) mt-5 text-center">
          {t("Synthetic · illustrative · not medical advice.")}
        </p>
      </div>
    </div>,
    document.body,
  );
}
