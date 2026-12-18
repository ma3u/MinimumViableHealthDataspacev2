#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# Phase 4: EDC core services: NATS, control plane, identity hub, issuer, proxy.
#
# This creates the apps on the EDC 1.0 launchers (ADR-078, ADR-076) and their
# _v1 databases, with base settings only; `migrate-edc-to-v1.sh app <name>`
# then gives each its full settings (runbook:
# docs/knowledge/runbooks/edc-1-on-azure.md). Needs EDC1_TAG, the tag
# push-edc1-images.sh pushed, and the databases of edc-v1-databases.yml.
# A rebuild from nothing has not been rehearsed since 1.0 (#927).
# siglet is the data plane on 1.0 (17-siglet.sh); the two 0.18 data planes
# this phase created were deleted on 2026-11-09 (#927).
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/env.sh"
eval "$(get_aca_fqdns)"
[ -n "$EDC1_TAG" ] || { err "set EDC1_TAG to the tag push-edc1-images.sh pushed"; exit 2; }

log "Phase 4: EDC-V core services"

# Postgres is Flexible Server (ADR-041): PG_HOST is its FQDN, over TLS. The
# password reaches each app as the pg-flex-password ACA secret. The pool cap
# goes in through JAVA_TOOL_OPTIONS because EDC maps env names `_` -> `.` and
# no env name can spell `pool.connections.max-total`; commons-pool's default
# of 8 per service would want 40 of B1ms's 35 user connections. The control
# plane alone gets 8. With nothing else running, the contracts run passed at
# 3 and at 8 alike (2026-11-12, docs/developer/edc-sizing-under-load.md); 8
# may shorten the slowest writes and costs three connections at the peak
# (25 of 35 in that run).
EDC_DB_PW="$(pg_admin_password)"
[ -n "$EDC_DB_PW" ] || { err "no Flexible Server password; run 13-postgres-flexible-server.sh 1 and 2 first"; exit 1; }
# The services' Vault token as an ACA secret, never a plain env value (#359):
# the rotated one when it exists, otherwise the fresh-environment default.
VAULT_SVC_TOKEN="$(vault_service_token)"
EDC_POOL_OPTS="-Dedc.datasource.default.pool.connections.max-total=3"
EDC_CP_POOL_OPTS="-Dedc.datasource.default.pool.connections.max-total=8"
az acr login --name "$ACR_NAME"
ACR_PASSWORD=$(az acr credential show --name "$ACR_NAME" --query "passwords[0].value" -o tsv)

# ── Push NATS image ─────────────────────────────────────────────────────────
log "Pulling and pushing NATS image..."
docker pull --platform linux/amd64 "nats:${NATS_VERSION}"
docker tag "nats:${NATS_VERSION}" "${NATS_IMAGE}"
docker push "${NATS_IMAGE}"
ok "NATS image in ACR"

# ── NATS container app ──────────────────────────────────────────────────────
log "Creating NATS container app..."
az containerapp create \
  --name "$NATS_APP" --resource-group "$RG" --environment "$ACA_ENV" \
  --image "$NATS_IMAGE" \
  --registry-server "$ACR_LOGIN_SERVER" \
  --registry-username "$ACR_NAME" \
  --registry-password "$ACR_PASSWORD" \
  --cpu 0.25 --memory 0.5Gi \
  --min-replicas 1 --max-replicas 1 \
  --ingress internal --target-port 4222 --exposed-port 4222 --transport tcp \
  -o none
ok "NATS container app"

