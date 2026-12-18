/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  type Account,
  type NextAuthOptions,
  type Profile,
  type User,
} from "next-auth";
import type { OAuthConfig } from "next-auth/providers/oauth";
import CredentialsProvider from "next-auth/providers/credentials";
import type { AssuranceLevel } from "@/lib/assurance";
import { getTransaction, updateTransaction } from "@/lib/eudi-store";
import { patientPseudonym } from "@/lib/patient-identity";
import { ownPatientId } from "@/lib/overview/patient";

const keycloakServerUrl =
  process.env.KEYCLOAK_ISSUER ?? "http://keycloak:8080/realms/edcv";
const keycloakPublicUrl =
  process.env.KEYCLOAK_PUBLIC_URL ?? "http://localhost:8080/realms/edcv";

/**
 * Custom Keycloak OIDC provider with split URLs (Docker-internal vs public).
 *
 * All server-side endpoints (token, userinfo, jwks) use the Docker-internal
 * hostname (keycloak:8080). Browser-facing endpoints (authorization, issuer)
 * use the public localhost URL.
 *
 * IMPORTANT: Do NOT set `wellKnown` — NextAuth v4 fetches the OIDC discovery
 * document and uses its endpoint URLs, which contain `localhost:8080`. From
 * inside the container, `localhost` resolves to the container itself (not the
 * Keycloak container), causing ECONNREFUSED during token exchange.
 *
 * See CLAUDE.md Gotchas #5 and #6.
 */
const keycloakProvider: OAuthConfig<Record<string, unknown>> = {
  id: "keycloak",
  name: "Keycloak",
  type: "oauth",
  issuer: keycloakPublicUrl,
  clientId: process.env.KEYCLOAK_CLIENT_ID || "health-dataspace-ui",
  clientSecret:
    process.env.KEYCLOAK_CLIENT_SECRET || "health-dataspace-ui-secret",
  authorization: {
    url: `${keycloakPublicUrl}/protocol/openid-connect/auth`,
    params: { scope: "openid profile email" },
  },
  token: `${keycloakServerUrl}/protocol/openid-connect/token`,
  userinfo: `${keycloakServerUrl}/protocol/openid-connect/userinfo`,
  jwks_endpoint: `${keycloakServerUrl}/protocol/openid-connect/certs`,
  idToken: true,
  checks: ["pkce", "state"],
  profile(profile) {
    return {
      id: profile.sub as string,
      name: (profile.name ?? profile.preferred_username) as string,
      email: profile.email as string,
      image: null,
    };
  },
};

/**
 * EUDI Wallet (OpenID4VP) sign-in provider.
 *
 * The browser only ever holds an opaque `sid`. The QR-login routes verify the
 * wallet presentation server-side (delegating cryptographic verification to the
 * verifier backend) and pin the resolved demo patient to that `sid` in
 * eudi-store. authorize() re-reads that pinned, server-verified result and
 * mints a PATIENT session. Single-use: the sid is consumed so a captured value
 * cannot be replayed. Requires session.strategy="jwt" (already set below).
 */
const eudiWalletProvider = CredentialsProvider({
  id: "eudi-wallet",
  name: "EUDI Wallet",
  credentials: { sid: { label: "sid", type: "text" } },
  async authorize(credentials) {
    const sid = credentials?.sid;
    if (!sid) return null;
    const tx = getTransaction(sid);
    // A link presentation (ADR-067) changes an account; it never signs in.
    if (
      !tx ||
      tx.status !== "completed" ||
      tx.purpose === "link" ||
      tx.consumed ||
      !tx.verifiedPatient
    ) {
      return null;
    }
    updateTransaction(sid, { consumed: true });
    const p = tx.verifiedPatient;
    return {
      id: `eudi:${p.username}`,
      name: p.displayName,
      roles: p.roles,
      preferredUsername: p.username,
      assurance: p.assurance,
    } as unknown as User;
  },
});

/**
 * Decodes a JWT payload without verifying the signature.
 * Safe here because the token comes directly from the Keycloak token endpoint
 * over TLS during the NextAuth server-side callback — we only read claims,
 * never trust them for authorisation beyond what Keycloak already validated.
 */
