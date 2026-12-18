#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# Teardown — delete the entire resource group and all resources.
# WARNING: This is irreversible!
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/env.sh"

echo ""
echo "  !!  WARNING: This will DELETE the entire resource group '${RG}'"
echo "  !!  and ALL resources inside it (container apps, PostgreSQL, ACR,"
echo "  !!  Log Analytics, alerts, dashboard)."
echo ""
echo "  !!  This action is IRREVERSIBLE."
echo ""

read -rp "  Type '${RG}' to confirm deletion: " confirm
if [[ "$confirm" != "$RG" ]]; then
  echo "Aborted."
  exit 1
fi

# ADR-107: the graph's dumps sit under an unlocked retention policy, which
# keeps the storage account from being deleted. Unlocked, it can be removed.
BACKUP_CONTAINER="${NEO4J_BACKUP_CONTAINER:-neo4j-backup}"
etag=$(az storage container immutability-policy show --account-name "$STORAGE_ACCOUNT" -g "$RG" \
  -c "$BACKUP_CONTAINER" --query etag -o tsv 2>/dev/null || true)
if [ -n "$etag" ]; then
  log "Removing the retention policy on ${BACKUP_CONTAINER} (unlocked, ADR-107)..."
  az storage container immutability-policy delete --account-name "$STORAGE_ACCOUNT" -g "$RG" \
    -c "$BACKUP_CONTAINER" --if-match "$etag" -o none ||
    warn "could not remove it; the storage account may refuse to be deleted"
fi

log "Deleting resource group ${RG}..."
az group delete --name "$RG" --yes --no-wait
ok "Resource group deletion initiated (runs in background)"
echo ""
echo "  Monitor progress: az group show --name ${RG} --query 'properties.provisioningState'"
echo "  Full deletion takes ~5 minutes."
