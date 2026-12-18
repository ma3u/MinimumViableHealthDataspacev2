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

import { fetchApi } from "@/lib/api";
import { DEMO_PERSONAS } from "@/lib/auth";
import { useDemoPersona } from "@/lib/use-demo-persona";
import { useTabSession } from "@/lib/use-tab-session";
import { Suspense, useEffect, useMemo, useState } from "react";
import {
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  Circle,
  ClipboardList,
  FileSignature,
  Filter,
  Key,
  Loader2,
  RefreshCw,
  Users,
  XCircle,
} from "lucide-react";
import PageIntro from "@/components/PageIntro";
import Link from "next/link";
import { IS_STATIC } from "@/lib/static-export";
import { useT } from "@/lib/i18n/translate";

/* ── Types ── */

interface Task {
  id: string;
  type: "negotiation" | "transfer";
  participant: string;
  participantId: string;
  asset: string;
  assetId: string;
  state: string;
  counterParty: string;
  timestamp: number;
  contractId?: string;
  transferType?: string;
  edrAvailable?: boolean; // DPS: Endpoint Data Reference available (Data Plane signalled)
}

interface TasksResponse {
  tasks: Task[];
  counts: {
    total: number;
    negotiations: number;
    transfers: number;
    active: number;
  };
  /** Who answered: the connector, or the hub's store of last synced tasks. */
  source?: "edc" | "store";
  /** What failed on the way (#571). */
  backend?: { edc?: string; store?: string };
}

/* ── DSP State helpers ── */

/**
 * DSP Contract Negotiation state machine (IDS Dataspace Protocol 2025-1):
 * REQUESTED → OFFERED → ACCEPTED → AGREED → VERIFIED → FINALIZED
 * (TERMINATED can occur at any point)
 */
const NEGOTIATION_STATES = [
  "REQUESTED",
  "OFFERED",
  "ACCEPTED",
  "AGREED",
  "VERIFIED",
  "FINALIZED",
] as const;

/**
 * DSP Transfer Process state machine (IDS Dataspace Protocol 2025-1):
 * REQUESTED → STARTED → SUSPENDED → COMPLETED
 * (TERMINATED can occur at any point)
 *
 * DPS (Data Plane Signaling): When STARTED, the Control Plane signals
 * the Data Plane via /api/control/v1/dataflows. The Data Plane generates
 * an Endpoint Data Reference (EDR) with JWT bearer token for data access.
 */
const TRANSFER_STATES = [
  "REQUESTED",
  "STARTED",
  "SUSPENDED",
  "COMPLETED",
] as const;

function stateColor(state: string): string {
  const s = state?.toUpperCase() || "";
  if (s.includes("FINALIZED") || s.includes("COMPLETED"))
    return "text-(--success-text)";
  if (s.includes("TERMINATED") || s.includes("ERROR"))
    return "text-(--danger-text)";
  if (s.includes("STARTED") || s.includes("AGREED") || s.includes("VERIFIED"))
    return "text-(--accent)";
  if (s.includes("SUSPENDED")) return "text-orange-800 dark:text-orange-400";
  return "text-(--warning-text)";
}

function stateBg(state: string): string {
  const s = state?.toUpperCase() || "";
  if (s.includes("FINALIZED") || s.includes("COMPLETED"))
    return "bg-(--badge-active-bg) text-(--badge-active-text) border border-(--badge-active-border)";
  if (s.includes("TERMINATED") || s.includes("ERROR"))
    return "bg-(--badge-inactive-bg) text-(--badge-inactive-text) border border-(--badge-inactive-border)";
  if (s.includes("STARTED") || s.includes("AGREED") || s.includes("VERIFIED"))
    return "bg-(--accent)/10 text-(--accent)";
  if (s.includes("SUSPENDED"))
    return "bg-orange-100 dark:bg-orange-900/40 text-orange-800 dark:text-orange-400";
  return "bg-yellow-100 dark:bg-yellow-900/40 text-yellow-800 dark:text-yellow-400";
}

