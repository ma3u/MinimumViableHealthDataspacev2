/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import type { NextAuthOptions } from "next-auth";
import { rolesAtSignIn } from "@/lib/auth";
import { startSpesAtSignIn } from "@/lib/spe-power";

/**
 * NextAuth's sign-in event that starts the SPE workspaces (ADR-108).
 *
 * It lives here and is added in the NextAuth route, not in lib/auth.ts:
 * client components import lib/auth.ts, and spe-power reaches node:crypto
 * through the audit chain's client, which a browser bundle cannot hold.
 *
 * Not awaited: the sign-in never waits for ARM or the audit chain.
 */
export const speSignInEvents: NonNullable<NextAuthOptions["events"]> = {
  signIn({ user, account, profile }) {
    const roles = rolesAtSignIn({ user, account, profile });
    const actorId = user.email ?? user.name ?? user.id;
    void startSpesAtSignIn(actorId, roles).catch((err: unknown) => {
      console.warn(
        `[auth] starting the SPE workspaces at sign-in failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    });
  },
};
