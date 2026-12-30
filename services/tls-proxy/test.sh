#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# Tests the TLS proxy's rules (ADR-115) with OpenSSL clients that offer one
# key-exchange group each, on local ports and with certificates of Caddy's own
# local CA: no DNS, no Let's Encrypt, no Azure.
#
#   services/tls-proxy/test.sh            the TLS rules (CI)
#   services/tls-proxy/test.sh --live     also proxy the live hub and compare
#                                         its answers with the direct ones
#
# Needs OpenSSL 3.5 or later (OPENSSL=...) and Caddy, either as a binary
# (CADDY=...) or as the built image (IMAGE=..., with docker).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OPENSSL="${OPENSSL:-openssl}"
CADDY="${CADDY:-caddy}"
IMAGE="${IMAGE:-}"
export HTTP_PORT="${HTTP_PORT:-18080}" HTTPS_PORT="${HTTPS_PORT:-18443}"
export ACA_DOMAIN="${ACA_DOMAIN:-happysand-37f82e30.westeurope.azurecontainerapps.io}"
export TLS_PROXY_GLOBAL="local_certs
	skip_install_trust"

grep -q 'ML-KEM-768' <<<"$("$OPENSSL" list -kem-algorithms 2>/dev/null)" ||
  { echo "test: $("$OPENSSL" version) has no ML-KEM; set OPENSSL to 3.5 or later" >&2; exit 2; }

WORK="$(mktemp -d)"
PID=""
cleanup() {
  if [ -n "$IMAGE" ]; then docker rm -f mvhd-tls-proxy-test mvhd-tls-proxy-stop >/dev/null 2>&1 || true
  elif [ -n "$PID" ]; then kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; fi
  rm -r "$WORK"
}
trap cleanup EXIT

if [ -n "$IMAGE" ]; then
  docker run -d --name mvhd-tls-proxy-test --network host \
    -e HTTP_PORT -e HTTPS_PORT -e ACA_DOMAIN -e TLS_PROXY_GLOBAL "$IMAGE" >/dev/null
else
  XDG_DATA_HOME="$WORK/data" XDG_CONFIG_HOME="$WORK/config" \
    "$CADDY" run --config "$HERE/Caddyfile" --adapter caddyfile >"$WORK/log" 2>&1 &
  PID=$!
fi
for _ in $(seq 1 50); do
  curl -s -o /dev/null "http://127.0.0.1:9180/" && break
  sleep 0.2
done

FAILED=0
ok() { echo "ok    $*"; }
bad() { echo "FAIL  $*"; FAILED=1; }

# handshake <name> <groups> [s_client options]: what OpenSSL reports
handshake() {
  local name="$1" groups="$2"
  shift 2
  "$OPENSSL" s_client -connect "127.0.0.1:${HTTPS_PORT}" -servername "$name" \
    -groups "$groups" "$@" </dev/null 2>&1 || true
}
accepted() { grep -q -E '^New, TLSv1\.[23], Cipher is [A-Z]' <<<"$1"; }

out="$(handshake ehds.mabu.red X25519MLKEM768)"
if accepted "$out" && grep -q 'Negotiated TLS1.3 group: X25519MLKEM768' <<<"$out"; then
  ok "a client with ML-KEM gets X25519MLKEM768"
else bad "a client that offers only X25519MLKEM768 is refused"; fi

out="$(handshake ehds.mabu.red X25519MLKEM768:X25519:P-256:P-384)"
if grep -q 'Negotiated TLS1.3 group: X25519MLKEM768' <<<"$out"; then
  ok "a browser's usual offer negotiates X25519MLKEM768"
else bad "a browser's usual offer does not negotiate X25519MLKEM768"; fi

out="$(handshake ehds.mabu.red X25519:P-256:P-384)"
if accepted "$out" && grep -q 'secp384r1' <<<"$out"; then
  ok "a client without ML-KEM gets P-384"
else bad "a client without ML-KEM does not get P-384"; fi

out="$(handshake ehds.mabu.red P-384 -tls1_2)"
if accepted "$out"; then ok "TLS 1.2 with P-384 still connects"
else bad "TLS 1.2 with P-384 is refused"; fi

for g in X25519 P-256; do
  out="$(handshake ehds.mabu.red "$g")"
  if accepted "$out"; then bad "${g} on its own is accepted"
  else ok "${g} on its own is refused"; fi
done

for h in ehds.mabu.red auth.ehds.mabu.red verifier.ehds.mabu.red grafana.ehds.mabu.red; do
  key="$(handshake "$h" X25519MLKEM768 | "$OPENSSL" x509 -noout -text 2>/dev/null || true)"
  if grep -q 'NIST CURVE: P-384' <<<"$key" && grep -q "DNS:${h}" <<<"$key"; then
    ok "${h} has an ECDSA P-384 certificate"
  else bad "${h} has no ECDSA P-384 certificate"; fi
done

out="$(handshake someone-else.example X25519MLKEM768)"
if accepted "$out"; then bad "a name that is not ours gets a certificate"
else ok "a name that is not ours gets no certificate"; fi

for q in 'domain=ehds.mabu.red 200' 'domain=someone-else.example 403' 'x=1 403'; do
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:9180/?${q% *}")"
  if [ "$code" = "${q#* }" ]; then ok "certificate question ${q% *}: ${code}"
  else bad "certificate question ${q% *}: ${code}, wanted ${q#* }"; fi
