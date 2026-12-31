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
# mvhd-tls-proxy: the hub's own TLS proxy, for ML-KEM and P-384 (ADR-115)
# =============================================================================
#   25-tls-proxy.sh              create or update the proxy (idempotent), then
#                                --check. Moves no name: DNS does.
#   25-tls-proxy.sh --check      report, change nothing
#   25-tls-proxy.sh --dns        print the DNS records that move the names
#                                here, and the ones that move them back
#
# The Container Apps ingress offers X25519 and P-256 only, with an RSA-2048
# certificate, and has no setting for either. The environment has no VNet, so
# an app in it can have no public TCP ingress of its own. The proxy is
# therefore a container group (services/tls-proxy, Caddy) with a public
# address, in front of the ingress:
#
#   client --X25519MLKEM768 or P-384--> mvhd-tls-proxy --X25519--> ingress
#
# The second leg stays inside the region and keeps what the ingress offers.
#
#   - The certificates and the ACME account are on the share tls-proxy-data of
#     the hub's storage account, so a restart orders nothing. The share holds
#     private keys: whoever holds the storage key can read them.
#   - Its log and Azure's events about it (restarts, failed health checks) go to
#     the workspace mvhd-logs, tables ContainerInstanceLog_CL, ContainerEvent_CL.
#   - Its DNS label carries a hash of the tenant (TenantReuse), so nobody else
#     can take the name over while our CNAMEs still point at it.
#   - It runs through the off hours, like the UI, whose offline notice it has
#     to deliver (ADR-053). 1 vCPU and 1 GiB, the smallest group there is.
#
# Needs the CI identity's rights (registry, container groups, storage key):
# .github/workflows/tls-proxy.yml runs it. --check needs OpenSSL 3.5 or later
# (OPENSSL=...). Runbook: docs/knowledge/runbooks/tls-proxy.md.
# =============================================================================
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
# shellcheck source=scripts/azure/env.sh
source "$SCRIPT_DIR/env.sh"

MODE="${1:-apply}"
GROUP="${TLS_PROXY_GROUP:-mvhd-tls-proxy}"
LABEL="${TLS_PROXY_DNS_LABEL:-mvhd-tls-proxy}"
SHARE="tls-proxy-data"
OPENSSL="${OPENSSL:-openssl}"

if [ -z "$CUSTOM_DOMAIN" ]; then
  err "CUSTOM_DOMAIN is empty: this resource group has no public names to serve"
  exit 1
fi
# <public name> <the Container App behind it>
NAMES=(
  "${CUSTOM_DOMAIN} ${UI_APP}"
  "auth.${CUSTOM_DOMAIN} ${KEYCLOAK_APP}"
  "verifier.${CUSTOM_DOMAIN} mvhd-eudi-verifier"
  "grafana.${CUSTOM_DOMAIN} mvhd-observability"
)

proxy_field() {
  az container show --name "$GROUP" --resource-group "$RG" --query "$1" -o tsv 2>/dev/null || true
}
aca_domain() {
  az containerapp env show --name "$ACA_ENV" --resource-group "$RG" \
    --query properties.defaultDomain -o tsv
}

# handshake <address> <name> <groups>: the group a handshake ends on, or none
handshake() {
  local out
  out="$("$OPENSSL" s_client -connect "$1:443" -servername "$2" -groups "$3" </dev/null 2>&1 || true)"
  if ! grep -q -E '^New, TLSv1\.[23], Cipher is [A-Z]' <<<"$out"; then echo none; return; fi
  sed -n -e 's/^Negotiated TLS1.3 group: //p' -e 's/^Peer Temp Key: //p' <<<"$out" | head -1
}

check() {
  local rc=0 fqdn pair name app where group code
  if ! grep -q ML-KEM-768 <<<"$("$OPENSSL" list -kem-algorithms 2>/dev/null)"; then
    err "$("$OPENSSL" version) has no ML-KEM; set OPENSSL to 3.5 or later"
    return 2
  fi
  fqdn="$(proxy_field ipAddress.fqdn)"
  if [ -z "$fqdn" ]; then
    err "no container group ${GROUP} in ${RG}"
    return 1
  fi
  ok "${GROUP}: $(proxy_field instanceView.state), ${fqdn}, image $(proxy_field 'containers[0].image')"
  echo "  restarts: $(proxy_field 'containers[0].instanceView.restartCount'), running since $(proxy_field 'containers[0].instanceView.currentState.startTime')"
  for pair in "${NAMES[@]}"; do
    name="${pair% *}" app="${pair#* }"
    where="$(dig +short CNAME "$name" @1.1.1.1 | head -1)"
    where="${where%.}"
    if [ "$where" != "$fqdn" ]; then
      echo "  ${name}: DNS points at ${where:-nothing}, not at the proxy yet (${app})"
      continue
    fi
    group="$(handshake "$name" "$name" X25519MLKEM768:X25519:P-256:P-384)"
    if [ "$group" = X25519MLKEM768 ]; then ok "${name}: ${group}"
    else err "${name}: ${group}, wanted X25519MLKEM768"; rc=1; fi
    group="$(handshake "$name" "$name" X25519)"
    if [ "$group" = none ]; then ok "${name}: refuses X25519 on its own"
    else err "${name}: accepts X25519 on its own"; rc=1; fi
    code="$(curl -s -o /dev/null -m 30 -w '%{http_code}' "https://${name}/" || true)"
    # 503 is the off-hours notice (ADR-053).
    if [[ "$code" =~ ^(2|3|4)[0-9][0-9]$|^503$ ]]; then ok "${name}: answers ${code}"
    else err "${name}: answers ${code}"; rc=1; fi
  done
  return $rc
}

