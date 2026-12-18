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
 * RegisterDialog — a lightweight modal around the wallet approval. Used by the
 * homepage "Register with d-you" CTA and the /patient "Request EHR data"
 * button. No dialog dependency — plain Tailwind overlay with ESC/backdrop close,
 * role="dialog" + aria-modal, and body-scroll lock. z-70 sits above the nav
 * (z-50) and UserMenu dropdown.
 *
 * On the hub, the citizen wallet's register and login run for real
 * (`WalletSignInFlow`): the QR code is the verifier's request and the
 * simulated phone signs in as the demo patient, both with a session, landing
 * on `callbackUrl`. The ePA transfer, and everything in the static export,
 * stays the simulation of `EudiApprovalFlow`, which calls `onComplete`.
 */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X, ShieldCheck, ScanLine } from "lucide-react";
import { useT } from "@/lib/i18n/translate";
import {
  EudiApprovalFlow,
  type ApprovalMode,
} from "@/components/wallet/EudiApprovalFlow";
import { WalletSignInFlow } from "@/components/wallet/WalletSignInFlow";
import { IS_STATIC } from "@/lib/static-export";

export function RegisterDialog({
  mode = "register",
  title,
  subtitle,
  callbackUrl = "/patient",
  onClose,
  onComplete,
}: {
  mode?: ApprovalMode;
  title: string;
  subtitle?: string;
  /** where a real wallet sign-in lands (on the hub, register and login only) */
  callbackUrl?: string;
  onClose: () => void;
  /** the simulation's end: the ePA transfer, and the static export */
  onComplete: () => void;
}) {
  const t = useT("patient");
  const tc = useT("common");
  // Eyebrow label per approval mode, so the dialog's intent is unmistakable.
  const eyebrow =
    mode === "register"
      ? t("European Health Dataspace · Registration")
      : mode === "login"
        ? t("European Health Dataspace · Sign in")
        : t("Electronic Patient Record · ePA transfer");
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  if (!mounted) return null;

  // Portal to <body> so the modal escapes the page's stacking context and sits
  // above the sticky nav (z-50) — true "always on top".
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-100 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/75 backdrop-blur-md" />
      <div
        className="relative z-10 w-full max-w-3xl rounded-2xl border-2 border-(--border) bg-(--surface) ring-1 ring-black/10 shadow-[0_24px_70px_rgba(0,0,0,0.45)] p-6 sm:p-8 max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label={tc("Close")}
          className="absolute top-3 right-3 grid place-items-center w-9 h-9 rounded-full text-(--text-secondary) hover:bg-(--surface-2) transition-colors z-10"
        >
          <X size={18} />
        </button>

        {/* Branded header — makes the registration intent unmistakable */}
        <div className="flex flex-col items-center text-center">
          <span
            className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.12em] px-3 py-1 rounded-full mb-3"
            style={{
              background: "rgba(36,113,163,0.12)",
              color: "var(--accent)",
            }}
          >
            <ShieldCheck size={13} /> {eyebrow}
          </span>
          <h2 className="text-2xl font-extrabold text-(--text-primary) leading-tight">
            {title}
          </h2>
          {subtitle && (
            <p className="text-sm text-(--text-secondary) mt-1.5 max-w-md mx-auto">
              {subtitle}
            </p>
          )}
          <span className="inline-flex items-center gap-1.5 mt-3 text-xs font-semibold text-(--text-secondary)">
            <ScanLine size={13} />{" "}
            {t("Scan the QR or approve on your phone, no password")}
          </span>
        </div>

        <div className="mt-5">
          {!IS_STATIC && mode !== "ehr" ? (
            <WalletSignInFlow
              mode={mode}
              callbackUrl={callbackUrl}
              onCancel={onClose}
            />
          ) : (
            <EudiApprovalFlow
              mode={mode}
              onComplete={onComplete}
              onCancel={onClose}
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
