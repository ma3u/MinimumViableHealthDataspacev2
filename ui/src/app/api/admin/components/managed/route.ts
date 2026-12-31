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
import {
  azureResourceGroup,
  azureSubscriptionId,
  getArmResource,
  isAzureDeployment,
  listArmChildren,
  listResourceGroupResources,
  type ArmResource,
} from "@/lib/azure-arm";
import {
  MANAGED_CATEGORY_ORDER,
  MANAGED_SERVICE_NAMES as N,
  managedStatus,
  portalUrl,
  type BackupInfo,
  type CertificateInfo,
  type FileShare,
  type ManagedService,
  type ManagedServicesResponse,
} from "@/lib/managed-services";
import { pickNeo4jBackup, readNeo4jBackup } from "@/lib/neo4j-backup";
import { cached } from "@/lib/server-cache";
import { presentedCertificateEnd } from "@/lib/tls-certificate";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { serviceErrorSummary } from "@/lib/backend-error";

/**
 * A warning for the operator: which read failed and Azure's status. What
 * Azure said goes to the log (ADR-137).
 */
function armWarning(what: string, err: unknown): string {
  console.error("Managed services: %s:", what, err);
  return `${what}: ${serviceErrorSummary("Azure", err)}`;
}

export const dynamic = "force-dynamic";

// The managed services change state twice a day (ADR-053); a minute is fresh
// enough and spares ARM one call per resource on every page view.
const CACHE_TTL_MS = 60_000;

// The Container Apps and the SPE groups have their own sections on the page.
const SHOWN_ELSEWHERE = new Set([
  "microsoft.app/containerapps",
  "microsoft.containerinstance/containergroups",
  // Read through their environment, into the certificate list.
  "microsoft.app/managedenvironments/managedcertificates",
  "microsoft.app/managedenvironments/certificates",
]);

interface Collected {
  shares: FileShare[];
  certificates: CertificateInfo[];
  backups: BackupInfo[];
  /** Each storage account's answer about the graph's dumps (ADR-107) */
  neo4jBackups: (BackupInfo | null)[];
  warnings: string[];
}

type Props = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" ? v : undefined);
const obj = (v: unknown) => (v && typeof v === "object" ? (v as Props) : {});

function base(
  r: ArmResource,
  service: string,
  category: ManagedService["category"],
  state: string,
): ManagedService {
  return {
    name: r.name,
    type: r.type,
    service,
    category,
    status: managedStatus(state),
    state: state || "unknown",
    sku: [r.sku?.tier, r.sku?.name].filter(Boolean).join(" ") || "—",
    details: [],
    billing: "always",
    portalUrl: portalUrl(r.id),
  };
}

