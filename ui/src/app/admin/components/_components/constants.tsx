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

import {
  Activity,
  HardDrive,
  KeyRound,
  Layers,
  Server,
  Shield,
} from "lucide-react";
import type {
  AcaAppSpec,
  AciGroupSpec,
  EventHubsSpec,
  PgFlexSpec,
} from "@/lib/azure-pricing";
import type { Severity } from "./types";

export const REFRESH_INTERVAL = 30_000;

export const MAX_HISTORY = 2880;

export const LAYER_META: Record<
  string,
  { label: string; icon: React.ComponentType<any>; color: string }
> = {
  "edc-core": {
    label: "EDC-V Core",
    icon: Server,
    color: "text-(--accent)",
  },
  provisioning: {
    label: "Connector Fabric Manager",
    icon: Layers,
    color: "text-(--accent)",
  },
  identity: {
    label: "Identity",
    icon: Shield,
    color: "text-(--accent)",
  },
  trust: {
    label: "Secrets & Attestation",
    icon: KeyRound,
    color: "text-(--accent)",
  },
  infrastructure: {
    label: "Infrastructure",
    icon: HardDrive,
    color: "text-(--warning-text)",
  },
  operations: {
    label: "Operations",
    icon: Activity,
    color: "text-(--warning-text)",
  },
};

export const STATUS_COLORS: Record<string, string> = {
  healthy: "bg-emerald-500",
  running: "bg-blue-500",
  unhealthy: "bg-red-500",
  stopped: "bg-gray-600",
  unknown: "bg-gray-500",
};

export const SEVERITY_STYLES: Record<
  Severity,
  { dot: string; border: string; bg: string }
> = {
  critical: {
    dot: "bg-red-500 animate-pulse",
    border: "border-red-500/60",
    bg: "bg-red-900/10",
  },
  warning: {
    dot: "bg-yellow-500",
    border: "border-yellow-500/40",
    bg: "bg-yellow-900/10",
  },
  healthy: {
    dot: "bg-emerald-500",
    border: "border-(--border)",
    bg: "",
  },
  unknown: {
    dot: "bg-gray-500",
    border: "border-(--border)",
    bg: "",
  },
};

export const ROLE_COLORS: Record<string, string> = {
  DATA_HOLDER: "bg-blue-500/20 text-(--accent)",
  DATA_USER: "bg-(--badge-active-bg) text-(--badge-active-text)",
  HDAB: "bg-purple-500/20 text-(--accent)",
  "health-data-access-body": "bg-purple-500/20 text-(--accent)",
  "data-holder": "bg-blue-500/20 text-(--accent)",
  "data-user": "bg-(--badge-active-bg) text-(--badge-active-text)",
};

// Hoisted out of AzureCostEstimatorPanel so TopoComponentCard can use it too.
// Kept in sync with the diagnosis catalogue at
// /api/admin/components/[name]/diagnosis.
export const KNOWN_BROKEN_ACA_APPS = new Set<string>([
  "mvhd-controlplane",
  "mvhd-identityhub",
  "mvhd-issuerservice",
]);

// Mirrors the Container Apps in rg-mvhd-dev, read 2026-11-29, one row per app
// of lib/deployed-components.ts. CPU and memory are the sum over the app's
// containers, sidecars included (Vault's unseal sidecar, the verifier's gate,
// the six CFM agents in one app); init containers end before the app runs and
// are left out. Since ADR-053 every app stops outside Mon-Fri 07-20; the UI
// stays reachable at min=0 with the offline notice, which costs next to
// nothing. The live panel replaces memGiB with the reservation the API
// reports, so this list is the fallback for names, CPU and schedule.
// mvhd-postgres is retired (ADR-041 phase 4).
export const ACA_APP_SPECS: AcaAppSpec[] = [
  { name: "mvhd-neo4j", cpu: 2.0, memGiB: 4.0, schedule: "office" },
  { name: "mvhd-controlplane", cpu: 0.5, memGiB: 1.0, schedule: "office" },
  { name: "mvhd-siglet", cpu: 0.25, memGiB: 0.5, schedule: "office" },
  { name: "mvhd-dataplane", cpu: 0.5, memGiB: 1.0, schedule: "office" },
  { name: "mvhd-nats", cpu: 0.25, memGiB: 0.5, schedule: "office" },
  { name: "mvhd-cfm-tmanager", cpu: 0.25, memGiB: 0.5, schedule: "office" },
  { name: "mvhd-cfm-pmanager", cpu: 0.25, memGiB: 0.5, schedule: "office" },
  { name: "mvhd-cfm-agents", cpu: 1.5, memGiB: 3.0, schedule: "office" },
  { name: "mvhd-identityhub", cpu: 0.25, memGiB: 0.5, schedule: "office" },
  { name: "mvhd-issuerservice", cpu: 0.25, memGiB: 0.5, schedule: "office" },
  { name: "mvhd-keycloak", cpu: 1.0, memGiB: 2.0, schedule: "office" },
  { name: "mvhd-eudi-verifier", cpu: 0.75, memGiB: 1.5, schedule: "office" },
  { name: "mvhd-vault", cpu: 0.75, memGiB: 1.5, schedule: "office" },
  // The access body's Trustee (KBS, Attestation Service, RVPS) for the SPEs of
  // ADR-068, operated as if by MedReg DE (#774). It holds no row-level data,
  // so it stays on ACA (ADR-012).
  { name: "mvhd-trustee", cpu: 0.25, memGiB: 0.5, schedule: "office" },
  { name: "mvhd-neo4j-proxy", cpu: 0.25, memGiB: 0.5, schedule: "office" },
  { name: "mvhd-catalog-enricher", cpu: 0.25, memGiB: 0.5, schedule: "office" },
  { name: "mvhd-claude-federation", cpu: 0.5, memGiB: 1.0, schedule: "office" },
  { name: "mvhd-ui", cpu: 1.0, memGiB: 2.0, schedule: "office" },
  { name: "mvhd-observability", cpu: 1.0, memGiB: 2.0, schedule: "office" },
];

