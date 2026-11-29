import { normaliseSpeEvent } from "@/lib/spe-audit";
import { SPE_EVENT_LABELS, type SpeEventType } from "@/lib/spe";

/**
 * The newest records on the hash-chained audit log, as the operator overview
 * (`/admin`) shows them (#1342, gap 3). Until then the overview showed a fixed
 * list of events that never happened.
 *
 * Only the chains an operator acts on: administrative actions (`admin`), the
 * secure processing environments (`spe`) and the DSP processes (`dsp`). The
 * `query` and `record` chains stay out, because each of their records names
 * the person who asked or whose health record it is.
 */
export const RECENT_CHAINS = ["admin", "spe", "dsp"] as const;
export type RecentChain = (typeof RECENT_CHAINS)[number];

export interface RecentAuditEvent {
  id: string;
  chain: RecentChain;
  eventType: string;
  recorded: string | null;
  /** success, failure or refused */
  outcome: string | null;
  /** What was acted on: a workspace, a permit, a request or an import id. */
  subject: string | null;
}

type Row = Record<string, unknown>;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.length > 0 ? v : null;

function parse(raw: unknown): Row | null {
  if (raw && typeof raw === "object") return raw as Row;
  if (typeof raw !== "string") return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? (v as Row) : null;
  } catch {
    return null;
  }
}

/** The id of the first entity, which for the admin chain is its target. */
function entityId(resource: Row | null): string | null {
  const entity = (resource?.entity as Row[] | undefined)?.[0];
  const what = entity?.what as { identifier?: { value?: unknown } } | undefined;
  return str(what?.identifier?.value);
}

/** One AuditEvent row as the overview shows it, or null when it is not one. */
export function toRecentEvent(row: Row): RecentAuditEvent | null {
  const resource = parse(row.resource);
  const chain =
    str(row.chain) ??
    (String(row.eventType ?? "").startsWith("spe.") ? "spe" : null);
  if (!RECENT_CHAINS.includes(chain as RecentChain)) return null;

  if (chain === "spe") {
    const spe = normaliseSpeEvent(row);
    if (!spe) return null;
    return {
      id: spe.id,
      chain,
      eventType: spe.eventType,
      recorded: spe.recorded,
      outcome: spe.outcome,
      subject: spe.speId,
    };
  }

  const subtype = (resource?.subtype as { code?: unknown }[] | undefined)?.[0];
  const eventType = str(row.eventType) ?? str(subtype?.code);
  if (!eventType) return null;
  return {
    id: str(row.id) ?? str(resource?.id) ?? `${chain}-${String(row.recorded)}`,
    chain: chain as RecentChain,
    eventType,
    recorded: str(row.recorded) ?? str(resource?.recorded),
    outcome: str(row.outcome),
    subject: chain === "admin" ? entityId(resource) : null,
  };
}

/** The administrative actions of #1247 (`services/neo4j-proxy/src/admin-audit.ts`). */
const ADMIN_LABELS: Record<string, string> = {
  "spe-start": "Workspace started",
  "spe-stop": "Workspace stopped",
  "permit-revoke": "Data permit revoked",
  "request-decision": "Health data request decided",
  "spe-import": "Import into a workspace",
  "import-review": "Import reviewed",
};

/** DSP process events (`services/neo4j-proxy/src/dsp-audit.ts`), by process. */
const DSP_PROCESS: Record<string, string> = {
  "contract-negotiation": "Contract negotiation",
  "transfer-process": "Data transfer",
};

/**
 * What the record says happened, in English: the key `useT("admin")` looks
 * up, or the event code itself when the overview has no words for it yet.
 * A DSP event is "{process}: {event}" and carries the parts as values.
 */
export function recentEventLabel(e: RecentAuditEvent): {
  key: string;
  values?: Record<string, string>;
} {
  if (e.chain === "admin" && ADMIN_LABELS[e.eventType]) {
    return { key: ADMIN_LABELS[e.eventType] };
  }
  if (e.chain === "spe" && e.eventType in SPE_EVENT_LABELS) {
    return { key: SPE_EVENT_LABELS[e.eventType as SpeEventType] };
  }
  if (e.chain === "dsp") {
    const dot = e.eventType.indexOf(".");
    const process = DSP_PROCESS[e.eventType.slice(0, dot)];
    if (dot > 0 && process) {
      return {
        key: "{process}: {event}",
        values: { process, event: e.eventType.slice(dot + 1) },
      };
    }
  }
  return { key: e.eventType };
}
