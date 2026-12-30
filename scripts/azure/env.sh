#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# Shared environment variables for Azure deployment scripts.
# Source this file — do not execute directly.
#   source scripts/azure/env.sh
#
# The hub's names are the defaults. A second resource group, such as a rebuild
# rehearsal (docs/azure-deployment-guide.md, section 4), sets RG and its own
# globally unique names (KEY_VAULT_NAME, ACR_NAME, PG_FLEX_NAME, SPE_DNS_SUFFIX)
# and an empty CUSTOM_DOMAIN in the environment before sourcing this file;
# guard_second_rg below refuses to go on while any of them still names the hub's.
#
# Workaround B (ADR-018) is over: Microsoft.DBforPostgreSQL and
# Microsoft.OperationalInsights are registered, Postgres is the Flexible Server
# (ADR-041) and the environment logs to Log Analytics.

set -euo pipefail

# ── Azure resource names ─────────────────────────────────────────────────────
export HUB_RG="rg-mvhd-dev"
export RG="${RG:-$HUB_RG}"
export LOCATION="westeurope"
# Derived at source time for the scripts that pass it on (it once went into the UI container).
export SUBSCRIPTION_ID="${SUBSCRIPTION_ID:-$(az account show --query id -o tsv 2>/dev/null || echo "")}"
export ACR_NAME="${ACR_NAME:-acrmvhdehds}"
export ACA_ENV="mvhd-env"
# Log Analytics workspace. The ACA environment logs to mvhd-logs; law-mvhd-dev no longer exists, and
# 07-observability.sh failed on its first call while this still named it.
export LAW_NAME="mvhd-logs"

# ── Persistent storage (Azure Files — ADR-017 + Workaround B) ───────────────
# Storage account name must be 3–24 lowercase alphanumerics, globally unique.
export STORAGE_ACCOUNT="stmvhddev$(printf '%s' "$RG$LOCATION" | shasum | cut -c1-6)"
export STORAGE_SKU="Standard_LRS"
export SHARE_NEO4J_DATA="neo4j-data"
export SHARE_NEO4J_LOGS="neo4j-logs"
export SHARE_VAULT_DATA="vault-data"
export QUOTA_NEO4J_DATA=10
export QUOTA_NEO4J_LOGS=5
export QUOTA_VAULT_DATA=2

# ── PostgreSQL (Flexible Server, ADR-041) ───────────────────────────────────
# Every consumer reaches Azure Database for PostgreSQL Flexible Server over TLS.
# The mvhd-postgres container app (Workaround B, ADR-018) cannot keep its data
# on SMB and wiped every database on each restart; it stays named here only so
# 13-postgres-flexible-server.sh phase 4 can find and retire it.
#
# There is no password in this file any more. The one that was here was
# committed to a public repository and was what all eight consumers used.
# pg_admin_password (below, after kv_secret) reads it when a caller needs it.
export PG_APP="mvhd-postgres"
export PG_FLEX_NAME="${PG_FLEX_NAME:-mvhd-pg-b53a0449}"
export PG_SERVER="$PG_FLEX_NAME"
export PG_HOST="${PG_FLEX_NAME}.postgres.database.azure.com"
export PG_PORT=5432
export PG_ADMIN="mvhdadmin"
# Every client checks the server's certificate and name (#442). `require` only
# encrypts: it accepts any certificate, so whoever can redirect the connection
# reads the password. Each driver spells the check its own way, measured with
# scripts/test-postgres-tls.sh on the images that run on Azure:
#   JDBC   verify-full alone looks for ~/.postgresql/root.crt, which no image
#          has, and refuses every server; the factory makes it use the JVM's roots
#   libpq  psql needs sslrootcert=system for the same reason; Vault's Go driver
#          reads the same URL as its psql sidecar and accepts it
#   plain  CFM (lib/pq) reads the image's CA bundle, siglet (sqlx) its own
#          built-in roots; siglet refuses sslrootcert=system
# PG_TLS_VERIFY=0 renders the old setting, for a rollback only.
if [ "${PG_TLS_VERIFY:-1}" = 0 ]; then
  export PG_TLS_JDBC="sslmode=require" PG_TLS_LIBPQ="sslmode=require" PG_TLS_PLAIN="sslmode=require"
else
  export PG_TLS_JDBC="sslmode=verify-full&sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory"
  export PG_TLS_LIBPQ="sslmode=verify-full&sslrootcert=system"
  export PG_TLS_PLAIN="sslmode=verify-full"
