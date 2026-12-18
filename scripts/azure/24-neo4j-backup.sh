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
# The graph's nightly dump, its restore test and its restore (ADR-107)
# =============================================================================
#   24-neo4j-backup.sh                     identity, roles, container, policies, the
#                                          backup job (idempotent; needs the PIM role)
#   24-neo4j-backup.sh --check             report, change nothing; exit 1 missing, 2 az unsure
#   24-neo4j-backup.sh --list              the dumps in the container
#   24-neo4j-backup.sh --run               one backup now; refused while mvhd-neo4j runs
#   24-neo4j-backup.sh --restore <prefix> --yes
#                                          load the dump under <prefix> (daily/<stamp>,
#                                          monthly/<YYYY-MM>/<stamp>) onto neo4j-data,
#                                          after a dump of the current store to
#                                          pre-restore/<stamp>; refused while it runs
#
# Neo4j Community has no online backup, and neo4j-admin database dump needs the
# database stopped. offhours.sh stop stops mvhd-neo4j every working evening and
# then starts mvhd-neo4j-backup, a manual job, three steps in one replica:
#
#   guard   (init, azure-cli)  refuses unless ARM reports mvhd-neo4j Stopped
#   dump    (init, neo4j)      scripts/dump-neo4j.sh dump, then verify: the dump is
#                              loaded into a scratch store and every audit chain
#                              checked (seq, links, head, hashes)
#   upload  (main, azure-cli)  daily/<stamp>/ and, first of the month, monthly/<YYYY-MM>/,
#                              with the counts as blob metadata; fails the run when
#                              the check failed (the dump is kept all the same)
#
# The container neo4j-backup in the hub's storage account keeps daily/ 35 days
# and monthly/ 400 days (a lifecycle policy), and nothing in it can be deleted
# or overwritten for 35 days (an unlocked container retention policy).
#
# Identities and roles:
#   id-mvhd-neo4j-backup  Reader on mvhd-neo4j, AcrPull on the registry,
#                         Storage Blob Data Contributor on the container only
#   mvhd-ui (system)      Storage Blob Data Reader on the container: the admin
#                         page reads the newest dump (ADR-107 decision 6)
#
# scripts/dump-neo4j.sh is embedded in the job definition, so a backup needs
# nothing from GitHub; --check says when the embedded copy is not the
# repository's, and running this script again updates it.
# =============================================================================
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
# shellcheck source=scripts/azure/env.sh
source "$SCRIPT_DIR/env.sh"

IDENTITY="id-mvhd-neo4j-backup"
BACKUP_CONTAINER="${NEO4J_BACKUP_CONTAINER:-neo4j-backup}"
BACKUP_JOB="mvhd-neo4j-backup"
RESTORE_JOB="mvhd-neo4j-restore"
CLI_IMAGE="mcr.microsoft.com/azure-cli:2.91.0"
DAILY_DAYS="${NEO4J_BACKUP_DAILY_DAYS:-35}"
MONTHLY_DAYS="${NEO4J_BACKUP_MONTHLY_DAYS:-400}"
WORM_DAYS="${NEO4J_BACKUP_WORM_DAYS:-35}"
STEPS="${REPO_ROOT}/scripts/dump-neo4j.sh"

MODE="apply"; RESTORE_FROM=""; YES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --check) MODE="check"; shift ;;
    --list) MODE="list"; shift ;;
    --run) MODE="run"; shift ;;
    --restore) MODE="restore"; RESTORE_FROM="${2:-}"; shift 2 || shift ;;
    --yes) YES=1; shift ;;
    *) sed -n '13,24p' "$0"; exit 64 ;;
  esac
done

sha_of() { shasum -a 256 "$1" | cut -d' ' -f1; }
steps_b64() { base64 <"$STEPS" | tr -d '\n'; }

neo4j_state() {
  az containerapp show -n "$NEO4J_APP" -g "$RG" --query properties.runningStatus -o tsv 2>/dev/null || echo unknown
}

# Whether a job exists: "yes", "no", or the first error line when az could not
# tell (the lesson of 18-offhours-jobs.sh, 2026-11-25).
job_exists() {
  local out
  if out="$(az containerapp job show -n "$1" -g "$RG" -o none 2>&1)"; then
    echo yes
  elif grep -qE 'ResourceNotFound|was not found' <<<"$out"; then
    echo no
  else
    grep -m1 '^ERROR' <<<"$out" || echo "az failed: ${out%%$'\n'*}"
  fi
}

