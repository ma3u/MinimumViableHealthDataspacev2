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

import { ComponentActions } from "@/components/ComponentActions";
import { Cpu, HardDrive } from "lucide-react";
import { InfoPopover } from "./InfoPopover";
import { SeverityDot } from "./SeverityDot";
import { KNOWN_BROKEN_ACA_APPS, SEVERITY_STYLES } from "./constants";
import type { TopoComponent } from "./types";
import { useT } from "@/lib/i18n/translate";

export function TopoComponentCard({
  comp,
  metricsShared = false,
}: {
  comp: TopoComponent;
  // When true the same underlying ACA app serves every participant. The
  // CPU/MEM numbers are real (the container's actual draw) but identical
  // across rows; we render a small "shared" suffix so users understand
  // why eight rows show the same value.
  metricsShared?: boolean;
}) {
  const t = useT("admin");
  const sev = SEVERITY_STYLES[comp.severity];
  const sharedTitle = metricsShared
    ? t(
        "Shared ACA container: the same value applies to every participant. See Layer View for the cluster total.",
      )
    : undefined;
  // The live status decides. The list of apps known to be broken on Azure
  // only marks one whose status is not healthy: apps on it while scaled to
  // zero kept showing "Broken" once they ran (#774). A warning is not broken:
  // it is high CPU or memory, or a container without a healthcheck, and the
  // dot already says so; Neo4j under a passing query read "Broken" at 196 %.
  const isBroken =
    comp.severity === "critical" ||
    (KNOWN_BROKEN_ACA_APPS.has(comp.container) && comp.severity !== "healthy");
  return (
    <div
      className={`border rounded-lg p-3 ${sev.border} ${sev.bg} transition-colors`}
    >
      <div className="flex items-center justify-between mb-1.5">
        <span className="flex items-center gap-1.5 text-xs font-medium text-(--text-primary)">
          <SeverityDot severity={comp.severity} />
          {comp.name}
          <InfoPopover name={comp.name} />
        </span>
        <span className="text-[10px] text-(--text-secondary) capitalize">
          {t(comp.status)}
          {metricsShared && (
            <span
              className="ml-1 italic text-[9px] text-(--text-secondary)"
              title={sharedTitle}
            >
              · {t("shared")}
            </span>
          )}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-1 text-[10px] text-(--text-secondary)">
        <span title={sharedTitle}>
          <Cpu size={9} className="inline mr-0.5" />
          {`${comp.cpu.toFixed(1)}%`}
        </span>
        <span title={sharedTitle}>
          <HardDrive size={9} className="inline mr-0.5" />
          {`${comp.memMB < 1 ? "<1" : Math.round(comp.memMB)} MB`}
        </span>
        <span className="text-right" title={sharedTitle}>
          {comp.uptime}
        </span>
      </div>
      <ComponentActions name={comp.container} isBroken={isBroken} />
    </div>
  );
}