fi
# Pinned per ADR-029 (issue #97 Phase A): major 16 on Azure until a
# pg_upgrade/dump-restore migration exists — local dev runs 17.x.
export POSTGRES_VERSION="16.14"
export PG_IMAGE="${ACR_NAME}.azurecr.io/postgres:${POSTGRES_VERSION}"
# The databases on the Flexible Server, and who creates each (status.sh lists
# them). The EDC 0.18 set (controlplane, dataplane, dataplane_omop,
# identityhub, issuerservice) was dropped with #594 and #927.
#   keycloak cfm                           13-postgres-flexible-server.sh 2
#   vault                                  14-vault-on-postgres.sh 1
#   controlplane, identityhub, issuerservice
#   and cfm, each with EDC_DB_SUFFIX,
#   and siglet_v1                          create-edc-v1-databases.sh
#   taskdb                                 wire-task-store.sh
#   dataplane_v1 (owner: role dataplane)   create-dataplane-database.sh
# The list itself, PG_DATABASES, is set where EDC_DB_SUFFIX is known, below.

# ── Custom domain (24/7 public demo) ────────────────────────────────────────
# Empty for a second resource group: 06-post-deploy.sh then binds no hostname,
# and the UI and Keycloak answer on their Container Apps addresses.
export CUSTOM_DOMAIN="${CUSTOM_DOMAIN-ehds.mabu.red}"

# ── Container Apps ───────────────────────────────────────────────────────────
export NEO4J_APP="mvhd-neo4j"
export NEO4J_PROXY_APP="mvhd-neo4j-proxy"
export SIGLET_APP="mvhd-siglet"
export UI_APP="mvhd-ui"
export KEYCLOAK_APP="mvhd-keycloak"
export VAULT_APP="mvhd-vault"
export NATS_APP="mvhd-nats"
export CONTROLPLANE_APP="mvhd-controlplane"
export IDENTITYHUB_APP="mvhd-identityhub"
export ISSUER_APP="mvhd-issuerservice"
# The FHIR validator behind the proxy's $validate (ADR-097, 22-matchbox.sh).
export MATCHBOX_APP="mvhd-matchbox"
# The push data plane beside siglet (ADR-095, 23-dataplane.sh) and its Kafka
# broker on Azure, an Event Hubs namespace (ADR-096). The namespace is not a
# Container App: the off-hours schedule cannot stop it.
export DATAPLANE_APP="mvhd-dataplane"
export EVENTHUBS_NAMESPACE="${EVENTHUBS_NAMESPACE:-evhns-mvhd-b53a0449}"
# EDC 0.18's two data planes and the seven apps of the 2026-03 CFM were
# deleted on 2026-11-09 (#927). CFM 0.0.7's apps (ADR-085) are named in
# 20-cfm-fork.sh.

# Keycloak's public host. The hub's is auth.ehds.mabu.red, which most scripts
# take as their default. A second resource group has no custom domain, so its
# Keycloak answers on its Container Apps address; once 01-foundation.sh has
# made the environment, that address is the default here, and every script
# reaches this resource group's Keycloak rather than the hub's.
if [ "$RG" != "$HUB_RG" ] && [ -z "${KEYCLOAK_PUBLIC_HOSTNAME:-}" ]; then
  _aca_domain=$(az containerapp env show --name "$ACA_ENV" --resource-group "$RG" \
    --query properties.defaultDomain -o tsv 2>/dev/null || true)
  if [ -n "$_aca_domain" ]; then
    export KEYCLOAK_PUBLIC_HOSTNAME="${KEYCLOAK_APP}.${_aca_domain}"
    export KEYCLOAK_PUBLIC_URL="${KEYCLOAK_PUBLIC_URL:-https://${KEYCLOAK_PUBLIC_HOSTNAME}}"
  fi
  unset _aca_domain
fi
# The base URL the admin scripts (wire-*.sh, secure-accounts.sh, ...) call:
# auth.<custom domain> where there is one, otherwise the address above.
# get_aca_fqdns does not touch it, so evaluating that does not move a script
# from the custom domain to the Container Apps address.
if [ -n "$CUSTOM_DOMAIN" ]; then
  export KEYCLOAK_BASE_URL="https://auth.${CUSTOM_DOMAIN}"
else
  export KEYCLOAK_BASE_URL="${KEYCLOAK_PUBLIC_URL:-}"
fi

# ── ACA Jobs ─────────────────────────────────────────────────────────────────
export NEO4J_SEED_JOB="mvhd-neo4j-seed"
export VAULT_BOOTSTRAP_JOB="mvhd-vault-bootstrap"
export FHIR_LOADER_JOB="mvhd-fhir-loader"
export CATALOG_CRAWLER_JOB="mvhd-catalog-crawler"
export CATALOG_ENRICHER_APP="mvhd-catalog-enricher"

