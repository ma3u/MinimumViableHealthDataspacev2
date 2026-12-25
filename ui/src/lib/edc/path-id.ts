/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { NextResponse } from "next/server";

/**
 * The ids a caller names that go into a connector path.
 *
 * The hub calls the control plane's management API, and IdentityHub's, with
 * its own service token, and that token's `role: admin` claim reaches every
 * participant context. A route builds the path from the caller's
 * `participantId` and its `[id]` segment, and `fetch` reads the result as a
 * URL: `../` climbs out of the participant's path, `?` and `#` end it, and a
 * `/` adds segments. On the compose stack on 2026-12-22 a PATIENT session read
 * the list of participant contexts, a context's config and another context's
 * negotiations that way. `encodeURIComponent` does not stop it: it leaves `.`
 * and `..` as they are.
 *
 * So an id goes into a connector path only when it is plain: one segment, and
 * nothing a URL parser reads as syntax. A route checks every id it takes from
 * the caller with `refuseNonPlainIds()` before it calls the connector
 * (`.claude/rules/api-conventions.md`).
 */

/** Siglet accepts these characters in a participant context or flow id. */
const PLAIN_ID = /^[A-Za-z0-9._:@~-]{1,256}$/;

/** True for a string that is one path segment and nothing a URL parser reads. */
export function isPlainId(id: unknown): id is string {
  return (
    typeof id === "string" && PLAIN_ID.test(id) && id !== "." && id !== ".."
  );
}

/**
 * The 400 for the first of `ids` that is not plain, or null when all are.
 * Name each id as the caller sent it, so the answer says which one it was:
 * `refuseNonPlainIds({ participantId, id })`. The value is not repeated.
 */
export function refuseNonPlainIds(
  ids: Record<string, unknown>,
): NextResponse | null {
  for (const [name, value] of Object.entries(ids)) {
    if (!isPlainId(value)) {
      return NextResponse.json(
        {
          error: `${name} must be a plain id: letters, digits and . _ : @ ~ - only`,
        },
        { status: 400 },
      );
    }
  }
  return null;
}
