/**
 * presentedCertificateEnd reads a certificate's end from the handshake,
 * because ARM gives an ACA managed certificate no expirationDate (#1342).
 * node:tls is replaced by a fake socket; nothing leaves the machine.
 * A chain that does not verify is read only when it has merely expired.
 */
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

class FakeSocket extends EventEmitter {
  validTo: string | undefined = "Mar  3 23:59:59 2027 GMT";
  authorized = true;
  authorizationError: Error | null = null;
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
let behaviour: "connect" | "error" | "hang";
const mockConnect = vi.fn();

vi.mock("node:tls", () => ({
  connect: (...a: unknown[]) => mockConnect(...a),
}));

import { presentedCertificateEnd } from "@/lib/tls-certificate";

beforeEach(() => {
  socket = new FakeSocket();
  behaviour = "connect";
  mockConnect.mockReset();
  mockConnect.mockImplementation((_opts: unknown, onSecure: () => void) => {
    queueMicrotask(() => {
      if (behaviour === "connect") {
        onSecure();
      } else if (behaviour === "error") {
        socket.emit("error", new Error("ECONNREFUSED"));
      } else {
        socket.onTimeout?.();
      }
    });
    return socket;
  });
});

describe("presentedCertificateEnd", () => {
  it("returns the end of the presented certificate as an ISO date", async () => {
    await expect(presentedCertificateEnd("auth.ehds.mabu.red")).resolves.toBe(
      "2027-03-03T23:59:59.000Z",
    );
    expect(mockConnect.mock.calls[0][0]).toMatchObject({
      host: "auth.ehds.mabu.red",
      servername: "auth.ehds.mabu.red",
      port: 443,
    });
    expect(socket.destroyed).toBe(true);
  });

  it("is null when the host refuses or does not answer in time", async () => {
    behaviour = "error";
    await expect(presentedCertificateEnd("ehds.mabu.red")).resolves.toBeNull();
    socket = new FakeSocket();
    behaviour = "hang";
    await expect(presentedCertificateEnd("ehds.mabu.red")).resolves.toBeNull();
    expect(socket.destroyed).toBe(true);
  });

  it("still dates a certificate whose one fault is that it expired", async () => {
    socket.authorized = false;
    socket.authorizationError = Object.assign(
      new Error("certificate has expired"),
      { code: "CERT_HAS_EXPIRED" },
    );
    socket.validTo = "Nov  1 23:59:59 2026 GMT";
    await expect(presentedCertificateEnd("ehds.mabu.red")).resolves.toBe(
      "2026-11-01T23:59:59.000Z",
    );
  });

  it("trusts no date from a chain with any other fault", async () => {
    socket.authorized = false;
    socket.authorizationError = Object.assign(
      new Error("self-signed certificate"),
      { code: "DEPTH_ZERO_SELF_SIGNED_CERT" },
    );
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