# ── Pinned upstream versions (ADR-029; issue #97 Phase A, inventoried 2026-07-15)
# Third-party images are pinned to what the floating tags resolved to at pin
# time (Docker Hub/Quay digests verified). Bumps are deliberate PRs, not pulls.
# POSTGRES_VERSION is pinned above next to PG_IMAGE.
export NEO4J_VERSION="5.26.28-community"
# Neo4j's size (ADR-056). Community has no cluster, so up is the only way.
# Heap + page cache + direct memory + the JVM's rest must fit the container:
# 1.5 + 1 + 0.5 + about 0.3 GiB of 4. At 1 vCPU / 2 GiB (heap 1 GiB, page
# cache 384 MiB) it ran at 2.0 to 2.09 GB idle and was killed for memory
# (exit 137) under stress (#571). size-neo4j.sh applies these to the live app.
export NEO4J_CPU="2.0"
export NEO4J_MEMORY="4Gi"
export NEO4J_HEAP="1536m"
export NEO4J_PAGECACHE="1g"
export NEO4J_DIRECT_MEMORY="512m"
# The UI's size (ADR-061). One Node process per replica, so a whole core each
# and more replicas on an HTTP concurrency rule, instead of three halves on
# ACA's default rule of 10 concurrent requests: the stress runs of 2026-10-06
# pinned 3 x 0.5 vCPU from 200 users on (#571). size-ui.sh applies these;
# offhours.sh restores the replica range on the morning start (keep its
# UI_MAX_REPLICAS equal to this one, it does not source this file).
export UI_CPU="1.0"
export UI_MEMORY="2Gi"
export UI_MIN_REPLICAS="1"
export UI_MAX_REPLICAS="6"
export UI_SCALE_CONCURRENCY="15"
# The Java EDC apps' size (ADR-089). Measured over seven days on 2026-11-11:
# the control plane held 305 to 379 MiB and 0.015 vCPU (p95), IdentityHub and
# the IssuerService under 200 MiB and 0.005 vCPU each, on 2 vCPU and 4 GiB
# between them. A JVM takes a quarter of the container's memory as its heap
# unless told otherwise, so halving the container would halve the heap:
# EDC_JVM_HEAP_OPTS keeps the heap ceiling where it was (512 MiB for the
# control plane, 256 MiB for the other two). size-edc.sh applies these.
# The control plane is no longer sized from quiet days: ADR-120 gives it a
# whole core, 2 GiB and two NATS workers per subscriber (negotiations and
# transfers), measured under contracts-stress on 2026-12-22 (#1451) at 47 %
# more agreements than 0.5 vCPU with EDC's one worker. More workers than the
# pool of 8 can serve stalled the hub (four did). A load test may still size
# it for one run and put it back without the variables:
#   EDC_CP_CPU=0.5 EDC_CP_MEMORY=1Gi EDC_CP_NATS_WORKERS=1 scripts/azure/size-edc.sh mvhd-controlplane
export EDC_CP_CPU="${EDC_CP_CPU:-1.0}"
export EDC_CP_MEMORY="${EDC_CP_MEMORY:-2Gi}"
export EDC_CP_NATS_WORKERS="${EDC_CP_NATS_WORKERS:-2}"
export EDC_ID_CPU="0.25"
export EDC_ID_MEMORY="0.5Gi"
# The IdentityHub on its own (#1430, ADR-111): it signs every token of every
# DSP message, and the measurement runs it at 0.25 and at 0.5 vCPU. Same as
# the IssuerService unless overridden for that run:
#   EDC_IH_CPU=0.5 EDC_IH_MEMORY=1Gi scripts/azure/size-edc.sh mvhd-identityhub
export EDC_IH_CPU="${EDC_IH_CPU:-$EDC_ID_CPU}"
export EDC_IH_MEMORY="${EDC_IH_MEMORY:-$EDC_ID_MEMORY}"
export EDC_JVM_HEAP_OPTS="-XX:MaxRAMPercentage=50"
# Matchbox's size (ADR-097). Measured locally: about 2.7 GB once an engine
# is built for the HL7 Europe IGs. The image's JVM takes 70 % of the
# container's memory as its heap ceiling; the Consumption profile pairs 4 GiB
# with 2 vCPU. 22-matchbox.sh applies these.
export MATCHBOX_CPU="2.0"
export MATCHBOX_MEMORY="4Gi"
export KEYCLOAK_VERSION="26.8.0" # minor bump from 26.6.4 (#556, ADR-029 cadence)
export VAULT_VERSION="2.0"
export NATS_VERSION="2.14.3-alpine"