blobs() {  # blobs <prefix>: name, size and time of each blob, newest last
  az storage blob list --account-name "$STORAGE_ACCOUNT" -c "$BACKUP_CONTAINER" \
    --prefix "$1" --auth-mode login --only-show-errors \
    --query "sort_by([?ends_with(name, 'neo4j.dump')], &properties.creationTime)[].{dump:name, bytes:properties.contentLength, created:properties.creationTime, restored:metadata.restored, chainIntact:metadata.chainintact, auditEvents:metadata.auditevents}" \
    -o table
}

wait_for() {  # wait_for <job> <execution>: its final status on stdout
  local st=""
  for _ in $(seq 1 120); do
    st=$(az containerapp job execution show -n "$1" -g "$RG" --job-execution-name "$2" \
      --query properties.status -o tsv 2>/dev/null || true)
    case "$st" in Succeeded|Failed|Stopped|Degraded) break ;; esac
    sleep 15
  done
  echo "${st:-unknown}"
}

logs_hint() {
  echo "  logs: az containerapp job logs show -n $1 -g $RG --execution $2 --container <guard|dump|upload|load>"
}

need_pyyaml() {
  python3 -c "import yaml" 2>/dev/null ||
    { err "the job definition is written with PyYAML: python3 -m pip install --user pyyaml"; exit 1; }
}