/** Determine index in a state array, -1 for terminated/error */
function stateIndex(state: string, states: readonly string[]): number {
  const s = state?.toUpperCase() || "";
  if (s.includes("TERMINATED") || s.includes("ERROR")) return -1;
  return states.findIndex((ds) => s.includes(ds));
}

/* ── DSP State Machine Actions ── */

/**
 * Available actions per DSP state — maps current state to the next valid
 * transition(s) a participant can invoke.
 *
 * See IDS Dataspace Protocol 2025-1:
 *   Negotiations: Consumer/Provider interaction protocol
 *   Transfers:    Data Plane Signaling (DPS) lifecycle
 *
 * The labels are translated where they are shown (t(action.label)); the
 * research dictionary must know each one (i18n-research.test.ts).
 */
const NEGOTIATION_ACTIONS: Record<string, { label: string; color: string }[]> =
  {
    REQUESTED: [{ label: "Offer", color: "text-(--accent)" }],
    OFFERED: [{ label: "Accept", color: "text-(--accent)" }],
    ACCEPTED: [{ label: "Agree", color: "text-(--accent)" }],
    AGREED: [{ label: "Verify", color: "text-(--accent)" }],
    VERIFIED: [{ label: "Finalize", color: "text-(--success-text)" }],
    FINALIZED: [],
  };

const TRANSFER_ACTIONS: Record<string, { label: string; color: string }[]> = {
  REQUESTED: [{ label: "Start", color: "text-(--accent)" }],
  STARTED: [
    { label: "Suspend", color: "text-orange-800 dark:text-orange-400" },
    { label: "Complete", color: "text-(--success-text)" },
  ],
  SUSPENDED: [{ label: "Resume", color: "text-(--accent)" }],
  COMPLETED: [],
};

/* ── Pipeline Stepper Component ── */

function StatePipeline({
  state,
  states,
}: {
  state: string;
  states: readonly string[];
}) {
  const current = stateIndex(state, states);
  const isTerminated =
    state?.toUpperCase().includes("TERMINATED") ||
    state?.toUpperCase().includes("ERROR");

  return (
    <div className="flex items-center gap-0.5 w-full">
      {states.map((step, i) => {
        const isActive = i === current;
        const isPast = current >= 0 && i < current;

        let icon;
        let color = "text-(--text-secondary)";

        if (isTerminated && i === 0) {
          icon = <XCircle size={12} className="text-(--danger-text)" />;
          color = "text-(--danger-text)";
        } else if (isPast) {
          icon = <CheckCircle2 size={12} className="text-(--success-text)" />;
          color = "text-(--success-text)";
        } else if (isActive) {
          const isEndState = step === "FINALIZED" || step === "COMPLETED";
          if (isEndState) {
            icon = <CheckCircle2 size={12} className="text-(--success-text)" />;
            color = "text-(--success-text)";
          } else {
            icon = (
              <div className="relative">
                <Circle size={12} className={stateColor(state)} />
                <div
                  className={`absolute inset-0 animate-ping rounded-full ${stateColor(
                    state,
                  )} opacity-30`}
                  style={{ width: 12, height: 12 }}
                />
              </div>
            );
            color = stateColor(state);
          }
        } else {
          icon = <Circle size={12} className="text-(--text-secondary)" />;
        }

        return (
          <div key={step} className="flex items-center flex-1 min-w-0">
            <div className="flex flex-col items-center gap-0.5">
              {icon}
              <span
                className={`text-[9px] ${color} whitespace-nowrap leading-none`}
              >
                {step}
              </span>
            </div>
            {i < states.length - 1 && (
              <div
                className={`flex-1 h-px mx-0.5 ${
                  isPast ? "bg-green-700" : "bg-gray-700"
                }`}
              />
            )}
          </div>
        );
      })}
      {isTerminated && (
        <div className="flex flex-col items-center gap-0.5 ml-1">
          <XCircle size={12} className="text-(--danger-text)" />
          <span className="text-[9px] text-(--danger-text) leading-none">
            TERMINATED
          </span>
        </div>
      )}
    </div>
  );
}