/** Reads what the generic list leaves out; one provider failing spares the rest. */
async function describe(
  r: ArmResource,
  { shares, certificates, backups, neo4jBackups, warnings }: Collected,
): Promise<ManagedService | null> {
  const type = r.type.toLowerCase();
  if (SHOWN_ELSEWHERE.has(type)) return null;
  // The group list (`$expand=provisioningState`) puts the state at the top
  // level and leaves `properties` out; 30 of 40 resources read as unknown
  // while this looked only in `properties` (#1342).
  const listed =
    str(r.provisioningState) || str(obj(r.properties).provisioningState);
  try {
    switch (type) {
      case "microsoft.dbforpostgresql/flexibleservers": {
        const full = await getArmResource(r.id, "2022-12-01");
        const p = obj(full.properties);
        const s = base(full, N.postgres, "data", str(p.state));
        s.sku = full.sku?.name ?? s.sku;
        const b = obj(p.backup);
        const retention = num(b.backupRetentionDays);
        const earliest = str(b.earliestRestoreDate);
        s.details = [
          `PostgreSQL ${str(p.version)}`,
          `${num(obj(p.storage).storageSizeGB) ?? "?"} GB storage`,
          retention === undefined ? "" : `backups kept ${retention} days`,
          "Keycloak, EDC, Vault and the CFM",
        ].filter(Boolean);
        backups.push({
          target: `PostgreSQL (${full.name})`,
          configured: retention !== undefined,
          retentionDays: retention,
          earliestRestore: earliest || undefined,
          note:
            str(b.geoRedundantBackup) === "Enabled"
              ? "automatic, geo-redundant"
              : "automatic, same region",
        });
        s.billing = "office";
        s.adr = "ADR-041";
        return s;
      }
      case "microsoft.eventhub/namespaces": {
        const full = await getArmResource(r.id, "2024-01-01");
        const p = obj(full.properties);
        const s = base(full, N.eventHubs, "data", str(p.status));
        s.sku = `${full.sku?.tier ?? full.sku?.name ?? "?"}, ${
          full.sku?.capacity ?? "?"
        } TU`;
        let hubs: number | undefined;
        try {
          hubs = (await listArmChildren(r.id, "eventhubs", "2024-01-01"))
            .length;
        } catch {
          /* the count is a detail */
        }
        s.details = [
          p.kafkaEnabled === false ? "Kafka endpoint off" : "Kafka endpoint on",
          hubs === undefined ? "" : `${hubs} of 10 event hubs`,
          "the push data plane's broker; cannot be stopped",
        ].filter(Boolean);
        s.adr = "ADR-096";
        return s;
      }
      case "microsoft.storage/storageaccounts": {
        const s = base(r, N.storage, "data", listed);
        s.sku = r.sku?.name ?? s.sku;
        try {
          const found = await listArmChildren(
            r.id,
            "fileServices/default/shares",
            "2023-05-01",
          );
          for (const f of found) {
            shares.push({
              name: f.name,
              quotaGiB: num(obj(f.properties).shareQuota) ?? 0,
            });
          }
          const total = found.reduce(
            (t, f) => t + (num(obj(f.properties).shareQuota) ?? 0),
            0,
          );
          s.details = [`${found.length} file shares, ${total} GiB quota`];
        } catch (err) {
          warnings.push(armWarning(`file shares of ${r.name}`, err));
        }
        // The graph's dumps: a blob container in this account (ADR-107).
        neo4jBackups.push(await readNeo4jBackup(r.name));
        return s;
      }
      case "microsoft.keyvault/vaults": {
        const s = base(r, N.keyVault, "security", listed);
        s.details = ["every app secret as a keyvaultref"];
        s.billing = "usage";
        s.adr = "ADR-036";
        return s;
      }
      case "microsoft.managedidentity/userassignedidentities":
        return {
          ...base(r, N.identity, "security", listed),
          billing: "usage",
        };
      case "microsoft.containerregistry/registries":
        return base(r, N.registry, "platform", listed);
      case "microsoft.operationalinsights/workspaces": {
        const full = await getArmResource(r.id, "2023-09-01");
        const p = obj(full.properties);
        const s = base(full, N.logs, "platform", str(p.provisioningState));
        const quota = num(obj(p.workspaceCapping).dailyQuotaGb);
        s.sku = str(obj(p.sku).name) || s.sku;
        s.details = [
          `${num(p.retentionInDays) ?? "?"} days retention`,
          quota === undefined || quota < 0
            ? "no daily cap"
            : `${quota} GB daily cap`,
        ];
        s.billing = "usage";
        return s;
      }
      case "microsoft.app/managedenvironments": {
        // The custom domains' certificates: ACA's managed ones renew
        // themselves, uploaded ones do not; both are listed with their end.
        // ARM gives a managed one no expirationDate, so its end is read from
        // the certificate the domain presents (#1342).
        for (const [child, kind] of [
          ["managedCertificates", "managed"],
          ["certificates", "uploaded"],
        ] as const) {
          try {
            const found = await listArmChildren(r.id, child, "2024-03-01");
            const read = await Promise.all(
              found.map(async (c) => {
                const p = obj(c.properties);
                const subject =
                  str(p.subjectName) || str(p.subjectNameStr) || c.name;
                const listedEnd = str(p.expirationDate);
                const presented = listedEnd
                  ? null
                  : await presentedCertificateEnd(subject);
                // An expired certificate cannot be read for its date (the
                // handshake refuses it); it has ended by now at the latest,
                // which is enough to put it in front of the operator.
                const expires =
                  listedEnd ||
                  (presented && "end" in presented ? presented.end : "") ||
                  (presented ? new Date().toISOString() : "");
                return { name: c.name, subject, expires, kind, presented };
              }),
            );
            for (const { presented, ...c } of read) {
              if (presented && "expired" in presented) {
                warnings.push(`certificate ${c.subject}: expired`);
              }
              if (c.expires) certificates.push(c);
              else warnings.push(`certificate ${c.subject}: no end date`);
            }
          } catch (err) {
            warnings.push(armWarning(`${child} of ${r.name}`, err));
          }
        }
        return base(r, N.environment, "platform", listed);
      }
      case "microsoft.app/jobs": {
        const full = await getArmResource(r.id, "2024-03-01");
        const c = obj(obj(full.properties).configuration);
        const cron = str(obj(c.scheduleTriggerConfig).cronExpression);
        let last: ArmResource | undefined;
        try {
          const runs = await listArmChildren(r.id, "executions", "2024-03-01");
          last = runs
            .filter((e) => str(obj(e.properties).startTime))
            .sort((a, b) =>
              str(obj(b.properties).startTime).localeCompare(
                str(obj(a.properties).startTime),
              ),
            )[0];
        } catch {
          /* no executions yet */
        }
        const lastState = str(obj(last?.properties).status);
        const s = base(full, N.job, "jobs", lastState || listed);
        s.state = lastState ? `last run ${lastState}` : "never ran";
        s.status =
          lastState === "Failed" ? "failed" : lastState ? "ready" : "unknown";
        s.sku = str(c.triggerType) || "—";
        s.details = [
          cron ? `cron ${cron} (UTC)` : "",
          last ? `last started ${str(obj(last.properties).startTime)}` : "",
        ].filter(Boolean);
        s.billing = "usage";
        return s;
      }
      default:
        return {
          ...base(r, r.type.split("/").pop() ?? r.type, "platform", listed),
          billing: "usage",
        };
    }
  } catch (err) {
    warnings.push(armWarning(r.name, err));
    return base(r, r.type.split("/").pop() ?? r.type, "platform", listed);
  }
}

