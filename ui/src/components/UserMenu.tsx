/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";
import Link from "next/link";

import { signIn, signOut } from "next-auth/react";
import {
  LogIn,
  LogOut,
  Settings,
  Shield,
  ShieldCheck,
  User,
  Users,
} from "lucide-react";
import { useState, useRef, useEffect } from "react";
import {
  ROLE_LABELS,
  DEMO_PERSONAS,
  deriveParticipantType,
  landingFor,
} from "@/lib/auth";
import {
  useDemoPersona,
  setDemoPersona,
  clearDemoPersona,
} from "@/lib/use-demo-persona";
import { useTabSession, markSessionSwitch } from "@/lib/use-tab-session";
import { BuildInfo } from "@/components/BuildInfo";
import { IS_STATIC } from "@/lib/static-export";
import { useT } from "@/lib/i18n/translate";

/** Badge colours per role code — uses semantic CSS tokens, adapts to light/dark. */
const ROLE_BADGE: Record<string, string> = {
  EDC_ADMIN: "bg-(--role-admin-bg)   text-(--role-admin-text)",
  EDC_USER_PARTICIPANT: "bg-(--role-holder-bg)  text-(--role-holder-text)",
  HDAB_AUTHORITY: "bg-(--role-hdab-bg)    text-(--role-hdab-text)",
  DATA_HOLDER: "bg-(--role-holder-bg)  text-(--role-holder-text)",
  DATA_USER: "bg-(--role-user-bg)    text-(--role-user-text)",
  TRUST_CENTER_OPERATOR: "bg-(--role-trust-bg)   text-(--role-trust-text)",
  PATIENT: "bg-(--role-patient-bg) text-(--role-patient-text)",
};

/** Dropdown border accent per primary role. */
const ROLE_ACCENT: Record<string, string> = {
  EDC_ADMIN: "border-(--role-admin-border)",
  HDAB_AUTHORITY: "border-(--role-hdab-border)",
  DATA_HOLDER: "border-(--role-holder-border)",
  DATA_USER: "border-(--role-user-border)",
  TRUST_CENTER_OPERATOR: "border-(--role-trust-border)",
  EDC_USER_PARTICIPANT: "border-(--role-holder-border)",
  PATIENT: "border-(--role-patient-border)",
};

/** Shield icon colour per primary role. */
const ROLE_SHIELD: Record<string, string> = {
  EDC_ADMIN: "text-(--role-admin-text)",
  HDAB_AUTHORITY: "text-(--role-hdab-text)",
  DATA_HOLDER: "text-(--role-holder-text)",
  DATA_USER: "text-(--role-user-text)",
  TRUST_CENTER_OPERATOR: "text-(--role-trust-text)",
  EDC_USER_PARTICIPANT: "text-(--text-secondary)",
  PATIENT: "text-(--role-patient-text)",
};

/**
 * Returns the most meaningful roles to display.
 * Hides EDC_USER_PARTICIPANT when a more specific sub-role is present.
 */
function displayRolesFor(roles: string[]): string[] {
  const specific = roles.filter((r) =>
    [
      "EDC_ADMIN",
      "HDAB_AUTHORITY",
      "DATA_HOLDER",
      "DATA_USER",
      "TRUST_CENTER_OPERATOR",
      "PATIENT",
    ].includes(r),
  );
  if (specific.length === 0 && roles.includes("EDC_USER_PARTICIPANT")) {
    return ["EDC_USER_PARTICIPANT"];
  }
  return specific;
}

/**
 * Builds the Keycloak RP-initiated logout (end-session) URL.
 *
 * Passing `id_token_hint` lets Keycloak end the SSO session immediately
 * without showing a logout-confirmation prompt; `client_id` is the fallback
 * when no id_token is available. `post_logout_redirect_uri` returns the
 * browser to the app afterwards.
 */
function buildKeycloakLogoutUrl(
  publicUrl: string,
  clientId: string,
  returnUrl: string,
  idToken?: string | null,
): string {
  const params = new URLSearchParams({
    post_logout_redirect_uri: returnUrl,
    client_id: clientId,
  });
  if (idToken) params.set("id_token_hint", idToken);
  return `${publicUrl}/protocol/openid-connect/logout?${params.toString()}`;
}

