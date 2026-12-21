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

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import { fetchApi } from "@/lib/api";
import type { ManagedServicesResponse } from "@/lib/managed-services";
import {
  attentionItems,
  officeHours,
  type CredentialLike,
} from "@/lib/operator-attention";
import { useT } from "@/lib/i18n/translate";
import {
  isSnoozed,
  latestAction,
  type CredentialActionRecord,
} from "@/lib/credential-actions";
import { CredentialActionButtons } from "./CredentialActionButtons";

/**
 * What needs the operator now: expired or expiring credentials and
 * certificates, data without a backup, failed jobs and services, and whether
 * the hub is inside its office hours (ADR-053).
 */
export function AttentionPanel({
  managed,
}: {
  managed: ManagedServicesResponse | null;
}) {
  const t = useT("admin");
  const [credentials, setCredentials] = useState<CredentialLike[]>([]);
  const [now, setNow] = useState(() => new Date());
  const [actions, setActions] = useState<CredentialActionRecord[]>([]);

  const loadActions = useCallback(() => {
    fetchApi("/api/credentials/actions")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { actions?: CredentialActionRecord[] } | null) => {
        if (Array.isArray(d?.actions)) {
          setActions(d.actions);
        }
      })
      .catch(() => {
        /* no actions known */
      });
  }, []);

  useEffect(() => {
    loadActions();
  }, [loadActions]);

  useEffect(() => {
    let live = true;
    fetchApi("/api/credentials")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { credentials?: CredentialLike[] } | null) => {
        if (live && Array.isArray(d?.credentials)) {
          setCredentials(d.credentials);
        }
      })
      .catch(() => {
        /* the panel shows what it has */
      });
    const tick = setInterval(() => setNow(new Date()), 60_000);
    return () => {
      live = false;
      clearInterval(tick);
    };
  }, []);

  const items = useMemo(
    () => attentionItems(now, credentials, managed, actions),
    [now, credentials, managed, actions],
  );
  const snoozed = credentials.filter((c) =>
    isSnoozed(c.credentialId, actions, now),
  ).length;
  const hours = officeHours(now);

  return (
    <section
      className="border border-(--border) rounded-xl p-5 mb-6"
      data-testid="attention-panel"
    >
      <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
        <h2 className="font-semibold text-sm flex items-center gap-2 text-(--text-primary)">
          {items.length > 0 ? (
            <AlertTriangle size={16} className="text-(--warning-text)" />
          ) : (
            <CheckCircle2 size={16} className="text-(--success-text)" />
          )}
          {t("Needs attention")}
          <span className="text-xs font-normal text-(--text-secondary)">
            ({items.length})
          </span>
          {snoozed > 0 && (
            <span className="text-xs font-normal text-(--text-secondary)">
              {t("{n} snoozed", { n: snoozed })}
            </span>
          )}
        </h2>
        <span
          className="flex items-center gap-1.5 text-xs text-(--text-secondary)"
          data-testid="office-hours"
        >
          <Clock size={13} />
          {hours.open
            ? t("Office hours: the hub runs ({time} Berlin)", {
                time: hours.berlin,
              })
            : t("Off hours: the hub is stopped ({time} Berlin)", {
                time: hours.berlin,
              })}
        </span>
      </div>
      {items.length === 0 ? (
        <p className="text-xs text-(--text-secondary)">
          {t(
            "Nothing expires within 30 days, every data store has a backup, and no job or service reports a failure.",
          )}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((item, i) => (
            <li
              key={`${item.kind}-${item.title}-${i}`}
              className="flex items-start gap-2 text-xs"
            >
              <span
                className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                  item.severity === "critical" ? "bg-red-500" : "bg-yellow-500"
                }`}
                aria-label={t(item.severity)}
              />
              <span className="min-w-0">
                <span className="font-medium text-(--text-primary)">
                  {item.title}
                </span>
                <span className="text-(--text-secondary)">
                  {" "}
                  · {t(item.message.key, item.message.params)}
                </span>
                {item.credential && (
                  <CredentialActionButtons
                    credentialId={item.credential.id}
                    credentialType={item.credential.type}
                    latest={latestAction(item.credential.id, actions)}
                    onDone={loadActions}
                  />
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