function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  const parts = jwt.split(".");
  if (parts.length < 2) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const json = Buffer.from(padded, "base64").toString("utf8");
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Extracts realm roles from all Keycloak-provided sources.
 *
 * Keycloak may expose `realm_access.roles` in any of: userinfo (profile),
 * id_token, or access_token. Which one depends on the realm's client-scope
 * mapper flags ("Add to userinfo" / "Add to id token" / "Add to access token"),
 * which differ by Keycloak version and can be lost on realm reimport.
 *
 * To be robust across configurations, merge roles from every source that
 * carries them.
 */
function extractRealmRoles(
  profile: Record<string, unknown> | undefined,
  account: { access_token?: string; id_token?: string } | null,
): string[] {
  const collected = new Set<string>();

  const addFrom = (src: Record<string, unknown> | null | undefined) => {
    if (!src) return;
    const realmAccess = src.realm_access as { roles?: string[] } | undefined;
    for (const r of realmAccess?.roles ?? []) collected.add(r);
  };

  addFrom(profile);
  if (account?.access_token) addFrom(decodeJwtPayload(account.access_token));
  if (account?.id_token) addFrom(decodeJwtPayload(account.id_token));

  return [...collected];
}

/**
 * The roles a sign-in carries, as the jwt callback stores them: a wallet
 * sign-in's own, or Keycloak's realm roles plus the derived participant type.
 * For NextAuth's sign-in event, which runs before any token is read.
 */
export function rolesAtSignIn({
  user,
  account,
  profile,
}: {
  user: User;
  account: Account | null;
  profile?: Profile;
}): string[] {
  const walletRoles = (user as { roles?: string[] }).roles;
  if (walletRoles) return walletRoles;
  if (!account || !profile) return [];
  const p = profile as Record<string, unknown>;
  const roles = extractRealmRoles(p, account);
  const derived = deriveParticipantType(
    roles,
    (p.preferred_username as string) ?? "",
  );
  if (derived && !roles.includes(derived)) roles.push(derived);
  return roles;
}

export const authOptions: NextAuthOptions = {
  providers: [keycloakProvider, eudiWalletProvider],
  callbacks: {
    async jwt({ token, account, profile, user }) {
      // EUDI Wallet (Credentials) path — `user` is set only on initial sign-in.
      if (user && (user as { roles?: string[] }).roles) {
        const u = user as {
          id?: string;
          roles?: string[];
          preferredUsername?: string;
          assurance?: AssuranceLevel;
        };
        token.roles = u.roles ?? ["PATIENT"];
        token.preferredUsername = u.preferredUsername ?? "";
        token.assurance = u.assurance ?? "low";
        if (u.id) token.sub = u.id;
        return token;
      }
      if (account && profile) {
        token.accessToken = account.access_token;
        token.refreshToken = account.refresh_token;
        // Persist the id_token so the client can pass it as `id_token_hint`
        // to Keycloak's end-session endpoint on sign-out. Without it Keycloak
        // shows a logout-confirmation prompt instead of logging out directly.
        token.idToken = account.id_token;
        const keycloakProfile = profile as Record<string, unknown>;
        const roles = extractRealmRoles(keycloakProfile, account);
        // Store the Keycloak login name (preferred_username) for derivation.
        // user.name is the display name (e.g. "Maria Schmidt") which may not
        // match the username-based derivation patterns.
        const preferredUsername =
          (keycloakProfile.preferred_username as string) ?? "";
        token.preferredUsername = preferredUsername;
        // Augment roles with derived participant type so Navigation/UserMenu
        // always have the correct roles regardless of Keycloak configuration.
        const derived = deriveParticipantType(roles, preferredUsername);
        if (derived && !roles.includes(derived)) {
          roles.push(derived);
        }
        token.roles = roles;
        token.sub = profile.sub;
        // A password at Keycloak identifies nobody beyond level low (#708).
        token.assurance = "low";
      }
      return token;
    },
    async session({ session, token }) {
      const roles = (token.roles as string[]) ?? [];
      const preferredUsername = (token.preferredUsername as string) ?? "";
      // A patient session carries no name (#475, 2026-10-07): the record's
      // pseudonym stands in for it, in the menu and wherever the session's
      // name is shown. A Keycloak profile or a wallet's PID may hold a real
      // person's name; it stays in the token and never reaches a screen.
      const patientOnly =
        roles.includes("PATIENT") && !roles.includes("EDC_ADMIN");
      const name = patientOnly
        ? patientPseudonym(ownPatientId(preferredUsername) ?? preferredUsername)
        : session.user?.name;
      return {
        ...session,
        accessToken: token.accessToken as string,
        idToken: token.idToken as string,
        roles,
        assurance: token.assurance ?? "low",
        user: {
          ...session.user,
          name,
          id: token.sub as string,
          // Expose preferred_username so tab-session can use it for derivation
          preferredUsername,
        },
      };
    },
  },
  pages: { signIn: "/auth/signin" },
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  debug: process.env.NEXTAUTH_DEBUG === "true",
  events: {},
};

