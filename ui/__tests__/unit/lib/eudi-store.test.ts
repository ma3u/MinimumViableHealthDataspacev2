/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect } from "vitest";
import {
  newSid,
  newNonce,
  putTransaction,
  getTransaction,
  updateTransaction,
  deleteTransaction,
} from "@/lib/eudi-store";

describe("eudi-store", () => {
  it("issues unique sids and nonces", () => {
    expect(newSid()).not.toBe(newSid());
    expect(newNonce()).not.toBe(newNonce());
  });

  it("stores a transaction as pending and retrieves it by sid", () => {
    const sid = newSid();
    putTransaction({ sid, transactionId: "tx-1", nonce: "n-1" });
    const tx = getTransaction(sid);
    expect(tx?.status).toBe("pending");
    expect(tx?.transactionId).toBe("tx-1");
  });

  it("pins a verified patient and supports single-use consumption", () => {
    const sid = newSid();
    putTransaction({ sid, transactionId: "tx-2", nonce: "n-2" });
    updateTransaction(sid, {
      status: "completed",
      verifiedPatient: {
        username: "patient1",
        displayName: "Erika Mustermann",
        roles: ["PATIENT"],
        assurance: "high",
      },
    });
    const tx = getTransaction(sid);
    expect(tx?.status).toBe("completed");
    expect(tx?.verifiedPatient?.username).toBe("patient1");
    updateTransaction(sid, { consumed: true });
    expect(getTransaction(sid)?.consumed).toBe(true);
  });

  it("returns undefined after deletion", () => {
    const sid = newSid();
    putTransaction({ sid, transactionId: "tx-3", nonce: "n-3" });
    deleteTransaction(sid);
    expect(getTransaction(sid)).toBeUndefined();
  });
});
