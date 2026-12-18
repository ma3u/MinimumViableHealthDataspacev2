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
 * presentedCertificateEnd reads a certificate's end from the handshake,
 * because ARM gives an ACA managed certificate no expirationDate (#1342).
 * node:tls is replaced by a fake socket; nothing leaves the machine.
 * The handshake verifies the chain; an expired one is reported without a date.
 */
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

class FakeSocket extends EventEmitter {
  validTo: string | undefined = "Mar  3 23:59:59 2027 GMT";
  destroyed = false;
  onTimeout: (() => void) | undefined;
  getPeerCertificate() {
    return { valid_to: this.validTo };
  }
  setTimeout(_ms: number, cb: () => void) {
    this.onTimeout = cb;
    return this;
  }
  destroy() {
    this.destroyed = true;
    return this;
  }
}

let socket: FakeSocket;
let behaviour: "connect" | "hang" | Error;
const mockConnect = vi.fn();

vi.mock("node:tls", () => ({
  connect: (...a: unknown[]) => mockConnect(...a),
}));

import { presentedCertificateEnd } from "@/lib/tls-certificate";

const fault = (message: string, code: string) =>
  Object.assign(new Error(message), { code });

beforeEach(() => {
  socket = new FakeSocket();
  behaviour = "connect";
  mockConnect.mockReset();
  mockConnect.mockImplementation((_opts: unknown, onSecure: () => void) => {
    queueMicrotask(() => {
      if (behaviour === "connect") {
        onSecure();
      } else if (behaviour === "hang") {
        socket.onTimeout?.();
      } else {
        socket.emit("error", behaviour);
      }
    });
    return socket;
  });
});

describe("presentedCertificateEnd", () => {
  it("returns the end of a verified certificate as an ISO date", async () => {
    await expect(
      presentedCertificateEnd("auth.ehds.mabu.red"),
    ).resolves.toEqual({ end: "2027-03-03T23:59:59.000Z" });
    const opts = mockConnect.mock.calls[0][0];
    expect(opts).toMatchObject({
      host: "auth.ehds.mabu.red",
      servername: "auth.ehds.mabu.red",
      port: 443,
    });
    expect(opts).not.toHaveProperty("rejectUnauthorized");
    expect(socket.destroyed).toBe(true);
  });

  it("is null when the host refuses or does not answer in time", async () => {
    behaviour = new Error("ECONNREFUSED");
    await expect(presentedCertificateEnd("ehds.mabu.red")).resolves.toBeNull();
    socket = new FakeSocket();
    behaviour = "hang";
    await expect(presentedCertificateEnd("ehds.mabu.red")).resolves.toBeNull();
    expect(socket.destroyed).toBe(true);
  });

  it("reports a certificate that has expired, without a date", async () => {
    behaviour = fault("certificate has expired", "CERT_HAS_EXPIRED");
    await expect(presentedCertificateEnd("ehds.mabu.red")).resolves.toEqual({
      expired: true,
    });
  });

  it("is null for any other verification fault", async () => {
    behaviour = fault("self-signed certificate", "DEPTH_ZERO_SELF_SIGNED_CERT");
    await expect(presentedCertificateEnd("ehds.mabu.red")).resolves.toBeNull();
  });

  it("is null when the certificate carries no readable end", async () => {
    socket.validTo = undefined;
    await expect(presentedCertificateEnd("ehds.mabu.red")).resolves.toBeNull();
  });

  it("connects only to a plain host name", async () => {
    for (const host of [
      "*.ehds.mabu.red",
      "ehds.mabu.red:8443",
      "a b",
      "",
      "localhost",
    ]) {
      await expect(presentedCertificateEnd(host)).resolves.toBeNull();
    }
    expect(mockConnect).not.toHaveBeenCalled();
  });
});
