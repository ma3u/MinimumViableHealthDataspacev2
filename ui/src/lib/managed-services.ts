/**
 * The managed Azure services beside the Container Apps: the database, the
 * Kafka broker, the storage, the secrets, the registry, the logs, the
 * environment and the jobs. /api/admin/components/managed reads them from ARM
 * with the UI's identity (Reader on the resource group, 05-ui.sh); the
 * components page shows them. Shared by the route and the page, so nothing
 * here imports a server module.
 */

export type ManagedCategory = "data" | "security" | "platform" | "jobs";

export const MANAGED_CATEGORY_ORDER: readonly ManagedCategory[] = [
  "data",
  "security",
  "platform",
  "jobs",
];

export const MANAGED_CATEGORY_LABELS: Record<ManagedCategory, string> = {
  data: "Data and messaging",
  security: "Secrets and identities",
  platform: "Platform",
  jobs: "Scheduled jobs",
};

/** The words the route names each kind of service by; the page translates them. */
export const MANAGED_SERVICE_NAMES = {
  postgres: "PostgreSQL Flexible Server",
  eventHubs: "Event Hubs (Kafka)",
  storage: "Storage account",
  keyVault: "Key Vault",
  identity: "Managed identity",
  registry: "Container Registry",
  logs: "Log Analytics",
  environment: "Container Apps environment",
  job: "Container Apps job",
} as const;

/** ready: serving; stopped: stopped on purpose (off hours); failed: needs a look. */
export type ManagedStatus = "ready" | "stopped" | "failed" | "unknown";

/** When it bills: office hours (stopped by ADR-053), always, or per use. */
export type ManagedBilling = "office" | "always" | "usage";

export const MANAGED_BILLING_LABELS: Record<ManagedBilling, string> = {
  office: "office hours",
  always: "24×7",
  usage: "per use",
};

export interface ManagedService {
  name: string;
  /** The ARM type, e.g. Microsoft.EventHub/namespaces */
  type: string;
  /** What it is, in a few words: "Event Hubs (Kafka)" */
  service: string;
  category: ManagedCategory;
  status: ManagedStatus;
  /** The state as Azure reports it: Ready, Stopped, Active, Succeeded */
  state: string;
  sku: string;
  /** One line each: size, version, schedule, what uses it */
  details: string[];
  billing: ManagedBilling;
  /** The decision record that put it there */
  adr?: string;
  portalUrl: string;
}

export interface FileShare {
  name: string;
  quotaGiB: number;
}

/** A TLS certificate the environment serves, and when it runs out. */
export interface CertificateInfo {
  name: string;
  subject: string;
  expires: string; // ISO date
  kind: "managed" | "uploaded";
}

/** What can be restored, and from when. */
export interface BackupInfo {
  target: string;
  configured: boolean;
  retentionDays?: number;
  earliestRestore?: string; // ISO date
  note: string;
}

export interface ManagedServicesResponse {
  timestamp: string;
  deploymentTarget: "azure" | "docker" | "unknown";
  resourceGroup?: string;
  services: ManagedService[];
  fileShares: FileShare[];
  certificates: CertificateInfo[];
  backups: BackupInfo[];
  /** Why the list is empty or short: no ARM access, a provider that failed */
  warnings: string[];
}

/** The resource's overview in the Azure portal. */
export function portalUrl(resourceId: string): string {
  return `https://portal.azure.com/#@/resource${resourceId}/overview`;
}

/** Azure's many words for "up" and "down", folded into four. */
export function managedStatus(state: string | undefined): ManagedStatus {
  const s = (state ?? "").toLowerCase();
  if (!s) return "unknown";
  if (["ready", "active", "succeeded", "running", "enabled"].includes(s)) {
    return "ready";
  }
  if (["stopped", "stopping", "disabled", "deallocated"].includes(s)) {
    return "stopped";
  }
  if (["failed", "canceled", "deleting", "suspended"].includes(s)) {
    return "failed";
  }
  return "unknown";
}
