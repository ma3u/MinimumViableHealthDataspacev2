#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# Which key exchange and certificate each public name gives a client today
# (ADR-115). A name whose DNS points at the proxy must negotiate
# X25519MLKEM768, still connect a client that offers only P-384, refuse X25519
# and P-256 on their own, hold a P-384 certificate with at least
# MIN_CERT_DAYS (default 14) days left, and answer with something other than a
# redirect to itself or a server error; a name still on the Container Apps
# ingress is reported and does not fail. No Azure sign-in needed. Runs every
# Monday in .github/workflows/tls-proxy.yml.
#
#   services/tls-proxy/check-live.sh [name ...]     needs OpenSSL 3.5 or later
set -euo pipefail

OPENSSL="${OPENSSL:-openssl}"
MIN_CERT_DAYS="${MIN_CERT_DAYS:-14}"
if [ $# -eq 0 ]; then
  set -- ehds.mabu.red auth.ehds.mabu.red verifier.ehds.mabu.red grafana.ehds.mabu.red
fi
grep -q 'ML-KEM-768' <<<"$("$OPENSSL" list -kem-algorithms 2>/dev/null)" ||
  { echo "check-live: $("$OPENSSL" version) has no ML-KEM; set OPENSSL to 3.5 or later" >&2; exit 2; }

hello() {
  "$OPENSSL" s_client -connect "$1:443" -servername "$1" -groups "$2" </dev/null 2>&1 || true
}
accepted() { grep -q -E '^New, TLSv1\.[23], Cipher is [A-Z]' <<<"$1"; }

rc=0
for name in "$@"; do
  out="$(hello "$name" X25519MLKEM768:X25519:P-256:P-384)"
  if ! accepted "$out"; then
    echo "FAIL  ${name}: no TLS connection"
    rc=1
    continue
  fi
  group="$(sed -n -e 's/^Negotiated TLS1.3 group: //p' -e 's/^Peer Temp Key: //p' <<<"$out" | head -1)"
  bits="$(sed -n 's/^Server public key is \([0-9]*\) bit.*/\1/p' <<<"$out")"
  where="$(dig +short CNAME "$name" | head -1)"
  line="${name}: ${group}, certificate key ${bits} bit, behind ${where:-no CNAME}"
  case "$where" in
    *.azurecontainer.io.)
      answer="$(curl -s -m 30 -o /dev/null -w '%{http_code} %{redirect_url}' "https://${name}/" || true)"
      if ! "$OPENSSL" x509 -noout -checkend $((MIN_CERT_DAYS * 86400)) >/dev/null 2>&1 <<<"$out"; then
        echo "FAIL  ${line}, certificate expires within ${MIN_CERT_DAYS} days"; rc=1; continue
      fi
      if [ "$group" != X25519MLKEM768 ]; then echo "FAIL  ${line}, no ML-KEM"; rc=1
      elif [ "$bits" != 384 ]; then echo "FAIL  ${line}, certificate is not P-384"; rc=1
      elif ! accepted "$(hello "$name" P-384)"; then echo "FAIL  ${line}, refuses a client with only P-384"; rc=1
      elif accepted "$(hello "$name" X25519)"; then echo "FAIL  ${line}, accepts X25519 on its own"; rc=1
      elif accepted "$(hello "$name" P-256)"; then echo "FAIL  ${line}, accepts P-256 on its own"; rc=1
      elif [ "${answer#* }" = "https://${name}/" ]; then echo "FAIL  ${line}, redirects to itself"; rc=1
      elif [ "${answer%% *}" -ge 500 ] || [ "${answer%% *}" = 000 ]; then echo "FAIL  ${line}, answers ${answer%% *}"; rc=1
      else echo "ok    ${line}, answers ${answer%% *}"; fi ;;
    *) echo "open  ${line}" ;;
  esac
done
exit $rc
