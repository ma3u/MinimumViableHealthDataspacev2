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
 * What the operator may do about a credential that ran out or is about to,
 * and who finishes it. Shared by /api/credentials/actions and the pages, so
 * nothing here imports a server module.
 *
 * The operator (EDC_ADMIN) runs the issuer, so it renews what the issuer
 * issues on its own (membership). An EHDS attestation is the access body's
 * (HDAB_AUTHORITY): a data quality label (Art. 78) is reassessed, and a
 * purpose credential's permit is the access body's to revoke. The operator
 * only passes those on, and the access body closes them on /compliance.
 * Nothing deletes a credential: an expired one is evidence.
 */

const CREDENTIAL_ACTIONS = [
  "reassess",
  "flag-permit",
  "renew",
  "snooze",
] as const;
export type CredentialAction = (typeof CREDENTIAL_ACTIONS)[number];

export const CREDENTIAL_ACTION_LABELS: Record<CredentialAction, string> = {
  reassess: "Request reassessment",
  "flag-permit": "Flag the permit",
  renew: "Renew",
  snooze: "Snooze",
};

/** The access body finishes a request; the operator's own ones are done at once. */
export const ACTION_ASSIGNEE: Record<
  CredentialAction,
  "HDAB_AUTHORITY" | "EDC_ADMIN"
> = {
  reassess: "HDAB_AUTHORITY",
  "flag-permit": "HDAB_AUTHORITY",
  renew: "EDC_ADMIN",
  snooze: "EDC_ADMIN",
};

/**
 * The credential types a participant asks the issuer for itself, and that
 * the hub's issuer renews on its own (DCP). A data quality label or a purpose
 * credential follows the access body's assessment, not a request (ADR-137).
 */
export const SELF_REQUESTED: readonly string[] = [
  "MembershipCredential",
  "EHDSParticipantCredential",
];

/** The credential types the hub's issuer renews on its own (DCP). */
const RENEWABLE = new Set(SELF_REQUESTED);

export function actionsFor(credentialType: string): CredentialAction[] {
  if (credentialType === "DataQualityLabelCredential") {
    return ["reassess", "snooze"];
  }
  if (credentialType === "DataProcessingPurposeCredential") {
    return ["flag-permit", "snooze"];
  }
  if (RENEWABLE.has(credentialType)) {
    return ["renew", "snooze"];
  }
  return ["snooze"];
}

/** A snooze lasts at most this long; past it the item is back. */
export const MAX_SNOOZE_DAYS = 90;

export interface CredentialActionRecord {
  actionId: string;
  credentialId: string;
  credentialType: string;
  action: CredentialAction;
  status: "open" | "done" | "failed";
  reason: string;
  requestedBy: string;
  requestedAt: string;
  /** Snooze: the item is hidden until then. */
  until?: string | null;
  /** Flag-permit: the holder's approved permits found when it was raised. */
  permitIds?: string[];
  assigneeRole: "HDAB_AUTHORITY" | "EDC_ADMIN";
  closedBy?: string | null;
  closedAt?: string | null;
  resolution?: string | null;
}

export interface CredentialActionsResponse {
  actions: CredentialActionRecord[];
}

/** The validation both the route and the form apply. Null when fine. */
export function invalidAction(
  input: {
    credentialType: string;
    action: string;
    reason: string;
    until?: string | null;
  },
  now: Date,
): string | null {
  if (!(CREDENTIAL_ACTIONS as readonly string[]).includes(input.action)) {
    return "Unknown action";
  }
  if (
    !actionsFor(input.credentialType).includes(input.action as CredentialAction)
  ) {
    return `${input.action} does not apply to a ${input.credentialType}`;
  }
  if (input.reason.trim().length < 5) {
    return "A reason of at least 5 characters is required: it goes on the audit trail";
  }
  if (input.action === "snooze") {
    const until = Date.parse(input.until ?? "");
    if (Number.isNaN(until) || until <= now.getTime()) {
      return "A snooze needs a date in the future";
    }
    if (until - now.getTime() > MAX_SNOOZE_DAYS * 86_400_000) {
      return `A snooze lasts at most ${MAX_SNOOZE_DAYS} days`;
    }
  }
  return null;
}

/** Whether an item is hidden right now by a snooze. */
export function isSnoozed(
  credentialId: string,
  actions: CredentialActionRecord[],
  now: Date,
): boolean {
  return actions.some(
    (a) =>
      a.credentialId === credentialId &&
      a.action === "snooze" &&
      a.status === "done" &&
      !!a.until &&
      Date.parse(a.until) > now.getTime(),
  );
}

/** The newest action that is not a snooze, to show beside the item. */
export function latestAction(
  credentialId: string,
  actions: CredentialActionRecord[],
): CredentialActionRecord | undefined {
  return actions
    .filter((a) => a.credentialId === credentialId && a.action !== "snooze")
    .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))[0];
}

/**
 * A credential's status as of now: past its expiry it is expired, whatever
 * the store says. The graph kept "active" on credentials that ran out months
 * ago, and every list showed them as valid.
 */
export function effectiveStatus(
  stored: string | null | undefined,
  expiresAt: string | null | undefined,
  now: Date,
): string {
  // A revocation or suspension says more than the date does.
  if (stored && /^(revoked|suspended)$/i.test(stored)) {
    return stored;
  }
  const t = Date.parse(expiresAt ?? "");
  if (!Number.isNaN(t) && t <= now.getTime()) {
    return "expired";
  }
  return stored ?? "unknown";
}
