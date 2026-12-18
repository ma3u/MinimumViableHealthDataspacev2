/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The one catalogue of what the hub deploys (lib/deployed-components.ts),
 * which the operator's components page and its two routes read.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { appReservation } from "@/lib/azure-arm";
import {
  componentForApp,
  DEPLOYED_COMPONENTS,
  GRAFANA_DASHBOARDS,
  LAYER_ORDER,
} from "@/lib/deployed-components";
import { ACA_APP_SPECS } from "@/app/admin/components/_components/constants";

describe("the deployed components", () => {
  it("name every app scripts/azure/env.sh deploys", () => {
    const env = readFileSync(path.resolve("../scripts/azure/env.sh"), "utf8");
    const apps = [...env.matchAll(/^export [A-Z_]+_APP="(mvhd-[a-z0-9-]+)"/gm)]
      .map((m) => m[1])
      // mvhd-postgres is retired (ADR-041); mvhd-matchbox is not deployed yet
      // (ADR-097), and is listed under its own name once it is.
      .filter((a) => a !== "mvhd-postgres" && a !== "mvhd-matchbox");
    expect(apps.length).toBeGreaterThan(8);
    const known = new Set(DEPLOYED_COMPONENTS.map((c) => c.aca));
    expect(apps.filter((a) => !known.has(a))).toEqual([]);
  });

  it("price every Container App on Azure, and only those", () => {
    const aca = DEPLOYED_COMPONENTS.map((c) => c.aca).filter((a) => a !== "");
    expect(ACA_APP_SPECS.map((s) => s.name).sort()).toEqual([...aca].sort());
  });

  it("each sit in a layer the page draws", () => {
    for (const c of DEPLOYED_COMPONENTS) expect(LAYER_ORDER).toContain(c.layer);
  });

  it("show an app the catalogue does not know under its own name", () => {
    expect(componentForApp("mvhd-matchbox")).toMatchObject({
      component: "mvhd-matchbox",
      layer: "infrastructure",
    });
    expect(componentForApp("mvhd-cfm-agents").component).toBe("CFM Agents");
  });

  it("link the three Grafana dashboards the Azure image ships", () => {
    expect(GRAFANA_DASHBOARDS.map((d) => d.path.split("/")[2])).toEqual([
      "mvhd-ehds-audit",
      "mvhd-edc-dsp",
      "mvhd-load-test",
    ]);
  });
});

describe("appReservation", () => {
  it("adds up every container, sidecars included", () => {
    const agents = {
      properties: {
        template: {
          containers: Array.from({ length: 6 }, () => ({
            resources: { cpu: 0.25, memory: "0.5Gi" },
          })),
        },
      },
    };
    expect(appReservation(agents)).toEqual({
      cpu: 1.5,
      memBytes: 3 * 1024 ** 3,
    });
  });

  it("is zero for an app with no template", () => {
    expect(appReservation({ properties: {} })).toEqual({ cpu: 0, memBytes: 0 });
  });
});
