/**
 * The status line at the top of the operator overview (`/admin`), from the
 * components `/admin/components` reads (#1342, gap 3). It said "SYSTEMS
 * NOMINAL" whatever the real state was.
 */
export type HubStatus =
  | { tone: "unknown" }
  | { tone: "ok"; total: number }
  | { tone: "stopped"; stopped: number; total: number }
  | { tone: "attention"; attention: number; total: number };

/** The component states the components route reports. */
type ComponentStatus =
  | "healthy"
  | "unhealthy"
  | "running"
  | "stopped"
  | "unknown";

/**
 * A component that is up is healthy or running. One that is stopped is
 * reported apart, because the hub stops everything off hours (ADR-053).
 * Anything else needs a look.
 */
export function hubStatus(
  snapshot: { components?: { status?: string }[] } | null,
): HubStatus {
  const components = snapshot?.components ?? [];
  const total = components.length;
  if (total === 0) return { tone: "unknown" };
  const count = (...states: ComponentStatus[]) =>
    components.filter((c) => states.includes(c.status as ComponentStatus))
      .length;
  const up = count("healthy", "running");
  const stopped = count("stopped");
  const attention = total - up - stopped;
  if (attention > 0) return { tone: "attention", attention, total };
  if (stopped > 0) return { tone: "stopped", stopped, total };
  return { tone: "ok", total };
}
