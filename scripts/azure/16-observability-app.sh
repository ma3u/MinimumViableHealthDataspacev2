#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# Phase 16: mvhd-observability, the Grafana of the live hub (ADR-045, #418).
# =============================================================================
# One Container App running the OpenTelemetry Collector, Loki, Tempo,
# Prometheus and Grafana (observability/azure/Dockerfile). Grafana is public
# and signs in through Keycloak only (realm edcv, client mvhd-grafana); the
# collector's OTLP port 4318 is internal to the environment.
#
#   16-observability-app.sh               build the image, wire Keycloak, create or update the app
#   16-observability-app.sh --wire-proxy  point mvhd-neo4j-proxy's traces and logs at it
#                                         (needs a proxy image with OTLP logs, #418)
#   16-observability-app.sh --bind-domain bind grafana.<custom domain> once its DNS records exist
#   16-observability-app.sh --check       report, change nothing
#
# Secrets: the Keycloak client secret and the Grafana admin password are
# generated here, set in Keycloak and as ACA secrets, and never printed. Each
# full run rotates both. Nobody signs in as the Grafana admin; it exists for
# the API only, the login form is off.
#
# Data lives on the Azure Files share observability-data, mounted at /data, so
# deploys and the nightly stop (ADR-053) keep it.
#
# Needs: az (logged in to INF-STG-EU_EHDS, rights on rg-mvhd-dev and the ACR),
# jq, openssl, curl.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
# shellcheck source=env.sh
source "${SCRIPT_DIR}/env.sh"
eval "$(get_aca_fqdns)"

MODE="${1:-deploy}"
case "$MODE" in
  deploy | --wire-proxy | --bind-domain | --check) ;;
  *) sed -n '18,22p' "$0"; exit 64 ;;
esac

OBS_APP="mvhd-observability"
OTLP_PORT=4318
# Prometheus remote write, for k6 running as a job in the environment
# (scripts/azure/run-load-test.sh); internal only, like OTLP.
PROM_PORT=9090
# Azure Files share for /data (Prometheus, Loki, Tempo, Grafana).
OBS_SHARE="observability-data"
API_VERSION="2024-03-01"
KEYCLOAK_URL="${KEYCLOAK_BASE_URL:?no Keycloak address (env.sh)}"
GRAFANA_HOST="grafana.${CUSTOM_DOMAIN}"
ENV_DOMAIN="$(az containerapp env show --name "$ACA_ENV" --resource-group "$RG" \
  --query properties.defaultDomain -o tsv)"
APP_FQDN="${OBS_APP}.${ENV_DOMAIN}"
KC_OIDC="${KEYCLOAK_URL}/realms/edcv/protocol/openid-connect"
# Where Grafana's "Sign out" leads: it ends the Keycloak session and comes back
# to Grafana at $1. Without it Keycloak signs the same user in again at once.
signout_url() {
  printf '%s/logout?client_id=mvhd-grafana&post_logout_redirect_uri=%s' \
    "$KC_OIDC" "$(jq -rn --arg u "$1/login" '$u | @uri')"
}

app_exists() {
  az containerapp show --name "$OBS_APP" --resource-group "$RG" --query name -o tsv >/dev/null 2>&1
}

# The URL people open: the custom domain once it is bound, the ACA name before.
root_url() {
  if az containerapp hostname list --name "$OBS_APP" --resource-group "$RG" \
    --query "[?name=='${GRAFANA_HOST}'].name" -o tsv 2>/dev/null | grep -q .; then
    echo "https://${GRAFANA_HOST}"
  else
    echo "https://${APP_FQDN}"
  fi
}

check() {
  if ! app_exists; then
    echo "$OBS_APP does not exist"
    return 1
  fi
  az containerapp show --name "$OBS_APP" --resource-group "$RG" --query "{
      image: properties.template.containers[0].image,
      running: properties.runningStatus,
      fqdn: properties.configuration.ingress.fqdn,
      internalPorts: properties.configuration.ingress.additionalPortMappings[].exposedPort}" -o json
  local url
  url="$(root_url)"
  echo "Grafana at $url"
  echo "  health:              $(curl -s -o /dev/null -w '%{http_code}' -m 20 "$url/api/health")"
  echo "  anonymous API:       $(curl -s -o /dev/null -w '%{http_code}' -m 20 "$url/api/search") (401 expected)"
  echo "  sign-in redirects to: $(curl -s -o /dev/null -w '%{redirect_url}' -m 20 "$url/login")"
  echo "mvhd-neo4j-proxy OTLP endpoint: $(az containerapp show --name "$NEO4J_PROXY_APP" \
    --resource-group "$RG" \
    --query "properties.template.containers[0].env[?name=='OTEL_EXPORTER_OTLP_ENDPOINT'].value | [0]" -o tsv)"
}

