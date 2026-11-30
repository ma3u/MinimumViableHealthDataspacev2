import { connect } from "node:tls";

/** A plain host name such as `auth.ehds.mabu.red`; no wildcard, port or path. */
const HOST =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

/**
 * The end of the certificate a host presents, as an ISO date, or null when
 * the host does not answer in time.
 *
 * ARM gives an ACA managed certificate no `expirationDate`, only its subject
 * and provisioning state (#1342), so the operator overview reads the end from
 * the handshake instead. Nothing is sent over the connection.
 *
 * The handshake leaves the verdict on the chain to this function instead of
 * failing: an expired certificate is exactly what it must still date. It
 * reads the end only from a chain that verifies, or whose one fault is that
 * it has expired; any other fault (self-signed, wrong host, unknown issuer)
 * is not trusted to say anything, and the answer is null.
 */
export function presentedCertificateEnd(
  host: string,
  timeoutMs = 5_000,
): Promise<string | null> {
  if (!HOST.test(host)) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    const socket = connect(
      // nosemgrep: problem-based-packs.insecure-transport.js-node.bypass-tls-verification.bypass-tls-verification -- sends nothing; the chain is checked below, and only an expired one is still read
      { host, port: 443, servername: host, rejectUnauthorized: false },
      () => {
        if (!socket.authorized && !onlyExpired(socket.authorizationError)) {
          finish(null);
          return;
        }
        const end = Date.parse(socket.getPeerCertificate()?.valid_to ?? "");
        finish(Number.isNaN(end) ? null : new Date(end).toISOString());
      },
    );
    socket.setTimeout(timeoutMs, () => finish(null));
    socket.on("error", () => finish(null));
  });
}

/** Node names the verification fault by its OpenSSL code. */
function onlyExpired(fault: unknown): boolean {
  const code =
    fault && typeof fault === "object" && "code" in fault
      ? String((fault as { code: unknown }).code)
      : String(fault ?? "");
  return code.includes("CERT_HAS_EXPIRED");
}
