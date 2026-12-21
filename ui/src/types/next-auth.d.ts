/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// eslint-disable-next-line @typescript-eslint/no-unused-vars
import NextAuth, { DefaultSession } from "next-auth";
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import { JWT } from "next-auth/jwt";

declare module "next-auth" {
  interface Session extends DefaultSession {
    accessToken?: string;
    /** Keycloak id_token — used as id_token_hint on RP-initiated logout. */
    idToken?: string;
    roles: string[];
    /** eIDAS level of the sign-in (#708): high for an EUDI Wallet PID, low for a password */
    assurance?: import("@/lib/assurance").AssuranceLevel;
    user: {
      id: string;
    } & DefaultSession["user"];
  }

  interface Profile {
    realm_access?: {
      roles?: string[];
    };
    preferred_username?: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    accessToken?: string;
    refreshToken?: string;
    idToken?: string;
    roles?: string[];
    assurance?: import("@/lib/assurance").AssuranceLevel;
  }
}