# ── Container images ─────────────────────────────────────────────────────────
export ACR_LOGIN_SERVER="${ACR_NAME}.azurecr.io"
# mvhd-ui / mvhd-neo4j-proxy stay :latest on purpose — they are OUR images,
# rebuilt and rolled by deploy-azure.yml on every merge to main (ADR-029).
export UI_IMAGE="${ACR_LOGIN_SERVER}/mvhd-ui:latest"
export NEO4J_PROXY_IMAGE="${ACR_LOGIN_SERVER}/mvhd-neo4j-proxy:latest"
export NEO4J_IMAGE="${ACR_LOGIN_SERVER}/neo4j:${NEO4J_VERSION}"
export KEYCLOAK_IMAGE="${ACR_LOGIN_SERVER}/keycloak:${KEYCLOAK_VERSION}"
export VAULT_IMAGE="${ACR_LOGIN_SERVER}/vault:${VAULT_VERSION}"
export NATS_IMAGE="${ACR_LOGIN_SERVER}/nats:${NATS_VERSION}"
# JAD / CFM images (issue #116). Unlike mvhd-ui these are NOT ours and are NOT
# rebuilt on merge, so `:latest` bought nothing and cost a lot: ACA caches
# `:latest` and will not re-pull on restart (gotcha #6), freezing each app on
# whatever digest its revision was created with, with nothing to roll back to.
#
# Pinned to the BUILD DATE, not a git SHA. #116 suggested tagging these with the
# upstream commit `4a7e5bd…` that docker-compose.jad.yml uses, and an earlier
# revision of this comment repeated that. It is wrong: the ACR images are a
# different build. Measured 2026-09-09 —
#
#   ACR jad-controlplane:latest        sha256:2516cbeb…  (built 2026-04-14)
#   ghcr …/controlplane:4a7e5bd…       sha256:37b7840b…  (linux/amd64)
#
# Issue #97 Phase A already recorded that these images carry no OCI labels and
# their source commits are unrecoverable, so a SHA tag would assert a provenance
# the image does not have — worse than `:latest`, because it looks authoritative.
# The build date is what we can actually verify.
#
# The tags were created by aliasing the digest already running, so pinning is a
# content-free change:
#   az acr import -n acrmvhdehds \
#     --source acrmvhdehds.azurecr.io/<repo>@<digest> --image <repo>:2026-04-14
#
# scripts/check-deployed-image-pins.sh fails if any deployed app resolves to
# `:latest`, which is the check that was missing when #116 went unnoticed.
#
# The EDC 1.0 launchers, built here (runtimes/edc, ADR-076) and pushed by
# push-edc1-images.sh as mvhd-edc-<x>:<EDC1_TAG>. 04-edc-services.sh creates
# the apps from them; migrate-edc-to-v1.sh gives each its full settings. The
# jad-* images of EDC 0.18 and the April build, and the 2026-03 CFM's, were
# deleted from ACR on 2026-11-10 (#927).
export EDC1_TAG="${EDC1_TAG:-}"
# The suffix of the EDC databases the launchers run on: <name><suffix> for the
# control plane, IdentityHub and IssuerService. An EDC release candidate ships
# no schema migration from the one before it (Connector #6186 dropped the
# column migrations in RC6), so each RC the hub moves to starts on fresh
# databases next to the previous ones, which stay as the rollback (#930).
# _v1 was RC5's (dropped 2026-11-13), _v1rc6 is RC6's, _v1rc7 RC7's, _v1rc8
# RC8's, _v1rc9 RC9's, _v100 the 1.0.0 release's. siglet keeps siglet_v1: it is not EDC.
# From 1.0.0 the schema comes from Flyway (run-edc-migrations.sh), and later
# releases migrate the same databases: the suffix stays _v100.
export EDC_DB_SUFFIX="${EDC_DB_SUFFIX:-_v100}"
# The databases on the Flexible Server; the comment at PG_IMAGE says who creates each.
export PG_DATABASES=(keycloak cfm vault "controlplane${EDC_DB_SUFFIX}" "identityhub${EDC_DB_SUFFIX}"
                     "issuerservice${EDC_DB_SUFFIX}" "cfm${EDC_DB_SUFFIX}" siglet_v1 taskdb dataplane_v1)
export CONTROLPLANE_IMAGE="${ACR_LOGIN_SERVER}/mvhd-edc-controlplane:${EDC1_TAG}"
export IDENTITYHUB_IMAGE="${ACR_LOGIN_SERVER}/mvhd-edc-identity-hub:${EDC1_TAG}"
export ISSUER_IMAGE="${ACR_LOGIN_SERVER}/mvhd-edc-issuerservice:${EDC1_TAG}"

# ── Neo4j ────────────────────────────────────────────────────────────────────
export NEO4J_USER="neo4j"
# The hub graph's password is not in this file (#359). Until 2026-11-11 it was
# the compose default, "healthdataspace", on every app and job that opens the
# graph. It is the Key Vault secret neo4j-password now, and each app or job
# holds it as the ACA secret neo4j-password with
# NEO4J_PASSWORD=secretref:neo4j-password (wire_neo4j_password below).
# rotate-neo4j-password.sh changes it in Neo4j and in every holder.
export NEO4J_PASSWORD_SECRET="neo4j-password"
# Bolt is the only way in. mvhd-neo4j has TCP ingress with targetPort and
# exposedPort 7687 and no additionalPortMappings, and ACA routes environment-
# local TCP by short app name only — the internal FQDN is HTTP ingress and
# times out on TCP. NEO4J_INTERNAL_URL and NEO4J_HTTP_URL used to be derived
# below as that FQDN and served neither Bolt nor HTTP; issue #205 is what they
# cost. Reachable from inside the ACA environment only, not from a workstation.
export NEO4J_BOLT_URI="bolt://${NEO4J_APP}:7687"

