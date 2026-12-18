#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

set -euo pipefail
# =============================================================================
# The coordinator's client certificate for the workspaces' gateways
# (ADR-100 decisions 2 and 3, #1236)
# =============================================================================
#   sign-coordinator-cert.sh <ca-dir> <request.csr> <out-dir> [<identity>]
#
# <ca-dir>/ca.key, ca.crt   the SPE CA spe-tls.sh made (EC P-256). It signs the
#                           workspaces' server certificates and this one client
#                           certificate; each gateway trusts it and no other
#                           (SPE_GATEWAY_CLIENT_CA in the ACI template).
# <request.csr>             the coordinator's certificate signing request. The
#                           key it belongs to stays where it was made (the
#                           proxy's secret store); this script never sees it.
# <out-dir>/client.crt      the coordinator's certificate, 1 year, public:
#                           subject CN <identity>, extendedKeyUsage clientAuth
#                           only, so it cannot serve as a workspace.
# <identity>                the name each gateway expects
#                           (SPE_GATEWAY_COORDINATOR); default
#                           "mvhd federation coordinator".
#
# It refuses a request whose signature does not verify, whose key is not EC
# P-256, or whose subject CN is not <identity>; and it never makes a CA: a
# coordinator certificate from a CA no workspace pins would be no use.
# Excluding the coordinator later means not renewing it and changing the CA
# the workspaces pin. Nothing is printed but file names.
# =============================================================================
usage="usage: sign-coordinator-cert.sh <ca-dir> <request.csr> <out-dir> [<identity>]"
ca="${1:?$usage}"
csr="${2:?$usage}"
out="${3:?$usage}"
identity="${4:-mvhd federation coordinator}"
umask 077

[ -s "$ca/ca.key" ] && [ -s "$ca/ca.crt" ] || {
  echo "sign-coordinator-cert: no SPE CA in ${ca} (spe-tls.sh makes it with the first workspace certificate)" >&2
  exit 1
}
[ -s "$csr" ] || { echo "sign-coordinator-cert: no certificate signing request at ${csr}" >&2; exit 1; }
if ! openssl req -in "$csr" -noout -verify >/dev/null 2>&1; then
  echo "sign-coordinator-cert: ${csr} is not a request whose signature verifies" >&2
  exit 1
fi
# Captured first: grep -q stopping early under pipefail would read as "no".
text="$(openssl req -in "$csr" -noout -text 2>/dev/null || true)"
if ! grep -q 'prime256v1' <<<"$text"; then
  echo "sign-coordinator-cert: ${csr} is not for an EC P-256 key" >&2
  exit 1
fi
subject="$(openssl req -in "$csr" -noout -subject -nameopt multiline 2>/dev/null || true)"
cn="$(sed -n 's/^ *commonName *= *//p' <<<"$subject")"
if [ "$cn" != "$identity" ]; then
  echo "sign-coordinator-cert: ${csr} is for '${cn}', not '${identity}'" >&2
  exit 1
fi
mkdir -p "$out"

# The extensions are the CA's, not the request's: clientAuth only, no
# subjectAltName, so the certificate cannot pass for a workspace's.
ext="$(mktemp)"
printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=clientAuth\n' >"$ext"
openssl x509 -req -in "$csr" -CA "$ca/ca.crt" -CAkey "$ca/ca.key" -CAcreateserial \
  -days 365 -sha256 -extfile "$ext" -out "$out/client.crt.tmp" 2>/dev/null
mv "$out/client.crt.tmp" "$out/client.crt"
rm -f "$ext" "$ca/ca.srl"
chmod 0644 "$out/client.crt"
echo "sign-coordinator-cert: certificate for '${identity}' in ${out}/client.crt"
