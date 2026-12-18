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
 * The graph's newest dump (ADR-107), as the admin page reports it.
 *
 * scripts/azure/24-neo4j-backup.sh dumps Neo4j after each evening stop into
 * the blob container neo4j-backup, as daily/<UTC stamp>/neo4j.dump, with the
 * result of its restore test as blob metadata (restored, chainintact,
 * auditevents). The hub lists daily/ with its own identity, which holds
 * Storage Blob Data Reader on that container and nothing else in storage.
 */
import { getManagedIdentityToken } from "@/lib/azure-arm";
import type { BackupInfo } from "@/lib/managed-services";

const NEO4J_BACKUP_TARGET = "Neo4j (mvhd-neo4j)";
/** The lifecycle rule's days for daily/ (24-neo4j-backup.sh). */
const NEO4J_DAILY_RETENTION_DAYS = 35;

const STORAGE_RESOURCE = "https://storage.azure.com/";
const STORAGE_API_VERSION = "2021-08-06";
const FETCH_TIMEOUT_MS = 8_000;

/** Before the job exists: the seeds rebuild the clinical graph, not the chain. */
export const NO_NEO4J_BACKUP: BackupInfo = {
  target: NEO4J_BACKUP_TARGET,
  configured: false,
  note: "no backup job; the seeds rebuild the clinical graph, not the audit chain",
};

function backupContainer(): string {
  return process.env.NEO4J_BACKUP_CONTAINER || "neo4j-backup";
}

export interface BackupBlob {
  name: string;
  /** ISO 8601 */
  created: string;
  bytes: number;
  metadata: Record<string, string>;
}

/** An answer from the Blob service that was not 2xx. */
class BlobError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "BlobError";
  }
}

const tag = (xml: string, name: string) =>
  xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1] ?? "";

const unescape = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** One page of a List Blobs answer: its blobs and the marker for the next. */
export function parseBlobList(xml: string): {
  blobs: BackupBlob[];
  next: string;
} {
  const blobs: BackupBlob[] = [];
  for (const m of xml.matchAll(/<Blob>([\s\S]*?)<\/Blob>/g)) {
    const b = m[1];
    const props = tag(b, "Properties");
    const time = tag(props, "Creation-Time") || tag(props, "Last-Modified");
    const t = Date.parse(time);
    const metadata: Record<string, string> = {};
    for (const kv of tag(b, "Metadata").matchAll(
      /<([A-Za-z0-9_]+)>([\s\S]*?)<\/\1>/g,
    )) {
      metadata[kv[1].toLowerCase()] = unescape(kv[2]);
    }
    blobs.push({
      name: unescape(tag(b, "Name")),
      created: Number.isNaN(t) ? "" : new Date(t).toISOString(),
      bytes: Number(tag(props, "Content-Length")) || 0,
      metadata,
    });
  }
  return { blobs, next: unescape(tag(xml, "NextMarker")) };
}

/** What the page shows from the dumps under daily/. */
export function neo4jBackupFromBlobs(blobs: BackupBlob[]): BackupInfo {
  const dumps = blobs
    .filter((b) => b.name.endsWith("/neo4j.dump") && b.created)
    .sort((a, b) => b.created.localeCompare(a.created));
  const newest = dumps[0];
  if (!newest) {
    return {
      target: NEO4J_BACKUP_TARGET,
      configured: false,
      note: "no dump yet; the first is made after the evening stop (ADR-107)",
    };
  }
  const m = newest.metadata;
  const events = Number(m.auditevents);
  return {
    target: NEO4J_BACKUP_TARGET,
    configured: true,
    retentionDays: NEO4J_DAILY_RETENTION_DAYS,
    lastBackup: newest.created,
    sizeBytes: newest.bytes,
    auditEvents: Number.isFinite(events) && m.auditevents ? events : undefined,
    verified: m.restored === "true" && m.chainintact === "true",
    note: `nightly dump after the evening stop, ${dumps.length} in daily/`,
  };
}

async function listPage(
  account: string,
  container: string,
  prefix: string,
  marker: string,
): Promise<{ blobs: BackupBlob[]; next: string }> {
  const token = await getManagedIdentityToken(STORAGE_RESOURCE);
  const url = new URL(
    `https://${account}.blob.core.windows.net/${encodeURIComponent(container)}`,
  );
  url.searchParams.set("restype", "container");
  url.searchParams.set("comp", "list");
  url.searchParams.set("prefix", prefix);
  url.searchParams.set("include", "metadata");
  if (marker) url.searchParams.set("marker", marker);
  const res = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${token}`,
      "x-ms-version": STORAGE_API_VERSION,
    },
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const body = await res.text();
  if (!res.ok) {
    throw new BlobError(
      `List Blobs ${account}/${container} → ${res.status} ${
        tag(body, "Code") || body.slice(0, 120)
      }`,
      res.status,
    );
  }
  return parseBlobList(body);
}

/**
 * The newest dump in this storage account, or null when the account has no
 * backup container (the group may hold more than one account). A container
 * the hub may not read is reported as such: the dumps may exist, but nobody
 * on the page can tell.
 */
export async function readNeo4jBackup(
  account: string,
): Promise<BackupInfo | null> {
  const container = backupContainer();
  const blobs: BackupBlob[] = [];
  try {
    let marker = "";
    // A page holds 5000 blobs; daily/ keeps about 50.
    for (let page = 0; page < 10; page++) {
      const r = await listPage(account, container, "daily/", marker);
      blobs.push(...r.blobs);
      if (!r.next) break;
      marker = r.next;
    }
  } catch (err) {
    if (err instanceof BlobError && err.status === 404) return null;
    return {
      target: NEO4J_BACKUP_TARGET,
      configured: false,
      unreadable: true,
      note:
        err instanceof BlobError && err.status === 403
          ? `the hub may not read ${container} in ${account} (Storage Blob Data Reader)`
          : `${container} in ${account} could not be read: ${String(err).slice(
              0,
              120,
            )}`,
    };
  }
  return neo4jBackupFromBlobs(blobs);
}

/** Of several accounts' answers, the one that says the most. */
export function pickNeo4jBackup(readings: (BackupInfo | null)[]): BackupInfo {
  const found = readings.filter((r): r is BackupInfo => r !== null);
  return (
    found.find((r) => r.configured) ??
    found.find((r) => !r.unreadable) ??
    found[0] ??
    NO_NEO4J_BACKUP
  );
}