# ── Control Plane (multi-port — issue #25 resolved 2026-05-02) ──────────────
# EDC's control plane needs four distinct Jetty web ports — collapsing them
# all onto one port triggers `IllegalArgumentException: A binding for port X
# already exists` from Jetty's PortMappingRegistry. ACA exposes additional
# ports via `additionalPortMappings` on the ingress; we set the main
# targetPort to 8080 (web/health endpoints, matches local docker-compose) and
# add 8081 (mgmt) / 8082 (protocol-DSP) / 8083 (control-API) as additional
# port mappings via a YAML patch right after create.
# DSP as docker-compose.jad.yml and upstream jad set it (#542): every
# participant context may use every profile, and `virtual` builds the
# callback address with the participant context in it. A fixed
# EDC_DSP_CALLBACK_ADDRESS (http://<cp>:8082/api/dsp) lacks it, so a
# provider's agreement went to a 404 and negotiations stopped at REQUESTED.
log "Creating Control Plane container app..."
az containerapp create \
  --name "$CONTROLPLANE_APP" --resource-group "$RG" --environment "$ACA_ENV" \
  --image "$CONTROLPLANE_IMAGE" \
  --registry-server "$ACR_LOGIN_SERVER" \
  --registry-username "$ACR_NAME" \
  --registry-password "$ACR_PASSWORD" \
  --cpu "$EDC_CP_CPU" --memory "$EDC_CP_MEMORY" \
  --min-replicas 1 --max-replicas 1 \
  --ingress internal --target-port 8080 \
  --secrets "pg-flex-password=${EDC_DB_PW}" "vault-token=${VAULT_SVC_TOKEN}" \
  --env-vars \
    "EDC_DATASOURCE_DEFAULT_URL=jdbc:postgresql://${PG_HOST}:${PG_PORT}/controlplane${EDC_DB_SUFFIX}?sslmode=${PG_SSLMODE}" \
    "EDC_FEATURE_PERSISTENCE=postgres" \
    "EDC_FEATURE_VAULT=hashicorp" \
    "EDC_FEATURE_STATEMACHINE=task" \
    "EDC_FEATURE_EVENTS=nats" \
    "EDC_DATASOURCE_DEFAULT_USER=${PG_ADMIN}" \
    "EDC_DATASOURCE_DEFAULT_PASSWORD=secretref:pg-flex-password" \
    "JAVA_TOOL_OPTIONS=${EDC_CP_POOL_OPTS} ${EDC_JVM_HEAP_OPTS}" \
    "EDC_SQL_SCHEMA_AUTOCREATE=true" \
    "EDC_DSP_PROFILES_ENABLE_ALL=true" \
    "WEB_HTTP_PROTOCOL_VIRTUAL=true" \
    "EDC_VAULT_HASHICORP_URL=${VAULT_URL:-}" \
    "EDC_VAULT_HASHICORP_TOKEN=secretref:vault-token" \
    "EDC_NATS_CN_SUBSCRIBER_URL=nats://${NATS_APP}:4222" \
    "EDC_NATS_CN_SUBSCRIBER_AUTOCREATE=true" \
    "EDC_NATS_CN_PUBLISHER_URL=nats://${NATS_APP}:4222" \
    "EDC_NATS_TP_SUBSCRIBER_URL=nats://${NATS_APP}:4222" \
    "EDC_NATS_TP_SUBSCRIBER_AUTOCREATE=true" \
    "EDC_NATS_TP_PUBLISHER_URL=nats://${NATS_APP}:4222" \
    "EDC_IAM_OAUTH2_JWKS_URL=${KEYCLOAK_PUBLIC_URL:-}/realms/edcv/protocol/openid-connect/certs" \
    "EDC_IAM_OAUTH2_ISSUER=${KEYCLOAK_PUBLIC_URL:-}/realms/edcv" \
    "WEB_HTTP_PORT=8080" \
    "WEB_HTTP_PATH=/api" \
    "WEB_HTTP_MANAGEMENT_PORT=8081" \
    "WEB_HTTP_MANAGEMENT_PATH=/api/mgmt" \
    "WEB_HTTP_PROTOCOL_PORT=8082" \
    "WEB_HTTP_PROTOCOL_PATH=/api/dsp" \
    "WEB_HTTP_CONTROL_PORT=8083" \
    "WEB_HTTP_CONTROL_PATH=/api/control" \
  -o none

log "Patching Control Plane with additionalPortMappings (8081 mgmt, 8082 dsp, 8083 control)..."
CP_YAML=$(mktemp)
az containerapp show --name "$CONTROLPLANE_APP" --resource-group "$RG" -o yaml > "$CP_YAML"
python3 - "$CP_YAML" <<'PY'
import sys, yaml
path = sys.argv[1]
with open(path) as f: d = yaml.safe_load(f)
d['properties']['configuration']['ingress']['additionalPortMappings'] = [
    {'targetPort': 8081, 'exposedPort': 8081, 'external': False},
    {'targetPort': 8082, 'exposedPort': 8082, 'external': False},
    {'targetPort': 8083, 'exposedPort': 8083, 'external': False},
]
with open(path, 'w') as f: yaml.safe_dump(d, f, sort_keys=False)
PY
az containerapp update --name "$CONTROLPLANE_APP" --resource-group "$RG" --yaml "$CP_YAML" -o none
rm -f "$CP_YAML"
ok "Control Plane (multi-port)"

