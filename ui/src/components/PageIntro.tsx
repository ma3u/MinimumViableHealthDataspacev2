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
import {
  Info,
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { useT } from "@/lib/i18n/translate";

export interface StepLink {
  href: string;
  label: string;
}

export interface DocLink {
  href: string;
  label: string;
  external?: boolean;
}

export interface PageIntroProps {
  /** Page title */
  title: string;
  /** Lucide icon component — unused in Stitch layout, kept for API compat */
  icon?: LucideIcon;
  /** Subtitle shown below the page-header */
  description: string;
  /** Info callout text shown in an expandable box */
  infoText?: string;
  /** Link to relevant documentation */
  docLink?: DocLink;
  /** Previous step in the user workflow */
  prevStep?: StepLink;
  /** Next step in the user workflow */
  nextStep?: StepLink;
}

/**
 * Shared page header — Stitch "Clinical Clarity" style.
 * Renders page-header utility class (text-4xl font-extrabold tracking-tight).
 */
export default function PageIntro({
  title,
  description,
  infoText,
  docLink,
  prevStep,
  nextStep,
}: PageIntroProps) {
  const [infoOpen, setInfoOpen] = useState(false);
  const tc = useT("common");

  return (
    <div className="mb-8">
      {/* Title */}
      <h1 className="page-header">{title}</h1>

      {/* Subtitle */}
      <p className="text-(--text-secondary) text-lg mt-1 max-w-3xl">
        {description}
      </p>

      {/* Workflow navigation */}
      {(prevStep || nextStep) && (
        <div className="flex items-center gap-4 text-sm mt-3 text-(--text-secondary)">
          {prevStep && (
            <Link
              href={prevStep.href}
              className="flex items-center gap-1 font-bold text-(--accent) hover:underline"
            >
              <ArrowLeft size={13} />
              {prevStep.label}
            </Link>
          )}
          {prevStep && nextStep && (
            <span className="text-(--border-ui)" aria-hidden="true">
              ·
            </span>
          )}
          {nextStep && (
            <Link
              href={nextStep.href}
              className="flex items-center gap-1 font-bold text-(--accent) hover:underline"
            >
              {nextStep.label}
              <ArrowRight size={13} />
            </Link>
          )}
        </div>
      )}

      {/* Info callout */}
      {(infoText || docLink) && (
        <div className="mt-4">
          <button
            onClick={() => setInfoOpen(!infoOpen)}
            className="flex items-center gap-1.5 text-xs font-bold text-(--accent) hover:opacity-75 transition-opacity"
          >
            <Info size={13} />
            {infoOpen ? tc("Hide details") : tc("How does this work?")}
          </button>

          {infoOpen && (
            <div className="mt-2 p-4 rounded-xl bg-(--accent)/5 border border-(--accent)/15 text-sm text-(--text-primary) max-w-3xl">
              {infoText && <p className="mb-2">{infoText}</p>}
              {docLink && (
                <Link
                  href={docLink.href}
                  target={docLink.external ? "_blank" : undefined}
                  rel={docLink.external ? "noopener noreferrer" : undefined}
                  className="inline-flex items-center gap-1 text-xs font-bold text-(--accent) hover:underline"
                >
                  {docLink.external ? (
                    <ExternalLink size={11} />
                  ) : (
                    <Info size={11} />
                  )}
                  {docLink.label}
                </Link>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