# ── job definition ──────────────────────────────────────────────────────────
# job_yaml <file> <backup|restore>: both jobs share the guard and the steps.
job_yaml() {
  local out="$1" kind="$2"
  OUT="$out" KIND="$kind" LOCATION="$LOCATION" ENV_ID="$ENV_ID" ID_ID="$ID_ID" ID_CLIENT="$ID_CLIENT" \
  SUB_ID="$SUB_ID" RG="$RG" NEO4J_APP="$NEO4J_APP" NEO4J_IMAGE="$NEO4J_IMAGE" CLI_IMAGE="$CLI_IMAGE" \
  ACR="$ACR_LOGIN_SERVER" ACCOUNT="$STORAGE_ACCOUNT" CONTAINER="$BACKUP_CONTAINER" \
  STEPS_B64="$(steps_b64)" STEPS_SHA="$(sha_of "$STEPS")" RESTORE_FROM="$RESTORE_FROM" \
  python3 - <<'PY'
import os, yaml
e = os.environ
kind = e["KIND"]
login = ('az login --identity --client-id "$AZURE_CLIENT_ID" -o none\n'
         'az account set --subscription "$SUBSCRIPTION_ID"\n')
guard = ('set -euo pipefail\n' + login +
  'st=$(az containerapp show -n "$NEO4J_APP" -g "$RESOURCE_GROUP" --query properties.runningStatus -o tsv)\n'
  'if [ "$st" != Stopped ]; then\n'
  '  echo "[neo4j-backup] $NEO4J_APP is ${st:-unknown}, not Stopped: no dump of a live store (ADR-107)"; exit 1\n'
  'fi\n'
  'mkdir -p /work/dump /work/restore\n'
  'if [ -n "${RESTORE_FROM:-}" ]; then\n'
  '  az storage blob download --account-name "$STORAGE_ACCOUNT" -c "$BACKUP_CONTAINER" \\\n'
  '    -n "$RESTORE_FROM/neo4j.dump" -f /work/restore/neo4j.dump --auth-mode login --only-show-errors -o none\n'
  '  echo "[neo4j-backup] downloaded $RESTORE_FROM/neo4j.dump"\n'
  'fi\n'
  'echo "[neo4j-backup] $NEO4J_APP is Stopped; the ${KIND} goes ahead"\n')
steps = 'echo "$STEPS_B64" | base64 -d > /tmp/dump-neo4j.sh\n'
dump = ('set -euo pipefail\n' + steps + 'bash /tmp/dump-neo4j.sh dump /work/dump\n' +
        ('bash /tmp/dump-neo4j.sh verify /work/dump\n' if kind == "backup" else ''))
load = 'set -euo pipefail\n' + steps + 'bash /tmp/dump-neo4j.sh load /work/restore\n'
upload = ('set -euo pipefail\n' + login +
  'stamp=$(date -u +%Y-%m-%dT%H%M%SZ)\n'
  'v=/work/dump/verify.json\n'
  '# The check as blob metadata, so a listing shows it (ADR-107 decision 6).\n'
  'meta=(kind="$KIND")\n'
  'if [ -f "$v" ]; then\n'
  '  while read -r kv; do meta+=("$kv"); done < <(python3 -c \'import json, sys\n'
  'd = json.load(open(sys.argv[1]))\n'
  'for k in ("restored", "chainIntact", "hashesChecked", "nodes", "auditChains", "auditEvents"):\n'
  '    print(f"{k.lower()}={str(d.get(k)).lower()}")\' "$v")\n'
  'fi\n'
  'up() {\n'
  '  az storage blob upload --account-name "$STORAGE_ACCOUNT" -c "$BACKUP_CONTAINER" -n "$1" -f "$2" \\\n'
  '    --tier Cool --metadata "${meta[@]}" --auth-mode login --only-show-errors -o none\n'
  '}\n'
  'put() {  # put <prefix>: the dump and its check\n'
  '  up "$1/neo4j.dump" /work/dump/neo4j.dump\n'
  '  if [ -f "$v" ]; then up "$1/verify.json" "$v"; fi\n'
  '  echo "[neo4j-backup] uploaded $1 ($(stat -c %s /work/dump/neo4j.dump) bytes)"\n'
  '}\n'
  'if [ "$KIND" = restore ]; then put "pre-restore/$stamp"; exit 0; fi\n'
  'put "daily/$stamp"\n'
  'month=$(date -u +%Y-%m)\n'
  'first=$(az storage blob list --account-name "$STORAGE_ACCOUNT" -c "$BACKUP_CONTAINER" --prefix "monthly/$month/" \\\n'
  '  --num-results 1 --auth-mode login --only-show-errors --query "[0].name" -o tsv)\n'
  'if [ -z "$first" ]; then put "monthly/$month/$stamp"; fi\n'
  'if ! grep -q \'"chainIntact": true\' "$v" 2>/dev/null; then\n'
  '  echo "[neo4j-backup] NOT verified, the dump is kept: $(grep \'"reason"\' "$v" 2>/dev/null || echo no verify.json)"\n'
  '  exit 1\n'
  'fi\n'
  'echo "[neo4j-backup] verified: restored and every audit chain intact"\n')

env = [{"name": k, "value": v} for k, v in {
  "KIND": kind, "AZURE_CLIENT_ID": e["ID_CLIENT"], "SUBSCRIPTION_ID": e["SUB_ID"],
  "RESOURCE_GROUP": e["RG"], "NEO4J_APP": e["NEO4J_APP"], "STORAGE_ACCOUNT": e["ACCOUNT"],
  "BACKUP_CONTAINER": e["CONTAINER"], "RESTORE_FROM": e["RESTORE_FROM"] if kind == "restore" else "",
  "STEPS_SHA256": e["STEPS_SHA"]}.items()]
work = {"volumeName": "work", "mountPath": "/work"}
data = {"volumeName": "neo4j-data", "mountPath": "/data"}
def cli(name, body, cpu, mem):
    return {"name": name, "image": e["CLI_IMAGE"], "command": ["/bin/bash", "-c"], "args": [body],
            "resources": {"cpu": cpu, "memory": mem}, "env": env, "volumeMounts": [work]}
def neo(name, body, cpu, mem):
    return {"name": name, "image": e["NEO4J_IMAGE"], "command": ["/bin/bash", "-c"], "args": [body],
            "resources": {"cpu": cpu, "memory": mem},
            "env": env + [{"name": "STEPS_B64", "value": e["STEPS_B64"]}],
            "volumeMounts": [work, data]}
# Each replica's containers add up to 2 vCPU and 4 GiB, whose EmptyDir holds
# 8 GiB: the dump and a scratch copy of the store (ADR-107, consequences).
if kind == "backup":
    init = [cli("guard", guard, 0.25, "0.5Gi"), neo("dump", dump, 1.25, "2.5Gi")]
    main = [cli("upload", upload, 0.5, "1Gi")]
else:
    init = [cli("guard", guard, 0.25, "0.5Gi"), neo("dump", dump, 1.0, "2Gi"),
            cli("upload", upload, 0.25, "0.5Gi")]
    main = [neo("load", load, 0.5, "1Gi")]
doc = {"location": e["LOCATION"],
  "identity": {"type": "UserAssigned", "userAssignedIdentities": {e["ID_ID"]: {}}},
  "properties": {"environmentId": e["ENV_ID"],
    "configuration": {"triggerType": "Manual", "replicaTimeout": 3600, "replicaRetryLimit": 0,
      "manualTriggerConfig": {"parallelism": 1, "replicaCompletionCount": 1},
      "registries": [{"server": e["ACR"], "identity": e["ID_ID"]}]},
    "template": {"initContainers": init, "containers": main,
      "volumes": [{"name": "work", "storageType": "EmptyDir"},
                  {"name": "neo4j-data", "storageType": "AzureFile", "storageName": "neo4j-data"}]}}}
yaml.safe_dump(doc, open(e["OUT"], "w"), sort_keys=False)
PY
}

