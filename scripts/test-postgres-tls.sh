#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# Does every database client we run on Azure check the server's certificate?
# (#442) Starts a throwaway PostgreSQL with a certificate of a throwaway CA and
# points the real images at it, with the URL parameters scripts/azure/env.sh
# renders. Each client must
#   connect  to the right name with the CA it trusts,
#   refuse   a certificate for another name,
#   refuse   a certificate of a CA it does not know.
# Run it before a new image of one of these services goes to Azure.
#
#   ./scripts/test-postgres-tls.sh           about a minute, everything local
#
# The images are the compose stack's; set EDC_TAG, or <CLIENT>_IMAGE_LOCAL for
# KEYCLOAK, VAULT, SIGLET, PMANAGER or TMANAGER, for others. Needs docker,
# openssl and a JDK (javac, keytool). It creates containers and a network named
# mvhd-tls-<pid>-* and removes exactly those.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=azure/env.sh
SUBSCRIPTION_ID=unused source "${ROOT}/scripts/azure/env.sh"
EDC_TAG="${EDC_TAG:-1.0.0}"
compose_image() { grep -oE "image: $1[^ ]*" "${ROOT}/docker-compose.jad.yml" | head -1 | cut -c8-; }
KC="${KEYCLOAK_IMAGE_LOCAL:-$(compose_image quay.io/keycloak/keycloak)}"
VAULT="${VAULT_IMAGE_LOCAL:-hashicorp/vault:${VAULT_VERSION}}"
SIGLET="${SIGLET_IMAGE_LOCAL:-$(compose_image ghcr.io/eclipse-dataplane-core/dsdk-facet-rs/siglet)}"
PMANAGER="${PMANAGER_IMAGE_LOCAL:-mvhd/cfm-pmanager:0.1.0-mvhd.1}"
TMANAGER="${TMANAGER_IMAGE_LOCAL:-mvhd/cfm-tmanager:0.1.1-mvhd.1}"
N="mvhd-tls-$$"
W="$(mktemp -d)"
cleanup() {
  docker ps -aq --filter "label=${N}" | xargs docker rm -f >/dev/null 2>&1 || true
  docker network rm "$N" >/dev/null 2>&1 || true
  rm -rf "$W"
}
trap cleanup EXIT