if [[ "$MODE" == "--check" ]]; then
  check
  exit $?
fi

# -----------------------------------------------------------------------------
if [[ "$MODE" == "--wire-proxy" ]]; then
  app_exists || { echo "$OBS_APP does not exist yet: run without arguments first" >&2; exit 1; }
  log "Pointing $NEO4J_PROXY_APP at http://${OBS_APP}:${OTLP_PORT}"
  # --set-env-vars merges, so the deploy workflow's variables stay.
  az containerapp update --name "$NEO4J_PROXY_APP" --resource-group "$RG" \
    --set-env-vars "OTEL_EXPORTER_OTLP_ENDPOINT=http://${OBS_APP}:${OTLP_PORT}" \
    "OTEL_SERVICE_NAME=neo4j-proxy" -o none
  # The old revision keeps serving until the new one is healthy.
  "${SCRIPT_DIR}/retire-stale-revisions.sh" --when-healthy "$NEO4J_PROXY_APP" ||
    warn "a stale proxy revision is still active"
  ok "$NEO4J_PROXY_APP exports traces and logs to $OBS_APP"
  exit 0
fi

# -----------------------------------------------------------------------------
if [[ "$MODE" == "--bind-domain" ]]; then
  app_exists || { echo "$OBS_APP does not exist yet: run without arguments first" >&2; exit 1; }
  VERIFY_ID="$(az containerapp show --name "$OBS_APP" --resource-group "$RG" \
    --query properties.customDomainVerificationId -o tsv)"
  cname="$(dig +short CNAME "$GRAFANA_HOST" @8.8.8.8 | head -1)"
  txt="$(dig +short TXT "asuid.${GRAFANA_HOST}" @8.8.8.8 | tr -d '"' | head -1)"
  if [[ "${cname%.}" != "$APP_FQDN" || "$txt" != "$VERIFY_ID" ]]; then
    echo "DNS is not there yet. Add at the DNS provider of ${CUSTOM_DOMAIN}:" >&2
    echo "  CNAME  ${GRAFANA_HOST}        -> ${APP_FQDN}   (now: ${cname:-none})" >&2
    echo "  TXT    asuid.${GRAFANA_HOST}  -> ${VERIFY_ID}" >&2
    exit 1
  fi
  log "Binding $GRAFANA_HOST with a managed certificate"
  az containerapp hostname add --name "$OBS_APP" --resource-group "$RG" \
    --hostname "$GRAFANA_HOST" -o none
  az containerapp hostname bind --name "$OBS_APP" --resource-group "$RG" \
    --hostname "$GRAFANA_HOST" --environment "$ACA_ENV" --validation-method CNAME -o none
  az containerapp update --name "$OBS_APP" --resource-group "$RG" \
    --set-env-vars "GF_SERVER_ROOT_URL=https://${GRAFANA_HOST}" "GF_SERVER_DOMAIN=${GRAFANA_HOST}" \
    "GF_AUTH_GENERIC_OAUTH_SIGNOUT_REDIRECT_URL=$(signout_url "https://${GRAFANA_HOST}")" -o none
  ok "Grafana at https://${GRAFANA_HOST}"
  exit 0
fi

# -----------------------------------------------------------------------------
# deploy
TAG="$(git -C "$REPO_ROOT" rev-parse --short HEAD)"
IMAGE="${ACR_LOGIN_SERVER}/${OBS_APP}:${TAG}"

log "Building $IMAGE in $ACR_NAME"
az acr build --registry "$ACR_NAME" --image "${OBS_APP}:${TAG}" \
  --file "${REPO_ROOT}/observability/azure/Dockerfile" "${REPO_ROOT}/observability" \
  --no-logs -o none
ok "image built"

OAUTH_SECRET="$(openssl rand -hex 32)"
# Kept in Key Vault too, so the API admin can be looked up, never printed.
# Reused, not rotated: Grafana reads GF_SECURITY_ADMIN_PASSWORD only when it
# creates grafana.db, which now lives on the share, so a new value would leave
# Key Vault naming a password Grafana does not have.
ADMIN_PASSWORD="$(az keyvault secret show --vault-name "$KEY_VAULT_NAME" \
  --name grafana-admin-password --query value -o tsv 2>/dev/null || true)"
