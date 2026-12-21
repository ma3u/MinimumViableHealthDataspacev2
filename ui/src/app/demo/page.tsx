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
import { CITIZEN_WALLET } from "@/lib/wallet-config";

/**
 * Demo Persona Hub — /demo
 *
 * Static GitHub Pages entry point. Click a persona card to:
 *   1. Store the username in localStorage (demo-persona key)
 *   2. Navigate to that persona's primary feature page
 *
 * From that point on, Navigation and UserMenu read the stored persona and
 * render the correct role-filtered view without any Keycloak session.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Shield,
  User,
  BarChart2,
  ShieldCheck,
  Network,
  Heart,
  Users,
  ArrowRight,
} from "lucide-react";
import { DEMO_PERSONAS, ROLE_LABELS } from "@/lib/auth";
import { setDemoPersona } from "@/lib/use-demo-persona";
import { T, useT } from "@/lib/i18n/translate";

/** Where each persona lands after selection */
const PERSONA_HOME: Record<string, string> = {
  "edc-admin": "/graph?persona=edc-admin",
  hospital: "/catalog",
  researcher: "/analytics",
  hdab: "/compliance",
  patient: "/patient/profile",
  default: "/graph",
};

/** Icon per persona */
const PERSONA_ICON: Record<string, React.ReactNode> = {
  "edc-admin": <Network size={24} />,
  hospital: <Shield size={24} />,
  researcher: <BarChart2 size={24} />,
  hdab: <ShieldCheck size={24} />,
  patient: <Heart size={24} />,
  default: <User size={24} />,
};

export default function DemoHubPage() {
  const t = useT("explore");
  const tc = useT("common");
  const ts = useT("signin");
  const router = useRouter();

  function handleSelect(username: string, personaId: string) {
    setDemoPersona(username);
    router.push(PERSONA_HOME[personaId] ?? "/graph");
  }

  // Deduplicate by personaId to group similar roles (clinicuser + lmcuser both map to hospital)
  const seen = new Set<string>();
  const uniquePersonas = DEMO_PERSONAS.filter((p) => {
    const key = `${p.username}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return (
    <div className="max-w-4xl mx-auto px-6 py-14">
      {/* Header */}
      <div className="flex items-center gap-3 mb-2">
        <Users size={28} className="text-blue-800 dark:text-blue-300" />
        <h1 className="text-3xl font-bold">{t("Demo Persona Selector")}</h1>
      </div>
      <p className="text-(--text-secondary) mb-2">
        {t(
          "Explore the Health Dataspace as any of the 7 demo participants, no login required.",
        )}
      </p>
      <p className="text-sm text-(--text-secondary) mb-10">
        <T area="explore" tags={{ em: <em /> }}>
          {
            "Select a persona below. Navigation, data, and views will update to match that participant's role. Switch anytime via the user menu → <em>Switch demo persona</em>."
          }
        </T>
      </p>

      {/* Featured journey CTA */}
      <Link
        href="/journey"
        className="group mb-10 flex items-center justify-between gap-4 rounded-2xl border-2 p-5 transition-all hover:scale-[1.01] hover:shadow-lg bg-(--surface-2)"
        style={{ borderColor: "#7D3C98" }}
      >
        <div className="flex items-center gap-4">
          <span
            className="grid place-items-center w-12 h-12 rounded-xl text-white shrink-0"
            style={{ background: "#7D3C98" }}
          >
            <Heart size={24} />
          </span>
          <div>
            <p className="font-bold text-lg text-(--text-primary)">
              ▶ {t("Maria's journey: the EHDS Patient Wallet")}
            </p>
            <p className="text-sm text-(--text-secondary)">
              {t(
                "Register with {wallet} → get your EHR → donate to research → see your results",
                { wallet: CITIZEN_WALLET.name },
              )}
            </p>
          </div>
        </div>
        <ArrowRight
          size={22}
          className="text-(--text-secondary) group-hover:translate-x-1 transition-transform shrink-0"
        />
      </Link>

      {/* Persona cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {uniquePersonas.map((persona) => {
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
              onClick={() => handleSelect(persona.username, persona.personaId)}
              className={`group text-left rounded-2xl border p-6 transition-all hover:scale-[1.02] hover:shadow-lg ${persona.badge} bg-(--surface) hover:bg-(--surface-2)`}
            >
              {/* Icon + username */}
              <div className={`flex items-center gap-3 mb-3 ${persona.color}`}>
                {PERSONA_ICON[persona.personaId] ?? <User size={24} />}
                <span className="font-mono font-semibold text-lg">
                  {persona.username}
                </span>
              </div>

              {/* Organisation */}
              <p className="text-sm text-(--text-primary) font-medium mb-1">
                {persona.organisation}
              </p>

              {/* Description */}
              <p className="text-xs text-(--text-secondary) mb-4 leading-relaxed">
                {ts(persona.description)}
              </p>

              {/* Role badges */}
              <div className="flex flex-wrap gap-1.5 mb-4">
                {([...persona.roles] as string[])
                  .filter((r) => r !== "EDC_USER_PARTICIPANT")
                  .map((r) => (
                    <span
                      key={r}
                      className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-medium border ${persona.badge}`}
                    >
                      <Shield size={8} />
                      {ROLE_LABELS[r] ? tc(ROLE_LABELS[r]) : r}
                    </span>
                  ))}
                {primaryRole === undefined &&
                  ([...persona.roles] as string[]).includes(
                    "EDC_USER_PARTICIPANT",
                  ) && (
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-medium border ${persona.badge}`}
                    >
                      <Shield size={8} />
                      {tc("Participant")}
                    </span>
                  )}
              </div>

              {/* CTA */}
              <div
                className={`flex items-center gap-1 text-xs font-semibold ${persona.color} group-hover:gap-2 transition-all`}
              >
                {t("Start demo")}
                <ArrowRight size={13} />
              </div>
            </button>
          );
        })}
      </div>

      {/* Footer note */}
      <p className="mt-12 text-xs text-(--text-secondary) text-center">
        {t(
          "Static demo: all data is synthetic. No login, no real patient records.",
        )}
        <br />
        EHDS Art. 3 · GDPR Art. 15-22 · DSP 2025-1 · FHIR R4 · OMOP CDM
      </p>
    </div>
  );
}
