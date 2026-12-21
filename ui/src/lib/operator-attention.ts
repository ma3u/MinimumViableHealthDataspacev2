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
 * What needs the operator's attention, worked out from data the pages already
 * fetch: credentials that ran out or will soon, TLS certificates near their
 * end, data without a backup, scheduled jobs whose newest run failed, and
 * whether the hub is inside its office hours (ADR-053). Pure functions, so the
 * rules are tested without a page.
 */
import type { ManagedServicesResponse } from "@/lib/managed-services";
import {
  isSnoozed,
  type CredentialActionRecord,
} from "@/lib/credential-actions";

/** A credential, as /api/credentials lists it. */
export interface CredentialLike {
  credentialId: string;
  credentialType: string;
  holderName?: string | null;
  expiresAt?: string | null;
}

/** A text the page translates, with its values. */
export interface Message {
  key: string;
  params?: Record<string, string | number>;
}

export interface AttentionItem {
  severity: "critical" | "warning";
  kind: "credential" | "certificate" | "backup" | "job" | "service";
  /** Names from the data: a credential type and holder, a host, a resource */
  title: string;
  message: Message;
  /** For a credential: what the actions act on. */
  credential?: { id: string; type: string };
}

/** Every message key this module produces, for the dictionary test. */
export const ATTENTION_MESSAGES = [
  "Expired {n} days ago ({date}) · {id}",
  "Expires in {n} days ({date}) · {id}",
  "Expired {n} days ago ({date}) · managed by Azure, it should renew itself",
  "Expires in {n} days ({date}) · managed by Azure, it should renew itself",
  "Expired {n} days ago ({date}) · uploaded, renew it by hand",
  "Expires in {n} days ({date}) · uploaded, renew it by hand",
  "No backup job; the seeds rebuild the clinical graph, not the audit chain",
  "No backup configured",
  "The hub may not read the dumps: Storage Blob Data Reader on the container",
  "The newest dump did not restore, or its audit chain check failed ({date})",
  "The newest dump is {n} days old ({date})",
  "The newest run failed",
  "Azure reports it failed: {state}",
] as const;

/**
 * A newest dump this old is a warning (ADR-107): the dump follows each
 * evening stop, and a long weekend with a holiday leaves at most five days.
 */
const BACKUP_STALE_DAYS = 7;

/** A credential or certificate this close to its end is a warning. */
const EXPIRY_WARNING_DAYS = 30;

const DAY_MS = 86_400_000;

function daysUntil(iso: string, now: Date): number | null {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : Math.floor((t - now.getTime()) / DAY_MS);
}

function expiry(
  days: number,
): { severity: AttentionItem["severity"]; prefix: string; n: number } | null {
  if (days < 0) {
    return { severity: "critical", prefix: "Expired {n} days ago", n: -days };
  }
  if (days <= EXPIRY_WARNING_DAYS) {
    return { severity: "warning", prefix: "Expires in {n} days", n: days };
  }
  return null;
}

export function attentionItems(
  now: Date,
  credentials: CredentialLike[],
  managed: ManagedServicesResponse | null,
  actions: CredentialActionRecord[] = [],
): AttentionItem[] {
  const items: AttentionItem[] = [];

  for (const c of credentials) {
    if (!c.expiresAt) continue;
    if (isSnoozed(c.credentialId, actions, now)) continue;
    const days = daysUntil(c.expiresAt, now);
    const e = days === null ? null : expiry(days);
    if (!e) continue;
    items.push({
      severity: e.severity,
      kind: "credential",
      title: [c.credentialType, c.holderName].filter(Boolean).join(" · "),
      message: {
        key: `${e.prefix} ({date}) · {id}`,
        params: { n: e.n, date: c.expiresAt.slice(0, 10), id: c.credentialId },
      },
      credential: { id: c.credentialId, type: c.credentialType },
    });
  }

  for (const cert of managed?.certificates ?? []) {
    const days = daysUntil(cert.expires, now);
    const e = days === null ? null : expiry(days);
    if (!e) continue;
    items.push({
      severity: e.severity,
      kind: "certificate",
      title: `TLS ${cert.subject}`,
      message: {
        key: `${e.prefix} ({date}) · ${
          cert.kind === "managed"
            ? "managed by Azure, it should renew itself"
            : "uploaded, renew it by hand"
        }`,
        params: { n: e.n, date: cert.expires.slice(0, 10) },
      },
    });
  }

  for (const b of managed?.backups ?? []) {
    const base = { kind: "backup" as const, title: b.target };
    if (b.unreadable) {
      items.push({
        ...base,
        severity: "warning",
        message: {
          key: "The hub may not read the dumps: Storage Blob Data Reader on the container",
        },
      });
      continue;
    }
    if (!b.configured) {
      items.push({
        ...base,
        severity: "warning",
        message: {
          key: b.target.startsWith("Neo4j")
            ? "No backup job; the seeds rebuild the clinical graph, not the audit chain"
            : "No backup configured",
        },
      });
      continue;
    }
    if (!b.lastBackup) continue;
    const date = b.lastBackup.slice(0, 10);
    if (b.verified === false) {
      items.push({
        ...base,
        severity: "critical",
        message: {
          key: "The newest dump did not restore, or its audit chain check failed ({date})",
          params: { date },
        },
      });
      continue;
    }
    const age = Math.floor((now.getTime() - Date.parse(b.lastBackup)) / DAY_MS);
    if (age > BACKUP_STALE_DAYS) {
      items.push({
        ...base,
        severity: "warning",
        message: {
          key: "The newest dump is {n} days old ({date})",
          params: { n: age, date },
        },
      });
    }
  }

  for (const s of managed?.services ?? []) {
    if (s.status !== "failed") continue;
    items.push({
      severity: "critical",
      kind: s.category === "jobs" ? "job" : "service",
      title: s.name,
      message:
        s.category === "jobs"
          ? { key: "The newest run failed" }
          : {
              key: "Azure reports it failed: {state}",
              params: { state: s.state },
            },
    });
  }

  const rank = { critical: 0, warning: 1 };
  return items.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

export interface OfficeHours {
  open: boolean;
  /** "Mon 14:05" in Berlin time */
  berlin: string;
}

/**
 * Whether the hub is inside its window, Mon-Fri 07:00-20:00 Berlin time
 * (ADR-053). The browser knows the zone; the jobs' image did not (#1320).
 */
export function officeHours(now: Date): OfficeHours {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Berlin",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const hour = Number(parts.hour);
  const weekday = String(parts.weekday);
  const open = !["Sat", "Sun"].includes(weekday) && hour >= 7 && hour < 20;
  return { open, berlin: `${weekday} ${parts.hour}:${parts.minute}` };
}