if [[ -z "$ADMIN_PASSWORD" ]]; then
  ADMIN_PASSWORD="$(openssl rand -hex 24)"
  az keyvault secret set --vault-name "$KEY_VAULT_NAME" --name grafana-admin-password \
    --value "$ADMIN_PASSWORD" -o none ||
    warn "could not write grafana-admin-password to $KEY_VAULT_NAME (needs Key Vault Secrets Officer)"
fi

log "Keycloak client mvhd-grafana at $KEYCLOAK_URL"
KC_PASSWORD="$(kc_admin_password)"
[[ -n "$KC_PASSWORD" ]] || { echo "could not read keycloak-admin-password" >&2; exit 1; }
KC_TOKEN="$(curl -sf -X POST "${KEYCLOAK_URL}/realms/master/protocol/openid-connect/token" \
  -d client_id=admin-cli -d username=admin --data-urlencode "password=${KC_PASSWORD}" \
  -d grant_type=password | jq -r '.access_token // empty')"
[[ -n "$KC_TOKEN" ]] || { echo "Keycloak admin login failed" >&2; exit 1; }
# The realm file's client, with this run's secret and the https addresses only.
CLIENT_JSON="$(jq -c --arg secret "$OAUTH_SECRET" '
  .clients[] | select(.clientId == "mvhd-grafana")
  | .secret = $secret
  | .redirectUris |= map(select(startswith("https://")))
  | .webOrigins |= map(select(startswith("https://")))
  | .attributes["post.logout.redirect.uris"] |= (split("##") | map(select(startswith("https://"))) | join("##"))
' "${REPO_ROOT}/jad/keycloak-realm.json")"
[[ -n "$CLIENT_JSON" ]] || { echo "mvhd-grafana is not in jad/keycloak-realm.json" >&2; exit 1; }
EXISTING="$(curl -sf -H "Authorization: Bearer $KC_TOKEN" \
  "${KEYCLOAK_URL}/admin/realms/edcv/clients?clientId=mvhd-grafana" | jq -r '.[0].id // empty')"
if [[ -z "$EXISTING" ]]; then
  code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer $KC_TOKEN" \
    -H "Content-Type: application/json" "${KEYCLOAK_URL}/admin/realms/edcv/clients" -d "$CLIENT_JSON")"
  [[ "$code" == "201" ]] || { echo "client create failed: HTTP $code" >&2; exit 1; }
else
  code="$(curl -s -o /dev/null -w '%{http_code}' -X PUT -H "Authorization: Bearer $KC_TOKEN" \
    -H "Content-Type: application/json" "${KEYCLOAK_URL}/admin/realms/edcv/clients/${EXISTING}" \
    -d "$(jq -c --arg id "$EXISTING" '. + {id: $id}' <<<"$CLIENT_JSON")")"
  [[ "$code" == "204" ]] || { echo "client update failed: HTTP $code" >&2; exit 1; }
fi
ok "Keycloak client mvhd-grafana"

ROOT_URL="$(app_exists && root_url || echo "https://${APP_FQDN}")"
ENV_VARS=(
  "GF_SERVER_ROOT_URL=${ROOT_URL}"
  # enforce_domain compares the request's host with [server] domain, which
  # defaults to localhost: without this every request redirects to itself.
  "GF_SERVER_DOMAIN=${ROOT_URL#https://}"
  # prompt=login: Keycloak always shows who is signing in and offers "Change
  # user". Without it a hub user with no Grafana role (researcher) was refused,
  # and every new try silently reused that session (2026-12-30).
  "GF_AUTH_GENERIC_OAUTH_AUTH_URL=${KC_OIDC}/auth?prompt=login"
  "GF_AUTH_GENERIC_OAUTH_SIGNOUT_REDIRECT_URL=$(signout_url "$ROOT_URL")"
  "GF_AUTH_GENERIC_OAUTH_TOKEN_URL=${KC_OIDC}/token"
  "GF_AUTH_GENERIC_OAUTH_API_URL=${KC_OIDC}/userinfo"
  "GF_AUTH_GENERIC_OAUTH_CLIENT_SECRET=secretref:grafana-oauth-secret"
  "GF_SECURITY_ADMIN_PASSWORD=secretref:grafana-admin-password"
  # The proxy's read-only audit endpoints, by app name inside the environment.
  "MVHD_AUDIT_URL=http://${NEO4J_PROXY_APP}"
  # Azure Monitor datasource (managed identity, observability/azure).
  "AZURE_SUBSCRIPTION_ID=$(az account show --query id -o tsv)"
)

