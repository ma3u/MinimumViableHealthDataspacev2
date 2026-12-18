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

import { useT } from "@/lib/i18n/translate";

export function Sparkline({
  data,
  max,
  color,
  width = 80,
  height = 24,
}: {
  data: number[];
  max: number;
  color: string;
  width?: number;
  height?: number;
}) {
  const t = useT("admin");
  if (data.length < 2)
    return (
      <span className="text-[10px] text-(--text-secondary)">
        {t("collecting…")}
      </span>
    );

  const effectiveMax = max > 0 ? max : 1;
  const points = data.map((v, i) => {
    const x = (i / (data.length - 1)) * width;
    const y =
      height - (Math.min(v, effectiveMax) / effectiveMax) * (height - 2) - 1;
    return `${x},${y}`;
  });

  return (
    <svg width={width} height={height} className="inline-block">
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinejoin="round"
        points={points.join(" ")}
      />
    </svg>
  );
}
