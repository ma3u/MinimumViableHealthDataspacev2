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

import { useCallback, useEffect, useState } from "react";
import { BadgeCheck } from "lucide-react";
import { fetchApi } from "@/lib/api";
import {
  CREDENTIAL_ACTION_LABELS,
  type CredentialActionRecord,
} from "@/lib/credential-actions";
import { useT } from "@/lib/i18n/translate";

/**
 * What the operator passed on to the access body about an expiring
 * credential: a data quality label to reassess (EHDS Art. 78), a purpose
 * credential whose permits to look at. The access body closes each with what
 * it decided; both steps are on the admin audit trail.
 */
export function CredentialRequests() {
  const t = useT("compliance");
  const [requests, setRequests] = useState<CredentialActionRecord[] | null>(
    null,
  );
  const [closing, setClosing] = useState<string | null>(null);
  const [resolution, setResolution] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    fetchApi("/api/credentials/actions")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { actions?: CredentialActionRecord[] } | null) => {
        setRequests(
          (d?.actions ?? []).filter(
            (a) => a.status === "open" && a.assigneeRole === "HDAB_AUTHORITY",
          ),
        );
      })
      .catch(() => setRequests([]));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const close = async (actionId: string) => {
    setError(null);
    const res = await fetchApi("/api/credentials/actions/close", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionId, resolution }),
    }).catch(() => null);
    if (!res || !res.ok) {
      const body = res
        ? ((await res.json().catch(() => ({}))) as { error?: string })
        : {};
      setError(
        body.error ??
          (res?.status === 403
            ? t("Only the access body closes a request")
            : t("The request could not be closed")),
      );
      return;
    }
    setClosing(null);
    setResolution("");
    load();
  };

  if (!requests || requests.length === 0) {
    return null;
  }

  return (
    <section
      className="border border-(--border) rounded-xl p-5 mb-8"
      data-testid="credential-requests"
    >
      <h2 className="font-semibold text-sm flex items-center gap-2 text-(--text-primary) mb-1">
        <BadgeCheck size={16} className="text-(--accent)" />
        {t("Credential requests from the operator")}
        <span className="text-xs font-normal text-(--text-secondary)">
          ({requests.length})
        </span>
      </h2>
      <p className="text-xs text-(--text-secondary) mb-3">
        {t(
          "Expired or expiring attestations the access body decides on. Close each with what you decided; it goes on the audit trail.",
        )}
      </p>
      <ul className="space-y-3">
        {requests.map((r) => (
          <li key={r.actionId} className="text-xs">
            <p className="text-(--text-primary)">
              <span className="font-medium">
                {t(CREDENTIAL_ACTION_LABELS[r.action])}
              </span>{" "}
              · <span className="font-mono">{r.credentialId}</span>
            </p>
            <p className="text-(--text-secondary)">
              {r.requestedBy} · {r.requestedAt.slice(0, 10)} · {r.reason}
            </p>
            {r.permitIds && r.permitIds.length > 0 && (
              <p className="text-(--text-secondary)">
                {t("Approved permits of the holder:")}{" "}
                <span className="font-mono">{r.permitIds.join(", ")}</span>
              </p>
            )}
            {closing === r.actionId ? (
              <div className="flex flex-wrap items-end gap-2 mt-1">
                <label className="text-[11px] text-(--text-secondary) flex flex-col gap-0.5 grow min-w-48">
                  {t("What you decided")}
                  <input
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value)}
                    className="text-xs px-2 py-1 rounded-md border border-(--border) bg-(--surface) text-(--text-primary)"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => close(r.actionId)}
                  className="text-xs px-3 py-1 rounded-md bg-(--accent) text-white"
                >
                  {t("Close the request")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setClosing(r.actionId);
                  setResolution("");
                  setError(null);
                }}
                className="text-[11px] mt-1 px-2 py-0.5 rounded-md border border-(--border) text-(--text-secondary) hover:border-(--accent) hover:text-(--accent)"
              >
                {t("Close the request")}
              </button>
            )}
          </li>
        ))}
      </ul>
      {error && (
        <p className="text-[11px] text-(--danger-text) mt-2" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
