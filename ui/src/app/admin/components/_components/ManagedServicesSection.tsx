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

import { Cloud, ExternalLink } from "lucide-react";
import {
  MANAGED_BILLING_LABELS,
  MANAGED_CATEGORY_LABELS,
  MANAGED_CATEGORY_ORDER,
  formatBytes,
  type ManagedService,
  type ManagedServicesResponse,
  type ManagedStatus,
} from "@/lib/managed-services";
import { useT } from "@/lib/i18n/translate";

const STATUS_DOT: Record<ManagedStatus, string> = {
  ready: "bg-emerald-500",
  stopped: "bg-gray-500",
  failed: "bg-red-500",
  unknown: "bg-yellow-500",
};

function ServiceCard({ s }: { s: ManagedService }) {
  const t = useT("admin");
  return (
    <li
      className="border border-(--border) rounded-lg p-3 bg-(--surface)/40"
      data-testid={`managed-${s.name}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-medium text-(--text-primary)">
            {t(s.service)}
          </div>
          <div className="text-[11px] font-mono text-(--text-secondary) truncate">
            {s.name}
          </div>
        </div>
        <span className="flex items-center gap-1.5 text-[11px] text-(--text-secondary) shrink-0">
          <span
            className={`w-2 h-2 rounded-full ${STATUS_DOT[s.status]}`}
            aria-hidden="true"
          />
          {s.state}
        </span>
      </div>
      <p className="text-[10px] text-(--text-secondary) font-mono mt-1.5">
        {s.sku} · {t(MANAGED_BILLING_LABELS[s.billing])}
        {s.adr ? ` · ${s.adr}` : ""}
      </p>
      {s.details.length > 0 && (
        <p className="text-[10px] text-(--text-secondary) mt-1">
          {s.details.join(" · ")}
        </p>
      )}
      <a
        href={s.portalUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-[10px] text-(--accent) hover:underline mt-1.5"
      >
        {t("Azure portal")}
        <ExternalLink size={10} aria-hidden="true" />
      </a>
    </li>
  );
}

/**
 * The managed Azure services beside the Container Apps: Postgres, Event
 * Hubs, storage, Key Vault, registry, logs, environment and jobs. Only on
 * Azure; on the compose stacks the same roles are containers in the tables
 * above.
 */
export function ManagedServicesSection({
  data,
}: {
  data: ManagedServicesResponse | null;
}) {
  const t = useT("admin");
  if (!data || data.deploymentTarget !== "azure") return null;

  const up = data.services.filter((s) => s.status === "ready").length;
  return (
    <section className="mb-8" data-testid="managed-services">
      <h2 className="font-semibold text-sm flex items-center gap-2 text-(--text-primary) mb-1">
        <Cloud size={16} className="text-(--accent)" />
        {t("Azure managed services")}
        <span className="text-xs font-normal text-(--text-secondary)">
          ({data.services.length})
        </span>
      </h2>
      <p className="text-xs text-(--text-secondary) mb-3">
        {t(
          "Read from ARM in {rg} with the UI's identity (Reader). {up} of {n} report ready; the Flexible Server stops off hours with the apps (ADR-053).",
          {
            rg: data.resourceGroup ?? "—",
            up,
            n: data.services.length,
          },
        )}
      </p>
      {data.warnings.length > 0 && (
        <ul className="text-[11px] text-(--warning-text) mb-3 list-disc pl-5">
          {data.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {MANAGED_CATEGORY_ORDER.map((cat) => {
        const items = data.services.filter((s) => s.category === cat);
        if (items.length === 0) return null;
        return (
          <div key={cat} className="mb-4">
            <p className="text-[11px] text-(--text-secondary) mb-2 uppercase tracking-wide">
              {t(MANAGED_CATEGORY_LABELS[cat])}
            </p>
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {items.map((s) => (
                <ServiceCard key={s.name} s={s} />
              ))}
            </ul>
          </div>
        );
      })}
      {data.backups.length > 0 && (
        <div className="mb-3" data-testid="managed-backups">
          <p className="text-[11px] text-(--text-secondary) mb-1 uppercase tracking-wide">
            {t("Backups")}
          </p>
          <ul className="text-[11px] text-(--text-secondary) space-y-0.5">
            {data.backups.map((b) => (
              <li key={b.target}>
                <span
                  className={
                    b.configured && b.verified !== false
                      ? "text-(--success-text)"
                      : "text-(--warning-text)"
                  }
                >
                  {b.configured && b.verified !== false ? "●" : "▲"}
                </span>{" "}
                <span className="text-(--text-primary)">{b.target}</span>
                {b.retentionDays !== undefined &&
                  ` · ${t("kept {n} days", { n: b.retentionDays })}`}
                {b.earliestRestore &&
                  ` · ${t("restore from {date}", {
                    date: b.earliestRestore.slice(0, 10),
                  })}`}
                {b.lastBackup &&
                  ` · ${t("newest dump {date}", {
                    date: b.lastBackup.slice(0, 16).replace("T", " "),
                  })}`}
                {b.sizeBytes !== undefined && ` · ${formatBytes(b.sizeBytes)}`}
                {b.auditEvents !== undefined &&
                  ` · ${t("{n} audit events", { n: b.auditEvents })}`}
                {b.verified !== undefined &&
                  ` · ${
                    b.verified
                      ? t("restore and chain checked")
                      : t("restore or chain check failed")
                  }`}
                {` · ${b.note}`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {data.certificates.length > 0 && (
        <p className="text-[11px] text-(--text-secondary) mb-2">
          {t("TLS certificates:")}{" "}
          <span className="font-mono">
            {data.certificates
              .map((c) => `${c.subject} ${c.expires.slice(0, 10)}`)
              .join(" · ")}
          </span>
        </p>
      )}
      {data.fileShares.length > 0 && (
        <p className="text-[11px] text-(--text-secondary)">
          {t("File shares:")}{" "}
          <span className="font-mono">
            {data.fileShares
              .map((f) => `${f.name} ${f.quotaGiB} GiB`)
              .join(" · ")}
          </span>
        </p>
      )}
    </section>
  );
}
