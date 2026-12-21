#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# The databases for EDC 1.0 (#881, ADR-078), and CFM's from 1.0.0 (#1442)
# =============================================================================
#   create-edc-v1-databases.sh          create what is missing, then list
#   create-edc-v1-databases.sh check    list only
#
# EDC ships no migration from 0.18 to 1.0, and the schemas differ, so the 1.0
# launchers start on fresh databases and create their own tables. siglet_v1
# is for siglet 0.1.6, which refuses a database a newer build migrated. The
# 0.18 databases they replaced were dropped by edc-retire-v018-azure.yml
# (#927 step 6), after the 0.18 apps were deleted.
#
# Creating a database needs write access to the Flexible Server, which the
# maintainer account does not have (Container Apps Contributor only), so the
# workflow .github/workflows/edc-v1-databases.yml runs this as the CI
# identity. Running it again is a no-op.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=env.sh
source "${SCRIPT_DIR}/env.sh"

# EDC_DB_SUFFIX (env.sh) names the set: _v1 for RC5, _v1rc6 for RC6, _v1rc7 for RC7, _v1rc8 for RC8, _v1rc9 for RC9,
# _v100 for 1.0.0. Their tables come from run-edc-migrations.sh (Flyway).
# cfm<suffix> from 1.0.0 on: CFM's tenants point at participant contexts in the
# EDC set, so CFM starts afresh with it (20-cfm-fork.sh, #1442); its own
# managers create its tables. The sets before 1.0.0 had no CFM database of
# their own (CFM used `cfm`), so the RC suffixes leave it out.
DBS=("controlplane${EDC_DB_SUFFIX}" "identityhub${EDC_DB_SUFFIX}" "issuerservice${EDC_DB_SUFFIX}" siglet_v1)
case "$EDC_DB_SUFFIX" in _v1 | _v1rc*) ;; *) DBS+=("cfm${EDC_DB_SUFFIX}") ;; esac

if [ "${1:-}" != check ]; then
  for db in "${DBS[@]}"; do
    if az postgres flexible-server db show --server-name "$PG_FLEX_NAME" \
         --resource-group "$RG" --name "$db" -o none 2>/dev/null; then
      ok "${db} exists"
    else
      az postgres flexible-server db create --server-name "$PG_FLEX_NAME" \
        --resource-group "$RG" --name "$db" -o none ||
        { err "could not create ${db}"; exit 1; }
      ok "${db} created"
    fi
  done
fi

# Read back from the server (ADR-031).
have=$(az postgres flexible-server db list --server-name "$PG_FLEX_NAME" \
  --resource-group "$RG" --query "[].name" -o tsv)
missing=0
for db in "${DBS[@]}"; do
  if grep -qx "$db" <<<"$have"; then echo "  present  ${db}"; else echo "  MISSING  ${db}"; missing=1; fi
done
[ "$missing" -eq 0 ] || { err "not all ${#DBS[@]} 1.0 databases exist on ${PG_FLEX_NAME}"; exit 1; }
ok "all ${#DBS[@]} 1.0 databases exist on ${PG_FLEX_NAME}"
