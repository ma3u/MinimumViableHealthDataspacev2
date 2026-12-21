/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The overview's activity feed, from what the audit trail recorded: DSP
 * negotiations and transfers, and SPE events (ADR-068). It used to be four
 * invented lines ("DDoS attempt mitigated"); an operator reads it as fact.
 */

export interface ActivityEntry {
  kind: "negotiation" | "transfer" | "spe";
  at: string; // ISO
  title: string;
  who: string;
  status: string;
}

interface AuditRow {
  timestamp?: string;
  recorded?: string;
  providerName?: string;
  consumerName?: string;
  asset?: string;
  status?: string;
  eventType?: string;
  speId?: string;
  outcome?: string;
}

interface AuditResponse {
  transfers?: AuditRow[];
  negotiations?: AuditRow[];
  speEvents?: AuditRow[];
}

const arr = (v: unknown): AuditRow[] => (Array.isArray(v) ? v : []);

export function recentActivity(
  audit: AuditResponse | null,
  limit = 5,
): ActivityEntry[] {
  if (!audit) return [];
  const entries: ActivityEntry[] = [
    ...arr(audit.negotiations).map((n) => ({
      kind: "negotiation" as const,
      at: n.timestamp ?? "",
      title: n.asset ?? "Contract negotiation",
      who: `${n.consumerName ?? "?"} → ${n.providerName ?? "?"}`,
      status: n.status ?? "",
    })),
    ...arr(audit.transfers).map((x) => ({
      kind: "transfer" as const,
      at: x.timestamp ?? "",
      title: x.asset ?? "Transfer",
      who: `${x.providerName ?? "?"} → ${x.consumerName ?? "?"}`,
      status: x.status ?? "",
    })),
    ...arr(audit.speEvents).map((e) => ({
      kind: "spe" as const,
      at: e.recorded ?? "",
      title: e.eventType ?? "SPE event",
      who: e.speId ?? "SPE",
      status: e.outcome ?? "",
    })),
  ].filter((e) => !Number.isNaN(Date.parse(e.at)));
  return entries.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

/** The health badge: how many components are up and down, from the topology. */
export function componentHealth(
  topology: {
    participants?: { components?: { container: string; severity: string }[] }[];
    infrastructure?: { container: string; severity: string }[];
  } | null,
): { total: number; up: number; down: number } | null {
  if (!topology) {
    return null;
  }
  const seen = new Map<string, string>();
  for (const p of topology.participants ?? []) {
    for (const c of p.components ?? []) {
      seen.set(c.container, c.severity);
    }
  }
  for (const c of topology.infrastructure ?? []) {
    seen.set(c.container, c.severity);
  }
  if (seen.size === 0) {
    return null;
  }
  const values = [...seen.values()];
  return {
    total: seen.size,
    up: values.filter((s) => s === "healthy").length,
    down: values.filter((s) => s === "critical").length,
  };
}
