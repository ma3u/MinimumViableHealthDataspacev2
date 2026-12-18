/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { NextResponse } from "next/server";
import http from "node:http";
import { contextNames, listContexts } from "@/lib/edc/participants";
import { runQuery } from "@/lib/neo4j";
import {
  appReservation,
  azureResourceGroup,
  azureSubscriptionId,
  getArmResource,
  getContainerAppMetrics,
  isAzureDeployment,
  listContainerApps,
} from "@/lib/azure-arm";
import {
  AZURE_POSTGRES_SERVER,
  DEPLOYED_COMPONENTS,
  LAYER_ORDER,
  componentForApp,
  type ComponentLayer,
} from "@/lib/deployed-components";

import { cached } from "@/lib/server-cache";
import { requireAuth, isAuthError } from "@/lib/auth-guard";

export const dynamic = "force-dynamic";

// Topology aggregates ARM list + per-app metrics + control plane or Neo4j
// participant lookups.
// 30s SWR keeps the page snappy without losing live monitoring fidelity.
const TOPOLOGY_CACHE_TTL_MS = 30_000;

// ---------------------------------------------------------------------------
// Docker helpers (local-dev path)
// ---------------------------------------------------------------------------

const DOCKER_SOCKET = "/var/run/docker.sock";

function dockerGet<T>(path: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { socketPath: DOCKER_SOCKET, path, method: "GET" },
      (res) => {
        let data = "";
        res.on("data", (chunk: Buffer) => (data += chunk.toString()));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data) as T);
          } catch {
            reject(new Error(`Docker API parse error: ${data.slice(0, 200)}`));
          }
        });
      },
    );
    req.on("error", reject);
    req.setTimeout(5000, () => {
      req.destroy();
      reject(new Error("Docker API timeout"));
    });
    req.end();
  });
}

interface DockerContainer {
  Id: string;
  Names: string[];
  State: string;
}

interface DockerStats {
  cpu_stats: {
    cpu_usage: { total_usage: number };
    system_cpu_usage: number;
    online_cpus: number;
  };
  precpu_stats: {
    cpu_usage: { total_usage: number };
    system_cpu_usage: number;
  };
  memory_stats: {
    usage: number;
    limit: number;
    stats?: { cache?: number };
  };
}

interface DockerInspect {
  State: {
    Health?: { Status: string };
    Status: string;
    StartedAt: string;
  };
}

function calcCpuPercent(stats: DockerStats): number {
  const cpuDelta =
    stats.cpu_stats.cpu_usage.total_usage -
    stats.precpu_stats.cpu_usage.total_usage;
  const systemDelta =
    stats.cpu_stats.system_cpu_usage - stats.precpu_stats.system_cpu_usage;
  const numCpus = stats.cpu_stats.online_cpus || 1;
  if (systemDelta > 0 && cpuDelta >= 0) {
    return (cpuDelta / systemDelta) * numCpus * 100;
  }
  return 0;
}

function calcMemMB(stats: DockerStats): number {
  const cache = stats.memory_stats.stats?.cache || 0;
  return (
    Math.round(((stats.memory_stats.usage - cache) / 1024 / 1024) * 10) / 10
  );
}

// ---------------------------------------------------------------------------
// Types returned by this endpoint
// ---------------------------------------------------------------------------

type Severity = "critical" | "warning" | "healthy" | "unknown";
type MetricsSource = "docker" | "azure-monitor" | "none";

interface ParticipantComponent {
  name: string;
  container: string;
  status: string;
  severity: Severity;
  cpu: number;
  memMB: number;
  uptime: string;
}

interface ParticipantTopology {
  id: string;
  displayName: string;
  organization: string;
  role: string;
  did: string;
  state: string;
  health: Severity;
  components: ParticipantComponent[];
}

interface InfraComponent extends ParticipantComponent {
  layer: string;
}

// ---------------------------------------------------------------------------
// Server-side metrics history (in-memory, survives across requests)
// ---------------------------------------------------------------------------

interface MetricsSnapshot {
  ts: number;
  totalCpu: number;
  totalMemMB: number;
}