/* ── Filter Tabs ── */

type FilterType = "all" | "negotiation" | "transfer" | "active";

/* ── Main Page ── */

export default function TasksPage() {
  const tc = useT("common");
  return (
    <Suspense
      fallback={
        <div className="flex items-center gap-2 text-(--text-secondary) p-10">
          <Loader2 size={16} className="animate-spin" />
          {tc("Loading…")}
        </div>
      }
    >
      <TasksContent />
    </Suspense>
  );
}

function TasksContent() {
  const t = useT("research");
  const tn = useT("nav");
  /* ── Current user context ── */
  const demoPersona = useDemoPersona();
  const { session: tabSession } = useTabSession();

  const currentRoles: string[] = IS_STATIC
    ? demoPersona
      ? [...demoPersona.roles]
      : []
    : tabSession?.roles ?? [];
  const currentUsername: string = IS_STATIC
    ? demoPersona?.username ?? ""
    : tabSession?.username ?? "";

  // Resolve the user's organisation name (matches task.participant)
  const currentOrg = useMemo(() => {
    const persona = DEMO_PERSONAS.find((p) => p.username === currentUsername);
    return persona?.organisation ?? "";
  }, [currentUsername]);

  // Admin and HDAB can see all tasks; everyone else only sees their own
  const isAdmin =
    currentRoles.includes("EDC_ADMIN") ||
    currentRoles.includes("HDAB_AUTHORITY");

  const [data, setData] = useState<TasksResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterType>("all");
  const [selectedParticipant, setSelectedParticipant] = useState<string>("all");
  const [participantDropdownOpen, setParticipantDropdownOpen] = useState(false);

  const loadTasks = async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const res = await fetchApi("/api/tasks");
      const json = (await res.json().catch(() => ({}))) as TasksResponse & {
        error?: string;
      };
      if (res.ok) {
        setData(json);
        setLoadError(null);
      } else {
        // Keep the last list on screen, but say that this refresh failed.
        setLoadError(json.error ?? `HTTP ${res.status}`);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadTasks();
  }, []);

  // Auto-refresh every 15s
  useEffect(() => {
    const interval = setInterval(() => loadTasks(true), 15000);
    return () => clearInterval(interval);
  }, []);

  const allTasks = data?.tasks || [];

  // Scope: non-admin users only see tasks where participant matches their org
  // or where they are the counterParty
  const tasks = useMemo(() => {
    if (isAdmin) return allTasks;
    if (!currentOrg) return allTasks;
    return allTasks.filter(
      (t) => t.participant === currentOrg || t.counterParty === currentOrg,
    );
  }, [allTasks, isAdmin, currentOrg]);

  const counts = data?.counts || {
    total: 0,
    negotiations: 0,
    transfers: 0,
    active: 0,
  };

  // Unique participants for the filter dropdown (admin only)
  const uniqueParticipants = useMemo(() => {
    const map = new Map<string, string>();
    tasks.forEach((t) => map.set(t.participantId, t.participant));
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [tasks]);

  const filteredTasks = tasks.filter((t) => {
    // Participant filter (admin only)
    if (
      isAdmin &&
      selectedParticipant !== "all" &&
      t.participantId !== selectedParticipant
    )
      return false;
    // Type/status filter
    if (filter === "all") return true;
    if (filter === "negotiation") return t.type === "negotiation";
    if (filter === "transfer") return t.type === "transfer";
    if (filter === "active")
      return !["FINALIZED", "COMPLETED", "TERMINATED", "ERROR"].includes(
        t.state?.toUpperCase() || "",
      );
    return true;
  });

  // Recompute counts after participant filter
  const filteredCounts = useMemo(() => {
    const pTasks =
      isAdmin && selectedParticipant !== "all"
        ? tasks.filter((t) => t.participantId === selectedParticipant)
        : tasks;
    return {
      total: pTasks.length,
      negotiations: pTasks.filter((t) => t.type === "negotiation").length,
      transfers: pTasks.filter((t) => t.type === "transfer").length,
      active: pTasks.filter(
        (t) =>
          !["FINALIZED", "COMPLETED", "TERMINATED", "ERROR"].includes(
            t.state?.toUpperCase() || "",
          ),
      ).length,
    };
  }, [tasks, isAdmin, selectedParticipant]);

  const filters: { key: FilterType; label: string; count: number }[] = [
    { key: "all", label: t("All"), count: filteredCounts.total },
    { key: "active", label: t("Active"), count: filteredCounts.active },
    {
      key: "negotiation",
      label: t("Negotiations"),
      count: filteredCounts.negotiations,
    },
    { key: "transfer", label: t("Transfers"), count: filteredCounts.transfers },
  ];

  return (
    <div className="min-h-screen bg-(--bg)">
      <div className="max-w-5xl mx-auto px-6 py-10">
        <PageIntro
          title={isAdmin ? t("All Tasks") : t("My Tasks")}
          icon={ClipboardList}
          description={
            isAdmin
              ? t(
                  "Track all DSP protocol tasks across your dataspace participants. Negotiations and transfers are shown as live state pipelines following the Dataspace Protocol and Data Plane Signaling (DPS) specification.",
                )
              : t(
                  "Negotiations and transfers for {org}. Use action buttons to advance the DSP state machine.",
                  { org: currentOrg || t("your organisation") },
                )
          }
          infoText={t(
            "Tasks are aggregated from all registered participant contexts. Negotiations follow: REQUESTED → OFFERED → ACCEPTED → AGREED → VERIFIED → FINALIZED. Transfers follow: REQUESTED → STARTED → SUSPENDED → COMPLETED. The EDR badge indicates the Data Plane has been signalled via DPS and generated an Endpoint Data Reference with JWT bearer token.",
          )}
          docLink={{
            href: "https://eclipse-dataspace-protocol-base.github.io/DataspaceProtocol/2025-1/",
            label: t("DSP Specification"),
            external: true,
          }}
        />

        {/* Where the list comes from, when it is not the connector (#571) */}
        {loadError && (
          <div
            role="alert"
            data-testid="tasks-unavailable"
            className="mb-6 flex items-start gap-2 rounded-lg border border-(--danger-border) bg-(--danger-bg) p-3 text-sm text-(--danger-text)"
          >
            <XCircle size={16} className="mt-0.5 shrink-0" />
            <span>
              {t("Tasks could not be loaded: {error}", { error: loadError })}
            </span>
          </div>
        )}
        {!loadError && data?.source === "store" && (
          <div
            role="status"
            data-testid="tasks-from-store"
            className="mb-6 flex items-start gap-2 rounded-lg border border-(--warning-border) bg-(--warning-bg) p-3 text-sm text-(--warning-text)"
          >
            <Circle size={16} className="mt-0.5 shrink-0" />
            <span>
              {t(
                "The connector's management API is not answering{detail}. These are the tasks the hub last synced to its store; they may be stale.",
                { detail: data.backend?.edc ? ` (${data.backend.edc})` : "" },
              )}
            </span>
          </div>
        )}

        {/* Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
          {[
            {
              label: t("Total Tasks"),
              value: filteredCounts.total,
              color: "text-(--text-primary)",
            },
            {
              label: t("Active"),
              value: filteredCounts.active,
              color: "text-(--warning-text)",
            },
            {
              label: t("Negotiations"),
              value: filteredCounts.negotiations,
              color: "text-(--accent)",
            },
            {
              label: t("Transfers"),
              value: filteredCounts.transfers,
              color: "text-(--accent)",
            },
          ].map((card) => (
            <div
              key={card.label}
              className="p-3 rounded-xl border border-(--border) bg-(--surface-2)/50"
            >
              <p className="text-xs text-(--text-secondary)">{card.label}</p>
              <p className={`text-2xl font-bold ${card.color}`}>{card.value}</p>
            </div>
          ))}
        </div>

        {/* Participant filter + Type filter tabs + Refresh */}
        <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            {/* Participant dropdown — admin / HDAB only */}
            {isAdmin && (
              <div className="relative">
                <button
                  onClick={() =>
                    setParticipantDropdownOpen(!participantDropdownOpen)
                  }
                  className={`flex items-center gap-1.5 px-3 py-1 text-xs rounded-full border transition-colors ${
                    selectedParticipant !== "all"
                      ? "border-layer2 bg-layer2/20 text-teal-800 dark:text-teal-300"
                      : "border-(--border) text-(--text-secondary) hover:text-(--text-primary) hover:border-gray-500"
                  }`}
                >
                  <Users size={12} />
                  {selectedParticipant === "all"
                    ? t("All Participants")
                    : uniqueParticipants.find(
                        ([id]) => id === selectedParticipant,
                      )?.[1] || t("Unknown")}
                  <ChevronDown size={10} />
                </button>
                {participantDropdownOpen && (
                  <div className="absolute z-20 mt-1 bg-(--surface-2) border border-(--border) rounded-lg shadow-xl py-1 min-w-[200px]">
                    <button
                      onClick={() => {
                        setSelectedParticipant("all");
                        setParticipantDropdownOpen(false);
                      }}
                      className={`w-full text-left px-3 py-1.5 text-xs hover:bg-(--surface-2) ${
                        selectedParticipant === "all"
                          ? "text-teal-800 dark:text-teal-300"
                          : "text-(--text-primary)"
                      }`}
                    >
                      {t("All Participants ({n})", { n: counts.total })}
                    </button>
                    {uniqueParticipants.map(([id, name]) => {
                      const pCount = tasks.filter(
                        (t) => t.participantId === id,
                      ).length;
                      return (
                        <button
                          key={id}
                          onClick={() => {
                            setSelectedParticipant(id);
                            setParticipantDropdownOpen(false);
                          }}
                          className={`w-full text-left px-3 py-1.5 text-xs hover:bg-(--surface-2) ${
                            selectedParticipant === id
                              ? "text-teal-800 dark:text-teal-300"
                              : "text-(--text-primary)"
                          }`}
                        >
                          {name}{" "}
                          <span className="text-(--text-secondary)">
                            ({pCount})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Type/status filter tabs */}
            <div className="flex items-center gap-1">
              <Filter size={14} className="text-(--text-secondary) mr-1" />
              {filters.map((f) => (
                <button
                  key={f.key}
                  onClick={() => setFilter(f.key)}
                  className={`px-3 py-1 text-xs rounded-full border transition-colors ${
                    filter === f.key
                      ? "border-layer2 bg-layer2/20 text-teal-800 dark:text-teal-300"
                      : "border-(--border) text-(--text-secondary) hover:text-(--text-primary) hover:border-gray-500"
                  }`}
                >
                  {f.label}
                  <span className="ml-1 text-(--text-secondary)">
                    {f.count}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <button
            onClick={() => loadTasks(true)}
            disabled={refreshing}
            className="flex items-center gap-1 text-xs text-(--text-secondary) hover:text-(--text-primary) disabled:opacity-50"
          >
            <RefreshCw size={12} className={refreshing ? "animate-spin" : ""} />
            {t("Refresh")}
          </button>
        </div>

        {/* Task List */}
        {loading ? (
          <div className="flex items-center gap-2 text-(--text-secondary) py-8">
            <Loader2 size={16} className="animate-spin" />
            {t("Loading tasks…")}
          </div>
        ) : filteredTasks.length === 0 ? (
          <div className="text-center py-12 text-(--text-secondary)">
            <ClipboardList size={32} className="mx-auto mb-3 opacity-40" />
            <p className="text-sm">
              {filter === "all"
                ? t(
                    "No tasks yet. Start by sharing data or negotiating a contract.",
                  )
                : filter === "active"
                  ? t("No active tasks found.")
                  : filter === "negotiation"
                    ? t("No negotiation tasks found.")
                    : t("No transfer tasks found.")}
            </p>
            <div className="flex items-center justify-center gap-3 mt-4">
              <Link
                href="/data/share"
                className="text-xs text-teal-800 dark:text-teal-300 hover:underline"
              >
                {tn("Share Data")} →
              </Link>
              <Link
                href="/negotiate"
                className="text-xs text-teal-800 dark:text-teal-300 hover:underline"
              >
                {tn("Negotiate")} →
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid gap-3">
            {filteredTasks.map((task) => {
              const isNeg = task.type === "negotiation";
              const states = isNeg ? NEGOTIATION_STATES : TRANSFER_STATES;
              const TypeIcon = isNeg ? FileSignature : ArrowRightLeft;
              const typeBadge = isNeg ? t("Negotiation") : tn("Transfer");
              const typeBadgeColor = isNeg
                ? "bg-(--accent)/10 text-(--accent)"
                : "bg-purple-100 dark:bg-purple-900/40 text-purple-800 dark:text-purple-300";

              // Link to the detail page
              const detailHref = isNeg
                ? `/negotiate?participantId=${task.participantId}`
                : `/data/transfer?participantId=${task.participantId}`;

              return (
                <Link
                  key={`${task.type}-${task.id}`}
                  href={detailHref}
                  className="block p-4 border border-(--border) rounded-xl hover:border-gray-500 transition-colors space-y-3"
                >
                  {/* Header row */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 min-w-0">
                      <TypeIcon size={14} className={stateColor(task.state)} />
                      <span className="text-sm font-medium text-(--text-primary) truncate">
                        {task.asset}
                      </span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-sm ${typeBadgeColor} shrink-0`}
                      >
                        {typeBadge}
                      </span>
                      {task.transferType && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-sm bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 shrink-0">
                          {task.transferType}
                        </span>
                      )}
                      {/* DPS: EDR availability indicator — shows when Data Plane
                        has been signalled and generated an Endpoint Data Reference */}
                      {task.edrAvailable && (
                        <span className="flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-sm bg-(--badge-active-bg) text-(--badge-active-text) shrink-0">
                          <Key size={9} />
                          EDR
                        </span>
                      )}
                    </div>
                    <span
                      className={`text-xs px-2 py-0.5 rounded-full shrink-0 ${stateBg(
                        task.state,
                      )}`}
                    >
                      {task.state || "UNKNOWN"}
                    </span>
                  </div>

                  {/* Pipeline */}
                  <StatePipeline state={task.state} states={states} />

                  {/* DSP Actions — available state transitions */}
                  {(() => {
                    const actions = isNeg
                      ? NEGOTIATION_ACTIONS[task.state]
                      : TRANSFER_ACTIONS[task.state];
                    if (!actions || actions.length === 0) return null;
                    return (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] text-(--text-secondary)">
                          {t("Actions:")}
                        </span>
                        {actions.map((action) => (
                          <span
                            key={action.label}
                            className={`text-[10px] px-2 py-0.5 rounded-full bg-layer2/10 border border-layer2/30 ${action.color}`}
                          >
                            {t(action.label)}
                          </span>
                        ))}
                      </div>
                    );
                  })()}

                  {/* Metadata row */}
                  <div className="flex items-center gap-4 text-[11px] text-(--text-secondary) flex-wrap">
                    <span>
                      {task.participant}
                      {task.counterParty !== "—" && ` → ${task.counterParty}`}
                    </span>
                    {task.contractId && (
                      <span
                        className="text-(--text-secondary)"
                        title={t("Contract Agreement ID")}
                      >
                        📄 {task.contractId.slice(0, 12)}…
                      </span>
                    )}
                    {task.timestamp > 0 && (
                      <span>
                        {new Date(task.timestamp).toLocaleString(undefined, {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </span>
                    )}
                    <span className="text-(--text-secondary)">
                      {task.id.slice(0, 8)}…
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