ensure_job() {  # ensure_job <name> <backup|restore>
  local yaml
  yaml=$(mktemp)
  job_yaml "$yaml" "$2"
  if [ "$(job_exists "$1")" = yes ]; then
    az containerapp job update -n "$1" -g "$RG" --yaml "$yaml" -o none
  else
    az containerapp job create -n "$1" -g "$RG" --yaml "$yaml" -o none
  fi
  rm -f "$yaml"
}

load_ids() {
  ID_ID=$(az identity show -n "$IDENTITY" -g "$RG" --query id -o tsv)
  ID_CLIENT=$(az identity show -n "$IDENTITY" -g "$RG" --query clientId -o tsv)
  ID_PRINCIPAL=$(az identity show -n "$IDENTITY" -g "$RG" --query principalId -o tsv)
  ENV_ID=$(az containerapp env show -n "$ACA_ENV" -g "$RG" --query id -o tsv)
  SUB_ID=$(az account show --query id -o tsv)
  SA_ID=$(az storage account show -n "$STORAGE_ACCOUNT" -g "$RG" --query id -o tsv)
  CONTAINER_ID="${SA_ID}/blobServices/default/containers/${BACKUP_CONTAINER}"
}

# ── read-only modes ─────────────────────────────────────────────────────────
if [ "$MODE" = check ]; then
  rc=0
  for name in "$BACKUP_JOB" "$RESTORE_JOB"; do
    state="$(job_exists "$name")"
    if [ "$state" = yes ]; then
      embedded=$(az containerapp job show -n "$name" -g "$RG" \
        --query "properties.template.containers[0].env[?name=='STEPS_SHA256'].value | [0]" -o tsv)
      if [ "$embedded" = "$(sha_of "$STEPS")" ]; then
        ok "${name}: runs the repository's scripts/dump-neo4j.sh"
      else
        warn "${name}: its scripts/dump-neo4j.sh is not this checkout's; run $0 to update it"
      fi
      az containerapp job execution list -n "$name" -g "$RG" \
        --query "[0:3].{execution:name, status:properties.status, start:properties.startTime}" -o table
    elif [ "$state" = no ]; then
      if [ "$name" = "$BACKUP_JOB" ]; then echo "  MISSING  ${name}"; rc=1; else echo "  (none)   ${name}: made by --restore"; fi
    else
      echo "  UNKNOWN  ${name}: ${state}"; rc=2
    fi
  done
  if az storage container-rm show --storage-account "$STORAGE_ACCOUNT" -g "$RG" -n "$BACKUP_CONTAINER" -o none 2>/dev/null; then
    period=$(az storage container immutability-policy show --account-name "$STORAGE_ACCOUNT" -g "$RG" \
      -c "$BACKUP_CONTAINER" --query "{days:immutabilityPeriodSinceCreationInDays, state:state}" -o tsv 2>/dev/null || true)
    ok "container ${BACKUP_CONTAINER} in ${STORAGE_ACCOUNT}; retention policy: ${period:-none}"
    blobs daily/ 2>/dev/null | tail -n 3 || warn "listing the dumps needs Storage Blob Data Reader for you on ${BACKUP_CONTAINER}"
  else
    echo "  MISSING  container ${BACKUP_CONTAINER} in ${STORAGE_ACCOUNT}"; rc=1
  fi
  exit "$rc"
