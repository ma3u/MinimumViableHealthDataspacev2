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

import { signIn, useSession } from "next-auth/react";
import { Shield, LogIn } from "lucide-react";
import { DEMO_PERSONAS, ROLE_LABELS, landingFor } from "@/lib/auth";
import { IS_STATIC } from "@/lib/static-export";
import { useT } from "@/lib/i18n/translate";

/**
 * Demo persona cards showing available users and their roles.
 * Displayed on the start page so new users can quickly see which
 * test accounts are available and sign in directly.
 */
export function DemoPersonaCards() {
  const { data: session } = useSession();
  const t = useT("home");
  const tc = useT("common");
  const ts = useT("signin");

  // Hide persona cards if already signed in (unless static mode)
  if (session && !IS_STATIC) return null;

  return (
    <div>
      <h2
        id="personas-title"
        className="text-sm font-semibold text-(--text-secondary) uppercase tracking-wider mb-3"
      >
        {t("Demo Users & Roles")}
      </h2>
      <p className="text-xs text-(--text-secondary) mb-3">
        {t("Sign in as any persona to explore role-specific views.")}
        <span className="text-gray-500 dark:text-gray-400">
          {" "}
          {t("Password = username · Keycloak realm: EDCV")}
        </span>
      </p>
      <div
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3"
        role="list"
        aria-labelledby="personas-title"
      >
        {DEMO_PERSONAS.map((persona) => (
          <button
            key={persona.username}
            role="listitem"
            onClick={() => {
              if (IS_STATIC) {
                localStorage.setItem("demo-persona", persona.username);
                window.location.href = landingFor(persona.personaId);
              } else {
                signIn("keycloak", {
                  callbackUrl: landingFor(persona.personaId),
                });
              }
            }}
            aria-label={`Sign in as ${persona.username}, ${persona.organisation}`}
            className={`group text-left rounded-xl border p-4 bg-(--surface-2)/40 hover:bg-(--surface-2) transition-colors touch-target ${
              persona.badge.split(" ").find((c) => c.startsWith("border-")) ??
              "border-(--border)"
            }`}
          >
            <div className="flex items-center justify-between mb-1.5">
              <div>
                <span className="font-mono text-sm font-semibold text-(--text-primary) group-hover:text-(--accent) transition-colors">
                  {persona.username}
                </span>
                <span className="text-xs text-(--text-secondary) ml-2">
                  {persona.organisation}
                </span>
              </div>
              <LogIn
                size={14}
                className="text-(--text-secondary) group-hover:text-(--accent) transition-colors"
                aria-hidden="true"
              />
            </div>
            <div className="flex flex-wrap gap-1 mb-1.5">
              {[...persona.roles]
                .filter(
                  (r) =>
                    r !== "EDC_USER_PARTICIPANT" || persona.roles.length === 1,
                )
                .map((role) => (
                  <span
                    key={role}
                    className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-sm font-medium ${persona.badge}`}
                  >
                    <Shield size={8} aria-hidden="true" />
                    {ROLE_LABELS[role] ? tc(ROLE_LABELS[role]) : role}
                  </span>
                ))}
            </div>
            <p className="text-xs text-(--text-secondary) leading-tight">
              {ts(persona.description)}
            </p>
          </button>
        ))}
      </div>
    </div>
  );
}
