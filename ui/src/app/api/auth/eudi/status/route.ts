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
  getPresentationResult,
  walletFetchedRequest,
} from "@/lib/eudi-verifier";
import {
  getTransaction,
  updateTransaction,
  type EudiTransaction,
} from "@/lib/eudi-store";
import { mapPidToPatient, type VerifiedPid } from "@/lib/eudi-patient-map";
import { pidFingerprints, type PidFingerprints } from "@/lib/pid-fingerprint";
import {
  findUsernameByFingerprint,
  pidAccountsAvailable,
  sandboxPatient,
  setFingerprint,
} from "@/lib/pid-link";
import { isSandboxUsername } from "@/lib/sandbox-account";

export const dynamic = "force-dynamic";

/** What the page tells the person when a presentation does not sign them in. */
const NO_RECORD = "No record on this hub belongs to the PID in this wallet.";
const DECLINED = "The wallet did not share a PID this hub can read.";
/** ADR-067: one PID, one account. Two people may share every hashed attribute. */
const TAKEN =
  "This PID is already connected to another account on this hub. Disconnect it there first, or, if that account is not yours, two people may share a name, birth date and place of birth: the hub cannot tell you apart.";
const DEMO_PID =
  "This PID opens one of the hub's demo patients, so it cannot be connected to an account.";
const NOT_LINKABLE =
  "This PID cannot be connected: the wallet did not share a birth date or a place of birth, or this hub does not link wallets.";
const LINK_FAILED = "The hub could not connect the wallet. Try again.";

/**
 * Poll the status of an in-flight EUDI Wallet presentation by `sid`.
 *
 * Returns only a coarse status, never the PID claims, and, while pending,
 * whether the wallet has fetched the request yet.
 *
 * Sign-in (ADR-065, ADR-067): a PID in the name of a demo persona opens that
 * persona's record; any other PID is looked up by its secure hash, and the
 * account that holds it is pinned to the `sid` at assurance high. A PID on no
 * account is refused with `canRegister: true` when it could create one; the
 * hash then waits on the transaction for `POST /api/auth/eudi/register`.
 *
 * Link (ADR-067): the hash is written to the signed-in sandbox account,
 * unless another account holds it (409). The answer is `{ status: "linked" }`.
 *
 * A link written before the place of birth was hashed (ADR-132) is found by
 * its old hash and rewritten with the new one.
 *
 * The PID's attributes stop here: they are read to compute the hash and
 * are neither stored, logged nor answered.
 */
export async function GET(req: Request): Promise<NextResponse> {
  const { searchParams } = new URL(req.url);
  const sid = searchParams.get("sid") ?? "";
  let tx: EudiTransaction | undefined;
  try {
    tx = await getTransaction(sid);
  } catch (err) {
    // The store did not answer, which says nothing about the sign-in.
    console.error(
      "GET /api/auth/eudi/status error:",
      err instanceof Error ? err.message : "unknown",
    );
    return NextResponse.json({ status: "pending" });
  }
  if (!tx) {
    return NextResponse.json(
      { status: "error", error: "unknown or expired session" },
      { status: 404 },
    );
  }
  if (tx.status !== "pending") return settled(tx);
  try {
    const result = await getPresentationResult(tx.transactionId);
    if (result.status === "pending") {
      // Whether the wallet has opened the request, so the page can tell a
      // wallet that has not scanned yet from one that scanned and went quiet.
      if (!tx.walletOpenedAt && (await walletOpened(tx.transactionId))) {
        await updateTransaction(sid, { walletOpenedAt: Date.now() });
        return NextResponse.json({ status: "pending", walletOpened: true });
      }
      return NextResponse.json({
        status: "pending",
        walletOpened: Boolean(tx.walletOpenedAt),
      });
    }
    if (result.status === "failed") {
      console.warn("EUDI presentation not usable:", result.reason);
      return await refuse(sid, DECLINED);
    }
    return tx.purpose === "link"
      ? await link(tx, result.pid)
      : await signIn(tx, result.pid);
  } catch (err) {
    // Transient verifier or Keycloak hiccup: keep the client polling. Only
    // the error's message is logged, never a claim of the PID.
    console.error(
      "GET /api/auth/eudi/status error:",
      err instanceof Error ? err.message : "unknown",
    );
    return NextResponse.json({ status: "pending" });
  }
}