// ADR-069, #774: the two SPE workspaces are ACI confidential container
// groups (sku Confidential, AMD SEV-SNP, per-workload evidence), sizes from
// scripts/azure/aci/spe-workspace.template.json: neo4j 1.5 vCPU and 4 GB
// (ADR-056's proportions), the spe-ingest sidecar 0.5 vCPU and 1 GB; the init
// container spe-unlock runs before them. Both stop off hours (ADR-053,
// extended by ADR-069) and reload from the sealed extract on every start.
const SPE_WORKSPACE_CONTAINERS = [
  { name: "neo4j", cpu: 1.5, memGiB: 4 },
  { name: "spe-ingest", cpu: 0.5, memGiB: 1 },
];

export const ACI_SPE_GROUPS: AciGroupSpec[] = [
  {
    name: "mvhd-spe-1",
    containers: SPE_WORKSPACE_CONTAINERS,
    schedule: "office",
  },
  {
    name: "mvhd-spe-2",
    containers: SPE_WORKSPACE_CONTAINERS,
    schedule: "office",
  },
];

export const ACI_SPE_DETAILS = {
  region: "westeurope",
  sku: "Confidential",
  tee: "AMD SEV-SNP",
  initContainer: "spe-unlock",
} as const;

// ADR-041: every database lives on this Flexible Server since 2026-10-02.
// The evening stop stops it last and the morning start starts it first
// (ADR-053), so compute bills office hours and storage bills around the clock.
export const AZURE_PG_FLEX: PgFlexSpec = {
  name: "mvhd-pg-b53a0449",
  sku: "Standard_B1ms",
  storageGb: 32,
  schedule: "office",
};

// ADR-096: the push data plane's Kafka broker, Standard tier, one throughput
// unit. It cannot be stopped, so it bills around the clock. The ingress is a
// guess for a demo hub: a million events a month costs cents.
export const AZURE_EVENT_HUBS: EventHubsSpec = {
  name: "evhns-mvhd-b53a0449",
  throughputUnits: 1,
  ingressMillionEvents: 1,
};

// Azure Files share quotas in scripts/azure/env.sh. Standard LRS bills data
// stored, so the quotas are an upper bound. pg-data has had no reader since
// ADR-041; it is billed until someone deletes the share by hand.
export const SHARE_NEO4J_DATA_GIB = 10;

export const SHARE_NEO4J_LOGS_GIB = 5;

export const SHARE_PG_DATA_GIB = 20;

export const SHARE_VAULT_DATA_GIB = 2;

// observability-data (16-observability-app.sh) and the Trustee's and the SPE
// extracts' shares, 1 GiB each (21-aci-confidential-spe.sh).
const SHARE_OTHER_GIB = 20 + 3 * 1;

// The fallback when the page cannot read the shares from ARM: on Azure the
// live quotas from /api/admin/components/managed take its place.
export const COMPUTED_STORAGE_GIB =
  SHARE_NEO4J_DATA_GIB +
  SHARE_NEO4J_LOGS_GIB +
  SHARE_PG_DATA_GIB +
  SHARE_VAULT_DATA_GIB +
  SHARE_OTHER_GIB;

// Billable ingestion into mvhd-logs over the 30 days to 2026-10-03 (Usage
// table).
export const LOG_ANALYTICS_GB_PER_MONTH = 18.3;

// Egress estimate per participant and month: DSP messages and transfer
// receipts (300 MB), the audit trail (150 MB) and the UI (500 MB), plus a
// baseline for Keycloak, NATS and image pulls.
export const EGRESS_PER_PARTICIPANT_MB = 300 + 150 + 500;

export const EGRESS_INFRA_BASELINE_GB = 2;
