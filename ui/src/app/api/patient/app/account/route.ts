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
import { requireAppToken, isAppAuthError } from "@/lib/app-auth";
import {
  AccountError,
  deleteKeycloakUser,
  deleteSandboxRecord,
  isSandboxUsername,
} from "@/lib/app-accounts";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/patient/app/account
 *
 * Deletes the account the Klarbefund app created (ADR-054; App Store
 * guideline 5.1.1(v)): the Keycloak login, its record and its phones. App
 * token and a connected device. A demo persona such as `patient1` is not the
 * app's to delete and is refused.
 */
export async function DELETE(request: Request) {
  const auth = await requireAppToken(request, { device: true });
  if (isAppAuthError(auth)) return auth;
  const { username } = auth.app;
  if (!isSandboxUsername(username)) {
    return NextResponse.json(
      {
        error: "Forbidden",
        reason: "only an account the app created can be deleted here",
      },
      { status: 403 },
    );
  }
  try {
    await deleteKeycloakUser(username);
    await deleteSandboxRecord(username);
  } catch (err) {
    console.error("DELETE /api/patient/app/account:", err);
    const status = err instanceof AccountError ? err.status : 502;
    return NextResponse.json(
      {
        error: "Account not deleted",
        // An AccountError is the hub's own sentence; anything else, from
        // Keycloak or the graph, stays in the log (ADR-137).
        reason:
          err instanceof AccountError
            ? err.message
            : "the hub could not delete the account",
      },
      { status },
    );
  }
  return NextResponse.json({ deleted: username });
}