/**
 * Performs a Keycloak RP-initiated logout.
 *
 * IMPORTANT: the Keycloak end-session URL must NOT be passed as
 * `signOut({ callbackUrl })`. NextAuth v4's default `redirect` callback
 * rejects cross-origin callback URLs and falls back to the app base URL, so
 * the browser never reaches Keycloak and the SSO cookie survives — causing
 * the next sign-in to silently restore the previous user (issue #52).
 *
 * Correct flow: clear the NextAuth session with `signOut({ redirect: false })`,
 * then hard-redirect the browser to Keycloak's end-session endpoint.
 */
function keycloakLogout(logoutUrl: string): void {
  signOut({ redirect: false }).then(() => {
    window.location.href = logoutUrl;
  });
}

/**
 * Switch to a different Keycloak user.
 * Must sign out from BOTH NextAuth AND Keycloak itself — otherwise Keycloak's
 * SSO session cookie auto-authenticates the same user on the next signIn().
 *
 * After logout, redirects to NextAuth's signIn with login_hint so Keycloak
 * pre-fills the username field for the target user.
 */
function switchPersona(
  username: string,
  _personaId: string,
  onClose: () => void,
  keycloakConfig: { publicUrl: string; clientId: string } | null,
  idToken?: string | null,
) {
  onClose();
  // Fall back to same-origin "/" if the runtime config hasn't loaded yet —
  // never bake in localhost since this code runs in the browser against the
  // production deployment.
  const keycloakPublicUrl = keycloakConfig?.publicUrl;
  const clientId = keycloakConfig?.clientId ?? "health-dataspace-ui";
  if (!keycloakPublicUrl) {
    // Config not loaded yet — fall back to plain NextAuth signOut.
    signOut({ callbackUrl: "/auth/switch" });
    return;
  }
  // Store the target username so we can pass it as login_hint after logout
  sessionStorage.setItem("switch_to_user", username);
  // Mark this tab as intentionally switching — clears the session snapshot
  // so the new Keycloak session is accepted after redirect.
  markSessionSwitch();
  // Re-show the demo password warning for the new user
  sessionStorage.removeItem("demo-password-banner-dismissed");
  // Sign out from NextAuth first, then redirect to Keycloak's logout endpoint.
  // The post_logout_redirect_uri sends the user to /auth/switch which triggers
  // a new sign-in with login_hint.
  const returnUrl = window.location.origin + "/auth/switch";
  keycloakLogout(
    buildKeycloakLogoutUrl(keycloakPublicUrl, clientId, returnUrl, idToken),
  );
}

