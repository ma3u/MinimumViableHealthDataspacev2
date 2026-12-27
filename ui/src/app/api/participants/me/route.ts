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
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { listDemo, DEMO_ONBOARDING_SCOPE } from "@/lib/demo-records";
import { listTenantViews } from "@/lib/edc/participants";
import {
  EXCHANGE_ROLES,
  actsAs,
  actsAsEveryContext,
} from "@/lib/edc/own-context";

export const dynamic = "force-dynamic";

/**
 * GET /api/participants/me: the participant contexts the session may act as,
 * in the tenant shape the onboarding and settings pages read (ADR-129): those
 * of its own organisation, or every context for EDC_ADMIN. A participant is
 * its control plane context (ADR-078, CFM's tenants are gone), each listed
 * with whether the issuer has delivered its MembershipCredential yet.
 *
 * Registrations this process recorded without provisioning them come first,
 * and an unreachable control plane yields just those rather than a 502
 * (issue #203).
 */
export async function GET() {
  const auth = await requireAuth(EXCHANGE_ROLES);
  if (isAuthError(auth)) return auth;

  // A registration recorded here has no context yet, so no organisation acts
  // as it: only the operator sees it.
  const demoTenants = actsAsEveryContext(auth.session.roles)
    ? await listDemo("participant", DEMO_ONBOARDING_SCOPE)
    : [];

  try {
    // The session's own contexts, or every one for an operator (ADR-129).
    // Newest registration first: the page reloads this list right after
    // submitting, and the one just submitted is the one to show.
    const views = (
      await listTenantViews((ctx) =>
        actsAs(auth.session, ctx.identity ?? ctx.participantId),
      )
    ).sort((a, b) =>
      (b.properties.registeredAt ?? "").localeCompare(
        a.properties.registeredAt ?? "",
      ),
    );
    return NextResponse.json([...demoTenants, ...views]);
  } catch (err) {
    // The page renders a non-ok answer as an empty list and says nothing, so
    // returning what we do have, rather than a 502, is both more honest and
    // more useful.
    console.warn("Control plane unavailable, listing demo tenants:", err);
    return NextResponse.json(demoTenants);
  }
}
