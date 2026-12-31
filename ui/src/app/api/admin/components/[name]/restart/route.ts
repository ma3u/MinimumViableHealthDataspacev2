/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { NextRequest, NextResponse } from "next/server";
import {
  azureSubscriptionId,
  azureResourceGroup,
  isAzureDeployment,
  listContainerApps,
  restartContainerApp,
  setContainerAppMinReplicas,
} from "@/lib/azure-arm";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { serviceErrorSummary } from "@/lib/backend-error";

export const dynamic = "force-dynamic";

const ALLOWED_APPS = new Set([
  "mvhd-controlplane",
  "mvhd-siglet",
  "mvhd-identityhub",
  "mvhd-issuerservice",
  "mvhd-keycloak",
  "mvhd-vault",
  "mvhd-nats",
  "mvhd-neo4j",
  "mvhd-neo4j-proxy",
  "mvhd-ui",
]);

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ name: string }> },
) {
  const auth = await requireAuth(["EDC_ADMIN"]);
  if (isAuthError(auth)) return auth;

  const { name } = await params;
  if (!ALLOWED_APPS.has(name)) {
    return NextResponse.json(
      { error: `Unknown component: ${name}` },
      { status: 400 },
    );
  }

  if (!isAzureDeployment()) {
    return NextResponse.json(
      { error: "Restart is only available on Azure deployment" },
      { status: 400 },
    );
  }

  const sub = azureSubscriptionId();
  const rg = azureResourceGroup();
  if (!sub || !rg) {
    return NextResponse.json(
      { error: "Azure subscription / resource group not configured" },
      { status: 500 },
    );
  }

  try {
    // If currently scaled to zero, bump min-replicas to 1 first so restart
    // actually spins up a replica.
    let scaledUp = false;
    const apps = await listContainerApps(sub, rg);
    const app = apps.find((a) => a.name === name);
    const currentMin = app?.properties.template?.scale?.minReplicas ?? 1;
    if (currentMin === 0) {
      await setContainerAppMinReplicas(sub, rg, name, 1);
      scaledUp = true;
    }

    await restartContainerApp(sub, rg, name);

    return NextResponse.json({
      ok: true,
      name,
      scaledUp,
      message: scaledUp
        ? `${name}: bumped min-replicas 0→1 and restarted. Replica will boot shortly. Check diagnosis if it crashes.`
        : `${name}: restart triggered. Replicas will cycle within ~30s.`,
    });
  } catch (err) {
    // What Azure said stays in the log; the operator gets its status
    // (ADR-137).
    console.error("Restart of %s failed:", name, err);
    return NextResponse.json(
      { error: "Restart failed", detail: serviceErrorSummary("Azure", err) },
      { status: 502 },
    );
  }
}