export default function UserMenu() {
  // Tab-scoped session: immune to cross-tab cookie changes in live mode.
  const {
    session: tabSession,
    status: tabStatus,
    liveSession,
  } = useTabSession();
  // id_token from the live NextAuth session — passed to Keycloak's
  // end-session endpoint as id_token_hint so logout skips the confirm prompt.
  const idToken =
    (liveSession as { idToken?: string } | null | undefined)?.idToken ?? null;
  // Always call useDemoPersona — hook rules require unconditional calls.
  const demoPersona = useDemoPersona();
  const demoSession =
    IS_STATIC && demoPersona
      ? {
          user: {
            // Friendly display name (e.g. "Maria Schmidt") in the nav chip.
            name: demoPersona.displayName,
            email: `${demoPersona.username}@demo.ehds.eu`,
          },
          roles: [...demoPersona.roles],
        }
      : null;
  // In static mode: use demo persona (null = signed out). In live mode: use tab-scoped snapshot.
  const session = IS_STATIC
    ? demoSession
    : tabSession
      ? {
          user: { name: tabSession.username, email: tabSession.email },
          roles: tabSession.roles,
        }
      : null;
  const status = IS_STATIC
    ? demoPersona
      ? "authenticated"
      : "unauthenticated"
    : tabStatus;
  const [open, setOpen] = useState(false);
  const t = useT("nav");
  const tc = useT("common");
  // A chip has room for the short form (nav, #782: the French term for an
  // access body wrapped the menu bar); the full term, the Regulation's in
  // each language, is the chip's title and stands in the identity block.
  const roleChip = (role?: string) =>
    role && ROLE_LABELS[role] ? t(ROLE_LABELS[role]) : role;
  const roleTitle = (role?: string) =>
    role && ROLE_LABELS[role] ? tc(ROLE_LABELS[role]) : undefined;
  const ref = useRef<HTMLDivElement>(null);
  // Runtime Keycloak config — fetched once on mount from /api/auth/keycloak-config.
  // We can't use NEXT_PUBLIC_* env vars because they're baked in at `npm run build`
  // time inside the Docker image and our build doesn't pass them as build args.
  const [keycloakConfig, setKeycloakConfig] = useState<{
    publicUrl: string;
    clientId: string;
  } | null>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  useEffect(() => {
    if (IS_STATIC) return;
    let cancelled = false;
    fetch("/api/keycloak-config")
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (!cancelled && cfg) setKeycloakConfig(cfg);
      })
      .catch(() => {
        /* leave null — sign-out falls back to NextAuth-only */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (status === "loading") {
    return (
      <div className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-(--text-secondary)">
        <User size={15} />
        <span className="animate-pulse">…</span>
      </div>
    );
  }

  if (!session) {
    if (IS_STATIC) {
      // Static demo: show persona picker dropdown
      return (
        <div ref={ref} className="relative">
          <button
            onClick={() => setOpen(!open)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-sm text-(--text-secondary) hover:text-(--text-primary) hover:bg-(--surface-2) transition-colors"
          >
            <LogIn size={15} />
            {t("Sign in")}
          </button>
          {open && (
            <div className="absolute right-0 top-full mt-1 w-64 bg-(--surface-2) border border-(--border) rounded-lg shadow-xl z-50">
              <div className="px-3 pt-2 pb-1 flex items-center gap-1.5">
                <Users size={11} className="text-(--text-secondary)" />
                <span className="text-[10px] text-(--text-secondary) uppercase tracking-wide font-semibold">
                  {t("Choose a demo persona")}
                </span>
              </div>
              <div className="px-2 pb-2 space-y-0.5">
                {DEMO_PERSONAS.map((persona) => {
                  const pRole = [...persona.roles].find((r) =>
                    [
                      "EDC_ADMIN",
                      "HDAB_AUTHORITY",
                      "DATA_HOLDER",
                      "DATA_USER",
                      "PATIENT",
                    ].includes(r),
                  );
                  return (
                    <button
                      key={persona.username}
                      onClick={() => {
                        setDemoPersona(persona.username);
                        setOpen(false);
                      }}
                      className="flex items-center gap-2 w-full px-2 py-1.5 rounded-sm text-left hover:bg-(--surface-2) cursor-pointer transition-colors"
                    >
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                          ROLE_BADGE[pRole ?? ""] ??
                          "bg-gray-600 text-(--text-primary)"
                        }`}
                        title={roleTitle(pRole)}
                      >
                        <Shield size={8} />
                        {roleChip(pRole)}
                      </span>
                      <span className="font-mono text-xs truncate text-(--text-primary)">
                        {persona.username}
                      </span>
                    </button>
                  );
                })}
              </div>
              <BuildInfo />
            </div>
          )}
        </div>
      );
    }
    // Live mode: show persona picker dropdown (same as static mode but triggers Keycloak sign-in)
    return (
      <div ref={ref} className="relative">
        <button
          onClick={() => setOpen(!open)}
          className="flex items-center gap-1.5 px-1.5 py-1.5 whitespace-nowrap sm:px-3 rounded-sm text-sm text-(--text-secondary) hover:text-(--text-primary) hover:bg-(--surface-2) transition-colors"
        >
          {/* French and Spanish need its width at 360 px. */}
          <LogIn size={15} className="hidden sm:block" aria-hidden="true" />
          {t("Sign in")}
        </button>
        {open && (
          <div className="absolute right-0 top-full mt-1 w-64 bg-(--surface-2) border border-(--border) rounded-lg shadow-xl z-50">
            <div className="px-3 pt-2 pb-1 flex items-center gap-1.5">
              <Users size={11} className="text-(--text-secondary)" />
              <span className="text-[10px] text-(--text-secondary) uppercase tracking-wide font-semibold">
                {t("Returning users")}
              </span>
            </div>
            <div className="px-2 pb-2 space-y-0.5">
              {DEMO_PERSONAS.map((persona) => {
                const pRole = [...persona.roles].find((r) =>
                  [
                    "EDC_ADMIN",
                    "HDAB_AUTHORITY",
                    "DATA_HOLDER",
                    "DATA_USER",
                    "PATIENT",
                  ].includes(r),
                );
                return (
                  <button
                    key={persona.username}
                    onClick={() => {
                      setOpen(false);
                      signIn(
                        "keycloak",
                        { callbackUrl: landingFor(persona.personaId) },
                        { login_hint: persona.username },
                      );
                    }}
                    className="flex items-center gap-2 w-full px-2 py-1.5 rounded-sm text-left hover:bg-(--surface-2) cursor-pointer transition-colors"
                  >
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                        ROLE_BADGE[pRole ?? ""] ??
                        "bg-gray-600 text-(--text-primary)"
                      }`}
                      title={roleTitle(pRole)}
                    >
                      <Shield size={8} />
                      {roleChip(pRole)}
                    </span>
                    <span className="font-mono text-xs truncate text-(--text-primary)">
                      {persona.username}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="p-2 border-t border-(--border)">
              <Link
                href="/auth/signin"
                onClick={() => setOpen(false)}
                className="flex items-center justify-center gap-1.5 w-full px-3 py-2 text-xs text-(--text-secondary) hover:text-(--text-primary) hover:bg-(--surface-2) rounded-sm transition-colors"
              >
                <ShieldCheck size={12} />
                {t("All users & details")}
              </Link>
            </div>
            <BuildInfo />
          </div>
        )}
      </div>
    );
  }

  const roles = (session as { roles?: string[] }).roles ?? [];
  const username = session.user?.name ?? session.user?.email ?? "";
  const shownRoles = displayRolesFor(roles);
  const primaryRole = shownRoles[0] ?? "EDC_USER_PARTICIPANT";
  // Derive a friendly participant type for display
  const _participantType = deriveParticipantType(roles, username);

  // Short role label for the nav bar chip
  const navLabel = ROLE_LABELS[primaryRole] ? roleChip(primaryRole) : username;
  const accentClass = ROLE_ACCENT[primaryRole] ?? "border-gray-600";
  const shieldClass = ROLE_SHIELD[primaryRole] ?? "text-(--text-secondary)";

  return (
    <div ref={ref} className="relative">
      {/* ── Nav bar button ── */}
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-sm text-sm text-(--text-primary) hover:text-(--text-primary) hover:bg-(--surface-2) transition-colors"
      >
        {/* Named by its content, not aria-label: an aria-label of "User menu"
            left out the name a sighted user reads on the button, which voice
            control users say to press it (WCAG 2.5.3). */}
        <span className="sr-only">{t("User menu")}</span>
        <Shield size={14} className={shieldClass} />
        {/* Below sm the name, like the role chip, made the bar wider than a
            phone (WCAG 1.4.10); the shield and the menu still say who it is. */}
        <span className="hidden sm:inline-block max-w-[140px] truncate text-xs font-medium">
          {username}
          {IS_STATIC && (
            <span className="ml-1 text-[9px] text-amber-400">
              {t("(demo)")}
            </span>
          )}
        </span>
        {/* Role chip — hidden on very small screens */}
        <span
          className={`hidden sm:inline-block whitespace-nowrap text-[10px] px-1.5 py-0.5 rounded font-medium ${
            ROLE_BADGE[primaryRole] ?? "bg-gray-600 text-(--text-primary)"
          }`}
          title={roleTitle(primaryRole)}
        >
          {navLabel}
        </span>
      </button>

      {/* ── Dropdown panel ── */}
      {open && (
        <div
          className={`absolute right-0 top-full mt-1 w-72 bg-(--surface-2) border rounded-lg shadow-xl z-50 ${accentClass}`}
        >
          {/* Identity block */}
          <div className="p-3 border-b border-(--border)">
            <p className="text-sm text-(--text-primary) font-semibold truncate">
              {username}
              {IS_STATIC && (
                <span className="ml-1.5 text-[10px] text-amber-400 font-normal">
                  {t("demo mode")}
                </span>
              )}
            </p>
            <p className="text-xs text-(--text-secondary) truncate mt-0.5">
              {session.user?.email}
            </p>
            {/* Role badges */}
            <div className="flex flex-wrap gap-1 mt-2">
              {shownRoles.map((role) => (
                <span
                  key={role}
                  className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded border font-medium ${
                    ROLE_BADGE[role] ?? "bg-gray-600 text-(--text-primary)"
                  } border-transparent`}
                >
                  <Shield size={9} />
                  {ROLE_LABELS[role] ? tc(ROLE_LABELS[role]) : role}
                </span>
              ))}
            </div>
          </div>

          {/* Settings link — hidden for PATIENT (no DCP business credentials) */}
          {!roles.includes("PATIENT") && (
            <div className="p-2 border-b border-(--border)">
              <Link
                href="/settings"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 w-full px-3 py-2 rounded-sm text-sm text-(--text-primary) hover:bg-(--surface-2) transition-colors"
              >
                <Settings size={14} />
                <span className="font-medium">{t("Settings")}</span>
              </Link>
            </div>
          )}

          {/* Persona switcher — Keycloak in live mode, localStorage in static demo */}
          <div className="border-t border-(--border)">
            <div className="px-3 pt-2 pb-1 flex items-center gap-1.5">
              <Users size={11} className="text-(--text-secondary)" />
              <span className="text-[10px] text-(--text-secondary) uppercase tracking-wide font-semibold">
                {IS_STATIC ? t("Switch demo persona") : t("Returning users")}
              </span>
            </div>
            <div className="px-2 pb-2 space-y-0.5">
              {DEMO_PERSONAS.map((persona) => {
                const isActive = persona.username === username;
                const primaryRole = [...persona.roles].find((r) =>
                  [
                    "EDC_ADMIN",
                    "HDAB_AUTHORITY",
                    "DATA_HOLDER",
                    "DATA_USER",
                    "PATIENT",
                  ].includes(r),
                );
                return (
                  <button
                    key={persona.username}
                    disabled={isActive}
                    onClick={() => {
                      if (IS_STATIC) {
                        setDemoPersona(persona.username);
                        setOpen(false);
                      } else {
                        switchPersona(
                          persona.username,
                          persona.personaId,
                          () => setOpen(false),
                          keycloakConfig,
                          idToken,
                        );
                      }
                    }}
                    className={`flex items-center gap-2 w-full px-2 py-1.5 rounded text-left transition-colors ${
                      isActive
                        ? "bg-(--surface-2) cursor-default"
                        : "hover:bg-(--surface-2) cursor-pointer"
                    }`}
                  >
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                        ROLE_BADGE[primaryRole ?? ""] ??
                        "bg-gray-600 text-(--text-primary)"
                      }`}
                      title={roleTitle(primaryRole)}
                    >
                      <Shield size={8} />
                      {roleChip(primaryRole)}
                    </span>
                    <span
                      className={`font-mono text-xs truncate ${
                        isActive
                          ? "text-(--accent) font-semibold"
                          : "text-(--text-primary)"
                      }`}
                    >
                      {persona.username}
                    </span>
                    {isActive && (
                      <span className="ml-auto text-[9px] text-(--text-secondary) shrink-0">
                        {t("active")}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sign out + build info — inline on one row to save vertical
              space. Sign out stays left-aligned; BuildInfo right-aligned. */}
          <div className="flex items-center justify-between gap-2 p-2 border-t border-(--border)">
            <button
              onClick={() => {
                setOpen(false);
                sessionStorage.removeItem("demo-password-banner-dismissed");
                // Clear the tab session snapshot so re-login gets a fresh one
                markSessionSwitch();
                if (IS_STATIC) {
                  clearDemoPersona();
                  // Navigate home so the signed-out patient's data leaves the
                  // screen (full reload → fresh, signed-out state).
                  const base =
                    process.env.NEXT_PUBLIC_STATIC_EXPORT === "true"
                      ? "/MinimumViableHealthDataspacev2"
                      : "";
                  window.location.href = `${base}/`;
                  return;
                }
                // Sign out of Keycloak's SSO session too — not just the
                // NextAuth app cookie. Passing the Keycloak end-session URL
                // as signOut({ callbackUrl }) does NOT work: NextAuth drops
                // cross-origin callback URLs, so the browser never reaches
                // Keycloak and the SSO cookie survives — the next sign-in
                // then silently restores this same user (issue #52).
                if (keycloakConfig?.publicUrl) {
                  keycloakLogout(
                    buildKeycloakLogoutUrl(
                      keycloakConfig.publicUrl,
                      keycloakConfig.clientId,
                      window.location.origin,
                      idToken,
                    ),
                  );
                } else {
                  // Runtime config not loaded — fall back to NextAuth-only
                  // sign-out (Keycloak SSO cookie cannot be cleared here).
                  signOut({ callbackUrl: "/" });
                }
              }}
              className="flex items-center gap-2 px-3 py-2 text-sm text-red-400 hover:bg-(--surface-2) rounded-sm transition-colors"
            >
              <LogOut size={14} />
              {t("Sign out")}
            </button>
            <BuildInfo />
          </div>
        </div>
      )}
    </div>
  );
}