const metricsHistory: MetricsSnapshot[] = [];
const MAX_HISTORY_AGE_MS = 48 * 60 * 60 * 1000;

function recordMetrics(totalCpu: number, totalMemMB: number) {
  const now = Date.now();
  metricsHistory.push({ ts: now, totalCpu, totalMemMB });
  const cutoff = now - MAX_HISTORY_AGE_MS;
  while (metricsHistory.length > 0 && metricsHistory[0].ts < cutoff) {
    metricsHistory.shift();
  }
}

interface PeakWindow {
  peakCpu: number;
  peakMemMB: number;
  samples: number;
}

function computePeakWindow(fromMs: number, toMs: number): PeakWindow {
  let peakCpu = 0;
  let peakMemMB = 0;
  let samples = 0;
  for (const s of metricsHistory) {
    if (s.ts >= fromMs && s.ts < toMs) {
      peakCpu = Math.max(peakCpu, s.totalCpu);
      peakMemMB = Math.max(peakMemMB, s.totalMemMB);
      samples++;
    }
  }
  return { peakCpu, peakMemMB, samples };
}

// ---------------------------------------------------------------------------
// Service catalogue — same logical components, mapped to either Docker
// container names (local) or ACA app names (Azure). The `container` field on
// the API response is whichever one matches the active deployment, so the UI
// shows the actual workload identifier the operator can grep in their cluster.
// ---------------------------------------------------------------------------

interface ServiceDef {
  name: string;
  docker: string;
  aca: string;
  core?: boolean;
  layer?: string;
}

const PARTICIPANT_SERVICES: ServiceDef[] = [
  {
    name: "Control Plane",
    docker: "health-dataspace-controlplane",
    aca: "mvhd-controlplane",
    core: true,
  },
  // siglet is the data plane on EDC 1.0 (runtimes/edc/README.md) and takes
  // the place of the two JAD data planes that left with EDC 0.18 (#927).
  {
    name: "Data Plane (siglet)",
    docker: "health-dataspace-siglet",
    aca: "mvhd-siglet",
    core: true,
  },
  {
    name: "Identity Hub",
    docker: "health-dataspace-identityhub",
    aca: "mvhd-identityhub",
    core: true,
  },
  {
    name: "Issuer Service",
    docker: "health-dataspace-issuerservice",
    aca: "mvhd-issuerservice",
    core: false,
  },
  {
    name: "Keycloak",
    docker: "health-dataspace-keycloak",
    aca: "mvhd-keycloak",
    core: false,
  },
  {
    name: "Vault",
    docker: "health-dataspace-vault",
    aca: "mvhd-vault",
    core: false,
  },
];

// Everything else the hub deploys is shared by every participant, from the
// one catalogue (lib/deployed-components.ts). PostgreSQL is the Flexible Server
// on Azure (ADR-041): not a Container App, so it has no ACA metrics and shows
// as unknown rather than as missing.
const PARTICIPANT_ACA = new Set(PARTICIPANT_SERVICES.map((s) => s.aca));
const INFRA_SERVICES: ServiceDef[] = [
  {
    name: "PostgreSQL",
    docker: "health-dataspace-postgres",
    aca: AZURE_POSTGRES_SERVER,
    layer: "infrastructure",
  },
  ...DEPLOYED_COMPONENTS.filter((c) => !PARTICIPANT_ACA.has(c.aca)).map(
    (c) => ({
      name: c.component,
      docker: c.docker,
      aca: c.aca,
      layer: c.layer,
    }),
  ),
];

/** Docker's name filter matches any of these prefixes. */
const DOCKER_NAME_FILTER = ["health-dataspace", "mvhd-lgtm"];

interface ResolvedMetrics {
  status: string;
  cpu: number;
  memMB: number;
  memLimitMB: number;
  uptime: string;
}

const UNKNOWN_METRICS: ResolvedMetrics = {
  status: "unknown",
  cpu: 0,
  memMB: 0,
  memLimitMB: 0,
  uptime: "—",
};

