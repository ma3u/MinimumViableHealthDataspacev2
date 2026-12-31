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
 * Provisioning a participant through CFM (the fork's v0.0.7-mvhd.3, ADR-085,
 * #973), behind the
 * setting CFM_TENANT_URL. Unset, /api/participants provisions with
 * provision.ts as before (ADR-078); set, it asks CFM's Tenant Manager.
 *
 * The Tenant Manager takes a tenant and a participant profile and runs the
 * orchestration scripts/seed-cfm.sh defines: jwtlet, IdentityHub, EDC-V
 * (control plane), siglet, issuer holder, MembershipCredential. This
 * waits until the profile's agents are active or one failed, then finds the
 * control plane context by its DID, so the answer has the shape
 * provisionParticipant() returns.
 *
 * The Tenant Manager disposes what this provisions (DELETE on the participant
 * profile): the fork carries the context id into the dispose orchestration
 * (docs/planning/current/issue-973-cfm-0-0-7-spike.md, round 4).
 */
import { edcClient } from "@/lib/edc";
import { newDidSlug } from "@/lib/cfm-participant";
import { updateContextProperties } from "@/lib/edc/participants";
import {
  ProvisioningError,
  stepErrorDetail,
  type Provisioned,
  type ProvisionStep,
  type Registration,
} from "@/lib/edc/provision";
import { ServiceAnswerError } from "@/lib/backend-error";

// The data plane siglet serves for every participant, as jad/siglet-edc1.toml
// declares it; CFM's siglet agent configures and registers it per context.
const DATA_ENDPOINT =
  process.env.CFM_SIGLET_DATA_ENDPOINT ||
  "http://neo4j-proxy:9090/dataspace/data";

// The DSP profile the EDC-V agent associates with the context, as provision.ts does.
const DSP_PROFILE = process.env.DSP_PROFILE || "http-dsp-profile-2025-1";

const DID_BASE =
  process.env.EDC_DID_BASE ||
  process.env.CFM_DID_BASE ||
  "did:web:identityhub%3A7083";

/** Whether /api/participants provisions through CFM. */
export function cfmProvisioning(): boolean {
  return Boolean(process.env.CFM_TENANT_URL);
}

function settings() {
  const keycloak =
    process.env.KEYCLOAK_INTERNAL_URL ||
    process.env.NEXT_PUBLIC_KEYCLOAK_URL ||
    "http://keycloak:8080";
  const realm = process.env.NEXT_PUBLIC_KEYCLOAK_REALM || "edcv";
  return {
    tenantUrl: (process.env.CFM_TENANT_URL || "").replace(/\/$/, ""),
    tokenUrl: `${keycloak}/realms/${realm}/protocol/openid-connect/token`,
    clientId: process.env.CFM_CLIENT_ID || "cfm-agents",
    clientSecret: process.env.CFM_CLIENT_SECRET || "",
    timeoutMs: Number(process.env.CFM_DEPLOY_TIMEOUT_MS || 90_000),
    pollMs: Number(process.env.CFM_DEPLOY_POLL_MS || 2_000),
  };
}

interface ParticipantProfile {
  id: string;
  identifier?: string;
  error?: boolean;
  errorDetail?: string;
  vpas?: { type: string; state: string }[];
}

type Settings = ReturnType<typeof settings>;
type TenantManager = <T>(path: string, init?: RequestInit) => Promise<T>;

/** A client-credentials token of the cfm-agents client for the Tenant Manager. */
async function cfmToken(s: Settings): Promise<string> {
  const res = await fetch(s.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: s.clientId,
      client_secret: s.clientSecret,
    }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Keycloak answered ${res.status}`);
  return (await res.json()).access_token;
}

function tenantManager(s: Settings, token: string): TenantManager {
  return async <T>(path: string, init?: RequestInit): Promise<T> => {
    const res = await fetch(`${s.tenantUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      cache: "no-store",
    });
    const text = await res.text();
    if (!res.ok) {
      throw new ServiceAnswerError(
        `Tenant Manager ${res.status}: ${text}`,
        res.status,
      );
    }
    return (text ? JSON.parse(text) : {}) as T;
  };
}

