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

import { InfoPopover } from "./InfoPopover";
import { Sparkline } from "./Sparkline";
import { StatusBadge } from "./StatusBadge";
import type { ComponentInfo, HistoryEntry } from "./types";

/** "acr.azurecr.io/mvhd/ui:9f3c2a1" → "ui:9f3c2a1"; a digest is shortened. */
export function imageTag(image: string | undefined): string | undefined {
  if (!image) return undefined;
  const last = image.split("/").pop() ?? image;
  const at = last.indexOf("@sha256:");
  return at >= 0 ? `${last.slice(0, at)}@${last.slice(at + 8, at + 20)}` : last;
}

export function ComponentRow({
  comp,
  history,
}: {
  comp: ComponentInfo;
  history: HistoryEntry[];
}) {
  const cpuData = history.map((h) => h.cpu);
  const memData = history.map((h) => h.mem);
  const maxCpu = Math.max(...cpuData, 1);

  return (
    <tr className="border-b border-(--border) hover:bg-(--surface-2)/40 transition-colors">
      <td className="py-2.5 px-3 text-sm font-medium text-(--text-primary)">
        <span className="flex items-center gap-1.5">
          {comp.component}
          <InfoPopover name={comp.component} />
        </span>
        {(comp.image || comp.revision) && (
          <span
            className="block text-[10px] font-mono font-normal text-(--text-secondary) truncate max-w-56"
            title={[comp.image, comp.revision].filter(Boolean).join("\n")}
          >
            {imageTag(comp.image) ?? comp.revision}
          </span>
        )}
      </td>
      <td className="py-2.5 px-3">
        <StatusBadge status={comp.status} />
      </td>
      <td className="py-2.5 px-3 text-xs text-(--text-secondary) tabular-nums">
        {comp.uptime}
      </td>
      <td className="py-2.5 px-3">
        <div className="flex items-center gap-2">
          <span className="text-xs tabular-nums text-(--text-primary) w-12 text-right">
            {comp.cpu.toFixed(1)}%
          </span>
          <Sparkline data={cpuData} max={maxCpu} color="#60a5fa" />
        </div>
      </td>
      <td className="py-2.5 px-3">
        <div className="flex items-center gap-2">
          <span className="text-xs tabular-nums text-(--text-primary) w-16 text-right">
            {comp.mem.usedMB < 1 ? "<1" : Math.round(comp.mem.usedMB)} MB
          </span>
          <Sparkline
            data={memData}
            max={comp.mem.limitMB || 100}
            color="#a78bfa"
          />
        </div>
      </td>
      <td className="py-2.5 px-3 text-xs text-(--text-secondary) tabular-nums">
        {comp.mem.percent.toFixed(1)}%
      </td>
    </tr>
  );
}
