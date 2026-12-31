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

/**
 * Demo persona store for static GitHub Pages export.
 *
 * In a static build (NEXT_PUBLIC_STATIC_EXPORT=true) there is no server
 * session, so useSession() always returns unauthenticated.  This module
 * provides a sessionStorage-backed persona that Navigation and UserMenu
 * read to simulate the correct role-filtered view for each demo user.
 *
 * sessionStorage is intentionally tab-scoped: switching persona in one tab
 * does NOT affect other open tabs (use localStorage if you want shared state).
 *
 * Usage:
 *   setDemoPersona("patient1")   — call from the /demo hub page
 *   const persona = useDemoPersona()  — read in Navigation / UserMenu
 */

import { useState, useEffect } from "react";
import { DEMO_PERSONAS } from "@/lib/auth";
import { browserStorage } from "@/lib/browser-storage";
import { IS_STATIC } from "@/lib/static-export";

const DEMO_PERSONA_KEY = "demo-persona";
/** Sentinel value indicating user explicitly signed out. */
const SIGNED_OUT = "__signed_out__";

// Module-level EventTarget so setDemoPersona() triggers re-renders on the
// same tab (window "storage" event only fires in *other* tabs).
const emitter: EventTarget | null =
  typeof window !== "undefined" ? new EventTarget() : null;

/** Write the active demo persona to sessionStorage and notify same-tab hooks. */
export function setDemoPersona(username: string): void {
  const tab = browserStorage("sessionStorage");
  if (!tab) return;
  tab.setItem(DEMO_PERSONA_KEY, username);
  // Mirror to localStorage: lib/api.ts reads localStorage to resolve the
  // restricted patient mock, so the two stores must stay in sync.
  try {
    browserStorage("localStorage")?.setItem(DEMO_PERSONA_KEY, username);
  } catch {
    /* storage unavailable — non-fatal */
  }
  emitter?.dispatchEvent(new Event("change"));
}

/** Mark the user as signed out in static demo mode. */
export function clearDemoPersona(): void {
  const tab = browserStorage("sessionStorage");
  if (!tab) return;
  tab.setItem(DEMO_PERSONA_KEY, SIGNED_OUT);
  // Clear localStorage too so lib/api.ts no longer resolves the patient's own
  // record after sign-out (otherwise /patient keeps showing the signed-out
  // patient's data).
  try {
    browserStorage("localStorage")?.removeItem(DEMO_PERSONA_KEY);
  } catch {
    /* storage unavailable — non-fatal */
  }
  emitter?.dispatchEvent(new Event("change"));
}

export type DemoPersona = (typeof DEMO_PERSONAS)[number];

/**
 * React hook — returns the active demo persona object, or null if signed out.
 * Initialises with the edcadmin fallback (matches legacy DEMO_SESSION),
 * then updates synchronously once the component mounts and sessionStorage
 * can be read.
 *
 * Must be called unconditionally (React Rules of Hooks).
 * In live (non-static) mode its return value should simply be ignored.
 */
export function useDemoPersona(): DemoPersona | null {
  const [persona, setPersona] = useState<DemoPersona | null>(
    () => DEMO_PERSONAS.find((p) => p.username === "edcadmin")!,
  );

  useEffect(() => {
    function read() {
      const stored =
        browserStorage("sessionStorage")?.getItem(DEMO_PERSONA_KEY);
      if (stored === SIGNED_OUT) {
        setPersona(null);
        return;
      }
      const found = DEMO_PERSONAS.find((p) => p.username === stored);
      if (found) setPersona(found);
    }

    // The static demo opens as the user a link names (?persona=researcher):
    // the full-screen journeys page links each step that way. Only a known
    // demo user is taken; the static build has no passwords to bypass.
    if (IS_STATIC) {
      const named = new URLSearchParams(window.location.search).get("persona");
      if (
        named &&
        DEMO_PERSONAS.some((p) => p.username === named) &&
        browserStorage("sessionStorage")?.getItem(DEMO_PERSONA_KEY) !== named
      ) {
        setDemoPersona(named);
      }
    }
    read(); // synchronous first read after hydration
    // emitter handles same-tab reactivity; no cross-tab sync by design
    emitter?.addEventListener("change", read);
    return () => {
      emitter?.removeEventListener("change", read);
    };
  }, []);

  return persona;
}