# ── The two SPE workspaces and the access body's Trustee (ADR-068, ADR-069) ─
# 21-aci-confidential-spe.sh creates all of this. SPE-1 (AlphaKlinik Berlin)
# and SPE-2 (Limburg Medical Centre) are ACI confidential container groups
# (sku Confidential, AMD SEV-SNP), each Neo4j loaded per permit from a sealed
# extract whose key only Trustee releases. AKS is not possible in this tenant
# (pol-ssg-prd-restriction_sku_kubernetes, ADR-069). Bolt with TLS on each
# group's public DNS name; the CA is ours and the proxy pins it.
export SPE_ACI_GROUPS=(mvhd-spe-1 mvhd-spe-2)
export SPE_DNS_SUFFIX="${SPE_DNS_SUFFIX:-b53a0449}"   # ACI DNS labels are unique per region
export SPE_PERMIT_ID="hdab-medreg-spe-2026-001"
export SPE_PULL_IDENTITY="id-mvhd-spe-pull"           # AcrPull for the groups
export SPE_LOADER_REPO="mvhd-spe-loader"               # in ACR_NAME
export KBS_CLIENT_ACI_REPO="kbs-client-aci"
export SPE_STORE_BUILDER_REPO="mvhd-spe-store-builder" # the loader in the workspaces' Neo4j image (ADR-110)
export TRUSTEE_VERSION="v0.22.0"
export TRUSTEE_COMMIT="512fed65642015b849f38fb13bfdec7806639987"
# Trustee, operated as if by MedReg DE (the access body; ADR-068 "Not decided
# here"): its own app, identity, shares and admin job, none of them shared
# with the hub. Its admin token, token signing key and the extract keys live on
# its own shares, never in the hub's Key Vault.
export TRUSTEE_APP="mvhd-trustee"
export TRUSTEE_IDENTITY="id-mvhd-trustee"
export TRUSTEE_ADMIN_JOB="mvhd-trustee-admin"
export SHARE_TRUSTEE_KEYS="trustee-keys"
export SHARE_TRUSTEE_DATA="trustee-data"
export SHARE_SPE_EXTRACTS="spe-extracts"
export TRUSTEE_KBS_SOURCE="ghcr.io/confidential-containers/key-broker-service:built-in-as-v0.22.0@sha256:c1960cb4df0b1bdc0e4309f97dc65b0a1a777a92dabb2211acb45542f906c625"
export TRUSTEE_KBS_IMAGE="${ACR_LOGIN_SERVER}/key-broker-service:built-in-as-${TRUSTEE_VERSION}"
# State this laptop keeps per resource group, outside the repository: the
# rollback copies of migrate-edc-to-v1.sh and the SPE CA and state of
# 21-aci-confidential-spe.sh. The hub's stays where it always was; a second
# resource group gets its own folder, so a rehearsal never replaces the hub's
# rollback point or CA.
if [ "$RG" = "$HUB_RG" ]; then
  export MVHD_LOCAL_DIR="${MVHD_LOCAL_DIR:-${HOME}/.mvhd}"
else
  export MVHD_LOCAL_DIR="${MVHD_LOCAL_DIR:-${HOME}/.mvhd/rg/${RG}}"
fi
# Outside the repository: the CA that signs the workspaces' Bolt certificates.
export SPE_CA_DIR="${SPE_CA_DIR:-${MVHD_LOCAL_DIR}/spe-ca}"
# Hub Key Vault (ADR-036): the workspaces' Neo4j passwords, which the proxy
# reads by keyvaultref. Not in the key path: the extract keys are Trustee's.
export KV_SPE1_NEO4J_PASSWORD="spe-1-neo4j-password"
export KV_SPE2_NEO4J_PASSWORD="spe-2-neo4j-password"

# ── Azure Key Vault (ADR-036) ────────────────────────────────────────────────
# Operator secrets live here and are referenced, never copied into this file.
export KEY_VAULT_NAME="${KEY_VAULT_NAME:-kv-mvhd-b53a0449}"
# The identity every keyvaultref in the hub's apps and jobs goes through (Key
# Vault Secrets User on KEY_VAULT_NAME). Named for the first app that used it
# (11-claude-federation.sh); 01-foundation.sh creates it and grants the role.
export KV_READER_IDENTITY="id-mvhd-claude-federation"

