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
} from "@/lib/eudi-store";

describe("eudi-store", () => {
  it("issues unique sids and nonces", () => {
    expect(newSid()).not.toBe(newSid());
    expect(newNonce()).not.toBe(newNonce());
  });

  it("stores a transaction as pending and retrieves it by sid", async () => {
    const sid = newSid();
    await putTransaction({ sid, transactionId: "tx-1", nonce: "n-1" });
    const tx = await getTransaction(sid);
    expect(tx?.status).toBe("pending");
    expect(tx?.transactionId).toBe("tx-1");
  });

  it("pins a verified patient", async () => {
    const sid = newSid();
    await putTransaction({ sid, transactionId: "tx-2", nonce: "n-2" });
    await updateTransaction(sid, {
      status: "completed",
      verifiedPatient: {
        username: "patient1",
        displayName: "Erika Mustermann",
        roles: ["PATIENT"],
        assurance: "high",
      },
    });
    const tx = await getTransaction(sid);
    expect(tx?.status).toBe("completed");
    expect(tx?.verifiedPatient?.username).toBe("patient1");
  });

  it("gives a conditional change to one of several that ask at once", async () => {
    const sid = newSid();
    await putTransaction({ sid, transactionId: "tx-3", nonce: "n-3" });
    const won = await Promise.all(
      [1, 2, 3].map(() =>
        updateTransaction(sid, { consumed: true }, (tx) => !tx.consumed),
      ),
    );
    expect(won.filter(Boolean)).toHaveLength(1);
  });

  it("neither returns nor changes a transaction it does not hold", async () => {
    expect(await getTransaction("nope")).toBeUndefined();
    expect(await updateTransaction("nope", {})).toBeUndefined();
  });
});