/** Provisions one participant through the Tenant Manager. */
export async function provisionThroughCfm(
  r: Registration,
): Promise<Provisioned> {
  const s = settings();
  const did = `${DID_BASE}:${newDidSlug(r.displayName)}`;
  const steps: ProvisionStep[] = [];

  const fail = (step: string, detail: string, unreachable = false) => {
    steps.push({ step, ok: false, detail });
    return new ProvisioningError(
      `${step} failed: ${detail}`,
      steps,
      unreachable,
    );
  };

  let tm: TenantManager;
  try {
    tm = tenantManager(s, await cfmToken(s));
  } catch (err) {
    throw fail("CFM token", stepErrorDetail("CFM token", err));
  }

  let dataspaceProfileId = process.env.CFM_DATASPACE_PROFILE_ID || "";
  try {
    if (!dataspaceProfileId) {
      const profiles = await tm<{ id: string }[]>(
        "/v1alpha1/dataspace-profiles",
      );
      dataspaceProfileId = profiles[0]?.id || "";
    }
    if (!dataspaceProfileId) throw new Error("no dataspace profile");
  } catch (err) {
    const said = err instanceof Error ? err.message : String(err);
    throw fail(
      "CFM dataspace profile",
      stepErrorDetail("CFM dataspace profile", err),
      !said.includes("Tenant Manager"),
    );
  }

  const properties = {
    displayName: r.displayName,
    organization: r.organization || r.displayName,
    role: r.role,
    ehdsParticipantType: r.ehdsParticipantType || r.role,
    registeredAt: new Date().toISOString(),
  };

  let tenantId: string;
  let profileId: string;
  try {
    tenantId = (
      await tm<{ id: string }>("/v1alpha1/tenants", {
        method: "POST",
        body: JSON.stringify({ properties }),
      })
    ).id;
    steps.push({ step: "CFM tenant", ok: true });
    profileId = (
      await tm<ParticipantProfile>(
        `/v1alpha1/tenants/${tenantId}/participant-profiles`,
        {
          method: "POST",
          body: JSON.stringify({
            identifier: did,
            dataspaceProfileIds: [dataspaceProfileId],
            participantRoles: { [dataspaceProfileId]: ["participant"] },
            vpaProperties: {
              "cfm.connector": { dataspaceProfiles: [DSP_PROFILE] },
              "cfm.dataplane": {
                transferTypeMappings: {
                  "HttpData-PULL": {
                    transferType: "HttpData-PULL",
                    endpointType: "HTTP",
                    tokenSource: "provider",
                    endpoint: DATA_ENDPOINT,
                  },
                },
              },
              "cfm.issuer": { id: did },
            },
            properties: {},
          }),
        },
      )
    ).id;
    steps.push({ step: "CFM participant profile", ok: true });
  } catch (err) {
    throw fail(
      "CFM participant profile",
      stepErrorDetail("CFM participant profile", err),
    );
  }

  const deadline = Date.now() + s.timeoutMs;
  let states = "";
  for (;;) {
    const p = await tm<ParticipantProfile>(
      `/v1alpha1/tenants/${tenantId}/participant-profiles/${profileId}`,
    );
    const vpaStates = (p.vpas || []).map((v) => v.state);
    states = (p.vpas || []).map((v) => `${v.type}: ${v.state}`).join(", ");
    if (p.error || vpaStates.includes("error")) {
      // The agent's own report stays in the log (ADR-137).
      if (p.errorDetail) {
        console.error("CFM orchestration failed:", p.errorDetail);
      }
      throw fail("CFM orchestration", `an agent failed: ${states}`);
    }
    if (vpaStates.length > 0 && vpaStates.every((v) => v === "active")) break;
    if (Date.now() > deadline) {
      throw fail("CFM orchestration", `still pending: ${states}`);
    }
    await new Promise((resolve) => setTimeout(resolve, s.pollMs));
  }
  steps.push({ step: "CFM orchestration", ok: true, detail: states });

  const contexts =
    await edcClient.management<{ "@id"?: string; identity?: string }[]>(
      "/v5/participants",
    );
  const contextId =
    (Array.isArray(contexts) ? contexts : []).find((c) => c.identity === did)?.[
      "@id"
    ] || "";
  if (!contextId) {
    throw fail("control plane context", `no context for ${did}`);
  }
  steps.push({ step: "control plane context", ok: true });

  // CFM's EDC-V agent creates the context without properties. The hub's
  // participant list shows these, and /api/participants/{id} removes only a
  // context that carries registeredAt, so they are written here, as
  // provision.ts writes them when it creates the context.
  try {
    await updateContextProperties(contextId, properties);
    steps.push({ step: "context properties", ok: true });
  } catch (err) {
    steps.push({
      step: "context properties",
      ok: false,
      detail: stepErrorDetail("context properties", err),
    });
  }
  return { contextId, did, steps };
}

/** What CFM's Tenant Manager holds for one participant, by its DID. */
export interface CfmState {
  tenantId: string;
  profileId: string;
  /**
   * active: every agent deployed; pending: deploying or disposing; disposed:
   * removed; error: an agent failed (detail says which).
   */
  state: "active" | "pending" | "disposed" | "error";
  detail?: string;
}