if app_exists; then
  log "Updating $OBS_APP"
  az containerapp secret set --name "$OBS_APP" --resource-group "$RG" \
    --secrets "grafana-oauth-secret=${OAUTH_SECRET}" "grafana-admin-password=${ADMIN_PASSWORD}" -o none
  az containerapp update --name "$OBS_APP" --resource-group "$RG" --image "$IMAGE" \
    --set-env-vars "${ENV_VARS[@]}" -o none
else
  log "Creating $OBS_APP"
  ACR_PASSWORD="$(az acr credential show --name "$ACR_NAME" --query 'passwords[0].value' -o tsv)"
  az containerapp create --name "$OBS_APP" --resource-group "$RG" --environment "$ACA_ENV" \
    --image "$IMAGE" \
    --registry-server "$ACR_LOGIN_SERVER" --registry-username "$ACR_NAME" \
    --registry-password "$ACR_PASSWORD" \
    --cpu 1.0 --memory 2.0Gi --min-replicas 1 --max-replicas 1 \
    --ingress external --target-port 3000 --transport auto \
    --secrets "grafana-oauth-secret=${OAUTH_SECRET}" "grafana-admin-password=${ADMIN_PASSWORD}" \
    --env-vars "${ENV_VARS[@]}" -o none
fi
unset OAUTH_SECRET ADMIN_PASSWORD KC_PASSWORD KC_TOKEN

# Azure Monitor without a secret: the app's system-assigned identity, allowed
# to read metrics in the resource group and the Log Analytics workspace, and
# nothing else. Granting needs Microsoft.Authorization/roleAssignments/write
# (the PIM role rol-ssg-prd-project_owner has it; Container Apps Contributor
# does not).
log "Managed identity for Azure Monitor"
PRINCIPAL_ID="$(az containerapp identity assign --name "$OBS_APP" --resource-group "$RG" \
  --system-assigned --query principalId -o tsv)"
LAW_ID="$(az monitor log-analytics workspace show --resource-group "$RG" --workspace-name "$LAW_NAME" --query id -o tsv)"
RG_ID="$(az group show --name "$RG" --query id -o tsv)"
for grant in "Monitoring Reader|${RG_ID}" "Log Analytics Reader|${LAW_ID}"; do
  role="${grant%%|*}" scope="${grant#*|}"
  if [[ -n "$(az role assignment list --assignee "$PRINCIPAL_ID" --role "$role" --scope "$scope" --query '[0].id' -o tsv 2>/dev/null)" ]]; then
    ok "$role already granted"
  elif az role assignment create --assignee-object-id "$PRINCIPAL_ID" --assignee-principal-type ServicePrincipal \
    --role "$role" --scope "$scope" -o none; then
    ok "$role granted to $OBS_APP"
  else
    warn "could not grant $role (needs roleAssignments/write): the Azure panels stay empty"
  fi
done

# The collector's OTLP/HTTP port and Prometheus' remote write, internal only:
# http://mvhd-observability:4318 and :9090
# from any app in the environment (as the 0.18 data planes did, #421).
# Persistence: Prometheus (the k6 runs), Loki, Tempo and Grafana keep their
# data on an Azure Files share mounted at /data. Without it every deploy and
# the nightly stop emptied them (2026-10-06: three deploys, the morning's k6
# runs gone). The account is the one Neo4j and Vault already use; uid/gid 1000
# match the image's user, nobrl and mfsymlinks are what SQLite and the TSDBs
# need on SMB. The storage key goes from Azure into the environment, unprinted.
log "Persistent /data on Azure Files (${OBS_SHARE})"
if ! az storage share-rm show --storage-account "$STORAGE_ACCOUNT" --resource-group "$RG" \
  --name "$OBS_SHARE" --query name -o tsv >/dev/null 2>&1; then
  az storage share-rm create --storage-account "$STORAGE_ACCOUNT" --resource-group "$RG" \
    --name "$OBS_SHARE" --quota 20 -o none
fi
if ! az containerapp env storage show --name "$ACA_ENV" --resource-group "$RG" \
  --storage-name "$OBS_SHARE" --query name -o tsv >/dev/null 2>&1; then
  az containerapp env storage set --name "$ACA_ENV" --resource-group "$RG" \
    --storage-name "$OBS_SHARE" --azure-file-account-name "$STORAGE_ACCOUNT" \
    --azure-file-account-key "$(az storage account keys list --account-name "$STORAGE_ACCOUNT" \
      --resource-group "$RG" --query '[0].value' -o tsv)" \
    --azure-file-share-name "$OBS_SHARE" --access-mode ReadWrite -o none