export const Roles = {
  EDC_ADMIN: "EDC_ADMIN",
  EDC_USER_PARTICIPANT: "EDC_USER_PARTICIPANT",
  HDAB_AUTHORITY: "HDAB_AUTHORITY",
  // Participant sub-types — set as Keycloak roles alongside EDC_USER_PARTICIPANT.
  // Falls back to username pattern detection for the demo stack.
  DATA_HOLDER: "DATA_HOLDER",
  DATA_USER: "DATA_USER",
  TRUST_CENTER_OPERATOR: "TRUST_CENTER_OPERATOR",
  // EHDS Chapter II / GDPR Art. 15-22 — patient primary-use access
  PATIENT: "PATIENT",
} as const;
export type Role = (typeof Roles)[keyof typeof Roles];

export function hasRole(roles: string[] | undefined, role: Role): boolean {
  return roles?.includes(role) ?? false;
}

/**
 * Friendly display labels for each role code.
 * Shown in UserMenu and the sign-in persona cards.
 */
export const ROLE_LABELS: Record<string, string> = {
  EDC_ADMIN: "Dataspace Admin",
  EDC_USER_PARTICIPANT: "Participant",
  HDAB_AUTHORITY: "HDAB Authority",
  DATA_HOLDER: "Data Holder",
  DATA_USER: "Researcher",
  TRUST_CENTER_OPERATOR: "Trust Center",
  PATIENT: "Patient / Citizen",
};

/**
 * Demo participant cards shown on the sign-in page.
 * Each entry matches a Keycloak user in the local EDCV realm.
 */
