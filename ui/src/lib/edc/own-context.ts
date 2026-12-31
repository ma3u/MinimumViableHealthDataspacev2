/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { promises as fs } from "fs";
import path from "path";
import { NextResponse } from "next/server";
import type { Role } from "@/lib/auth";
import type { AuthSession } from "@/lib/auth-guard";
import { identityOfContext, type ContextRow } from "@/lib/edc/context-lookup";
import { userToParticipantId } from "@/lib/odrl-engine";
import { didFromCounterParty } from "@/lib/permit-gate";
import { isTestIdentity } from "@/lib/test-identity";

/**
 * Which participant context a session may act as (ADR-129).
 *
 * The hub calls the control plane's management API with its own service
 * token, and that token reaches every participant context. The connector
 * cannot tell for whom a request is made, so the hub decides, here and only
 * here. A route that takes a `participantId` acts as that context: it gates
 * with `requireAuth(EXCHANGE_ROLES)`, checks the id with
 * `refuseNonPlainIds()`, then asks `refuseForeignContext()` before the id
 * reaches a connector path, a kept read or a demo record.
 *
 * A session belongs to the organisation its login maps to
 * (`userToParticipantId()`, lib/odrl-engine.ts). A context belongs to the
 * organisation its identity names: `did:web:identityhub%3A7083:pharmaco` is
 * PharmaCo's on every deployment, whatever the host. A session acts as any
 * context of its own organisation, however many that organisation has.
 * EDC_ADMIN operates the hub and acts as any context. A login that maps to
 * no organisation, and a forged test login (`did:web:ci.test:...`, which by
 * design names none), act as no context.
 */

/**
 * The roles that take part in the exchange: every role but PATIENT. A
 * patient is a citizen, not a participant of the data space, and has no
 * Exchange pages (components/Navigation.tsx); EDC_USER_PARTICIPANT, which
 * every participant role implies, holds them.
 */
export const EXCHANGE_ROLES: Role[] = [
  "EDC_ADMIN",
  "EDC_USER_PARTICIPANT",
  "DATA_HOLDER",
  "DATA_USER",
  "HDAB_AUTHORITY",
  "TRUST_CENTER_OPERATOR",
];

/** EDC_ADMIN operates the hub and acts as every participant context. */
export function actsAsEveryContext(roles: readonly string[]): boolean {
  return roles.includes("EDC_ADMIN");
}

/**
 * The organisation a session acts for: the participant DID its login maps
 * to. Null for a login that maps to none and for a forged test login.
 */
export function sessionOrganisation(session: AuthSession): string | null {
  const user = session.user;
  const login = user?.email ?? user?.name ?? user?.id;
  if (!login) return null;
  const did = userToParticipantId(login, session.roles);
  if (did.startsWith("did:web:unknown:") || isTestIdentity(did)) return null;
  return did;
}

/**
 * The organisation a context's identity names, as the graph knows it, or
 * null when it names none. The same reading decides whose permit a transfer
 * is checked against (`app/api/transfers/route.ts`).
 */
function organisationOfIdentity(
  identity: string | null | undefined,
): string | null {
  return didFromCounterParty(identity);
}

/** Whether a session may act as a context with this identity. */
export function actsAs(
  session: AuthSession,
  identity: string | null | undefined,
): boolean {
  if (actsAsEveryContext(session.roles)) return true;
  const own = sessionOrganisation(session);
  return own !== null && organisationOfIdentity(identity) === own;
}

/**
 * The bundled participants (public/mock/participants.json): the list
 * `GET /api/participants` serves when the control plane does not answer, and
 * the one the pages then name their contexts from.
 */
async function bundledIdentity(id: string): Promise<string | null> {
  try {
    const raw = await fs.readFile(
      path.join(process.cwd(), "public", "mock", "participants.json"),
      "utf-8",
    );
    const rows = JSON.parse(raw) as ContextRow[];
    const row = Array.isArray(rows)
      ? rows.find((r) => r["@id"] === id)
      : undefined;
    return row?.identity ?? null;
  } catch {
    return null;
  }
}

/**
 * The identity of a context id: what the control plane holds for it, else,
 * when the control plane does not name it or does not answer, the bundled
 * participant with that id. Null when neither names it.
 */
export async function identityOfContextId(id: string): Promise<string | null> {
  let identity: string | null = null;
  try {
    identity = await identityOfContext(id);
  } catch {
    // The control plane did not answer; the bundled list may still name it.
  }
  return identity ?? (await bundledIdentity(id));
}

/** The organisation of a context id, or null when none is known. */
async function organisationOfContext(id: string): Promise<string | null> {
  return organisationOfIdentity(await identityOfContextId(id));
}

/**
 * The organisation a session acts for in a context it may act as, whose data
 * permit counts for what it does there: its own organisation for a
 * participant, since `refuseForeignContext()` has checked the context is
 * that organisation's; the context's organisation for an operator, who acts
 * as whichever context it names. Null when none is known. Nothing in the
 * request names it.
 */
export async function organisationActingAs(
  session: AuthSession,
  participantId: string,
): Promise<string | null> {
  if (!actsAsEveryContext(session.roles)) return sessionOrganisation(session);
  try {
    return await organisationOfContext(participantId);
  } catch {
    return null;
  }
}

/**
 * The 403 for a session that names a participant context of another
 * organisation, or one no organisation is known for; null when the session
 * may act as it. The id is not repeated in the answer.
 */
export async function refuseForeignContext(
  session: AuthSession,
  participantId: string,
): Promise<NextResponse | null> {
  if (actsAsEveryContext(session.roles)) return null;
  if (
    sessionOrganisation(session) !== null &&
    actsAs(session, await identityOfContextId(participantId))
  ) {
    return null;
  }
  return NextResponse.json(
    {
      error: "Forbidden",
      reason:
        "A session acts only as a participant context of its own organisation",
    },
    { status: 403 },
  );
}