# A second resource group must not reach the hub's globally named resources:
# Key Vault, registry, Flexible Server and the ACI DNS labels are addressed by
# name alone, so a rehearsal that kept a default would write into the hub's
# vault and registry while every resource group argument pointed elsewhere.
guard_second_rg() {
  [ "$RG" = "$HUB_RG" ] && return 0
  local bad="" pair var hub
  for pair in "KEY_VAULT_NAME=kv-mvhd-b53a0449" "ACR_NAME=acrmvhdehds" \
    "PG_FLEX_NAME=mvhd-pg-b53a0449" "SPE_DNS_SUFFIX=b53a0449" "CUSTOM_DOMAIN=ehds.mabu.red"; do
    var="${pair%%=*}"; hub="${pair#*=}"
    [ "${!var}" = "$hub" ] && bad="${bad} ${var}"
  done
  case "${KEYCLOAK_PUBLIC_HOSTNAME:-}${KEYCLOAK_PUBLIC_URL:-}" in
    *ehds.mabu.red*) bad="${bad} KEYCLOAK_PUBLIC_HOSTNAME/URL" ;;
  esac
  [ -z "$bad" ] && return 0
  echo "[env] RG=${RG} is not the hub (${HUB_RG}), but these still name the hub's:${bad}." >&2
  echo "[env] Set each to this resource group's own value (CUSTOM_DOMAIN to empty) first." >&2
  return 1
}
guard_second_rg || { return 1 2>/dev/null || exit 1; }

# Reads a secret from the vault. Returns empty and warns rather than failing, so
# sourcing this file still works for the many scripts that need no secret at all.
# A non-empty second argument suppresses the warning, for callers that have a
# fallback of their own and would otherwise print a scare line before succeeding.
kv_secret() {
  local name="$1" quiet="${2:-}" value
  value=$(az keyvault secret show --vault-name "$KEY_VAULT_NAME" --name "$name" \
    --query value -o tsv 2>/dev/null) || true
  if [ -z "$value" ] && [ -z "$quiet" ]; then
    echo "[env] WARNING: could not read '$name' from $KEY_VAULT_NAME." >&2
    echo "[env] Run 'az login' and check the Key Vault Secrets User role." >&2
  fi
  printf '%s' "$value"
}

# The Flexible Server admin password. Key Vault first, then the ACA secret
# 13-postgres-flexible-server.sh phase 3b put on the control plane, for the same
# reason kc_admin_password falls back: the CI service principal cannot read the
# vault. Empty on a first deploy, before phase 1 has generated it.
pg_admin_password() {
  local value
  value=$(kv_secret postgres-admin-password quiet)
  if [ -z "$value" ]; then
    value=$(az containerapp secret show --name "$CONTROLPLANE_APP" --resource-group "$RG" \
      --secret-name pg-flex-password --query value -o tsv 2>/dev/null) || true
  fi
  if [ -z "$value" ]; then
    echo "[env] WARNING: no postgres-admin-password from $KEY_VAULT_NAME or from" >&2
    echo "[env] the pg-flex-password secret on $CONTROLPLANE_APP. Run 'az login', or" >&2
    echo "[env] run 13-postgres-flexible-server.sh 1 if the server does not exist yet." >&2
  fi
  printf '%s' "$value"
}

# The hub Neo4j password. Key Vault first, then the ACA secret on the proxy, for
# the reason kc_admin_password falls back: the CI identity cannot read the vault
# but may list an app's secrets. A non-empty argument suppresses the warning.
neo4j_password() {
  local value
  value=$(kv_secret "$NEO4J_PASSWORD_SECRET" quiet)
  if [ -z "$value" ]; then
    value=$(az containerapp secret show --name "$NEO4J_PROXY_APP" --resource-group "$RG" \
      --secret-name "$NEO4J_PASSWORD_SECRET" --query value -o tsv 2>/dev/null) || true
  fi
  if [ -z "$value" ] && [ -z "${1:-}" ]; then
    echo "[env] WARNING: no ${NEO4J_PASSWORD_SECRET} from $KEY_VAULT_NAME or from" >&2
    echo "[env] the ACA secret on $NEO4J_PROXY_APP. Run 'az login'; on a first deploy," >&2
    echo "[env] 02-data-layer.sh creates it." >&2
  fi
  printf '%s' "$value"
}

# wire_neo4j_password app|job <name> [variable]: the password as the ACA secret
# neo4j-password on <name>, and <variable> (default NEO4J_PASSWORD) as a
# reference to it. The value is never printed. An app gets a new revision.
wire_neo4j_password() {
  local kind="$1" name="$2" var="${3:-NEO4J_PASSWORD}" pw
  pw=$(neo4j_password)
  [ -n "$pw" ] || { echo "[env] no Neo4j password to give ${name}" >&2; return 1; }
  if [ "$kind" = job ]; then
    az containerapp job secret set --name "$name" --resource-group "$RG" \
      --secrets "${NEO4J_PASSWORD_SECRET}=${pw}" -o none
    az containerapp job update --name "$name" --resource-group "$RG" \
      --set-env-vars "${var}=secretref:${NEO4J_PASSWORD_SECRET}" -o none
  else
    az containerapp secret set --name "$name" --resource-group "$RG" \
      --secrets "${NEO4J_PASSWORD_SECRET}=${pw}" -o none
    az containerapp update --name "$name" --resource-group "$RG" \
      --set-env-vars "${var}=secretref:${NEO4J_PASSWORD_SECRET}" -o none
  fi
}