// ---------------------------------------------------------------------------
// Severity logic
// ---------------------------------------------------------------------------

function deriveSeverity(
  status: string,
  cpu: number,
  memMB: number,
  limitMB: number,
): Severity {
  if (status === "unhealthy" || status === "stopped" || status === "exited") {
    return "critical";
  }
  if (status === "starting") return "warning";
  if (cpu > 80) return "warning";
  if (limitMB > 0 && memMB / limitMB > 0.9) return "warning";
  if (status === "healthy" || status === "running") return "healthy";
  return "unknown";
}

function worstSeverity(sevs: Severity[]): Severity {
  if (sevs.includes("critical")) return "critical";
  if (sevs.includes("warning")) return "warning";
  if (sevs.includes("unknown")) return "unknown";
  return "healthy";
}

// ---------------------------------------------------------------------------
// Docker metrics resolver
// ---------------------------------------------------------------------------

async function resolveDockerContainer(
  containers: DockerContainer[],
  containerName: string,
): Promise<ResolvedMetrics> {
  const c = containers.find((c) =>
    c.Names.some((n) => n === `/${containerName}`),
  );
  if (!c) return { ...UNKNOWN_METRICS, status: "stopped" };

  let status = "running";
  let uptime = "—";
  try {
    const inspect = await dockerGet<DockerInspect>(`/containers/${c.Id}/json`);
    if (inspect.State.Health?.Status) status = inspect.State.Health.Status;
    const started = new Date(inspect.State.StartedAt);
    const diffMs = Date.now() - started.getTime();
    const hours = Math.floor(diffMs / 3600000);
    const mins = Math.floor((diffMs % 3600000) / 60000);
    uptime = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
  } catch {
    /* ignore */
  }

  let cpu = 0;
  let memMB = 0;
  let memLimitMB = 0;
  try {
    const stats = await dockerGet<DockerStats>(
      `/containers/${c.Id}/stats?stream=false`,
    );
    cpu = Math.round(calcCpuPercent(stats) * 100) / 100;
    memMB = calcMemMB(stats);
    memLimitMB = Math.round((stats.memory_stats.limit / 1024 / 1024) * 10) / 10;
  } catch {
    /* ignore */
  }

  return { status, cpu, memMB, memLimitMB, uptime };
}

// ---------------------------------------------------------------------------
// Azure Container Apps metrics resolver
// ---------------------------------------------------------------------------

async function loadAcaMetrics(): Promise<Map<string, ResolvedMetrics> | null> {
  const subscriptionId = azureSubscriptionId();
  const resourceGroup = azureResourceGroup();
  if (!subscriptionId || !resourceGroup) return null;

  let apps: Awaited<ReturnType<typeof listContainerApps>>;
  try {
    apps = await listContainerApps(subscriptionId, resourceGroup);
  } catch (err) {
    console.warn("ARM listContainerApps failed (topology):", err);
    return null;
  }

  const map = new Map<string, ResolvedMetrics>();
  await Promise.all(
    apps.map(async (app) => {
      // Every container's reservation, sidecars included.
      const { cpu: cpuReservation, memBytes: memReservationBytes } =
        appReservation(app);

      let sample: Awaited<ReturnType<typeof getContainerAppMetrics>> | null =
        null;
      try {
        sample = await getContainerAppMetrics(
          subscriptionId,
          resourceGroup,
          app.name,
        );
      } catch {
        /* metrics may be missing */
      }

      const runningStatus =
        app.properties.runningStatus ?? app.properties.provisioningState ?? "";
      const status = /running/i.test(runningStatus)
        ? "healthy"
        : /stopped|stop/i.test(runningStatus)
          ? "stopped"
          : "unknown";

      const rawCpuPct = sample?.cpuPercent ?? 0;
      const cpu =
        cpuReservation > 0
          ? Math.round((rawCpuPct / cpuReservation) * 100) / 100
          : Math.round(rawCpuPct * 100) / 100;

      const usedBytes = sample?.memPercent ?? 0;
      const memMB = Math.round((usedBytes / 1024 / 1024) * 10) / 10;
      const memLimitMB =
        Math.round((memReservationBytes / 1024 / 1024) * 10) / 10;

      map.set(app.name, {
        status,
        cpu,
        memMB,
        memLimitMB,
        uptime: "—",
      });
    }),
  );
  return map;
}

