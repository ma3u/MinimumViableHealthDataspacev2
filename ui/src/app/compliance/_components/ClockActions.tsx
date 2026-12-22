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
import { useState } from "react";
import { useT } from "@/lib/i18n/translate";
import { assessmentFeeEur } from "@/lib/fees";
import { shortDate } from "./helpers";
import type { MatrixRow } from "./types";

/**
 * The access body's actions on an open application: send the applicant back
 * for the missing items (four weeks), extend the three months once, announce
 * the assessment fee before assessing (Art. 62), and record "no response"
 * once the four weeks passed (HealthData@EU Release 9: never a withdrawal).
 */
export function ClockActions({
  row,
  onDone,
}: {
  row: MatrixRow;
  onDone: () => Promise<void>;
}) {
  const t = useT("access");
  const [reason, setReason] = useState<string>(
    row.completeness && !row.completeness.complete
      ? `Missing: ${row.completeness.missing
          .map((m) => `(${m.item}) ${m.label}`)
          .join("; ")}`
      : "",
  );
  const [fee, setFee] = useState<string>(
    String(assessmentFeeEur(row.applicantCategory)),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!row.applicationId) return null;

  const act = async (
    action: "INCOMPLETE" | "EXTEND" | "FEE" | "NO_RESPONSE",
  ) => {
    setBusy(action);
    setError(null);
    setMsg(null);
    try {
      const r = await fetchApi("/api/compliance/applications/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId: row.applicationId,
          action,
          reason: action === "INCOMPLETE" || action === "EXTEND" ? reason : "",
          ...(action === "FEE" ? { feeEur: Number(fee) } : {}),
        }),
      });
      const body = (await r.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (!r.ok) {
        setError(String(body.error ?? `HTTP ${r.status}`));
        return;
      }
      setMsg(
        action === "FEE"
          ? t(
              "Assessment fee of {amount} EUR announced to the applicant (Art. 62).",
              { amount: Number(body.assessmentFeeEur ?? fee) },
            )
          : action === "NO_RESPONSE"
            ? t(
                "Recorded as no response; the application stays open and is not withdrawn.",
              )
            : action === "EXTEND"
              ? t(
                  "Extended once by three months; the decision is now due {date} (Art. 68(4)).",
                  { date: shortDate(String(body.decisionDue ?? "")) },
                )
              : t(
                  "Applicant notified; the application must be completed by {date}; the three months run again from the complete application (Art. 68(4)).",
                  { date: shortDate(String(body.completeBy ?? "")) },
                ),
      );
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const paused = row.clockState === "paused";
  return (
    <div
      className="rounded-lg border border-(--border) bg-(--bg) p-3 space-y-2 text-xs"
      data-testid="clock-actions"
    >
      <div className="font-semibold text-(--text-primary)">
        {t("The clock, Art. 68(4)")}
        <span className="font-normal text-(--text-secondary)">
          {" "}
          ·{" "}
          {paused
            ? t("stopped since {date}: {reason}", {
                date: shortDate(row.incompleteNoticeAt),
                reason: row.incompleteReason ?? t("incomplete"),
              })
            : row.extended
              ? t("extended once: {reason}", {
                  reason: row.extensionReason ?? "",
                })
              : t("running")}
        </span>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-(--text-secondary)">
          {t("Reasons (what is missing, or why the extension)")}
        </span>
        <textarea
          id={`clock-reason-${row.applicationId}`}
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="rounded-sm border border-(--border) bg-(--surface) px-2 py-1"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy !== null || paused || !reason.trim()}
          onClick={() => act("INCOMPLETE")}
          className="px-3 py-1.5 rounded-sm font-semibold border border-(--border) disabled:opacity-50"
          title={
            paused
              ? t(
                  "The applicant has already been asked to complete the application",
                )
              : t("Send the applicant back for the missing items; four weeks")
          }
        >
          {busy === "INCOMPLETE" ? t("Notifying…") : t("Notify incomplete")}
        </button>
        <button
          type="button"
          disabled={busy !== null || paused || row.extended || !reason.trim()}
          onClick={() => act("EXTEND")}
          className="px-3 py-1.5 rounded-sm font-semibold border border-(--border) disabled:opacity-50"
          title={
            row.extended
              ? t("Art. 68(4) allows one extension")
              : t("Extend the three months once, by three, with reasons")
          }
        >
          {busy === "EXTEND" ? t("Extending…") : t("Extend by three months")}
        </button>
      </div>
      <div
        className="flex flex-wrap items-end gap-2 border-t border-(--border) pt-2"
        data-testid="assessment-fee"
      >
        {row.assessmentFeeAnnouncedAt ? (
          <span className="text-(--text-secondary)">
            {t("Assessment fee {amount} EUR, announced {date} (Art. 62)", {
              amount: row.assessmentFeeEur ?? 0,
              date: shortDate(row.assessmentFeeAnnouncedAt),
            })}
          </span>
        ) : (
          <>
            <label className="flex flex-col gap-1">
              <span className="text-(--text-secondary)">
                {t("Assessment fee before assessing, EUR (Art. 62)")}
              </span>
              <input
                id={`assessment-fee-${row.applicationId}`}
                type="number"
                min={0}
                step={50}
                value={fee}
                onChange={(e) => setFee(e.target.value)}
                className="w-28 rounded-sm border border-(--border) bg-(--surface) px-2 py-1"
              />
            </label>
            <button
              type="button"
              disabled={busy !== null || fee === "" || Number(fee) < 0}
              onClick={() => act("FEE")}
              className="px-3 py-1.5 rounded-sm font-semibold border border-(--border) disabled:opacity-50"
              title={t(
                "Tell the applicant the assessment fee before the assessment starts; the clock is not affected",
              )}
            >
              {busy === "FEE" ? t("Announcing…") : t("Announce fee")}
            </button>
          </>
        )}
      </div>
      {paused && row.noResponse && (
        <div
          className="flex flex-wrap items-center gap-2 border-t border-(--border) pt-2"
          data-testid="no-response"
        >
          {row.noResponseAt ? (
            <span className="text-(--text-secondary)">
              {t(
                "No response recorded {date}; the application stays open, not withdrawn",
                { date: shortDate(row.noResponseAt) },
              )}
            </span>
          ) : (
            <>
              <span className="text-(--text-secondary)">
                {t("The four weeks to complete passed on {date}.", {
                  date: shortDate(row.completeBy),
                })}
              </span>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => act("NO_RESPONSE")}
                className="px-3 py-1.5 rounded-sm font-semibold border border-(--border) disabled:opacity-50"
                title={t(
                  "Record that the applicant did not answer in time; the application is not withdrawn",
                )}
              >
                {busy === "NO_RESPONSE"
                  ? t("Recording…")
                  : t("Record no response")}
              </button>
            </>
          )}
        </div>
      )}
      {error && (
        <p className="text-(--danger-text)" role="alert">
          {error}
        </p>
      )}
      {msg && (
        <p className="text-(--success-text)" role="status">
          {msg}
        </p>
      )}
    </div>
  );
}