# ── Keycloak ─────────────────────────────────────────────────────────────────
export KC_ADMIN_USER="admin"
# Was literally "admin" in this file until 2026-09-13. That was tolerable while
# Keycloak guarded a demo realm; it stopped being tolerable when the same realm
# began gating access to paid inference (ADR-034, ADR-036). Resolved lazily so
# sourcing env.sh does not require a vault round trip for scripts that never
# touch Keycloak.
# Key Vault first, the container app's own secret second. Both hold the same
# value: 03-identity.sh writes the ACA secret from the vault at deploy time.
#
# The fallback exists because the CI service principal cannot read the vault.
# mvhd-github-actions is Contributor on the resource group, which carries
# Microsoft.App/containerApps/listSecrets, but it is not Key Vault Secrets User
# and kv-mvhd-b53a0449 has enableRbacAuthorization=true, so Contributor grants
# nothing on the data plane. aca-schedule.yml's realm-restore step had been
# failing on every run behind continue-on-error, printing "could not read
# keycloak-admin-password", which means a realm that went missing would not
# have been restored by the thing added to restore it.
#
# On a first deploy the app does not exist yet and both reads come back empty.
# That is the same answer the vault-only version gave, and 03-identity.sh is
# the caller that then creates the secret.
kc_admin_password() {
  local value
  value=$(kv_secret keycloak-admin-password quiet)
  if [ -z "$value" ]; then
    value=$(az containerapp secret show --name "$KEYCLOAK_APP" --resource-group "$RG" \
      --secret-name keycloak-admin-password --query value -o tsv 2>/dev/null) || true
  fi
  if [ -z "$value" ]; then
    echo "[env] WARNING: no keycloak-admin-password from $KEY_VAULT_NAME or from" >&2
    echo "[env] the ACA secret on $KEYCLOAK_APP. Run 'az login'. The caller needs" >&2
    echo "[env] 'Key Vault Secrets User' on the vault, or Contributor on $RG." >&2
  fi
  printf '%s' "$value"
}
export KC_DB_NAME="keycloak"

# ── Vault ────────────────────────────────────────────────────────────────────
# The fixed-id token a fresh environment starts with (the vault-unseal sidecar
# creates it, VAULT_ENSURE_TOKEN_ID). rotate-vault-token.sh replaces it on the
# services and revokes it (#359); read the live one with vault_service_token.
export VAULT_ROOT_TOKEN="root"

# The token the EDC services use against Vault: the ACA secret vault-token on
# the control plane once rotate-vault-token.sh has run, before that the plain
# env value the apps were created with, then the fresh-environment default.
# Prints the token for a variable; never echo it.
vault_service_token() {
  local t
  t=$(az containerapp secret show --name "$CONTROLPLANE_APP" --resource-group "$RG" \
    --secret-name vault-token --query value -o tsv 2>/dev/null || true)
  [ -n "$t" ] || t=$(az containerapp show --name "$CONTROLPLANE_APP" --resource-group "$RG" \
    --query "properties.template.containers[0].env[?name=='EDC_VAULT_HASHICORP_TOKEN'].value | [0]" \
    -o tsv 2>/dev/null || true)
  printf '%s' "${t:-$VAULT_ROOT_TOKEN}"
}

# The issuer Keycloak puts in the "iss" claim of an edcv token, read from the
# realm's discovery document rather than built from a URL. Vault's provisioner
# JWT role binds to it, and the bootstrap used to bind to the internal ACA URL
# it talks to Keycloak on, so every agent token was refused (#455). Keycloak
# answers with KC_HOSTNAME (auth.ehds.mabu.red) whichever URL it was asked on.
# Prints nothing when Keycloak does not answer; callers must check.
keycloak_issuer() {
  curl -sf -m 20 "${KEYCLOAK_PUBLIC_URL:-https://auth.ehds.mabu.red}/realms/edcv/.well-known/openid-configuration" \
    | python3 -c 'import json, sys; print(json.load(sys.stdin).get("issuer", ""))' 2>/dev/null || true
}

