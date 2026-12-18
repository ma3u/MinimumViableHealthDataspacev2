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

import { useState } from "react";
import { fetchApi } from "@/lib/api";
import {
  CREDENTIAL_ACTION_LABELS,
  MAX_SNOOZE_DAYS,
  actionsFor,
  invalidAction,
  type CredentialAction,
  type CredentialActionRecord,
} from "@/lib/credential-actions";
import { useT } from "@/lib/i18n/translate";

const DAY_MS = 86_400_000;

/**
 * The actions an expiring credential offers the operator, with the reason
 * the audit trail needs. Which ones depends on the credential's type
 * (lib/credential-actions.ts); nothing here deletes a credential.
 */
export function CredentialActionButtons({
  credentialId,
  credentialType,
  latest,
  onDone,
}: {
  credentialId: string;
  credentialType: string;
  latest?: CredentialActionRecord;
  onDone: () => void;
}) {
  const t = useT("admin");
  const [open, setOpen] = useState<CredentialAction | null>(null);
  const [reason, setReason] = useState("");
  const [until, setUntil] = useState(() =>
    new Date(Date.now() + 14 * DAY_MS).toISOString().slice(0, 10),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!open) return;
    const untilIso = open === "snooze" ? `${until}T00:00:00Z` : null;
    const invalid = invalidAction(
      { credentialType, action: open, reason, until: untilIso },
      new Date(),
    );
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetchApi("/api/credentials/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          credentialId,
          action: open,
          reason,
          until: untilIso,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        setError(body.error ?? `HTTP ${res.status}`);
        return;
      }
      setOpen(null);
      setReason("");
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="mt-1 ml-4"
      data-testid={`credential-actions-${credentialId}`}
    >
      {latest && (
        <p className="text-[11px] text-(--text-secondary)">
          {latest.status === "open"
            ? t(
                "{action} requested by {who} on {date}, waiting for the access body",
                {
                  action: t(CREDENTIAL_ACTION_LABELS[latest.action]),
                  who: latest.requestedBy,
                  date: latest.requestedAt.slice(0, 10),
                },
              )
            : latest.status === "failed"
              ? t("{action} failed on {date}: {why}", {
                  action: t(CREDENTIAL_ACTION_LABELS[latest.action]),
                  date: latest.requestedAt.slice(0, 10),
                  why: latest.resolution ?? "",
                })
              : t("{action} done by {who} on {date}", {
                  action: t(CREDENTIAL_ACTION_LABELS[latest.action]),
                  who: latest.closedBy ?? latest.requestedBy,
                  date: (latest.closedAt ?? latest.requestedAt).slice(0, 10),
                })}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5 mt-1">
        {actionsFor(credentialType).map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => {
              setOpen(open === a ? null : a);
              setError(null);
            }}
            aria-pressed={open === a}
            className={`text-[11px] px-2 py-0.5 rounded-md border transition-colors ${
              open === a
                ? "border-(--accent) text-(--accent)"
                : "border-(--border) text-(--text-secondary) hover:border-(--accent) hover:text-(--accent)"
            }`}
          >
            {t(CREDENTIAL_ACTION_LABELS[a])}
          </button>
        ))}
      </div>
      {open && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="text-[11px] text-(--text-secondary) flex flex-col gap-0.5 grow min-w-48">
            {t("Reason (recorded on the audit trail)")}
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="text-xs px-2 py-1 rounded-md border border-(--border) bg-(--surface) text-(--text-primary)"
            />
          </label>
          {open === "snooze" && (
            <label className="text-[11px] text-(--text-secondary) flex flex-col gap-0.5">
              {t("Until (at most {n} days)", { n: MAX_SNOOZE_DAYS })}
              <input
                type="date"
                value={until}
                onChange={(e) => setUntil(e.target.value)}
                className="text-xs px-2 py-1 rounded-md border border-(--border) bg-(--surface) text-(--text-primary)"
              />
            </label>
          )}
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className="text-xs px-3 py-1 rounded-md bg-(--accent) text-white disabled:opacity-50"
          >
            {busy ? t("Sending…") : t(CREDENTIAL_ACTION_LABELS[open])}
          </button>
        </div>
      )}
      {error && (
        <p className="text-[11px] text-(--danger-text) mt-1" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
