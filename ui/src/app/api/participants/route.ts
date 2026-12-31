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
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { EXCHANGE_ROLES, actsAs } from "@/lib/edc/own-context";
import { PROVISIONING_HOURS } from "@/lib/provisioning";
import { provisionParticipant, ProvisioningError } from "@/lib/edc/provision";
import {
  cfmProvisioning,
  cfmStatesByDid,
  provisionThroughCfm,
  type CfmState,
} from "@/lib/edc/cfm-provision";
import {
  listContexts,
  contextNames,
  type HubContext,
} from "@/lib/edc/participants";
import { promises as fs } from "fs";
import path from "path";
import { serviceErrorSummary } from "@/lib/backend-error";

export const dynamic = "force-dynamic";

/**
 * GET /api/participants — List all participant contexts (EDC-V Management API)
 * with their display names: the context's own properties for a participant
 * onboarded through the hub, the seeded five's names otherwise (ADR-078).
 * Every context is listed, as the counterparties a session negotiates with;
 * `mayActAs` says which of them the session may act as (ADR-129), and the
 * pages offer only those as "your participant".
 */
export async function GET() {
  const auth = await requireAuth(EXCHANGE_ROLES);
  if (isAuthError(auth)) return auth;
  const mayActAs = (identity: unknown) =>
    actsAs(auth.session, typeof identity === "string" ? identity : null);

  try {
    const participants = await listContexts();

    // Enrich each participant with a displayName. ACTIVATED contexts win, so
    // the stale CREATED ones a re-seed leaves on the compose stack stay hidden.
    // When none is ACTIVATED, the CREATED ones are the real contexts: on Azure
    // all of them have stayed CREATED since the 2026-10-28 re-seed and still
    // answer DSP catalog requests. Dropping them served the compose stack's
    // mock participants, whose ids and DIDs do not exist there, so every
    // catalog request fell back to the demo catalogue (#876).
    const all = participants;
    const stateOf = (p: HubContext) => p.state;
    const activated = all.filter((p) => stateOf(p) === "ACTIVATED");
    const usable = activated.length
      ? activated
      : all.filter((p) => stateOf(p) === "CREATED");
    if (!activated.length && usable.length) {
      console.warn(
        `Management API answered with no ACTIVATED participant context; ` +
          `using ${usable.length} CREATED context(s) (#876).`,
      );
    }
    // With CFM_TENANT_URL set, each context also says what CFM holds for it
    // (ADR-085 step 3): `cfm` is its profile's state, or null for a context
    // CFM did not provision, such as the seeded five. A Tenant Manager that
    // does not answer leaves `cfm` out rather than failing the list.
    let cfm: Map<string, CfmState> | undefined;
    if (cfmProvisioning()) {
      try {
        cfm = await cfmStatesByDid();
      } catch (err) {
        console.warn(
          "CFM Tenant Manager not reachable; listing without it:",
          err,
        );
      }
    }
    const enriched = usable.map((p) => {
      const { did, slug, displayName, role } = contextNames(p);
      return {
        ...p,
        participantId: p["@id"],
        displayName,
        role,
        slug,
        identity: did,
        mayActAs: mayActAs(did),
        ...(cfm ? { cfm: (did && cfm.get(did)) || null } : {}),
      };
    });

    if (enriched.length > 0) {
      return NextResponse.json(enriched);
    }

    // Say which of the two very different cases this is. Both used to end in
    // the same mock fallback and the same shrug of a log line, which is how
    // the live site listed fixtures for months without anyone noticing
    // (#317). "The API answered and nothing is activated" is a seeding or
    // lifecycle problem; "the API did not answer" is a transport one.
    const total = participants.length;
    if (total > 0) {
      const states = [
        ...new Set(participants.map((p) => p.state ?? "unknown")),
      ].sort();
      console.warn(
        `Management API answered with ${total} participant context(s), none ACTIVATED ` +
          `or CREATED (states: ${states.join(", ")}). Serving mock data.`,
      );
    } else {
      console.warn(
        "Management API answered with an empty participant list. Serving mock data. " +
          "The control plane holds no contexts; see #316 for how they are seeded.",
      );
    }
  } catch (err) {
    // A throw here is transport, not state: a wrong port or a wrong API
    // version segment both land in this branch (#307, #317).
    console.error(
      "Management API unreachable, serving mock data. Check EDC_MANAGEMENT_URL " +
        "(the Management API is on the control plane's 8081, not the ingress " +
        "FQDN) and EDC_MGMT_API_VERSION (the deployment serves v4alpha):",
      err,
    );
  }

  // Fall back to bundled mock data so the UI works offline / pre-seed
  try {
    const mockPath = path.join(
      process.cwd(),
      "public",
      "mock",
      "participants.json",
    );
    const raw = await fs.readFile(mockPath, "utf-8");
    const mock = JSON.parse(raw);
    console.warn("Serving mock participants");
    return NextResponse.json(
      Array.isArray(mock)
        ? mock.map((m: Record<string, unknown>) => ({
            ...m,
            mayActAs: mayActAs(m.identity),
          }))
        : mock,
    );
  } catch {
    // Mock file not available either
  }

  return NextResponse.json(
    { error: "Failed to list participants" },
    { status: 502 },
  );
}