/** The account that holds the PID, by its hash or by the one of ADR-067. */
async function holderOf(
  hashes: PidFingerprints,
): Promise<{ username: string | null; outdated: boolean }> {
  const username = await findUsernameByFingerprint(hashes.current);
  if (username || !hashes.previous) return { username, outdated: false };
  const old = await findUsernameByFingerprint(hashes.previous);
  return { username: old, outdated: old !== null };
}

async function signIn(
  tx: EudiTransaction,
  pid: VerifiedPid,
): Promise<NextResponse> {
  // The demo personas keep their name match (ADR-067 decision 6).
  const persona = mapPidToPatient(pid);
  if (persona) {
    return settle(tx.sid, { status: "completed", verifiedPatient: persona });
  }
  const hashes = pidAccountsAvailable() ? pidFingerprints(pid) : null;
  if (!hashes) return refuse(tx.sid, NO_RECORD);
  const { username, outdated } = await holderOf(hashes);
  if (username && outdated && isSandboxUsername(username)) {
    // The sign-in does not depend on it: the next one tries again.
    await setFingerprint(username, hashes.current).catch((err: unknown) =>
      console.error(
        "PID link not renewed:",
        err instanceof Error ? err.message : "unknown",
      ),
    );
  }
  if (username && isSandboxUsername(username)) {
    return settle(tx.sid, {
      status: "completed",
      verifiedPatient: sandboxPatient(username),
    });
  }
  if (username) return refuse(tx.sid, NO_RECORD);
  // On no account: this PID may create one (ADR-067 decision 5).
  return refuse(tx.sid, NO_RECORD, {
    fingerprint: hashes.current,
    canRegister: true,
  });
}

async function link(
  tx: EudiTransaction,
  pid: VerifiedPid,
): Promise<NextResponse> {
  if (!tx.linkUsername) return refuse(tx.sid, NOT_LINKABLE);
  // Sign-in matches a demo persona by name first, so a link would never be used.
  if (mapPidToPatient(pid)) return refuse(tx.sid, DEMO_PID);
  const hashes = pidAccountsAvailable() ? pidFingerprints(pid) : null;
  if (!hashes) return refuse(tx.sid, NOT_LINKABLE);
  const { username: holder, outdated } = await holderOf(hashes);
  if (holder && holder !== tx.linkUsername) {
    return refuse(tx.sid, TAKEN);
  }
  if (
    (!holder || outdated) &&
    !(await setFingerprint(tx.linkUsername, hashes.current))
  ) {
    return refuse(tx.sid, LINK_FAILED);
  }
  return settle(tx.sid, { status: "completed" });
}

async function walletOpened(transactionId: string): Promise<boolean> {
  try {
    return await walletFetchedRequest(transactionId);
  } catch {
    return false;
  }
}

/**
 * Decides a pending transaction, once: two polls that read the same answer
 * from the verifier may be on two replicas, and the slower one must not undo
 * what followed the faster one, a sign-in or a new account.
 */
async function settle(
  sid: string,
  outcome: Partial<EudiTransaction>,
): Promise<NextResponse> {
  const tx =
    (await updateTransaction(sid, outcome, (t) => t.status === "pending")) ??
    (await getTransaction(sid));
  return tx
    ? settled(tx)
    : NextResponse.json(
        { status: "error", error: "unknown or expired session" },
        { status: 404 },
      );
}

/** Marks the transaction refused, so it never signs in, and answers why. */
function refuse(
  sid: string,
  error: string,
  more: Partial<EudiTransaction> = {},
): Promise<NextResponse> {
  return settle(sid, { status: "error", error, ...more });
}

/** The answer for a transaction decided now or before. */
function settled(tx: EudiTransaction): NextResponse {
  if (tx.status === "completed") {
    return NextResponse.json({
      status: tx.purpose === "link" ? "linked" : "completed",
    });
  }
  return NextResponse.json(
    {
      status: "refused",
      error: tx.error ?? DECLINED,
      ...(tx.canRegister ? { canRegister: true } : {}),
    },
    { status: tx.error === TAKEN ? 409 : 403 },
  );
}