async function buildManagedResponse(): Promise<ManagedServicesResponse> {
  const timestamp = new Date().toISOString();
  const subscriptionId = azureSubscriptionId();
  const resourceGroup = azureResourceGroup();
  if (!isAzureDeployment() || !subscriptionId || !resourceGroup) {
    // On the compose stacks the same roles are containers (postgres, kafka),
    // and the components tables already list them.
    return {
      timestamp,
      deploymentTarget: isAzureDeployment() ? "azure" : "docker",
      services: [],
      fileShares: [],
      certificates: [],
      backups: [],
      warnings: [],
    };
  }

  const warnings: string[] = [];
  let resources: ArmResource[];
  try {
    resources = await listResourceGroupResources(subscriptionId, resourceGroup);
  } catch (err) {
    return {
      timestamp,
      deploymentTarget: "azure",
      resourceGroup,
      services: [],
      fileShares: [],
      certificates: [],
      backups: [],
      warnings: [armWarning(`ARM list of ${resourceGroup}`, err)],
    };
  }

  const collected: Collected = {
    shares: [],
    certificates: [],
    backups: [],
    neo4jBackups: [],
    warnings,
  };
  const services = (
    await Promise.all(resources.map((r) => describe(r, collected)))
  ).filter((s): s is ManagedService => s !== null);
  const fileShares = collected.shares;
  const certificates = collected.certificates.sort((a, b) =>
    a.expires.localeCompare(b.expires),
  );
  const backups = [
    ...collected.backups,
    pickNeo4jBackup(collected.neo4jBackups),
  ];

  services.sort(
    (a, b) =>
      MANAGED_CATEGORY_ORDER.indexOf(a.category) -
        MANAGED_CATEGORY_ORDER.indexOf(b.category) ||
      a.service.localeCompare(b.service) ||
      a.name.localeCompare(b.name),
  );
  fileShares.sort((a, b) => a.name.localeCompare(b.name));

  return {
    timestamp,
    deploymentTarget: "azure",
    resourceGroup,
    services,
    fileShares,
    certificates,
    backups,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// GET /api/admin/components/managed
// ---------------------------------------------------------------------------

export async function GET() {
  const auth = await requireAuth(["EDC_ADMIN"]);
  if (isAuthError(auth)) return auth;

  const result = await cached(
    "admin-components-managed",
    CACHE_TTL_MS,
    buildManagedResponse,
  );
  return NextResponse.json(result);
}