# NATS needs JetStream enabled — controlplane's NatsContractNegotiationSubscriber
# refuses to start without it ("Timeout waiting for NATS JetStream server").
log "Enabling JetStream on NATS (-js -m 8222)..."
NATS_YAML=$(mktemp)
az containerapp show --name "$NATS_APP" --resource-group "$RG" -o yaml > "$NATS_YAML"
python3 - "$NATS_YAML" <<'PY'
import sys, yaml
path = sys.argv[1]
with open(path) as f: d = yaml.safe_load(f)
d['properties']['template']['containers'][0]['args'] = ['-js', '-m', '8222']
with open(path, 'w') as f: yaml.safe_dump(d, f, sort_keys=False)
PY
az containerapp update --name "$NATS_APP" --resource-group "$RG" --yaml "$NATS_YAML" -o none
rm -f "$NATS_YAML"
ok "NATS (JetStream enabled)"
# The update made a new NATS revision under the control plane created above.
restart_controlplane_after_nats_change

# ── Identity Hub ─────────────────────────────────────────────────────────────
log "Creating Identity Hub container app..."
az containerapp create \
  --name "$IDENTITYHUB_APP" --resource-group "$RG" --environment "$ACA_ENV" \
  --image "$IDENTITYHUB_IMAGE" \
  --registry-server "$ACR_LOGIN_SERVER" \
  --registry-username "$ACR_NAME" \
  --registry-password "$ACR_PASSWORD" \
  --cpu "$EDC_ID_CPU" --memory "$EDC_ID_MEMORY" \
  --min-replicas 1 --max-replicas 1 \
  --ingress internal --target-port 7081 \
  --secrets "pg-flex-password=${EDC_DB_PW}" "vault-token=${VAULT_SVC_TOKEN}" \
  --env-vars \
    "EDC_DATASOURCE_DEFAULT_URL=jdbc:postgresql://${PG_HOST}:${PG_PORT}/identityhub${EDC_DB_SUFFIX}?sslmode=${PG_SSLMODE}" \
    "EDC_FEATURE_PERSISTENCE=postgres" \
    "EDC_FEATURE_VAULT=hashicorp" \
    "EDC_FEATURE_EVENTS=nats" \
    "EDC_DATASOURCE_DEFAULT_USER=${PG_ADMIN}" \
    "EDC_DATASOURCE_DEFAULT_PASSWORD=secretref:pg-flex-password" \
    "JAVA_TOOL_OPTIONS=${EDC_POOL_OPTS} ${EDC_JVM_HEAP_OPTS}" \
    "EDC_SQL_SCHEMA_AUTOCREATE=true" \
    "EDC_VAULT_HASHICORP_URL=${VAULT_URL:-}" \
    "EDC_VAULT_HASHICORP_TOKEN=secretref:vault-token" \
    "EDC_ENCRYPTION_AES_KEY_ALIAS=aes-key-alias" \
    "EDC_IAM_OAUTH2_JWKS_URL=${KEYCLOAK_PUBLIC_URL:-}/realms/edcv/protocol/openid-connect/certs" \
    "WEB_HTTP_PORT=7081" \
    "WEB_HTTP_IDENTITY_PORT=7082" \
  -o none
ok "Identity Hub"

# ── Issuer Service ───────────────────────────────────────────────────────────
# The four WEB_HTTP_* settings below are not decoration: the launcher gives
# every web context its own port and path, and anything not set here falls
# back to a built-in default. Until 2026-09-28 only WEB_HTTP_PORT=10013 was
# passed, so the deployment bound the issuer admin API where nobody looked:
#
#   web.http.issueradmin.port -> default 15152      (ingress exposes 10013)
#   web.http.issueradmin.path -> default /api/issuer  (callers use /api/admin)
#
# ACA ingress publishes exactly one port, so the admin context must be the one
# on it. The default context moves to 10010, as in jad/issuerservice.env,
# rather than colliding. Both callers, the UI and 08-compliance-runner.sh,
# already build https://$ISSUER_APP.internal.$ACA_DOMAIN/api/admin, so the
# server was the only side that disagreed. That is #373: the route answered
# 502 on the demo and 200 everywhere else, for as long as the demo existed.
log "Creating Issuer Service container app..."
az containerapp create \
  --name "$ISSUER_APP" --resource-group "$RG" --environment "$ACA_ENV" \
  --image "$ISSUER_IMAGE" \
  --registry-server "$ACR_LOGIN_SERVER" \
  --registry-username "$ACR_NAME" \
  --registry-password "$ACR_PASSWORD" \
  --cpu "$EDC_ID_CPU" --memory "$EDC_ID_MEMORY" \
  --min-replicas 1 --max-replicas 1 \
  --ingress internal --target-port 10013 \
  --secrets "pg-flex-password=${EDC_DB_PW}" "vault-token=${VAULT_SVC_TOKEN}" \
  --env-vars \
    "EDC_DATASOURCE_DEFAULT_URL=jdbc:postgresql://${PG_HOST}:${PG_PORT}/issuerservice${EDC_DB_SUFFIX}?sslmode=${PG_SSLMODE}" \
    "EDC_FEATURE_PERSISTENCE=postgres" \
    "EDC_FEATURE_VAULT=hashicorp" \
    "EDC_FEATURE_EVENTS=nats" \
    "EDC_DATASOURCE_DEFAULT_USER=${PG_ADMIN}" \
    "EDC_DATASOURCE_DEFAULT_PASSWORD=secretref:pg-flex-password" \
    "JAVA_TOOL_OPTIONS=${EDC_POOL_OPTS} ${EDC_JVM_HEAP_OPTS}" \
    "EDC_SQL_SCHEMA_AUTOCREATE=true" \
    "EDC_VAULT_HASHICORP_URL=${VAULT_URL:-}" \
    "EDC_VAULT_HASHICORP_TOKEN=secretref:vault-token" \
    "EDC_ENCRYPTION_AES_KEY_ALIAS=aes-key-alias" \
    "EDC_IAM_OAUTH2_JWKS_URL=${KEYCLOAK_PUBLIC_URL:-}/realms/edcv/protocol/openid-connect/certs" \
    "WEB_HTTP_PORT=10010" \
    "WEB_HTTP_PATH=/api" \
    "WEB_HTTP_ISSUERADMIN_PORT=10013" \
    "WEB_HTTP_ISSUERADMIN_PATH=/api/admin" \
  -o none
