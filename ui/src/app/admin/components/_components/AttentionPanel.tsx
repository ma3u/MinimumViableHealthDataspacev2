"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import { fetchApi } from "@/lib/api";
import type { ManagedServicesResponse } from "@/lib/managed-services";
import {
  attentionItems,
  officeHours,
  type CredentialLike,
} from "@/lib/operator-attention";
import { useT } from "@/lib/i18n/translate";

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
    () => attentionItems(now, credentials, managed),
    [now, credentials, managed],
  );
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
              <span>
                <span className="font-medium text-(--text-primary)">
                  {item.title}
                </span>
                <span className="text-(--text-secondary)">
                  {" "}
                  · {t(item.message.key, item.message.params)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