export const DEMO_PERSONAS = [
  {
    username: "edcadmin",
    displayName: "edcadmin",
    organisation: "Dataspace Operator",
    roles: ["EDC_ADMIN"],
    personaId: "edc-admin",
    description: "Full operator access: all participants, contracts, admin",
    color: "text-(--role-admin-text)",
    badge:
      "bg-(--role-admin-bg) text-(--role-admin-text) border-(--role-admin-border)",
  },
  {
    username: "clinicuser",
    displayName: "clinicuser",
    organisation: "AlphaKlinik Berlin",
    roles: ["EDC_USER_PARTICIPANT", "DATA_HOLDER"],
    personaId: "hospital",
    description: "Publishes FHIR datasets, manages contracts with researchers",
    color: "text-(--role-holder-text)",
    badge:
      "bg-(--role-holder-bg) text-(--role-holder-text) border-(--role-holder-border)",
  },
  {
    username: "researcher",
    displayName: "researcher",
    organisation: "PharmaCo Research AG",
    roles: ["EDC_USER_PARTICIPANT", "DATA_USER"],
    personaId: "researcher",
    description: "Discovers datasets, negotiates access, runs OMOP analytics",
    color: "text-(--role-user-text)",
    badge:
      "bg-(--role-user-bg) text-(--role-user-text) border-(--role-user-border)",
  },
  {
    username: "regulator",
    displayName: "regulator",
    organisation: "MedReg DE",
    roles: ["HDAB_AUTHORITY"],
    personaId: "hdab",
    description: "Reviews access applications, governs Trust Centers",
    color: "text-(--role-hdab-text)",
    badge:
      "bg-(--role-hdab-bg) text-(--role-hdab-text) border-(--role-hdab-border)",
  },
  {
    // A second access body, so the coordination between access bodies of EHDS
    // Art. 67(3) (one application, forwarded to the others) has two sides to it.
    // Shares personaId "hdab" with MedReg DE: same role, same navigation, and
    // the demo switches between them to show the cross-border permit.
    username: "regulator-es",
    displayName: "regulator-es",
    organisation: "MedReg ES",
    roles: ["HDAB_AUTHORITY"],
    personaId: "hdab",
    description: "Spanish access body, cross-border permits (EHDS Art. 67(3))",
    color: "text-(--role-hdab-text)",
    badge:
      "bg-(--role-hdab-bg) text-(--role-hdab-text) border-(--role-hdab-border)",
  },
  {
    username: "lmcuser",
    displayName: "lmcuser",
    organisation: "Limburg Medical Centre",
    roles: ["EDC_USER_PARTICIPANT", "DATA_HOLDER"],
    personaId: "hospital",
    description: "NL data holder, publishes cross-border datasets",
    color: "text-(--role-holder-text)",
    badge:
      "bg-(--role-holder-bg) text-(--role-holder-text) border-(--role-holder-border)",
  },
  // EHDS Chapter II / GDPR Art. 15-22 — patient primary-use access
  {
    username: "patient1",
    // The static demo shows a patient their record's pseudonym, never a name
    // (#475): the label the fixtures carry, patientPseudonym("P1") under the
    // development key.
    displayName: "Patient 7f915eed",
    organisation: "AlphaKlinik Berlin (patient)",
    roles: ["PATIENT"],
    personaId: "patient",
    description:
      "EHDS Art. 3: access own EHR, donate to research, see insights",
    color: "text-(--role-patient-text)",
    badge:
      "bg-(--role-patient-bg) text-(--role-patient-text) border-(--role-patient-border)",
  },
  {
    username: "patient2",
    displayName: "Patient 2ed9f177",
    organisation: "Limburg Medical Centre (patient)",
    roles: ["PATIENT"],
    personaId: "patient",
    description:
      "Cross-border NL patient, data portability (Art. 7) via MyHealth@EU (Art. 23)",
    color: "text-(--role-patient-text)",
    badge:
      "bg-(--role-patient-bg) text-(--role-patient-text) border-(--role-patient-border)",
  },
] as const;

/**
 * Derives the participant sub-type from roles and username.
 * Checks explicit Keycloak roles first, then falls back to username patterns
 * for the local demo stack.
 */
export function deriveParticipantType(
  roles: string[],
  username?: string | null,
): "DATA_HOLDER" | "DATA_USER" | "TRUST_CENTER_OPERATOR" | "PATIENT" | null {
  if (roles.includes("PATIENT")) return "PATIENT";
  if (roles.includes("TRUST_CENTER_OPERATOR")) return "TRUST_CENTER_OPERATOR";
  if (roles.includes("DATA_HOLDER")) return "DATA_HOLDER";
  if (roles.includes("DATA_USER")) return "DATA_USER";
  // Demo fallback by username pattern
  const u = (username ?? "").toLowerCase();
  if (u.startsWith("patient")) return "PATIENT";
  if (
    u.includes("clinic") ||
    u.includes("klinik") ||
    u.includes("lmc") ||
    u.includes("hospital")
  )
    return "DATA_HOLDER";
  if (
    u.includes("researcher") ||
    u.includes("pharmaco") ||
    u.includes("research")
  )
    return "DATA_USER";
  if (u.includes("rki") || u.includes("rivm") || u.includes("trust"))
    return "TRUST_CENTER_OPERATOR";
  return null;
}

/**
 * Derives the graph persona ID for a user.
 * Used to auto-redirect to the correct graph view after login.
 */
/**
 * Where a login lands (issue #271): the persona overview, for every
 * persona. The graph explorer is retired from the navigation.
 */
export function landingFor(_personaId: string): string {
  return "/overview";
}

export function derivePersonaId(
  roles: string[],
  username?: string | null,
): string {
  if (roles.includes("EDC_ADMIN")) return "edc-admin";
  if (roles.includes("HDAB_AUTHORITY")) return "hdab";
  const type = deriveParticipantType(roles, username);
  if (type === "PATIENT") return "patient";
  if (type === "TRUST_CENTER_OPERATOR") return "trust-center";
  if (type === "DATA_HOLDER") return "hospital";
  if (type === "DATA_USER") return "researcher";
  return "default";
}