fi
APP_ID="$(az containerapp show --name "$OBS_APP" --resource-group "$RG" --query id -o tsv)"
TEMPLATE="$(mktemp)"
az rest --method GET --url "https://management.azure.com${APP_ID}?api-version=${API_VERSION}" \
  --query properties.template -o json > "$TEMPLATE"
python3 - "$TEMPLATE" "$OBS_SHARE" <<'PY'
import json, sys
path, share = sys.argv[1], sys.argv[2]
t = json.load(open(path))
t["volumes"] = [{"name": "data", "storageType": "AzureFile", "storageName": share,
                 "mountOptions": "uid=1000,gid=1000,dir_mode=0750,file_mode=0640,mfsymlinks,nobrl"}]
c = t["containers"][0]
c["volumeMounts"] = [{"volumeName": "data", "mountPath": "/data"}]
json.dump({"properties": {"template": t}}, open(path, "w"))
PY
az rest --method PATCH --url "https://management.azure.com${APP_ID}?api-version=${API_VERSION}" \
  --body "@${TEMPLATE}" -o none
rm -f "$TEMPLATE"
# The next PATCH is refused with ContainerAppOperationInProgress while this one
# provisions (2026-10-06), so wait for it.
for _ in $(seq 1 60); do
  state="$(az containerapp show --name "$OBS_APP" --resource-group "$RG" \
    --query properties.provisioningState -o tsv)"
  [[ "$state" != InProgress ]] && break
  sleep 5
done
if [[ "$state" != Succeeded ]]; then err "$OBS_APP: provisioning is '$state', not Succeeded"; exit 1; fi
ok "$OBS_APP: /data on ${STORAGE_ACCOUNT}/${OBS_SHARE}"

log "Exposing OTLP port $OTLP_PORT inside the environment"
APP_ID="$(az containerapp show --name "$OBS_APP" --resource-group "$RG" --query id -o tsv)"
az rest --method PATCH \
  --url "https://management.azure.com${APP_ID}?api-version=${API_VERSION}" \
  --body "{\"properties\":{\"configuration\":{\"ingress\":{
    \"external\": true, \"targetPort\": 3000,
    \"additionalPortMappings\": [
      {\"targetPort\": ${OTLP_PORT}, \"exposedPort\": ${OTLP_PORT}, \"external\": false},
      {\"targetPort\": ${PROM_PORT}, \"exposedPort\": ${PROM_PORT}, \"external\": false}
    ]}}}}" -o none
ok "$OBS_APP: Grafana on 3000 (public, Keycloak), OTLP ${OTLP_PORT} and Prometheus ${PROM_PORT} (internal)"

log "Replacing the old revision (stop, then start)"
# Not --when-healthy: Prometheus, Loki and Tempo take a lock on /data, so the
# new revision cannot start while the old one runs on the same share. It was
# 'ActivationFailed' (Prometheus exited before becoming ready) for ten minutes
# beside a healthy old one (2026-10-06), as mvhd-neo4j was on its store lock.
# So the old one goes first and Grafana is away for a minute or two.
"${SCRIPT_DIR}/retire-stale-revisions.sh" "$OBS_APP" || warn "a stale $OBS_APP revision is still active"
LATEST="$(az containerapp show --name "$OBS_APP" --resource-group "$RG" \
  --query properties.latestRevisionName -o tsv)"
health=""
for i in $(seq 1 40); do
  health="$(az containerapp revision show --name "$OBS_APP" --resource-group "$RG" \
    --revision "$LATEST" --query properties.healthState -o tsv)"
  [[ "$health" == Healthy ]] && break
  # A first start that met the old revision's lock gives up; start it again.
  if [[ "$i" == 12 ]]; then
    az containerapp revision restart --name "$OBS_APP" --resource-group "$RG" \
      --revision "$LATEST" -o none
  fi
  sleep 15
done
if [[ "$health" == Healthy ]]; then ok "$LATEST healthy"; else warn "$LATEST is '$health' after 10 minutes"; fi
check
cat <<DNS

Next:
  1. DNS at the provider of ${CUSTOM_DOMAIN#*.} (record names relative to that zone), for https://${GRAFANA_HOST}:
       CNAME  ${GRAFANA_HOST%."${CUSTOM_DOMAIN#*.}"}         ${APP_FQDN}
       TXT    asuid.${GRAFANA_HOST%."${CUSTOM_DOMAIN#*.}"}   $(az containerapp show --name "$OBS_APP" --resource-group "$RG" --query properties.customDomainVerificationId -o tsv)
     then: $0 --bind-domain
  2. Once the proxy image with OTLP logs is deployed: $0 --wire-proxy
DNS