# ── the server ──────────────────────────────────────────────────────────────
mkdir "$W/c" "$W/r"
(
  cd "$W/c"
  openssl req -x509 -newkey rsa:2048 -nodes -keyout ca-key -out ca.crt -days 2 -subj "/CN=mvhd test CA"
  openssl req -newkey rsa:2048 -nodes -keyout server-key -out server.csr -subj "/CN=pg-right"
  printf 'subjectAltName=DNS:pg-right' >san
  openssl x509 -req -in server.csr -CA ca.crt -CAkey ca-key -CAcreateserial -days 2 -extfile san -out server.crt
  keytool -importcert -noprompt -alias t -file ca.crt -keystore trust.p12 -storetype PKCS12 -storepass changeit
  chmod 644 ./*
) >/dev/null 2>&1
cat >"$W/Probe.java" <<'JAVA'
import java.sql.*;
public class Probe {
  public static void main(String[] a) throws Exception {
    Class.forName("org.postgresql.Driver");
    try (Connection c = DriverManager.getConnection(a[0], "postgres", "test")) {
      System.out.println("CONNECTED");
    } catch (SQLException e) {
      System.out.println("REFUSED " + e.getMessage());
    }
  }
}
JAVA
javac --release 17 -d "$W" "$W/Probe.java"
docker network create "$N" >/dev/null
d() { docker run -d --label "$N" --network "$N" "$@" >/dev/null; }
# shellcheck disable=SC2016 # expanded in the container
d --name "$N-pg" --network-alias pg-right --network-alias pg-other -e POSTGRES_PASSWORD=test -v "$W/c:/c:ro" \
  --entrypoint sh postgres:17.7-alpine -c 'cp /c/server.crt /c/server-key /tmp/ && chown postgres /tmp/server* &&
    chmod 600 /tmp/server-key && exec docker-entrypoint.sh postgres -c ssl=on \
      -c ssl_cert_file=/tmp/server.crt -c ssl_key_file=/tmp/server-key'
d --name "$N-nats" --network-alias nats nats:2.15.3-alpine -js
d --name "$N-kv" --network-alias kv -e VAULT_DEV_ROOT_TOKEN_ID=t "$VAULT"
for _ in $(seq 40); do
  docker exec "$N-pg" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 &&
    docker exec -e VAULT_ADDR=http://127.0.0.1:8200 "$N-kv" vault status >/dev/null 2>&1 && break
  sleep 1
done
for db in keycloak vault cfm siglet; do docker exec "$N-pg" createdb -U postgres "$db"; done
docker exec -i "$N-pg" psql -q -U postgres -d vault <"${ROOT}/scripts/azure/vault-unseal/vault-pg-schema.sql"
docker exec -e VAULT_ADDR=http://127.0.0.1:8200 -e VAULT_TOKEN=t "$N-kv" vault secrets enable transit >/dev/null

# ── the clients ─────────────────────────────────────────────────────────────
# Whole phrases: Keycloak's normal start also logs the word "certificate".
BAD_CERT='PKIX path building failed|could not be verified by hostname|UnknownIssuer|not valid for name|failed to verify certificate|certificate verify failed|does not match host name'
# verdict CASE CLIENT GOT DETAIL: `right` must connect, the others must be
# refused, and for the certificate, not for anything else.
verdict() {
  local want=refused
  [ "$1" = right ] && want=connected
  if [ "$3" = "$want" ]; then echo "ok    $2, $1: $3"; else echo "FAIL  $2, $1: $3, wanted ${want}. $4"; fi >"$W/r/$2.$1"
}
# service CASE CLIENT READY-PATTERN docker args: a real service, started.
service() {
  local case="$1" client="$2" ready="$3" n="$N-$2-$1" log="$W/$2.$1.log" got="neither in 60 s"
  shift 3
  d --name "$n" "$@"
  for _ in $(seq 60); do
    docker logs "$n" >"$log" 2>&1
    if grep -qE "$ready" "$log"; then got=connected; break; fi
    if grep -qE "$BAD_CERT" "$log"; then got=refused; break; fi
    if [ "$(docker inspect "$n" --format '{{.State.Status}}')" != running ]; then
      # Its last lines may be newer than the copy read above.
      docker logs "$n" >"$log" 2>&1
      got="stopped for another reason"
      ! grep -qE "$BAD_CERT" "$log" || got=refused
      break
    fi
    sleep 1
  done
  verdict "$case" "$client" "$got" "$(tail -1 "$log" | cut -c1-200)"
}
java_client() {
  local case="$1" client="$2" image="$3" cp="$4" host="$5" out
  local -a trust=()
  [ "$case" = unknown-ca ] || trust=(-Djavax.net.ssl.trustStore=/t/c/trust.p12 -Djavax.net.ssl.trustStorePassword=changeit)
  out="$(docker run --rm --label "$N" --network "$N" -v "$W:/t:ro" --entrypoint java "$image" \
    ${trust[@]+"${trust[@]}"} -cp "/t:${cp}" Probe "jdbc:postgresql://${host}:5432/postgres?${PG_TLS_JDBC}" 2>&1 || true)"
  if grep -q '^CONNECTED' <<<"$out"; then verdict "$case" "$client" connected ""
  elif grep -qE "^REFUSED.*(${BAD_CERT})" <<<"$out"; then verdict "$case" "$client" refused ""
  else verdict "$case" "$client" "failed otherwise" "$(tail -1 <<<"$out" | cut -c1-200)"; fi
}
psql_client() {
  local case="$1" client="$2" image="$3" host="$4" out
  local -a trust=()
  [ "$case" = unknown-ca ] || trust=(-e SSL_CERT_FILE=/t/c/ca.crt)
  out="$(docker run --rm --label "$N" --network "$N" -v "$W:/t:ro" -e PGURL="postgres://postgres:test@${host}:5432/postgres?${PG_TLS_LIBPQ}" \
    ${trust[@]+"${trust[@]}"} --entrypoint sh "$image" -c "psql \"\$PGURL\" -Atc \"select 'CONNECTED'\"" 2>&1 || true)"
  if grep -q '^CONNECTED' <<<"$out"; then verdict "$case" "$client" connected ""
  elif grep -qE "$BAD_CERT" <<<"$out"; then verdict "$case" "$client" refused ""
  else verdict "$case" "$client" "failed otherwise" "$(tail -1 <<<"$out" | cut -c1-200)"; fi
}

for case in right other-name unknown-ca; do
  host=pg-right
  [ "$case" = other-name ] && host=pg-other
  ca=(-e SSL_CERT_FILE=/t/c/ca.crt) kc_ca=(-e KC_TRUSTSTORE_PATHS=/t/c/ca.crt) siglet_ca="&sslrootcert=/t/c/ca.crt"
  [ "$case" = unknown-ca ] && ca=() kc_ca=() siglet_ca=""
  url="postgres://postgres:test@${host}:5432"
  java_client "$case" edc-controlplane "mvhd/edc-controlplane:${EDC_TAG}" /app/edc-runtime.jar "$host" &
  java_client "$case" edc-identity-hub "mvhd/edc-identity-hub:${EDC_TAG}" /app/edc-runtime.jar "$host" &
  java_client "$case" edc-issuerservice "mvhd/edc-issuerservice:${EDC_TAG}" /app/edc-runtime.jar "$host" &
  java_client "$case" edc-dataplane "mvhd/edc-dataplane:${EDC_TAG}" /app/edc-runtime.jar "$host" &
  java_client "$case" edc-migrations "ghcr.io/eclipse-edc/controlplane-migrations:${EDC_TAG}" '/flyway/lib/*' "$host" &
  psql_client "$case" psql postgres:16-alpine "$host" &
  service "$case" keycloak 'started in' -v "$W:/t:ro" ${kc_ca[@]+"${kc_ca[@]}"} -e KC_DB=postgres \
    -e "KC_DB_URL=jdbc:postgresql://${host}:5432/keycloak?${PG_TLS_JDBC}" -e KC_DB_USERNAME=postgres \
    -e KC_DB_PASSWORD=test -e KC_HOSTNAME_STRICT=false -e KC_HTTP_ENABLED=true "$KC" start &
  service "$case" vault 'Vault server started' -v "$W:/t:ro" ${ca[@]+"${ca[@]}"} -e SKIP_SETCAP=true \
    -e "VAULT_PG_CONNECTION_URL=${url}/vault?${PG_TLS_LIBPQ}" \
    -e 'VAULT_LOCAL_CONFIG={"storage":{"postgresql":{"ha_enabled":"false"}},"listener":{"tcp":{"address":"0.0.0.0:8200","tls_disable":"true"}},"api_addr":"http://127.0.0.1:8200","disable_mlock":true}' \
    "$VAULT" vault server -config=/vault/config &
  # siglet carries its own roots and ignores SSL_CERT_FILE, so the test CA goes
  # in as sslrootcert; Azure's roots are among its own.
  service "$case" siglet 'API listening' -v "$W:/t:ro" -e SIGLET__STORAGE_BACKEND__TYPE=postgres-vault \
    -e "SIGLET__STORAGE_BACKEND__URL=postgres://postgres@${host}:5432/siglet?${PG_TLS_PLAIN}${siglet_ca}" -e PGPASSWORD=test \
    -e SIGLET__TOKEN__ISSUER=siglet-issuer -e SIGLET__VAULT__URL=http://kv:8200 -e SIGLET__VAULT__TOKEN=t \
    -e SIGLET__VAULT__SIGNING_KEY_NAME=signing-siglet -e SIGLET__TOKEN__REFRESH_ENDPOINT=http://siglet:8082/token \
    -e SIGLET__SIGNALING_AUTH__MODE=disabled -e SIGLET__TOKEN_API_AUTH__MODE=disabled \
    -e SIGLET__MANAGEMENT_API_AUTH__MODE=disabled -e RUST_LOG=info "$SIGLET" &
  for m in pmanager:pm tmanager:tm; do
    bin="${m%%:*}" cfg="${m##*:}" image="$PMANAGER"
    [ "$bin" = tmanager ] && image="$TMANAGER"
    mkdir "$W/$bin-$case"
    { grep -vE '^(nats\.auth|dsn:|uri:)' "${ROOT}/jad/cfm/${cfg}.dotenv"
      printf 'uri: nats://nats:4222\nnats.auth.allowAnonymous: true\ndsn: %s\n' "${url}/cfm?${PG_TLS_PLAIN}"; } >"$W/$bin-$case/$cfg.env"
    service "$case" "cfm-$bin" 'Manager started' -v "$W:/t:ro" -v "$W/$bin-$case:/etc/appname:ro" ${ca[@]+"${ca[@]}"} \
      -e OTEL_TRACES_EXPORTER=none -e OTEL_METRICS_EXPORTER=none -e OTEL_LOGS_EXPORTER=none \
      --entrypoint "/$bin" "$image" --mode=debug &
  done
done
wait
cat "$W"/r/*
want=33
got="$(cat "$W"/r/* | grep -c '^ok')" || true
echo "${got} of ${want} as they should be"
[ "$got" = "$want" ]
