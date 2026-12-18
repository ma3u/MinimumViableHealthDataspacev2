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

import { Filter, X } from "lucide-react";
import { NEGOTIATION_STATUSES, TRANSFER_STATUSES } from "./constants";
import type { AuditFilters, AuditType, Participant } from "./types";
import { useT } from "@/lib/i18n/translate";

export function FilterBar({
  filters,
  onChange,
  onClear,
  participants,
  tab,
}: {
  filters: AuditFilters;
  onChange: (f: Partial<AuditFilters>) => void;
  onClear: () => void;
  participants: Participant[];
  tab: AuditType;
}) {
  const t = useT("admin");
  const statuses =
    tab === "transfers" ? TRANSFER_STATUSES : NEGOTIATION_STATUSES;
  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <div className="flex flex-wrap items-end gap-2 p-3 mb-4 bg-(--surface) border border-(--border) rounded-lg text-xs">
      <Filter size={13} className="text-(--text-secondary) self-center mt-4" />

      {/* Date range */}
      <div className="flex flex-col gap-1">
        <label className="text-(--text-secondary)">{t("From")}</label>
        <input
          aria-label={t("From date")}
          type="date"
          value={filters.dateFrom}
          onChange={(e) => onChange({ dateFrom: e.target.value })}
          className="bg-(--surface-2) border border-(--border) rounded-sm px-2 py-1 text-(--text-primary) w-32"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-(--text-secondary)">{t("To")}</label>
        <input
          aria-label={t("To date")}
          type="date"
          value={filters.dateTo}
          onChange={(e) => onChange({ dateTo: e.target.value })}
          className="bg-(--surface-2) border border-(--border) rounded-sm px-2 py-1 text-(--text-primary) w-32"
        />
      </div>

      {/* Status */}
      {tab !== "all" && tab !== "credentials" && (
        <div className="flex flex-col gap-1">
          <label className="text-(--text-secondary)">{t("Status")}</label>
          <select
            aria-label={t("Status")}
            value={filters.status}
            onChange={(e) => onChange({ status: e.target.value })}
            className="bg-(--surface-2) border border-(--border) rounded-sm px-2 py-1 text-(--text-primary) w-36"
          >
            <option value="">{t("All statuses")}</option>
            {statuses.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Consumer */}
      {tab !== "credentials" && (
        <div className="flex flex-col gap-1">
          <label className="text-(--text-secondary)">{t("Consumer")}</label>
          <select
            aria-label={t("Consumer")}
            value={filters.consumerDid}
            onChange={(e) => onChange({ consumerDid: e.target.value })}
            className="bg-(--surface-2) border border-(--border) rounded-sm px-2 py-1 text-(--text-primary) w-44"
          >
            <option value="">{t("All consumers")}</option>
            {participants.map((p) => (
              <option key={p.did} value={p.did}>
                {p.name} ({p.country ?? "?"})
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Provider */}
      {tab !== "credentials" && (
        <div className="flex flex-col gap-1">
          <label className="text-(--text-secondary)">{t("Provider")}</label>
          <select
            aria-label={t("Provider")}
            value={filters.providerDid}
            onChange={(e) => onChange({ providerDid: e.target.value })}
            className="bg-(--surface-2) border border-(--border) rounded-sm px-2 py-1 text-(--text-primary) w-44"
          >
            <option value="">{t("All providers")}</option>
            {participants.map((p) => (
              <option key={p.did} value={p.did}>
                {p.name} ({p.country ?? "?"})
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Cross-border */}
      {tab !== "credentials" && (
        <div className="flex flex-col gap-1">
          <label className="text-(--text-secondary)">{t("Cross-border")}</label>
          <select
            aria-label={t("Cross-border")}
            value={filters.crossBorder}
            onChange={(e) => onChange({ crossBorder: e.target.value })}
            className="bg-(--surface-2) border border-(--border) rounded-sm px-2 py-1 text-(--text-primary) w-32"
          >
            <option value="">{t("All")}</option>
            <option value="true">{t("Yes")}</option>
            <option value="false">{t("No")}</option>
          </select>
        </div>
      )}

      {hasFilters && (
        <button
          onClick={onClear}
          className="flex items-center gap-1 mt-4 px-2 py-1 rounded-sm text-(--text-secondary) hover:text-(--text-primary) hover:bg-(--surface-2) transition-colors"
        >
          <X size={11} /> {t("Clear")}
        </button>
      )}
    </div>
  );
}