dns() {
  local fqdn domain pair name label
  fqdn="$(proxy_field ipAddress.fqdn)"
  if [ -z "$fqdn" ]; then
    err "no container group ${GROUP} in ${RG}; run this script without an option first"
    exit 1
  fi
  domain="$(aca_domain)"
  echo "At the DNS provider of ${CUSTOM_DOMAIN#*.}. Lower the TTL to 300 a day before,"
  echo "move one name, run --check, then the next. Leave the TXT asuid.* records."
  echo
  printf '%-18s %-6s %s\n' Name Type Value
  for pair in "${NAMES[@]}"; do
    name="${pair% *}" label="${name%."${CUSTOM_DOMAIN#*.}"}"
    printf '%-18s %-6s %s.\n' "$label" CNAME "$fqdn"
  done
  echo
  echo "Back to the Container Apps ingress:"
  for pair in "${NAMES[@]}"; do
    name="${pair% *}" label="${name%."${CUSTOM_DOMAIN#*.}"}"
    printf '%-18s %-6s %s.\n' "$label" CNAME "${pair#* }.${domain}"
  done
}

case "$MODE" in
  --check) check; exit $? ;;
  --dns) dns; exit 0 ;;
  apply) ;;
  *) sed -n '12,18p' "${BASH_SOURCE[0]}"; exit 2 ;;
esac

# ── 1. The image ────────────────────────────────────────────────────────────
TAG="$(git -C "$REPO_ROOT" log -1 --format=%h -- services/tls-proxy)"
IMAGE="${ACR_LOGIN_SERVER}/mvhd-tls-proxy:${TAG}"
if grep -qx "$TAG" <<<"$(az acr repository show-tags --name "$ACR_NAME" --repository mvhd-tls-proxy -o tsv 2>/dev/null)"; then
  ok "${IMAGE} already in ACR"
else
  az acr build --registry "$ACR_NAME" --image "mvhd-tls-proxy:${TAG}" \
    --platform linux/amd64 "${REPO_ROOT}/services/tls-proxy" -o none
  ok "built ${IMAGE}"
fi

# ── 2. The share for the certificates ───────────────────────────────────────
az storage share-rm create --resource-group "$RG" --storage-account "$STORAGE_ACCOUNT" \
  --name "$SHARE" --quota 1 -o none
ok "share ${SHARE}"

# ── 3. The container group ──────────────────────────────────────────────────
STORAGE_KEY="$(az storage account keys list -g "$RG" -n "$STORAGE_ACCOUNT" --query '[0].value' -o tsv)"
ACR_PASSWORD="$(az acr credential show --name "$ACR_NAME" --query 'passwords[0].value' -o tsv)"
# The group itself keeps only the last lines of the running container, so a
# restart takes its own explanation with it.
LAW_ID="$(az monitor log-analytics workspace show -g "$RG" -n "$LAW_NAME" --query customerId -o tsv)"
LAW_KEY="$(az monitor log-analytics workspace get-shared-keys -g "$RG" -n "$LAW_NAME" --query primarySharedKey -o tsv)"
SPEC="$(mktemp)"
trap 'rm -f "$SPEC"' EXIT
chmod 600 "$SPEC"
cat >"$SPEC" <<YAML
apiVersion: '2023-05-01'
type: Microsoft.ContainerInstance/containerGroups
name: ${GROUP}
location: ${LOCATION}
properties:
  osType: Linux
  restartPolicy: Always
  sku: Standard
  ipAddress:
    type: Public
    dnsNameLabel: ${LABEL}
    autoGeneratedDomainNameLabelScope: TenantReuse
    ports:
      - { protocol: TCP, port: 80 }
      - { protocol: TCP, port: 443 }
  imageRegistryCredentials:
    - server: ${ACR_LOGIN_SERVER}
      username: ${ACR_NAME}
      password: ${ACR_PASSWORD}
  diagnostics:
    logAnalytics:
      workspaceId: ${LAW_ID}
      workspaceKey: ${LAW_KEY}
  volumes:
    - name: data
      azureFile:
        shareName: ${SHARE}
        storageAccountName: ${STORAGE_ACCOUNT}
        storageAccountKey: ${STORAGE_KEY}
  containers:
    - name: caddy
      properties:
        image: ${IMAGE}
        resources:
          requests: { cpu: 1.0, memoryInGB: 1.0 }
        ports:
          - { protocol: TCP, port: 80 }
          - { protocol: TCP, port: 443 }
        environmentVariables:
          - { name: ACA_DOMAIN, value: "$(aca_domain)" }
          - { name: UI_HOST, value: "${CUSTOM_DOMAIN}" }
          - { name: AUTH_HOST, value: "auth.${CUSTOM_DOMAIN}" }
          - { name: VERIFIER_HOST, value: "verifier.${CUSTOM_DOMAIN}" }
          - { name: GRAFANA_HOST, value: "grafana.${CUSTOM_DOMAIN}" }
        volumeMounts:
          - { name: data, mountPath: /data }
        livenessProbe:
          exec:
            command: ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:9180/?domain=${CUSTOM_DOMAIN}"]
          initialDelaySeconds: 10
          periodSeconds: 30
          # Without these two, Kubernetes' defaults apply: 1 second, and three
          # misses. The proxy restarted 13 times on 2026-12-30, mostly idle.
          timeoutSeconds: 10
          failureThreshold: 5
YAML
log "creating or updating ${GROUP}"
az container create --resource-group "$RG" --file "$SPEC" -o none
ok "${GROUP} applied"
check
echo
dns