ok "Issuer Service"

# ── Neo4j Proxy ──────────────────────────────────────────────────────────────
# TCK_* vars point the /tck endpoint at ACA-internal FQDNs. Without them the
# proxy falls back to Docker hostnames (controlplane, identityhub, …) that
# don't resolve in ACA, and every DSP/DCP test fails with "unreachable".
# TCK_CONTROLPLANE_MGMT_URL overrides the default /api/mgmt path because the
# controlplane on ACA is started with WEB_HTTP_MANAGEMENT_PATH=/management.
# TCK_CLIENT_SECRET is not set here, for the same reason as
# the UI's EDC_SERVICE_CLIENT_SECRET: rotate-edc-admin-client-secret.sh
# wires it from Key Vault.
log "Creating Neo4j Proxy container app..."
az containerapp create \
  --name "$NEO4J_PROXY_APP" --resource-group "$RG" --environment "$ACA_ENV" \
  --image "$NEO4J_PROXY_IMAGE" \
  --registry-server "$ACR_LOGIN_SERVER" \
  --registry-username "$ACR_NAME" \
  --registry-password "$ACR_PASSWORD" \
  --cpu 0.25 --memory 0.5Gi \
  --min-replicas 1 --max-replicas 1 \
  --ingress internal --target-port 9090 \
  --env-vars \
    "NEO4J_URI=bolt://${NEO4J_APP}:7687" \
    "NEO4J_ENCRYPTED=false" \
    "NEO4J_USER=${NEO4J_USER}" \
    "PORT=9090" \
    "TCK_KEYCLOAK_URL=${KEYCLOAK_PUBLIC_URL:-}" \
    "TCK_KEYCLOAK_REALM=edcv" \
    "TCK_CLIENT_ID=admin" \
    "KEYCLOAK_ISSUER=${KEYCLOAK_PUBLIC_URL:-}/realms/edcv" \
    "KEYCLOAK_PUBLIC_URL=${KEYCLOAK_PUBLIC_URL:-}/realms/edcv" \
    "TCK_CONTROLPLANE_DEFAULT_URL=https://${CONTROLPLANE_APP}.internal.${ACA_DOMAIN}" \
    "TCK_CONTROLPLANE_MGMT_URL=https://${CONTROLPLANE_APP}.internal.${ACA_DOMAIN}/management" \
    "TCK_IDENTITY_URL=https://${IDENTITYHUB_APP}.internal.${ACA_DOMAIN}/api/identity" \
    "TCK_ISSUER_URL=https://${ISSUER_APP}.internal.${ACA_DOMAIN}/api/admin" \
    "TCK_INFRA_OPTIONAL=true" \
  -o none
# The graph password as an ACA secret, never a plain value (#359).
wire_neo4j_password app "$NEO4J_PROXY_APP"
ok "Neo4j Proxy"

# ── Summary ──────────────────────────────────────────────────────────────────
log "EDC-V services complete"
echo "  NATS:         ${NATS_APP}"
echo "  Control Plane:${CONTROLPLANE_APP}"
echo "  Identity Hub: ${IDENTITYHUB_APP}"
echo "  Issuer:       ${ISSUER_APP}"
echo "  Neo4j Proxy:  ${NEO4J_PROXY_APP}"
