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

import { Activity, ExternalLink } from "lucide-react";
import { GRAFANA_DASHBOARDS, GRAFANA_URL } from "@/lib/deployed-components";
import { useT } from "@/lib/i18n/translate";

/** The operator's dashboards on the hub's Grafana (ADR-045). */
export function OperatorLinksPanel() {
  const t = useT("admin");
  return (
    <section
      className="border border-(--border) rounded-xl p-5 mb-8"
      data-testid="grafana-dashboards"
    >
      <h2 className="font-semibold text-sm flex items-center gap-2 text-(--text-primary) mb-1">
        <Activity size={16} className="text-(--warning-text)" />
        {t("Grafana dashboards")}
      </h2>
      <p className="text-xs text-(--text-secondary) mb-3">
        {t(
          "Sign in with Keycloak. Grafana stops off hours with the rest of the hub (ADR-053), so the links answer Mon-Fri 07:00-20:00 Berlin time.",
        )}
      </p>
      <ul className="grid grid-cols-1 md:grid-cols-3 gap-2">
        {GRAFANA_DASHBOARDS.map((d) => (
          <li key={d.path}>
            <a
              href={`${GRAFANA_URL}${d.path}`}
              target="_blank"
              rel="noopener noreferrer"
              className="block h-full border border-(--border) rounded-lg p-3 bg-(--surface)/40 hover:border-(--accent) transition-colors"
            >
              <span className="text-xs font-medium text-(--accent) flex items-center gap-1">
                {t(d.title)}
                <ExternalLink size={11} aria-hidden="true" />
              </span>
              <span className="block text-[11px] text-(--text-secondary) mt-1">
                {t(d.description)}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
