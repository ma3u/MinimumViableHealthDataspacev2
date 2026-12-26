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
 * In-flight EUDI Wallet OpenID4VP login transactions, kept for five minutes
 * and keyed by an opaque server-issued session id (`sid`).
 *
 * The `sid` is the only handle the browser ever sees — the verifier-side
 * transaction id, the nonce, and (once verified) the resolved patient identity
 * never leave the server. The browser polls `GET /api/auth/eudi/status?sid=…`
 * and, on completion, calls `signIn("eudi-wallet", { sid })`; the Credentials
 * provider re-reads the pinned, server-verified result for that `sid`.
 *
 * Every replica sees every transaction (lib/shared-state.ts, ADR-126), so the
 * start, each poll and the sign-in may reach different ones. Until then the
 * transactions were in one replica's memory, and the ingress needed sticky
 * sessions to find it again (#708).
 */
import { randomUUID, randomBytes } from "crypto";
import type { AssuranceLevel } from "@/lib/assurance";
import { changeState, readState } from "@/lib/shared-state";

export type EudiTxStatus = "pending" | "completed" | "error";

export interface EudiVerifiedPatient {
  /** username key matching DEMO_PERSONAS / PATIENT_RESOURCE_MAP (e.g. "patient1") */
  username: string;
  /** display name — the verified wallet holder's name when available */
  displayName: string;
  roles: string[];
  /** the sign-in's eIDAS level: high for a PID, low for the simulated wallet (#708) */
  assurance: AssuranceLevel;
}

/**
 * What a presentation is for (ADR-067): to sign in, or to link the PID to the
 * signed-in sandbox account.
 */
export type EudiPurpose = "signin" | "link";

export interface EudiTransaction {
  sid: string;
  /** "signin" unless the start route was asked to link */
  purpose: EudiPurpose;
  /** the signed-in account a link is for; set only when purpose is "link" */
  linkUsername?: string;
  /**
   * The PID's secure hash (ADR-067), kept only for the register step after a
   * sign-in found no account, and dropped with the transaction. Never a name
   * or a birth date: those are not stored anywhere.
   */
  fingerprint?: string;
  /** true when a sign-in found no account and the PID may create one */
  canRegister?: boolean;
  /** verifier-side transaction / presentation id */
  transactionId: string;
  /** anti-replay nonce echoed by the wallet's presentation */
  nonce: string;
  status: EudiTxStatus;
  createdAt: number;
  /** pinned only after the verifier confirms a valid presentation */
  verifiedPatient?: EudiVerifiedPatient;
  /** when the verifier first saw the wallet fetch the request (#708) */
  walletOpenedAt?: number;
  /** true once a session has been minted from this sid (single-use) */
  consumed?: boolean;
  error?: string;
}

const TTL_MS = 5 * 60 * 1000;
const KIND = "eudi";

const expired = (tx: EudiTransaction) => tx.createdAt < Date.now() - TTL_MS;

/** Opaque browser-facing id. */
export function newSid(): string {
  return randomUUID();
}

/** Anti-replay nonce for the OpenID4VP request. */
export function newNonce(): string {
  return randomBytes(24).toString("base64url");
}

export async function putTransaction(
  tx: Omit<EudiTransaction, "status" | "createdAt" | "purpose"> &
    Partial<Pick<EudiTransaction, "status" | "createdAt" | "purpose">>,
): Promise<EudiTransaction> {
  const full: EudiTransaction = {
    status: "pending",
    createdAt: Date.now(),
    purpose: "signin",
    ...tx,
  };
  await changeState<EudiTransaction>(KIND, full.sid, () => full, TTL_MS);
  return full;
}

export async function getTransaction(
  sid: string,
): Promise<EudiTransaction | undefined> {
  const tx = await readState<EudiTransaction>(KIND, sid);
  return tx && !expired(tx) ? tx : undefined;
}

/**
 * Applies the patch, if `when` holds for the transaction as it is at the
 * moment of the write: of two requests that each want to be the one, on
 * whichever replica, only one is. Undefined when it does not hold, or when
 * there is no such transaction.
 */
export async function updateTransaction(
  sid: string,
  patch: Partial<EudiTransaction>,
  when: (tx: EudiTransaction) => boolean = () => true,
): Promise<EudiTransaction | undefined> {
  return changeState<EudiTransaction>(KIND, sid, (tx) =>
    tx && !expired(tx) && when(tx) ? { ...tx, ...patch } : undefined,
  );
}
