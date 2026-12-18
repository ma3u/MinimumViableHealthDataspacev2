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

import { useEffect, useState } from "react";
import { Sun, Moon } from "lucide-react";
import { useT } from "@/lib/i18n/translate";

const THEME_KEY = "theme";
const THEME_CHANGE_EVENT = "theme-change";

/** Broadcast theme changes across components in the same tab. */
export const themeChangeTarget = new EventTarget();

export default function ThemeToggle() {
  const [isDark, setIsDark] = useState(false);
  const t = useT("nav");

  useEffect(() => {
    // Sync initial state from html class (set by inline script in layout.tsx)
    setIsDark(document.documentElement.classList.contains("dark"));
  }, []);

  function toggle() {
    const next = !isDark;
    setIsDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem(THEME_KEY, next ? "dark" : "light");
    } catch (_e) {
      // storage blocked
    }
    themeChangeTarget.dispatchEvent(
      new CustomEvent(THEME_CHANGE_EVENT, { detail: { dark: next } }),
    );
  }

  return (
    <button
      onClick={toggle}
      aria-label={isDark ? t("Switch to light mode") : t("Switch to dark mode")}
      title={isDark ? t("Switch to light mode") : t("Switch to dark mode")}
      className="p-2 rounded-md touch-target-sm text-(--text-secondary) hover:text-(--text-primary) hover:bg-(--surface-2) transition-colors"
    >
      {isDark ? (
        <Sun size={18} aria-hidden="true" />
      ) : (
        <Moon size={18} aria-hidden="true" />
      )}
    </button>
  );
}