/**
 * Which agents failed, by type and state; the agent's own report goes to the
 * log, never into the participant list (ADR-137).
 */
function failedAgents(p: ParticipantProfile): { detail?: string } {
  if (!p.error && !(p.vpas ?? []).some((v) => v.state === "error")) return {};
  if (p.errorDetail) {
    console.error("CFM profile %s reports an error:", p.id, p.errorDetail);
  }
  const failed = (p.vpas ?? [])
    .filter((v) => v.state === "error")
    .map((v) => v.type);
  return {
    detail: failed.length
      ? `failed: ${failed.join(", ")}`
      : "the profile reports an error",
  };
}

function profileState(p: ParticipantProfile): CfmState["state"] {
  const states = (p.vpas ?? []).map((v) => v.state);
  if (p.error || states.includes("error")) return "error";
  if (states.length > 0 && states.every((s) => s === "disposed")) {
    return "disposed";
  }
  if (states.length > 0 && states.every((s) => s === "active")) return "active";
  return "pending";
}

/**
 * The Tenant Manager's participant profiles, by DID, so the participant list
 * can say which contexts CFM provisioned and in what state (ADR-085 step 3).
 * Of several profiles for one DID, a live one wins over a disposed one.
 * Throws when the Tenant Manager cannot be asked; the caller lists the
 * contexts without CFM's view then.
 */
export async function cfmStatesByDid(): Promise<Map<string, CfmState>> {
  const s = settings();
  const tm = tenantManager(s, await cfmToken(s));
  const byDid = new Map<string, CfmState>();
  for (const tenant of await tm<{ id: string }[]>("/v1alpha1/tenants")) {
    const profiles = await tm<ParticipantProfile[]>(
      `/v1alpha1/tenants/${tenant.id}/participant-profiles`,
    );
    for (const p of profiles) {
      if (!p.identifier) continue;
      const state: CfmState = {
        tenantId: tenant.id,
        profileId: p.id,
        state: profileState(p),
        ...failedAgents(p),
      };
      const known = byDid.get(p.identifier);
      if (!known || known.state === "disposed") byDid.set(p.identifier, state);
    }
  }
  return byDid;
}

/**
 * Removes the participant's tenant and profile from CFM, best effort. CFM
 * 0.0.7's dispose reaches no agent with the context id
 * (docs/planning/current/issue-973-cfm-0-0-7-spike.md), so it removes nothing
 * on the stack; the hub removes that itself (remove-participant.ts). This only
 * keeps the Tenant Manager from listing a participant that is gone. A step
 * that fails is reported, never thrown.
 */
export async function removeFromCfm(did: string): Promise<ProvisionStep[]> {
  const s = settings();
  const steps: ProvisionStep[] = [];
  let tm: TenantManager;
  try {
    tm = tenantManager(s, await cfmToken(s));
  } catch (err) {
    return [
      {
        step: "CFM token",
        ok: false,
        detail: stepErrorDetail("CFM token", err),
      },
    ];
  }
  let found = false;
  try {
    for (const tenant of await tm<{ id: string }[]>("/v1alpha1/tenants")) {
      const profiles = await tm<ParticipantProfile[]>(
        `/v1alpha1/tenants/${tenant.id}/participant-profiles`,
      );
      const mine = profiles.filter((p) => p.identifier === did);
      if (mine.length === 0) continue;
      found = true;
      for (const p of mine) {
        try {
          await tm(
            `/v1alpha1/tenants/${tenant.id}/participant-profiles/${p.id}`,
            { method: "DELETE" },
          );
          steps.push({ step: "CFM participant profile", ok: true });
        } catch (err) {
          steps.push({
            step: "CFM participant profile",
            ok: false,
            detail: stepErrorDetail("CFM participant profile", err),
          });
        }
      }
      if (mine.length === profiles.length) {
        try {
          await tm(`/v1alpha1/tenants/${tenant.id}`, { method: "DELETE" });
          steps.push({ step: "CFM tenant", ok: true });
        } catch (err) {
          steps.push({
            step: "CFM tenant",
            ok: false,
            detail: stepErrorDetail("CFM tenant", err),
          });
        }
      }
    }
  } catch (err) {
    steps.push({
      step: "CFM tenants",
      ok: false,
      detail: stepErrorDetail("CFM tenants", err),
    });
  }
  if (!found && steps.length === 0) {
    steps.push({
      step: "CFM participant profile",
      ok: true,
      detail: "none for this DID",
    });
  }
  return steps;
}
