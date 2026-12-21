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

import { signIn } from "next-auth/react";
import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { useT } from "@/lib/i18n/translate";

/**
 * /auth/switch — intermediate page after Keycloak logout.
 * Reads the target username from sessionStorage and triggers a new
 * sign-in with login_hint so Keycloak pre-fills the username field.
 */
export default function SwitchPage() {
  const t = useT("admin");
  useEffect(() => {
    const targetUser = sessionStorage.getItem("switch_to_user");
    sessionStorage.removeItem("switch_to_user");
    // Trigger NextAuth sign-in with login_hint for Keycloak
    signIn("keycloak", { callbackUrl: "/" }, { login_hint: targetUser ?? "" });
  }, []);

  return (
    <div className="flex h-screen items-center justify-center bg-(--bg) text-(--text-secondary)">
      <Loader2 size={16} className="mr-2 animate-spin" />
      {t("Switching user…")}
    </div>
  );
}