done

code="$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: ehds.mabu.red' "http://127.0.0.1:${HTTP_PORT}/x")"
if [ "$code" = 308 ]; then ok "plain HTTP redirects to HTTPS"
else bad "plain HTTP answers ${code}, wanted 308"; fi

# Caddy sends an HTTPS upstream its own name in Host unless told otherwise. The
# apps need the public one: without it Grafana redirects to itself for good.
if [ -n "$IMAGE" ]; then
  config="$(docker run --rm -e ACA_DOMAIN -e TLS_PROXY_GLOBAL "$IMAGE" \
    caddy adapt --config /etc/caddy/Caddyfile --adapter caddyfile 2>/dev/null)"
else config="$("$CADDY" adapt --config "$HERE/Caddyfile" --adapter caddyfile 2>/dev/null)"; fi
count() { { grep -o "$1" <<<"$config" || true; } | wc -l | tr -d ' '; }
proxied="$(count '"handler":"reverse_proxy"')"
named="$(count '"Host":\["{http.request.host}"\]')"
if [ "$proxied" = 4 ] && [ "$named" = 4 ]; then ok "all four apps get the public name in Host"
else bad "${named} of ${proxied} apps get the public name in Host, wanted 4 of 4"; fi

if [ "${1:-}" = "--live" ]; then
  # The app itself at the ingress, also for a name that has moved to the proxy.
  app() {
    case "$1" in
      ehds.*) echo mvhd-ui ;; auth.*) echo mvhd-keycloak ;;
      verifier.*) echo mvhd-eudi-verifier ;; grafana.*) echo mvhd-observability ;;
    esac
  }
  through() {
    local host="$1" path="$2"
    curl -sk -m 30 -o /dev/null -w '%{http_code} %{redirect_url}' \
      --connect-to "${host}:443:127.0.0.1:${HTTPS_PORT}" "https://${host}${path}"
  }
  for hp in ehds.mabu.red/ ehds.mabu.red/patient ehds.mabu.red/api/auth/providers \
    auth.ehds.mabu.red/realms/edcv/.well-known/openid-configuration \
    auth.ehds.mabu.red/admin/master/console/ verifier.ehds.mabu.red/healthz \
    grafana.ehds.mabu.red/api/health grafana.ehds.mabu.red/ grafana.ehds.mabu.red/login; do
    host="${hp%%/*}" path="/${hp#*/}"
    direct="$(curl -s -m 30 -o /dev/null -w '%{http_code} %{redirect_url}' \
      --connect-to "${host}:443:$(app "$host").${ACA_DOMAIN}:443" "https://${host}${path}")"
    proxied="$(through "$host" "$path")"
    if [ "$direct" = "$proxied" ]; then ok "https://${hp}: ${proxied}"
    else bad "https://${hp}: ${proxied} through the proxy, ${direct} direct"; fi
  done
fi

# A request that is still open, as an event stream is, must not hold up the
# shutdown: all names are away meanwhile. A second container proxies to an app
# that never answers. Needs the image, because it gives that app a name.
if [ -n "$IMAGE" ]; then
  docker stop -t 1 mvhd-tls-proxy-test >/dev/null
  docker run -d --name mvhd-tls-proxy-stop --network host --add-host mvhd-ui.hang.test:127.0.0.1 \
    -e HTTP_PORT -e HTTPS_PORT -e ACA_DOMAIN=hang.test:19443 -e TLS_PROXY_GLOBAL "$IMAGE" >/dev/null
  docker exec -d mvhd-tls-proxy-stop sh -c 'sleep 60 | nc -l -p 19443'
  for _ in $(seq 1 50); do curl -s -o /dev/null "http://127.0.0.1:9180/" && break; sleep 0.2; done
  # The first handshake orders the certificate; it is not part of the test.
  handshake ehds.mabu.red X25519MLKEM768 >/dev/null
  { printf 'GET / HTTP/1.1\r\nHost: ehds.mabu.red\r\n\r\n'; sleep 20; } | "$OPENSSL" s_client -quiet \
    -connect "127.0.0.1:${HTTPS_PORT}" -servername ehds.mabu.red -groups X25519MLKEM768 >/dev/null 2>&1 &
  sleep 1
  start="$(date +%s)"
  docker stop -t 20 mvhd-tls-proxy-stop >/dev/null
  took=$(($(date +%s) - start))
  # Caddy gives up on such an app after 10 seconds; grace_period is 3.
  if [ "$took" -le 6 ]; then ok "stops within ${took} s with a request still open"
  else bad "needs ${took} s to stop with a request open, wanted 6 at most"; fi
else echo "skip  the shutdown with a request open: needs IMAGE="; fi

if [ "$FAILED" = 1 ] && [ -z "$IMAGE" ]; then tail -20 "$WORK/log"; fi
if [ "$FAILED" = 1 ] && [ -n "$IMAGE" ]; then docker logs mvhd-tls-proxy-test 2>&1 | tail -20; fi
if [ "${KEEP_LOG:-}" ] && [ -z "$IMAGE" ]; then cp "$WORK/log" "$KEEP_LOG"; fi
exit "$FAILED"