/** The Flexible Server's state, as the topology's status words. */
async function loadPostgresState(): Promise<ResolvedMetrics | null> {
  const subscriptionId = azureSubscriptionId();
  const resourceGroup = azureResourceGroup();
  if (!subscriptionId || !resourceGroup) return null;
  try {
    const pg = await getArmResource(
      `/subscriptions/${subscriptionId}/resourceGroups/${resourceGroup}` +
        `/providers/Microsoft.DBforPostgreSQL/flexibleServers/${AZURE_POSTGRES_SERVER}`,
      "2022-12-01",
    );
    const state = String(
      (pg.properties as { state?: string } | undefined)?.state ?? "",
    );
    const status = /^ready$/i.test(state)
      ? "healthy"
      : /stop/i.test(state)
        ? "stopped"
        : "unknown";
    return { ...UNKNOWN_METRICS, status };
  } catch (err) {
    console.warn("ARM Flexible Server state failed (topology):", err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Neo4j participant fallback (used when the control plane is unreachable)
// ---------------------------------------------------------------------------

async function loadParticipantsFromNeo4j(): Promise<
  { id: string; name: string; type: string; did: string }[]
> {
  try {
    return await runQuery<{
      id: string;
      name: string;
      type: string;
      did: string;
    }>(
      `MATCH (p:Participant)
       WHERE p.name IS NOT NULL AND p.name <> ''
       RETURN coalesce(p.participantId, p.id)      AS id,
              p.name                               AS name,
              coalesce(p.participantType, '—')     AS type,
              coalesce(p.did, p.participantId, '—') AS did
       ORDER BY p.name`,
    );
  } catch (err) {
    console.warn("Neo4j participant fallback failed (topology):", err);
    return [];
  }
}

// ---------------------------------------------------------------------------
// GET /api/admin/components/topology
// ---------------------------------------------------------------------------

export async function GET() {
  const auth = await requireAuth(["EDC_ADMIN"]);
  if (isAuthError(auth)) return auth;

  const result = await cached(
    "admin-components-topology",
    TOPOLOGY_CACHE_TTL_MS,
    buildTopologyResponse,
  );
  return NextResponse.json(result);
}

async function buildTopologyResponse() {
  // ── 1. Resolve metrics from whichever runtime is available ──
  let metricsSource: MetricsSource = "none";
  let acaMetrics: Map<string, ResolvedMetrics> | null = null;
  let dockerContainers: DockerContainer[] = [];
  let dockerOk = false;

  if (isAzureDeployment()) {
    acaMetrics = await loadAcaMetrics();
    if (acaMetrics && acaMetrics.size > 0) {
      metricsSource = "azure-monitor";
      // The Flexible Server is not a Container App: its state comes from its
      // own resource (ADR-041), so it reads Stopped off hours, not Unknown.
      const pg = await loadPostgresState();
      if (pg) acaMetrics.set(AZURE_POSTGRES_SERVER, pg);
    }
  }

  if (metricsSource === "none") {
    try {
      dockerContainers = await dockerGet<DockerContainer[]>(
        "/containers/json?all=true&filters=" +
          encodeURIComponent(JSON.stringify({ name: DOCKER_NAME_FILTER })),
      );
      dockerOk = true;
      metricsSource = "docker";
    } catch {
      /* socket unavailable */
    }
  }

  const isAzure = metricsSource === "azure-monitor";

  /** Resolve a service to its current metrics from the active runtime. */
  async function resolveService(svc: ServiceDef): Promise<ResolvedMetrics> {
    if (isAzure) {
      if (!svc.aca) return UNKNOWN_METRICS;
      return acaMetrics?.get(svc.aca) ?? UNKNOWN_METRICS;
    }
    if (dockerOk) {
      return resolveDockerContainer(dockerContainers, svc.docker);
    }
    return UNKNOWN_METRICS;
  }

  const containerLabel = (svc: ServiceDef) =>
    isAzure ? svc.aca || svc.docker : svc.docker;

  // ── 2. Pre-resolve metrics for every shared service (one round-trip) ──
  const serviceMetrics = new Map<string, ResolvedMetrics>();
  await Promise.all(
    [...PARTICIPANT_SERVICES, ...INFRA_SERVICES].map(async (svc) => {
      serviceMetrics.set(containerLabel(svc), await resolveService(svc));
    }),
  );

  // ── 3. Resolve participants: control plane contexts first (ADR-078),
  //       Neo4j fallback ──
  type RawParticipant = {
    id: string;
    displayName: string;
    organization: string;
    role: string;
    did: string;
    state: string;
  };
  const participantsRaw: RawParticipant[] = [];
  try {
    const contexts = await listContexts();
    for (const ctx of contexts) {
      const n = contextNames(ctx);
      participantsRaw.push({
        id: ctx["@id"],
        displayName: n.displayName,
        organization: n.organization,
        role: n.ehdsParticipantType || n.role || "—",
        did: n.did || "—",
        state: ctx.state || "—",
      });
    }
  } catch (err) {
    console.warn("Control plane unreachable (topology):", err);
  }

  if (participantsRaw.length === 0) {
    const neo = await loadParticipantsFromNeo4j();
    for (const p of neo) {
      participantsRaw.push({
        id: p.id,
        displayName: p.name,
        organization: p.name,
        role: p.type,
        did: p.did,
        state: "SEEDED",
      });
    }
  }

  // ── 4. Build per-participant topology rows ──
  //
  // There is exactly one container per service across ALL participants:
  // `mvhd-controlplane`, `mvhd-siglet`, `mvhd-identityhub` on Azure, and the
  // matching `health-dataspace-*` containers locally. The control plane holds
  // every participant's context and siglet serves every participant's data
  // flows. Participants are logical DIDs, not deployments, so a
  // per-participant CPU/MEM split does not exist: we'd either copy the same
  // shared-pool number onto every row or divide it by N, which implies an
  // allocation nobody made.
  //
  // So every participant row shows the metric of the container it actually
  // uses. On Azure `metricsShared=true` tells the UI to annotate the value
  // with a "shared" hint, so the user knows the same number applies across
  // all participants. The hint names ACA, so the flag stays false locally,
  // although the local rows share their containers in the same way.
  const metricsShared = isAzure && participantsRaw.length > 0;
  const participantTopologies: ParticipantTopology[] = participantsRaw.map(
    (p) => {
      const components: ParticipantComponent[] = PARTICIPANT_SERVICES.map(
        (svc) => {
          const m = serviceMetrics.get(containerLabel(svc)) ?? UNKNOWN_METRICS;
          return {
            name: svc.name,
            container: containerLabel(svc),
            status: m.status,
            severity: deriveSeverity(m.status, m.cpu, m.memMB, m.memLimitMB),
            cpu: m.cpu,
            memMB: m.memMB,
            uptime: m.uptime,
          };
        },
      );
      const coreSeverities = components
        .filter((_, i) => PARTICIPANT_SERVICES[i].core)
        .map((c) => c.severity);
      return {
        ...p,
        health: worstSeverity(coreSeverities),
        components,
      };
    },
  );

  // ── 5. Build infrastructure rows (skip services with no equivalent on
  //       the active runtime — e.g. Traefik on ACA) ──
  // An app in the resource group that the catalogue does not know is still
  // deployed: it is listed under its own name rather than hidden.
  const knownAca = new Set(
    [...PARTICIPANT_SERVICES, ...INFRA_SERVICES].map((svc) => svc.aca),
  );
  const unknownApps: ServiceDef[] = isAzure
    ? [...(acaMetrics?.keys() ?? [])]
        .filter((app) => !knownAca.has(app))
        .map((app) => {
          const c = componentForApp(app);
          return { name: c.component, docker: "", aca: app, layer: c.layer };
        })
    : [];
  for (const svc of unknownApps) {
    serviceMetrics.set(containerLabel(svc), await resolveService(svc));
  }
  const deployedInfra = [...INFRA_SERVICES, ...unknownApps].filter((svc) =>
    isAzure ? svc.aca !== "" : svc.docker !== "",
  );

  const infraComponents: InfraComponent[] = deployedInfra.map((svc) => {
    const m = serviceMetrics.get(containerLabel(svc)) ?? UNKNOWN_METRICS;
    return {
      name: svc.name,
      container: containerLabel(svc),
      layer: svc.layer ?? "infrastructure",
      status: m.status,
      severity: deriveSeverity(m.status, m.cpu, m.memMB, m.memLimitMB),
      cpu: m.cpu,
      memMB: m.memMB,
      uptime: m.uptime,
    };
  });

  // In the order the page draws the layers, then by name.
  const layerRank = (l: string) => {
    const i = LAYER_ORDER.indexOf(l as ComponentLayer);
    return i < 0 ? LAYER_ORDER.length : i;
  };
  infraComponents.sort(
    (a, b) =>
      layerRank(a.layer) - layerRank(b.layer) || a.name.localeCompare(b.name),
  );

  const severityOrder = { critical: 0, warning: 1, unknown: 2, healthy: 3 };
  participantTopologies.sort(
    (a, b) =>
      severityOrder[a.health] - severityOrder[b.health] ||
      a.displayName.localeCompare(b.displayName),
  );

  const degradedCount = participantTopologies.filter(
    (p) => p.health === "critical" || p.health === "warning",
  ).length;

  // ── 6. Cluster-wide metrics ──
  //
  // Source: the raw per-container `serviceMetrics` map, summed once per
  // distinct container. MUST NOT use participantTopologies.components here
  // because those now carry divided per-participant shares on Azure; using
  // them would under-report the real cluster footprint by `shareDivisor`.
  const clusterContainers = new Set<string>([
    ...PARTICIPANT_SERVICES.map(containerLabel),
    ...deployedInfra.map(containerLabel),
  ]);
  let clusterCpu = 0;
  let clusterMemMB = 0;
  for (const container of clusterContainers) {
    const m = serviceMetrics.get(container);
    if (!m) continue;
    clusterCpu += m.cpu;
    clusterMemMB += m.memMB;
  }
  recordMetrics(clusterCpu, clusterMemMB);

  const now = Date.now();
  const last24h = computePeakWindow(now - 24 * 3600_000, now);
  const prev24h = computePeakWindow(now - 48 * 3600_000, now - 24 * 3600_000);

  const deploymentTarget = isAzureDeployment()
    ? "azure"
    : dockerOk
      ? "docker"
      : "unknown";

  return {
    timestamp: new Date().toISOString(),
    metricsSource,
    deploymentTarget,
    // True when per-participant metrics are that participant's share of a
    // shared infrastructure pool (ACA case). The UI uses this to annotate
    // rows with "shared" so users understand the values are not
    // independent per-container reservations.
    metricsShared,
    // Backwards-compatible flag — true whenever ANY runtime metrics are
    // available, so the old "Docker socket not available" banner only fires
    // when both Docker and Azure paths failed.
    dockerAvailable: metricsSource !== "none",
    participants: participantTopologies,
    infrastructure: infraComponents,
    summary: {
      totalParticipants: participantTopologies.length,
      degradedParticipants: degradedCount,
      totalInfra: infraComponents.length,
    },
    clusterMetrics: {
      currentCpu: Math.round(clusterCpu * 100) / 100,
      currentMemMB: Math.round(clusterMemMB * 10) / 10,
      last24h: {
        peakCpu: Math.round(last24h.peakCpu * 100) / 100,
        peakMemMB: Math.round(last24h.peakMemMB * 10) / 10,
        samples: last24h.samples,
      },
      prev24h: {
        peakCpu: Math.round(prev24h.peakCpu * 100) / 100,
        peakMemMB: Math.round(prev24h.peakMemMB * 10) / 10,
        samples: prev24h.samples,
      },
    },
  };
}