# ── Derived FQDNs (populated after ACA environment is created) ───────────────
# These are set by running: eval "$(get_aca_fqdns)"
get_aca_fqdns() {
  local domain
  domain=$(az containerapp env show --name "$ACA_ENV" --resource-group "$RG" \
    --query "properties.defaultDomain" -o tsv 2>/dev/null || echo "")
  if [[ -z "$domain" ]]; then
    echo "# ACA environment not yet created — FQDNs unavailable"
    return
  fi
  cat <<EOF
export ACA_DOMAIN="${domain}"
export NEO4J_PROXY_URL="https://${NEO4J_PROXY_APP}.internal.${domain}"
export VAULT_URL="https://${VAULT_APP}.internal.${domain}"
export KEYCLOAK_INTERNAL_URL="https://${KEYCLOAK_APP}.internal.${domain}"
# KEYCLOAK_PUBLIC_URL: external-facing Keycloak URL. After issue #28 Phase 2,
# the canonical value is https://auth.ehds.mabu.red — set
# KEYCLOAK_PUBLIC_HOSTNAME=auth.ehds.mabu.red in your shell before sourcing
# env.sh to pick it up. Default falls back to the long ACA FQDN so fresh
# deploys work even when DNS hasn't been bound yet (run the
# keycloak-custom-domain workflow afterwards to flip to the custom domain).
export KEYCLOAK_PUBLIC_HOSTNAME="\${KEYCLOAK_PUBLIC_HOSTNAME:-${KEYCLOAK_APP}.${domain}}"
export KEYCLOAK_PUBLIC_URL="https://\${KEYCLOAK_PUBLIC_HOSTNAME}"
export UI_PUBLIC_URL="https://${UI_APP}.${domain}"
export CONTROLPLANE_URL="https://${CONTROLPLANE_APP}.internal.${domain}"
export NATS_URL="nats://${NATS_APP}.internal.${domain}:4222"
EOF
}

# ── Helper functions ─────────────────────────────────────────────────────────
log()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m ✓\033[0m  %s\n' "$*"; }
err()  { printf '\033[1;31m ✗\033[0m  %s\n' "$*" >&2; }
warn() { printf '\033[1;33m ⚠\033[0m  %s\n' "$*"; }

# ADR-126: without sticky sessions a wallet sign-in started on one UI replica
# is polled on another, so the UI must keep it where all of them can read it.
# deploy-azure.yml sets this together with the image that has the code.
require_ui_state_store() {
  local store
  store=$(az containerapp show --name "$UI_APP" --resource-group "$RG" \
    --query "properties.template.containers[0].env[?name=='UI_STATE_STORE'].value | [0]" -o tsv)
  if [[ "$store" != proxy ]]; then
    err "${UI_APP} has no UI_STATE_STORE=proxy: its replicas do not share wallet sign-ins."
    err "Sticky sessions must stay on until deploy-azure.yml has deployed ADR-126."
    return 1
  fi
}

wait_for_app() {
  local name="$1" max="${2:-60}" i=0
  log "Waiting for ${name} to be running..."
  while [[ $i -lt $max ]]; do
    local status
    status=$(az containerapp show --name "$name" --resource-group "$RG" \
      --query "properties.runningStatus" -o tsv 2>/dev/null || echo "")
    if [[ "$status" == "Running" ]]; then
      ok "${name} is running"
      return 0
    fi
    sleep 5
    i=$((i + 1))
  done
  err "${name} did not reach Running state within $((max * 5))s"
  return 1
}

# ADR-084: a new mvhd-nats revision or replica takes the control plane's task
# streams with it (cn-stream and tp-stream live in memory, and the control
# plane creates them at startup only), and every negotiation answers 500 until
# it restarts. A script that changes NATS calls this once it has; the control
# plane's liveness probe catches every other case within about two minutes.
restart_controlplane_after_nats_change() {
  local cp_status nats_rev state="" cp_rev
  cp_status=$(az containerapp show --name "$CONTROLPLANE_APP" --resource-group "$RG" \
    --query "properties.runningStatus" -o tsv 2>/dev/null || echo "")
  if [[ "$cp_status" != "Running" ]]; then
    log "${CONTROLPLANE_APP} is ${cp_status:-absent}: its next start creates the NATS task streams"
    return 0
  fi
  nats_rev=$(az containerapp show --name "$NATS_APP" --resource-group "$RG" \
    --query "properties.latestRevisionName" -o tsv)
  for _ in $(seq 1 24); do
    state=$(az containerapp revision show --name "$NATS_APP" --resource-group "$RG" \
      --revision "$nats_rev" --query "properties.runningState" -o tsv 2>/dev/null || echo "")
    [[ "$state" == Running || "$state" == RunningAtMaxScale ]] && break
    sleep 5
  done
  if [[ "$state" != Running && "$state" != RunningAtMaxScale ]]; then
    warn "${nats_rev} is ${state:-unknown}; restart ${CONTROLPLANE_APP} once NATS runs (ADR-084)"
    return 0
  fi
  sleep 10 # JetStream answers a few seconds after the replica runs
  cp_rev=$(az containerapp show --name "$CONTROLPLANE_APP" --resource-group "$RG" \
    --query "properties.latestRevisionName" -o tsv)
  log "Restarting ${cp_rev}: NATS changed, and the task streams went with it (ADR-084)"
  az containerapp revision restart --name "$CONTROLPLANE_APP" --resource-group "$RG" \
    --revision "$cp_rev" -o none
  ok "${CONTROLPLANE_APP} restarted; its startup creates cn-stream and tp-stream"
}
