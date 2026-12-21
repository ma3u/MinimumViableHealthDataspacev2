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
 * The graph's newest dump as the admin page reads it (lib/neo4j-backup,
 * ADR-107): the List Blobs answer of the container neo4j-backup, read with
 * the hub's managed identity. fetch is stubbed: the identity endpoint answers
 * a token, the Blob service answers from the queue below.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  NO_NEO4J_BACKUP,
  neo4jBackupFromBlobs,
  parseBlobList,
  pickNeo4jBackup,
  readNeo4jBackup,
} from "@/lib/neo4j-backup";

const blob = (
  stamp: string,
  bytes: number,
  meta: Record<string, string> = {},
  created = "Fri, 27 Nov 2026 19:21:07 GMT",
) => `<Blob><Name>daily/${stamp}/neo4j.dump</Name><Properties>
<Creation-Time>${created}</Creation-Time><Last-Modified>${created}</Last-Modified>
<Content-Length>${bytes}</Content-Length><BlobType>BlockBlob</BlobType></Properties>
<Metadata>${Object.entries(meta)
  .map(([k, v]) => `<${k}>${v}</${k}>`)
  .join("")}</Metadata></Blob>`;

const list = (blobs: string[], next = "") =>
  `<?xml version="1.0" encoding="utf-8"?><EnumerationResults ServiceEndpoint="https://st.blob.core.windows.net/" ContainerName="neo4j-backup"><Prefix>daily/</Prefix><Blobs>${blobs.join(
    "",
  )}</Blobs><NextMarker>${next}</NextMarker></EnumerationResults>`;

const PASSED = {
  restored: "true",
  chainintact: "true",
  auditevents: "4211",
  kind: "backup",
};

describe("parseBlobList", () => {
  it("reads name, creation time, size and metadata, and the next marker", () => {
    const { blobs, next } = parseBlobList(
      list(
        [
          blob("2026-11-27T192107Z", 182417920, PASSED),
          `<Blob><Name>daily/2026-11-27T192107Z/verify.json</Name><Properties><Creation-Time>Fri, 27 Nov 2026 19:21:09 GMT</Creation-Time><Content-Length>412</Content-Length></Properties><Metadata /></Blob>`,
        ],
        "2!72!MDAwMDQ0",
      ),
    );
    expect(next).toBe("2!72!MDAwMDQ0");
    expect(blobs[0]).toEqual({
      name: "daily/2026-11-27T192107Z/neo4j.dump",
      created: "2026-11-27T19:21:07.000Z",
      bytes: 182417920,
      metadata: PASSED,
    });
    expect(blobs[1].metadata).toEqual({});
  });
});

describe("neo4jBackupFromBlobs", () => {
  it("reports the newest dump, its size, its events and its check", () => {
    const { blobs } = parseBlobList(
      list([
        blob(
          "2026-11-26T191500Z",
          100,
          PASSED,
          "Thu, 26 Nov 2026 19:15:00 GMT",
        ),
        blob("2026-11-27T192107Z", 182417920, PASSED),
      ]),
    );
    expect(neo4jBackupFromBlobs(blobs)).toMatchObject({
      target: "Neo4j (mvhd-neo4j)",
      configured: true,
      retentionDays: 35,
      lastBackup: "2026-11-27T19:21:07.000Z",
      sizeBytes: 182417920,
      auditEvents: 4211,
      verified: true,
      note: "nightly dump after the evening stop, 2 in daily/",
    });
  });

  it("marks a dump whose restore or chain check failed as not verified", () => {
    const { blobs } = parseBlobList(
      list([
        blob("2026-11-27T192107Z", 5, { ...PASSED, chainintact: "false" }),
      ]),
    );
    expect(neo4jBackupFromBlobs(blobs).verified).toBe(false);
  });

  it("is not configured while daily/ holds no dump", () => {
    expect(neo4jBackupFromBlobs([])).toMatchObject({ configured: false });
  });
});

describe("readNeo4jBackup", () => {
  let answers: Response[];
  const blobUrls: string[] = [];

  beforeEach(() => {
    vi.stubEnv("IDENTITY_ENDPOINT", "http://identity.test/msi/token");
    vi.stubEnv("IDENTITY_HEADER", "h");
    answers = [];
    blobUrls.length = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (new URL(url).host === "identity.test") {
          expect(new URL(url).searchParams.get("resource")).toBe(
            "https://storage.azure.com/",
          );
          return new Response(
            JSON.stringify({
              access_token: "tok",
              expires_on: String(Math.floor(Date.now() / 1000) + 3600),
            }),
          );
        }
        blobUrls.push(url);
        return answers.shift() ?? new Response("", { status: 500 });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("lists daily/ page by page, with metadata", async () => {
    answers = [
      new Response(
        list(
          [
            blob(
              "2026-11-26T191500Z",
              1,
              PASSED,
              "Thu, 26 Nov 2026 19:15:00 GMT",
            ),
          ],
          "m2",
        ),
      ),
      new Response(list([blob("2026-11-27T192107Z", 2, PASSED)])),
    ];
    const info = await readNeo4jBackup("stmvhddev3e2079");
    expect(info).toMatchObject({ configured: true, sizeBytes: 2 });
    expect(blobUrls).toHaveLength(2);
    const first = new URL(blobUrls[0]);
    expect(first.host).toBe("stmvhddev3e2079.blob.core.windows.net");
    expect(first.pathname).toBe("/neo4j-backup");
    expect(first.searchParams.get("prefix")).toBe("daily/");
    expect(first.searchParams.get("include")).toBe("metadata");
    expect(new URL(blobUrls[1]).searchParams.get("marker")).toBe("m2");
  });

  it("answers null for an account without the container", async () => {
    answers = [
      new Response("<Error><Code>ContainerNotFound</Code></Error>", {
        status: 404,
      }),
    ];
    expect(await readNeo4jBackup("other")).toBeNull();
  });

  it("says the hub may not read the container on a 403", async () => {
    answers = [
      new Response(
        "<Error><Code>AuthorizationPermissionMismatch</Code></Error>",
        { status: 403 },
      ),
    ];
    expect(await readNeo4jBackup("st")).toMatchObject({
      configured: false,
      unreadable: true,
    });
  });
});

describe("pickNeo4jBackup", () => {
  it("prefers the account that has dumps, and falls back to none", () => {
    const found = { ...NO_NEO4J_BACKUP, configured: true, note: "x" };
    const unreadable = { ...NO_NEO4J_BACKUP, unreadable: true };
    expect(pickNeo4jBackup([null, unreadable, found])).toBe(found);
    expect(pickNeo4jBackup([null, unreadable])).toBe(unreadable);
    expect(pickNeo4jBackup([null])).toBe(NO_NEO4J_BACKUP);
    expect(pickNeo4jBackup([])).toBe(NO_NEO4J_BACKUP);
  });
});
