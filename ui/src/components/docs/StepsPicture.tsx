/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { Fragment } from "react";
import { ArrowRight, type LucideIcon } from "lucide-react";

/** Who does a step. Each has its own colour, and always its word as well. */
export type Actor = "person" | "agent" | "either" | "machine";

const ACTOR_STYLE: Record<Actor, string> = {
  person:
    "border-green-600/50 bg-green-500/10 text-green-800 dark:text-green-300",
  agent:
    "border-violet-600/50 bg-violet-500/10 text-violet-800 dark:text-violet-300",
  either: "border-(--border) bg-(--surface-2) text-(--text-secondary)",
  machine: "border-blue-600/50 bg-blue-500/10 text-blue-800 dark:text-blue-300",
};

export interface PictureStep {
  icon: LucideIcon;
  title: string;
  text: string;
  /** Who does it, and the word shown for that. */
  actor?: { kind: Actor; label: string };
}

/** A process as boxes with arrows: side by side on a wide screen, one below
 *  the other on a phone. A real list, so a screen reader reads the steps in
 *  order; texts come translated from the page. */
export function StepsPicture({
  label,
  steps,
}: {
  label: string;
  steps: PictureStep[];
}) {
  return (
    <ol
      aria-label={label}
      className="flex flex-col lg:flex-row lg:items-stretch gap-2 mb-4"
    >
      {steps.map(({ icon: Icon, title, text, actor }, i) => (
        <Fragment key={title}>
          <li className="flex-1 min-w-0 flex lg:flex-col items-start gap-3 lg:gap-2 border border-(--border) rounded-xl p-3">
            <Icon
              size={24}
              aria-hidden="true"
              className="shrink-0 text-indigo-700 dark:text-indigo-400"
            />
            <div className="min-w-0 flex-1 flex flex-col items-start gap-1">
              <strong className="text-sm">{title}</strong>
              <span className="text-xs text-(--text-secondary) mb-1">
                {text}
              </span>
              {actor && (
                <span
                  className={`mt-auto text-xs border rounded-full px-2 py-0.5 ${
                    ACTOR_STYLE[actor.kind]
                  }`}
                >
                  {actor.label}
                </span>
              )}
            </div>
          </li>
          {i < steps.length - 1 && (
            <li role="presentation" className="self-center" aria-hidden="true">
              <ArrowRight
                size={18}
                className="rotate-90 lg:rotate-0 text-(--text-secondary)"
              />
            </li>
          )}
        </Fragment>
      ))}
    </ol>
  );
}
