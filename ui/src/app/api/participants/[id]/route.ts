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
import { updateContextProperties } from "@/lib/edc/participants";
import {
  removeParticipant,
  ParticipantNotFound,
  RemovalRefused,
} from "@/lib/edc/remove-participant";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { refuseNonPlainIds } from "@/lib/edc/path-id";
import { EXCHANGE_ROLES, refuseForeignContext } from "@/lib/edc/own-context";
import { connectorErrorSummary } from "@/lib/edc/caller-error";

export const dynamic = "force-dynamic";

/**
 * The properties a participant changes about itself: the contact details the
 * settings page edits. The others (`role`, `ehdsParticipantType`,
 * `registeredAt`, the CFM ids) are set when the hub provisions the context,
 * and `registeredAt` is what makes a context removable, so no caller changes
 * them, an operator neither (ADR-137).
 */
const EDITABLE_PROPERTIES: readonly string[] = [
  "displayName",
  "organization",
  "contactPerson",
  "email",
  "phone",
  "address",
  "city",
  "postalCode",
  "country",
  "website",
];

/** Long enough for a street address, short enough to keep the context small. */
const MAX_PROPERTY_LENGTH = 512;

/** The properties to write, or the answer that refuses them. */
function editableProperties(
  body: unknown,
): Record<string, string> | NextResponse {
  const properties =
    body && typeof body === "object"
      ? (body as { properties?: unknown }).properties
      : undefined;
  if (
    !properties ||
    typeof properties !== "object" ||
    Array.isArray(properties) ||
    Object.keys(properties).length === 0
  ) {
    return NextResponse.json({ error: "Missing properties" }, { status: 400 });
  }
  const entries = Object.entries(properties as Record<string, unknown>);
  const refused = entries
    .map(([key]) => key)
    .filter((key) => !EDITABLE_PROPERTIES.includes(key));
  if (refused.length > 0) {
    return NextResponse.json(
      {
        error:
          "Only a participant's contact details can be changed here, not: " +
          refused
            .slice(0, 5)
            .map((key) => key.slice(0, 64))
            .join(", "),
      },
      { status: 400 },
    );
  }
  if (
    entries.some(
      ([, value]) =>
        typeof value !== "string" || value.length > MAX_PROPERTY_LENGTH,
    )
  ) {
    return NextResponse.json(
      {
        error: `Each property is text of at most ${MAX_PROPERTY_LENGTH} characters`,
      },
      { status: 400 },
    );
  }
  return Object.fromEntries(entries) as Record<string, string>;
}

/**
 * PATCH /api/participants/[id]: update a participant's contact details, kept
 * on its control plane context (ADR-078). A session changes its own
 * organisation's contexts, EDC_ADMIN any (ADR-129), and only the properties
 * in EDITABLE_PROPERTIES (ADR-137).
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(EXCHANGE_ROLES);
  if (isAuthError(auth)) return auth;

  try {
    const { id } = await params;
    // The id goes into the context's management path, `.` and `..` included.
    const refused = refuseNonPlainIds({ id });
    if (refused) return refused;
    // The session's own context, or any for an operator (ADR-129).
    const foreign = await refuseForeignContext(auth.session, id);
    if (foreign) return foreign;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const properties = editableProperties(body);
    if (properties instanceof NextResponse) return properties;

    await updateContextProperties(id, properties);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Failed to PATCH participant:", err);
    return NextResponse.json(
      { error: "Failed to update participant" },
      { status: 502 },
    );
  }
}

/**
 * DELETE /api/participants/[id] — Remove a participant registered through
 * /onboarding: issuer holder, siglet mapping, IdentityHub participant, control
 * plane context, and with CFM_TENANT_URL set its CFM tenant (ADR-085 step 3).
 * EDC_ADMIN only. A seeded participant is refused (409), nothing touched.
 */
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(["EDC_ADMIN"]);
  if (isAuthError(auth)) return auth;

  const { id } = await params;
  const refused = refuseNonPlainIds({ id });
  if (refused) return refused;
  try {
    const { contextId, did, steps } = await removeParticipant(id);
    const complete = steps.every((s) => s.ok);
    return NextResponse.json(
      { removed: contextId, did, complete, steps },
      { status: 200 },
    );
  } catch (err) {
    if (err instanceof ParticipantNotFound) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    if (err instanceof RemovalRefused) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    console.error("Failed to remove participant:", err);
    return NextResponse.json(
      {
        error: "Failed to remove participant",
        // Reading the context is the connector's; its message stays in the
        // log (ADR-137).
        detail: connectorErrorSummary(err),
      },
      { status: 502 },
    );
  }
}