fi

if [ "$MODE" = list ]; then
  for p in daily/ monthly/ pre-restore/; do log "$p"; blobs "$p"; done
  exit 0
fi

if [ "$MODE" = run ]; then
  [ "$(job_exists "$BACKUP_JOB")" = yes ] || { err "${BACKUP_JOB} does not exist: run $0 first"; exit 1; }
  st="$(neo4j_state)"
  if [ "$st" != Stopped ]; then
    err "${NEO4J_APP} is ${st}: a dump needs it stopped. Tonight's stop runs the backup;"
    err "by hand: scripts/azure/set-app-power.sh stop mvhd-neo4j-proxy mvhd-neo4j, then $0 --run, then start both"
    exit 1
  fi
  exec_name=$(az containerapp job start -n "$BACKUP_JOB" -g "$RG" --query name -o tsv)
  log "started ${exec_name}"
  st="$(wait_for "$BACKUP_JOB" "$exec_name")"
  logs_hint "$BACKUP_JOB" "$exec_name"
  [ "$st" = Succeeded ] || { err "${exec_name}: ${st}"; exit 1; }
  ok "${exec_name}: dumped, restored, every audit chain intact"
  exit 0
fi

if [ "$MODE" = restore ]; then
  [[ "$RESTORE_FROM" =~ ^(daily|monthly/[0-9]{4}-[0-9]{2}|pre-restore)/[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{6}Z$ ]] ||
    { err "--restore takes a prefix as --list prints it, such as daily/2026-11-30T191512Z"; exit 64; }
  [ -n "$YES" ] || { err "this replaces the database neo4j on ${SHARE_NEO4J_DATA} with ${RESTORE_FROM}; add --yes"; exit 1; }
  st="$(neo4j_state)"
  [ "$st" = Stopped ] || { err "${NEO4J_APP} is ${st}: stop it and its consumers first (runbook neo4j-backup.md)"; exit 1; }
  need_pyyaml
  load_ids
  ensure_job "$RESTORE_JOB" restore
  exec_name=$(az containerapp job start -n "$RESTORE_JOB" -g "$RG" --query name -o tsv)
  log "started ${exec_name}: pre-restore dump, then ${RESTORE_FROM}"
  st="$(wait_for "$RESTORE_JOB" "$exec_name")"
  logs_hint "$RESTORE_JOB" "$exec_name"
  [ "$st" = Succeeded ] || { err "${exec_name}: ${st}"; exit 1; }
  ok "${RESTORE_FROM} is on ${SHARE_NEO4J_DATA}; start Neo4j and check the chain (runbook neo4j-backup.md)"
  exit 0
fi

# ── apply ───────────────────────────────────────────────────────────────────
[ -f "$STEPS" ] || { err "missing ${STEPS}"; exit 1; }
need_pyyaml

az identity show -n "$IDENTITY" -g "$RG" -o none 2>/dev/null ||
  az identity create -n "$IDENTITY" -g "$RG" -o none
load_ids
ok "identity ${IDENTITY} (${ID_CLIENT})"

# The container, private, through ARM: no data-plane role needed to make it.
az storage container-rm show --storage-account "$STORAGE_ACCOUNT" -g "$RG" -n "$BACKUP_CONTAINER" -o none 2>/dev/null ||
  az storage container-rm create --storage-account "$STORAGE_ACCOUNT" -g "$RG" -n "$BACKUP_CONTAINER" \
    --public-access off -o none
ok "container ${BACKUP_CONTAINER} in ${STORAGE_ACCOUNT}"

# Unlocked WORM: no delete or overwrite for WORM_DAYS after a blob is written.
# Locking it is a separate, irreversible decision (ADR-107 decision 4).
period=$(az storage container immutability-policy show --account-name "$STORAGE_ACCOUNT" -g "$RG" \
  -c "$BACKUP_CONTAINER" --query immutabilityPeriodSinceCreationInDays -o tsv 2>/dev/null || true)
if [ -z "$period" ] || [ "$period" = 0 ]; then
  az storage container immutability-policy create --account-name "$STORAGE_ACCOUNT" -g "$RG" \
    -c "$BACKUP_CONTAINER" --period "$WORM_DAYS" -o none
  ok "retention policy: ${WORM_DAYS} days, unlocked"
else
  ok "retention policy: ${period} days (present)"
fi

# Lifecycle: the account has one policy; ours are two named rules in it, and
# any other rule stays as it is.
current=$(mktemp); merged=$(mktemp)
az storage account management-policy show --account-name "$STORAGE_ACCOUNT" -g "$RG" \
  --query policy -o json >"$current" 2>/dev/null || echo '{}' >"$current"
CONTAINER="$BACKUP_CONTAINER" DAILY="$DAILY_DAYS" MONTHLY="$MONTHLY_DAYS" \
  python3 - "$current" "$merged" <<'PY'
import json, os, sys
e = os.environ
try:
    policy = json.load(open(sys.argv[1])) or {}
except ValueError:
    policy = {}
ours = {"mvhd-neo4j-backup-daily": ("daily/", int(e["DAILY"])),
        "mvhd-neo4j-backup-monthly": ("monthly/", int(e["MONTHLY"])),
        "mvhd-neo4j-backup-pre-restore": ("pre-restore/", int(e["MONTHLY"]))}
rules = [r for r in policy.get("rules", []) if r.get("name") not in ours]
for name, (prefix, days) in ours.items():
    rules.append({"name": name, "enabled": True, "type": "Lifecycle", "definition": {
        "filters": {"blobTypes": ["blockBlob"], "prefixMatch": [f"{e['CONTAINER']}/{prefix}"]},
        "actions": {"baseBlob": {"delete": {"daysAfterCreationGreaterThan": days}}}}})
json.dump({"rules": rules}, open(sys.argv[2], "w"))
PY
az storage account management-policy create --account-name "$STORAGE_ACCOUNT" -g "$RG" \
  --policy "@${merged}" -o none
rm -f "$current" "$merged"
ok "lifecycle: daily/ ${DAILY_DAYS} days, monthly/ and pre-restore/ ${MONTHLY_DAYS} days"

grant() {  # grant <role> <scope> <principal>
  if [ -n "$(az role assignment list --assignee "$3" --role "$1" --scope "$2" --query '[0].id' -o tsv 2>/dev/null)" ]; then
    ok "  ${1} on ${2##*/}: present"
    return 0
  fi
  # A new identity takes a while to reach the directory; retry for a minute.
  for _ in 1 2 3 4 5 6; do
    az role assignment create --assignee-object-id "$3" --assignee-principal-type ServicePrincipal \
      --role "$1" --scope "$2" -o none 2>/dev/null && break
    sleep 10
  done
  [ -n "$(az role assignment list --assignee "$3" --role "$1" --scope "$2" --query '[0].id' -o tsv)" ] ||
    { err "could not grant ${1} on ${2}"; exit 1; }
  ok "  ${1} on ${2##*/}: granted"
}
NEO4J_ID=$(az containerapp show -n "$NEO4J_APP" -g "$RG" --query id -o tsv)
ACR_ID=$(az acr show -n "$ACR_NAME" --query id -o tsv)
grant "Reader" "$NEO4J_ID" "$ID_PRINCIPAL"
grant "AcrPull" "$ACR_ID" "$ID_PRINCIPAL"
grant "Storage Blob Data Contributor" "$CONTAINER_ID" "$ID_PRINCIPAL"
UI_PRINCIPAL=$(az containerapp show -n "$UI_APP" -g "$RG" --query identity.principalId -o tsv 2>/dev/null || true)
if [ -n "$UI_PRINCIPAL" ]; then
  grant "Storage Blob Data Reader" "$CONTAINER_ID" "$UI_PRINCIPAL"
else
  warn "mvhd-ui has no system-assigned identity: the admin page cannot read the newest dump"
fi

ensure_job "$BACKUP_JOB" backup
ok "${BACKUP_JOB}: manual, started by offhours.sh stop (ADR-107)"
"$0" --check || true
log "One backup now, with Neo4j stopped: $0 --run"
