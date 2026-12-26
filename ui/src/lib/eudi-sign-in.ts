/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import type { User } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { updateTransaction } from "@/lib/eudi-store";

/**
 * EUDI Wallet (OpenID4VP) sign-in provider.
 *
 * The browser only ever holds an opaque `sid`. The QR-login routes verify the
 * wallet presentation server-side (delegating cryptographic verification to the
 * verifier backend) and pin the resolved demo patient to that `sid` in
 * eudi-store. authorize() re-reads that pinned, server-verified result and
 * mints a PATIENT session. Single-use: the sid is consumed so a captured value
 * cannot be replayed. Requires session.strategy="jwt" (set in lib/auth.ts).
 *
 * It lives here and is added in the NextAuth route, not in lib/auth.ts, for
 * the reason spe-sign-in.ts does: a browser bundle cannot hold the store.
 */
export const eudiWalletProvider = CredentialsProvider({
  id: "eudi-wallet",
  name: "EUDI Wallet",
  credentials: { sid: { label: "sid", type: "text" } },
  async authorize(credentials) {
    const sid = credentials?.sid;
    if (!sid) return null;
    // Checked and consumed in one write, so of two requests with this sid,
    // on whichever replicas, one signs in (ADR-126). A link presentation
    // (ADR-067) changes an account; it never signs in.
    const tx = await updateTransaction(
      sid,
      { consumed: true },
      (t) =>
        t.status === "completed" &&
        t.purpose !== "link" &&
        !t.consumed &&
        Boolean(t.verifiedPatient),
    ).catch((err: unknown) => {
      console.error(
        "EUDI sign-in:",
        err instanceof Error ? err.message : "unknown",
      );
      return undefined;
    });
    const p = tx?.verifiedPatient;
    if (!p) return null;
    return {
      id: `eudi:${p.username}`,
      name: p.displayName,
      roles: p.roles,
      preferredUsername: p.username,
      assurance: p.assurance,
    } as unknown as User;
  },
});
