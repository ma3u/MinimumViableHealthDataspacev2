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
# Bolt TLS for an SPE workspace: a CA of its own, and a server certificate
# for a request made beside Trustee (ADR-069, ADR-105, #774, #1236)
# =============================================================================
#   spe-tls.sh <ca-dir> <request.csr> <out-dir> <dns-name>
#
# <ca-dir>/ca.key, ca.crt   the CA, made once (EC P-256, 5 years). The proxy
#                           trusts this CA and no other for the workspaces
#                           (NEO4J_SPE_CA_CERT); ca.key never leaves <ca-dir>.
# <request.csr>             the workspace's certificate signing request, from
#                           the Trustee admin job (`spe-loader tls-key`). The
#                           key it belongs to is in Trustee
#                           (default/spe-<n>/tls-key) and nowhere else.
# <out-dir>/public.crt      the workspace's certificate for <dns-name> (the
#                           ACI DNS label's FQDN), 1 year. Public.
#
# This script makes no server key any more (ADR-105 decision 1). It refuses a
# request whose signature does not verify, whose key is not EC P-256, or whose
# subject CN is not <dns-name>.
#
# 21-aci-confidential-spe.sh --tls-keys keeps <ca-dir> outside the repository
# (~/.mvhd/spe-ca, mode 700). Nothing is printed but file names.
# =============================================================================
usage="usage: spe-tls.sh <ca-dir> <request.csr> <out-dir> <dns-name>"
ca="${1:?$usage}"
csr="${2:?$usage}"
out="${3:?$usage}"
name="${4:?$usage}"
umask 077

[ -s "$csr" ] || { echo "spe-tls: no certificate signing request at ${csr}" >&2; exit 1; }
if ! openssl req -in "$csr" -noout -verify >/dev/null 2>&1; then
  echo "spe-tls: ${csr} is not a request whose signature verifies" >&2
  exit 1
fi
# Captured first: grep -q stopping early under pipefail would read as "no".
text="$(openssl req -in "$csr" -noout -text 2>/dev/null || true)"
if ! grep -q 'prime256v1' <<<"$text"; then
  echo "spe-tls: ${csr} is not for an EC P-256 key" >&2
  exit 1
fi
subject="$(openssl req -in "$csr" -noout -subject -nameopt multiline 2>/dev/null || true)"
cn="$(sed -n 's/^ *commonName *= *//p' <<<"$subject")"
if [ "$cn" != "$name" ]; then
  echo "spe-tls: ${csr} is for '${cn}', not '${name}'" >&2
  exit 1
fi

# A CA that is gone while certificates it signed are still around: a new CA
# would not match the one the proxy pins (NEO4J_SPE_CA_CERT) nor the
# certificates already deployed. Refuse, and say how to recover.
if [ ! -s "$ca/ca.key" ]; then
  parent="$(dirname "$out")"
  for existing in "$parent"/tls-*/public.crt "$out/public.crt"; do
    if [ -s "$existing" ]; then
      echo "spe-tls: ${existing} exists but the CA in ${ca} does not." >&2
      echo "spe-tls: Either restore ${ca} (ca.key, ca.crt) from its backup, or start over:" >&2
      echo "spe-tls:   remove every ${parent}/tls-*, then run 21-aci-confidential-spe.sh --tls-keys" >&2
      echo "spe-tls:   --policy --workspaces --wire-proxy, so the groups and the proxy get the new CA." >&2
      exit 1
    fi
  done
fi
mkdir -p "$ca" "$out"

if [ ! -s "$ca/ca.key" ]; then
  openssl ecparam -name prime256v1 -genkey -noout -out "$ca/ca.key"
  openssl req -x509 -new -key "$ca/ca.key" -days 1825 -sha256 \
    -subj "/O=MedReg DE/OU=SPE workspaces/CN=mvhd SPE Bolt CA" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -out "$ca/ca.crt"
  echo "spe-tls: CA made in ${ca}"
fi

# The extensions are the CA's, not the request's: what the request asks for
# is not copied, so the certificate says only what this file says.
ext="$(mktemp)"
printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:%s\n' "$name" >"$ext"
openssl x509 -req -in "$csr" -CA "$ca/ca.crt" -CAkey "$ca/ca.key" -CAcreateserial \
  -days 365 -sha256 -extfile "$ext" -out "$out/public.crt.tmp" 2>/dev/null
mv "$out/public.crt.tmp" "$out/public.crt"
rm -f "$ext"
chmod 0644 "$out/public.crt" "$ca/ca.crt"
chmod 0600 "$ca/ca.key"
rm -f "$ca/ca.srl"
echo "spe-tls: certificate for ${name} in ${out}"