/**
 * POST /api/participants — Provision a participant on the control plane.
 *
 * Body: { displayName, organization, role, ehdsParticipantType }
 *
 * EDC_ADMIN only, as the onboarding page it serves (ADR-137): the hub
 * provisions with its own service token, and the context it creates is one
 * every session of that organisation then acts as.
 *
 * The hub provisions it itself, without CFM (ADR-078, lib/edc/provision.ts):
 * control plane context, IdentityHub participant with DID and key, context
 * config and DSP profile, data plane, issuer holder, and a MembershipCredential
 * requested over DCP. A failed step undoes the ones before it, so the answer is
 * a whole participant or none. The credential arrives a few seconds later;
 * /api/participants/me says when it has.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAuth(["EDC_ADMIN"]);
  if (isAuthError(auth)) return auth;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const displayName = str(body.displayName);
  const role = str(body.role);
  if (!displayName || !role) {
    return NextResponse.json(
      { error: "displayName and role are required" },
      { status: 400 },
    );
  }

  try {
    // CFM_TENANT_URL set: through CFM's Tenant Manager (ADR-085); else the
    // hub provisions the participant itself (ADR-078).
    const provision = cfmProvisioning()
      ? provisionThroughCfm
      : provisionParticipant;
    const { contextId, did, steps } = await provision({
      displayName,
      organization: str(body.organization),
      role,
      ehdsParticipantType: str(body.ehdsParticipantType),
    });
    return NextResponse.json(
      {
        tenantId: contextId,
        participantId: contextId,
        did,
        displayName,
        role,
        status: "provisioning",
        provisioned: true,
        steps,
      },
      { status: 201 },
    );
  } catch (err) {
    // A control plane that does not answer is a stopped stack (off hours,
    // ADR-053), not a refused registration: say so and record nothing.
    if (err instanceof ProvisioningError && err.unreachable) {
      return NextResponse.json(
        {
          error: "The provisioning stack is not running",
          detail:
            "The control plane did not answer, so nothing was registered. " +
            `${PROVISIONING_HOURS} Please register again then.`,
          upstreamError: err.message,
        },
        { status: 503 },
      );
    }
    // Detail first: "Failed to create participant" on its own reads as though
    // the form input were at fault (issue #203). The steps say what was
    // created and undone.
    console.error("Failed to create participant:", err);
    return NextResponse.json(
      {
        error: "Failed to create participant",
        // A ProvisioningError says which step failed in the hub's words;
        // anything else is a backend's, whose text stays in the log
        // (ADR-137).
        detail:
          err instanceof ProvisioningError
            ? err.message
            : serviceErrorSummary("the provisioning stack", err),
        ...(err instanceof ProvisioningError ? { steps: err.steps } : {}),
      },
      { status: 502 },
    );
  }
}
