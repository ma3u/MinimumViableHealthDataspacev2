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
# Phase 21: two SPE workspaces as ACI confidential container groups, and the
# access body's Trustee (ADR-068, ADR-069, #774)
# =============================================================================
#   21-aci-confidential-spe.sh <phase>... [options]   phases run in this order:
#   --trustee [--reference-values <file.json>]
#        identity, shares, images, mvhd-trustee (KBS + built-in AS) and its
#        admin job. The resource policy Trustee holds is read back from its
#        share: a bound one is kept (re-applied with the same hashes), none is
#        answered with deny-all. Sets the attestation policy
#        (trustee/policies/attestation-ear-cpu.rego as default_cpu: TCB
#        minimums, ADR-073). With --reference-values: set the SNP reference
#        values, the TCB as snp_<component>_min (the first attestation is
#        refused until they are, see --check).
#   --extracts [--rekey]
#        build kbs-client (snp attester) and spe-loader in ACR; the admin job
#        exports for each SPE the patients its permit grants (ADR-121), seals it, puts the key
#        into Trustee; the ciphertext is baked into mvhd-spe-loader-spe<n>.
#        Refuses while Trustee already holds extract keys, unless --rekey.
#   --tls-keys [--rekey-tls]
#        the admin job makes each workspace's Bolt TLS key (EC P-256) and puts
#        it into Trustee as default/spe-<n>/tls-key; only a signing request
#        leaves the job (share spe-extracts). The SPE CA here signs it
#        (spe-tls.sh) into tls-<n>/public.crt. Keeps a key Trustee holds and a
#        certificate that still fits it; --rekey-tls makes new keys (ADR-105).
#   --coordinator-cert <request.csr>
#        sign the coordinator's client certificate for the workspaces'
#        gateways with the SPE CA here (sign-coordinator-cert.sh: CN "mvhd
#        federation coordinator", clientAuth only) into
#        ${SPE_STATE_DIR}/coordinator/client.crt. No Azure call. The request
#        is made where the key will live; the key never comes here (ADR-100).
#   --bolt-client-auth OPTIONAL|REQUIRE
#        Neo4j's Bolt client_auth for the next --policy (ADR-106), kept in
#        state.env; OPTIONAL until then. REQUIRE is refused while
#        mvhd-neo4j-proxy has no NEO4J_SPE_CLIENT_KEY[_FILE] and
#        NEO4J_SPE_CLIENT_CERT[_FILE]: the proxy would be cut off from every
#        workspace, and with it the spe chain's sync.
#   --policy
#        passwords, `az confcom acipolicygen` per group; prints each policy
#        hash (SHA-256 of the ccePolicy = SEV-SNP HOST_DATA), records it on
#        the permit and binds it in Trustee's resource policy.
#   --workspaces
#        deploy mvhd-spe-1 and mvhd-spe-2 (sku Confidential).
#   --wire-proxy
#        point mvhd-neo4j-proxy at both workspaces (Bolt with TLS, CA pinned);
#        records what it replaces, for --unwire-proxy.
#   --unwire-proxy
#        take the SPE settings off mvhd-neo4j-proxy again and restore what was
#        there before: SPE-1 is the hub graph again.
#   --check
#        report, change nothing; prints each workspace's attestation and the
#        claims to pin as reference values, and how to force one refusal.
#   --force-refusal <n> / --end-refusal <n>
#        bind SPE-<n>'s permit to a hash no workload has and restart its
#        group, so Trustee refuses it (spe.unattested on the chain); then
#        bind the hashes --policy recorded again and restart it.
#
# Rollout of ADR-105 (the TLS key from Trustee), once, in this order; the
# images and mounts change, so every permit's policy hash changes once:
#   1. a new loader image   (--trustee; --extracts reuses the one in state.env)
#   2. --extracts --rekey
#   3. --tls-keys
#   4. --policy
#   5. --workspaces
#   6. --check, with one forced refusal (--force-refusal 2, then --end-refusal 2)
#
# Rollout of ADR-110 (a prebuilt store beside each extract), once, in this
# order; spe-unlock's command, environment and mounts change and so do the
# images, so every permit's policy hash changes once more:
#   1. --trustee           a loader image that knows a store, and the store
#                          builder image FROM the workspaces' Neo4j image
#   2. --extracts --rekey  runs in the store builder; the per-SPE images carry
#                          /extracts/spe.enc and /extracts/spe.store.enc
#   3. --tls-keys          keeps the keys and certificates
#   4. --policy
#   5. --workspaces
#   6. --check             spe-ingest logs "ready from the prebuilt store"
#   SPE_PREBUILT_STORE=0 on --extracts builds images without a store; the
#   workspaces then load the extract as before, with the same template.
#   A new NEO4J_VERSION needs --trustee and --extracts --rekey again: a store
#   is only used by the Neo4j image that wrote it.
#
# Rollout of ADR-100 step 4 (the gateway in spe-ingest, port 8443), once, in
# this order; spe-ingest's command, environment, mounts and group change, so
# every permit's policy hash changes once more:
#   1. --trustee                  a loader image with the gateway
#   2. --extracts --rekey         the per-SPE images FROM it
#   3. --tls-keys                 keeps the keys and certificates; the CA exists
#   4. --coordinator-cert <csr>   the coordinator's client certificate
#   5. --policy                   the SPE CA is in spe-ingest's environment now
#   6. --workspaces
#   7. --check
#   Then the proxy is switched to the gateways, in the Key Vault step that
#   follows (the client key as a keyvaultref, NEO4J_SPE<n>_GATEWAY_URL =
#   https://<fqdn>:8443, SPE_DIRECT_BOLT=false); until then it asks the
#   workspaces over Bolt as before, which stays open on 7687 (the proxy's
#   sync, imports and status reads need it).
#
# Rollout of ADR-106 (Bolt requires the coordinator's client certificate),
# after the gateway rollout: the groups above already trust the SPE CA for
# Bolt clients, with client_auth OPTIONAL, and each boot's loader certificate.
#   1. the Key Vault step: the proxy presents the coordinator's certificate
#   2. --check: SPE-1 and SPE-2 answer the proxy (attested, not unattested)
#   3. --bolt-client-auth REQUIRE --policy --workspaces
#   4. --check
#   Back: --bolt-client-auth OPTIONAL --policy --workspaces.
#
# Idempotent: every phase can run again. Needs a fresh `az login` (one hour)
# and the PIM role rol-ssg-prd-project_owner (identities, role assignments,
# shares); `az confcom` (az extension add --name confcom) and Docker for
# --policy, which pulls the images to measure them.
#
# What lives where (ADR-068 decision 1, ADR-069):
#   - Trustee's admin key, token signing key, resource policy, reference
#     values and the extract keys: Trustee's own shares (trustee-keys,
#     trustee-data), mounted into mvhd-trustee and its admin job only. Never
#     the hub's Key Vault, never this laptop. Honest limit: the shares are in
#     the hub's storage account, so the subscription owner could read them;
#     for the claim to hold, MedReg DE runs Trustee in a subscription of its own.
#   - The workspaces' Bolt CA: ${SPE_CA_DIR} on this laptop (mode 700), until
#     ADR-100 moves it to the access body. The server keys are made in the
#     admin job and held by Trustee (default/spe-<n>/tls-key); Trustee
#     releases each only to its attested workspace, whose spe-unlock writes
#     it into an in-memory volume for Neo4j (ADR-105). Never this laptop,
#     never a deployment parameter. The certificates are public and, with
#     the Neo4j passwords, reach each group through its secret volume,
#     outside the ccePolicy (HOST_DATA does not cover it); the passwords are
#     in the hub's Key Vault because the proxy needs them (not in the key path).
#   - No secret on a command line where the CLI offers another way: the
#     storage key reaches `az storage file` as AZURE_STORAGE_KEY in its
#     environment; a new password reaches Key Vault with --file from a mode-700
#     directory. One exception: `az containerapp env storage set` takes the
#     account key only as --azure-file-account-key (no env or file form), so
#     it is passed there and nowhere else.
#   - Nothing secret is printed. State that is not secret (image digests,
#     policy hashes, FQDNs) is kept in ${SPE_STATE_DIR}/state.env.
# =============================================================================
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
# shellcheck source=scripts/azure/env.sh
source "$SCRIPT_DIR/env.sh"

SPE_STATE_DIR="${SPE_STATE_DIR:-${HOME}/.mvhd/spe-state}"
STATE="${SPE_STATE_DIR}/state.env"
PROXY_BEFORE="${SPE_STATE_DIR}/proxy-before.json"
TEMPLATE="${SCRIPT_DIR}/aci/spe-workspace.template.json"
JOB_TIMEOUT_SECONDS="${JOB_TIMEOUT_SECONDS:-1800}"
# What --wire-proxy sets on the proxy, and so what --unwire-proxy takes off.
PROXY_ENV_NAMES=(NEO4J_SPE1_URI NEO4J_SPE1_USER NEO4J_SPE1_PASSWORD NEO4J_SPE2_URI NEO4J_SPE2_USER
  NEO4J_SPE2_PASSWORD NEO4J_SPE_CA_CERT SPE_ENVIRONMENT TRUSTEE_URL TRUSTEE_PROBE_URL TRUSTEE_VERIFIER
  SPE1_RUNS_ON SPE2_RUNS_ON)
PROXY_SECRET_NAMES=(spe-1-neo4j-password spe-2-neo4j-password spe-ca-cert)
WORK=""
trap 'if [ -n "$WORK" ]; then rm -rf "$WORK"; fi' EXIT

mkdir -p "$SPE_STATE_DIR"
chmod 700 "$SPE_STATE_DIR" "${HOME}/.mvhd" 2>/dev/null || true
touch "$STATE"
# shellcheck source=/dev/null
source "$STATE"

state_set() {  # state_set KEY VALUE (not a secret)
  local tmp
  tmp="$(mktemp)"
  grep -v "^${1}=" "$STATE" >"$tmp" || true
  printf '%s=%q\n' "$1" "$2" >>"$tmp"
  mv "$tmp" "$STATE"
  export "$1=$2"
}
workdir() { WORK="$(mktemp -d)"; chmod 700 "$WORK"; }
fqdn_of() { printf '%s-%s.%s.azurecontainer.io' "mvhd-spe-${1}" "$SPE_DNS_SUFFIX" "$LOCATION"; }
group_of() { printf 'mvhd-spe-%s' "$1"; }
need() {  # need <value> <what>: a value an az call should have returned
  [ -n "$1" ] || { err "${2} is empty; the step before did not do what it should"; exit 1; }
}
kv_uri() {
  local uri
  uri="$(az keyvault show --name "$KEY_VAULT_NAME" --query properties.vaultUri -o tsv 2>/dev/null || true)"
  uri="${uri:-https://${KEY_VAULT_NAME}.vault.azure.net/}"
  printf '%s' "${uri%/}"
}
# present | missing; anything else (no right, no network, a throttled call)
# stops the script: it must never take an error for "missing" and write a
# new version of a password the workspaces already use.
kv_state() {
  local out
  if out="$(az keyvault secret show --vault-name "$KEY_VAULT_NAME" --name "$1" --query id -o tsv 2>&1)"; then
    echo present
  elif grep -q "SecretNotFound" <<<"$out"; then
    echo missing
  else
    err "Key Vault ${KEY_VAULT_NAME}: could not tell whether ${1} exists:"
    grep -v -i "value" <<<"$out" | head -3 >&2
    exit 1
  fi
}
identity_ensure() {  # identity_ensure NAME -> prints resource id
  az identity show -n "$1" -g "$RG" -o none 2>/dev/null || az identity create -n "$1" -g "$RG" --tags project=mvhd adr=ADR-069 -o none
  az identity show -n "$1" -g "$RG" --query id -o tsv
}
grant() {  # grant <principal-id> <role> <scope>
  if [ -n "$(az role assignment list --assignee "$1" --role "$2" --scope "$3" --query '[0].id' -o tsv 2>/dev/null)" ]; then
    ok "  ${2} on ${3##*/}: present"; return 0
  fi
  for _ in 1 2 3 4 5 6; do
    az role assignment create --assignee-object-id "$1" --assignee-principal-type ServicePrincipal \
      --role "$2" --scope "$3" -o none 2>/dev/null && { ok "  ${2} on ${3##*/}: granted"; return 0; }
    sleep 10
  done
  err "could not grant ${2} on ${3}"; exit 1
}
storage_key() {
  az storage account keys list -g "$RG" -n "$STORAGE_ACCOUNT" --query '[0].value' -o tsv
}
# `az storage file ...` with the key in its environment, not on its command line.
files() {
  local key
  key="$(storage_key)"
  need "$key" "the storage account key"
  AZURE_STORAGE_ACCOUNT="$STORAGE_ACCOUNT" AZURE_STORAGE_KEY="$key" az storage file "$@"
}
digest_of() {  # digest_of <repo> <tag> -> sha256:...
  az acr repository show -n "$ACR_NAME" --image "${1}:${2}" --query digest -o tsv 2>/dev/null || true
}

# ── what Trustee holds (read back from its own share) ──────────────────────
# trustee/kbs-config.toml stores everything with LocalJson: one JSON file per
# namespace at the top of trustee-data, named after it, {key: base64url}
# (Trustee v0.22.0, deps/key-value-storage/src/local_json; checked
# 2026-10-31). The resource policy is key "resource-policy.rego" in `kbs`;
# an extract key is "default/spe-<n>/extract-key" in `repository`; the
# attestation policy for CPU evidence is "default_cpu.rego" in
# `attestation_service_policy` (attestation-service/src/lib.rs).
trustee_namespace() {  # trustee_namespace <name> <dest>: false when Trustee has not written it
  files download --share-name "$SHARE_TRUSTEE_DATA" --path "$1" --dest "$2" -o none 2>/dev/null && [ -s "$2" ]
}
trustee_bound_hashes() {  # prints {"spe-1":"sha256:..",..} from the policy Trustee enforces, {} if none
  local f
  f="$(mktemp)"
  if trustee_namespace kbs "$f"; then
    jq -r '.["resource-policy.rego"] // empty | gsub("-";"+") | gsub("_";"/") | @base64d' "$f" >"${f}.rego"
    # No match is an answer ({}), not an error, under pipefail.
    { grep -oE '"spe-[0-9]+": "[0-9a-f]{64}"' "${f}.rego" || true; } |
      jq -R -s -c 'split("\n") | map(select(length > 0) | capture("\"(?<k>spe-[0-9]+)\": \"(?<v>[0-9a-f]{64})\"")) |
        map({(.k): ("sha256:" + .v)}) | add // {}'
  else
    echo '{}'
  fi
  rm -f "$f" "${f}.rego"
}
trustee_attestation_policy() {  # prints which default_cpu Trustee evaluates SEV-SNP evidence with
  local f
  f="$(mktemp)"
  if trustee_namespace attestation_service_policy "$f"; then
    # -j, not -r: no newline after the policy, so it compares byte for byte.
    jq -j '.["default_cpu.rego"] // empty | gsub("-";"+") | gsub("_";"/") | @base64d' "$f" >"${f}.rego"
    if cmp -s "${f}.rego" "${REPO_ROOT}/trustee/policies/attestation-ear-cpu.rego"; then
      echo "TCB minimums (attestation-ear-cpu.rego, as committed)"
    elif grep -q 'snp_tcb_ok' "${f}.rego"; then
      echo "TCB minimums, another version than the committed attestation-ear-cpu.rego (run --trustee)"
    elif [ -s "${f}.rego" ]; then
      echo "Trustee's built-in default (TCB lists only; run --trustee)"
    else
      echo "none stored"
    fi
  else
    echo "none stored"
  fi
  rm -f "$f" "${f}.rego"
}
trustee_holds_key() {  # trustee_holds_key <n>: true when an extract key for SPE-<n> was put into Trustee
  local n="$1" f held=1
  files exists --share-name "$SHARE_SPE_EXTRACTS" --path "spe-${n}.enc" --query exists -o tsv 2>/dev/null | grep -q true && return 0
  f="$(mktemp)"
  if trustee_namespace repository "$f" && jq -e --arg k "default/spe-${n}/extract-key" 'has($k)' "$f" >/dev/null; then
    held=0
  fi
  rm -f "$f"
  return "$held"
}
trustee_holds_tls_key() {  # trustee_holds_tls_key <n>: true when Trustee's repository has default/spe-<n>/tls-key
  local n="$1" f held=1
  f="$(mktemp)"
  if trustee_namespace repository "$f" && jq -e --arg k "default/spe-${n}/tls-key" 'has($k)' "$f" >/dev/null; then
    held=0
  fi
  rm -f "$f"
  return "$held"
}
csr_on_share() {  # csr_on_share <n>: true when the admin job's request for SPE-<n> is on the share
  files exists --share-name "$SHARE_SPE_EXTRACTS" --path "spe-${1}-tls.csr" --query exists -o tsv 2>/dev/null | grep -q true
}

# ── images ──────────────────────────────────────────────────────────────────
# Tagged with the commit of what they carry, never :latest (gotcha #6).
build_images() {
  local tag kdig ldig tdig ctx
  tag="$(git -C "$REPO_ROOT" log -1 --format=%h -- services/spe-loader packages/query-rules trustee neo4j/init-schema.cypher \
    neo4j/register-fhir-dataset-hdcatap-spe1.cypher neo4j/register-fhir-dataset-hdcatap-spe2.cypher)"
  need "$tag" "the loader's source commit"

  # The tag names the Trustee release and the commit of what this repo adds
  # to it (the Dockerfile and its patches), so a changed patch is built, not
  # skipped because the release tag already exists.
  local ktag
  ktag="${TRUSTEE_VERSION}-$(git -C "$REPO_ROOT" log -1 --format=%h -- \
    services/spe-loader/kbs-client.aci.Dockerfile services/spe-loader/patches)"
  kdig="$(digest_of "$KBS_CLIENT_ACI_REPO" "$ktag")"
  if [ -z "$kdig" ]; then
    log "building ${KBS_CLIENT_ACI_REPO}:${ktag} in ACR (Rust, about 20 minutes)"
    az acr build -r "$ACR_NAME" -t "${KBS_CLIENT_ACI_REPO}:${ktag}" --platform linux/amd64 \
      -f "${REPO_ROOT}/services/spe-loader/kbs-client.aci.Dockerfile" "${REPO_ROOT}/services/spe-loader" -o none
    kdig="$(digest_of "$KBS_CLIENT_ACI_REPO" "$ktag")"
  fi
  need "$kdig" "the digest of ${KBS_CLIENT_ACI_REPO}:${ktag}"
  state_set KBS_CLIENT_ACI_DIGEST "$kdig"
  ok "kbs-client (snp attester): ${ACR_LOGIN_SERVER}/${KBS_CLIENT_ACI_REPO}@${kdig}"

  ldig="$(digest_of "$SPE_LOADER_REPO" "$tag")"
  if [ -z "$ldig" ]; then
    workdir; ctx="$WORK/ctx"
    mkdir -p "$ctx/services/spe-loader" "$ctx/packages/query-rules" "$ctx/neo4j" "$ctx/trustee"
    (cd "${REPO_ROOT}/services/spe-loader" && cp -R package.json package-lock.json tsconfig.json tsconfig.build.json src scripts Dockerfile "$ctx/services/spe-loader/")
    # The gateway's masking and refusals, shared with the proxy (ADR-100 decision 2).
    (cd "${REPO_ROOT}/packages/query-rules" && cp -R package.json tsconfig.json src "$ctx/packages/query-rules/")
    cp "${REPO_ROOT}/neo4j/init-schema.cypher" "${REPO_ROOT}"/neo4j/register-fhir-dataset-hdcatap-spe[12].cypher "$ctx/neo4j/"
    cp -R "${REPO_ROOT}/trustee/policies" "${REPO_ROOT}/trustee/reference-values-local.json" "${REPO_ROOT}/trustee/workload-local.json" "$ctx/trustee/"
    log "building ${SPE_LOADER_REPO}:${tag} in ACR"
    az acr build -r "$ACR_NAME" -t "${SPE_LOADER_REPO}:${tag}" --platform linux/amd64 \
      --build-arg "KBS_CLIENT_IMAGE=${ACR_LOGIN_SERVER}/${KBS_CLIENT_ACI_REPO}@${kdig}" \
      -f "$ctx/services/spe-loader/Dockerfile" "$ctx" -o none
    rm -rf "$WORK"; WORK=""
    ldig="$(digest_of "$SPE_LOADER_REPO" "$tag")"
  fi
  need "$ldig" "the digest of ${SPE_LOADER_REPO}:${tag}"
  state_set SPE_LOADER_IMAGE "${ACR_LOGIN_SERVER}/${SPE_LOADER_REPO}@${ldig}"
  ok "spe-loader: ${SPE_LOADER_IMAGE}"

  # ADR-110: the workspaces' Neo4j image with this loader in it, for the
  # admin job that seals a prebuilt store beside each extract. NEO4J_IMAGE is
  # the name the workspace template gets too: a store names the image that
  # wrote it and spe-unlock compares the two.
  local btag bdig
  btag="${tag}-neo4j-${NEO4J_VERSION}"
  bdig="$(digest_of "$SPE_STORE_BUILDER_REPO" "$btag")"
  if [ -z "$bdig" ]; then
    log "building ${SPE_STORE_BUILDER_REPO}:${btag} in ACR"
    az acr build -r "$ACR_NAME" -t "${SPE_STORE_BUILDER_REPO}:${btag}" --platform linux/amd64 \
      --build-arg "LOADER_IMAGE=${SPE_LOADER_IMAGE}" --build-arg "NEO4J_IMAGE=${NEO4J_IMAGE}" \
      -f "${REPO_ROOT}/services/spe-loader/store-builder.Dockerfile" "${REPO_ROOT}/services/spe-loader" -o none
    bdig="$(digest_of "$SPE_STORE_BUILDER_REPO" "$btag")"
  fi
  need "$bdig" "the digest of ${SPE_STORE_BUILDER_REPO}:${btag}"
  state_set SPE_STORE_BUILDER_IMAGE "${ACR_LOGIN_SERVER}/${SPE_STORE_BUILDER_REPO}@${bdig}"
  ok "store builder: ${SPE_STORE_BUILDER_IMAGE}"

  # TRUSTEE_KBS_SOURCE is repo:tag@digest, for the reader; az acr import takes
  # a tag or a digest, not both (InvalidImportImageParameter), so it imports
  # by the digest, and the copy in ACR must carry exactly that digest.
  local pinned src_repo
  pinned="${TRUSTEE_KBS_SOURCE##*@}"
  src_repo="${TRUSTEE_KBS_SOURCE%@*}"
  src_repo="${src_repo%:*}"
  if [ -z "$(digest_of key-broker-service "built-in-as-${TRUSTEE_VERSION}")" ]; then
    log "importing Trustee KBS ${TRUSTEE_VERSION} into ACR (pinned by digest)"
    az acr import -n "$ACR_NAME" --source "${src_repo}@${pinned}" \
      --image "key-broker-service:built-in-as-${TRUSTEE_VERSION}" -o none
  fi
  tdig="$(digest_of key-broker-service "built-in-as-${TRUSTEE_VERSION}")"
  need "$tdig" "the digest of key-broker-service:built-in-as-${TRUSTEE_VERSION}"
  if [ "$tdig" != "$pinned" ]; then
    err "key-broker-service:built-in-as-${TRUSTEE_VERSION} in ACR is ${tdig}, not the pinned ${pinned}"
    exit 1
  fi
  state_set TRUSTEE_KBS_DIGEST "$tdig"
  ok "KBS: ${TRUSTEE_KBS_IMAGE}@${TRUSTEE_KBS_DIGEST}"
}

# ── the confidential computing policy ──────────────────────────────────────
# policygen <template> <params>: az confcom acipolicygen, which writes the
# ccePolicy into the template. The confcom extension refuses macOS ("The
# extension for MacOS has not been implemented"), so on a Mac the images are
# pulled here, where `az acr login` signed Docker in, and the same az and
# confcom versions run in a Linux container against this Docker daemon,
# which then has the images. The policy measures the images, not the host,
# so where it is computed does not change it.
AZ_CLI_IMAGE="${AZ_CLI_IMAGE:-mcr.microsoft.com/azure-cli:2.89.1}"
CONFCOM_VERSION="${CONFCOM_VERSION:-2.4.1}"
policygen() {
  local tmpl="$1" params="$2" img dir
  if [ "$(uname -s)" != Darwin ]; then
    az confcom acipolicygen -a "$tmpl" -p "$params" -y >/dev/null
    return
  fi
  az acr login -n "$ACR_NAME" >/dev/null
  for img in $(jq -r '.parameters.loaderImage.value, .parameters.neo4jImage.value' "$params"); do
    docker pull --platform linux/amd64 -q "$img" >/dev/null
  done
  dir="$(dirname "$tmpl")"
  docker run --rm --platform linux/amd64 \
    -v /var/run/docker.sock:/var/run/docker.sock -v "${dir}:${dir}" -w "$dir" \
    "$AZ_CLI_IMAGE" sh -c 'az extension add --name confcom --version "$0" -y >/dev/null 2>&1 &&
      az confcom acipolicygen -a "$1" -p "$2" -y >/dev/null' "$CONFCOM_VERSION" "$tmpl" "$params"
}

# ── the admin job (as MedReg DE) ────────────────────────────────────────────
run_admin() {  # run_admin <command> <args...>: one execution of mvhd-trustee-admin, waited for; ADMIN_IMAGE instead of the loader image
  local cmd="$1" execution status="" deadline spec
  shift
  # The execution goes in as a template file, not as flags: `--args` is
  # argparse nargs='+' and refuses any value that starts with a dash
  # ("unrecognized arguments: --url ..."), and kbs-client takes nothing else.
  # The job's own containers are kept (volumes, environment, resources); the
  # admin container gets the image, command and arguments of this run.
  # jq reads "--url" as one of its own options too, even after --args, so
  # the arguments reach it as a JSON array (one per line; none has a newline).
  local args_json
  args_json="$(printf '%s\n' "$@" | jq -R . | jq -sc .)"
  spec="$(mktemp)"
  az containerapp job show -n "$TRUSTEE_ADMIN_JOB" -g "$RG" -o json |
    jq --arg image "${ADMIN_IMAGE:-$SPE_LOADER_IMAGE}" --arg cmd "$cmd" --argjson args "$args_json" '
      .properties.template
      | {containers: [.containers[]
           | if .name == "trustee-admin"
             then .image = $image | .command = [$cmd] | .args = $args
             else . end],
         initContainers: (.initContainers // [])}' >"$spec"
  execution="$(az containerapp job start -n "$TRUSTEE_ADMIN_JOB" -g "$RG" \
    --yaml "$spec" --query name -o tsv)"
  rm -f "$spec"
  need "$execution" "the ${TRUSTEE_ADMIN_JOB} execution"
  log "${TRUSTEE_ADMIN_JOB}: ${execution} (${cmd} $1)"
  deadline=$((SECONDS + JOB_TIMEOUT_SECONDS))
  while [ "$SECONDS" -lt "$deadline" ]; do
    status="$(az containerapp job execution show -n "$TRUSTEE_ADMIN_JOB" -g "$RG" \
      --job-execution-name "$execution" --query properties.status -o tsv 2>/dev/null || true)"
    case "$status" in Succeeded | Failed) break ;; esac
    sleep 10
  done
  az containerapp job logs show -n "$TRUSTEE_ADMIN_JOB" -g "$RG" --container trustee-admin \
    --execution "$execution" --tail 40 --format text 2>/dev/null || true
  [ "$status" = Succeeded ] || { err "${TRUSTEE_ADMIN_JOB} ${execution}: ${status:-no answer}"; exit 1; }
}

# ── --trustee ───────────────────────────────────────────────────────────────
trustee() {
  local rv="${1:-}" tid tprincipal acr_id key env_id spec share bound
  log "Phase 21 --trustee: mvhd-trustee, operated as MedReg DE (ADR-068)"
  tid="$(identity_ensure "$TRUSTEE_IDENTITY")"
  need "$tid" "the identity ${TRUSTEE_IDENTITY}"
  tprincipal="$(az identity show -n "$TRUSTEE_IDENTITY" -g "$RG" --query principalId -o tsv)"
  acr_id="$(az acr show -n "$ACR_NAME" --query id -o tsv)"
  grant "$tprincipal" AcrPull "$acr_id"

  for share in "$SHARE_TRUSTEE_KEYS" "$SHARE_TRUSTEE_DATA" "$SHARE_SPE_EXTRACTS"; do
    az storage share-rm show -g "$RG" --storage-account "$STORAGE_ACCOUNT" -n "$share" -o none 2>/dev/null ||
      az storage share-rm create -g "$RG" --storage-account "$STORAGE_ACCOUNT" -n "$share" --quota 1 -o none
    if ! az containerapp env storage show -n "$ACA_ENV" -g "$RG" --storage-name "$share" -o none 2>/dev/null; then
      # The one place the key is an argument: this command has no other form.
      key="$(storage_key)"
      az containerapp env storage set -n "$ACA_ENV" -g "$RG" --storage-name "$share" \
        --azure-file-account-name "$STORAGE_ACCOUNT" --azure-file-account-key "$key" \
        --azure-file-share-name "$share" --access-mode ReadWrite -o none
      key=""
    fi
    ok "share ${share}"
  done
  # The KBS configuration sits beside its keys; uploaded every run, so a change
  # in trustee/kbs-config.toml reaches Trustee on its next restart.
  files upload --share-name "$SHARE_TRUSTEE_KEYS" --source "${REPO_ROOT}/trustee/kbs-config.toml" \
    --path kbs-config.toml -o none

  build_images
  env_id="$(az containerapp env show -n "$ACA_ENV" -g "$RG" --query id -o tsv)"
  need "$env_id" "the environment ${ACA_ENV}"
  workdir; spec="$WORK/trustee.yaml"
  cat >"$spec" <<YAML
location: ${LOCATION}
identity:
  type: UserAssigned
  userAssignedIdentities:
    ${tid}: {}
tags: {project: mvhd, adr: ADR-069, operator: "MedReg DE (access body)"}
properties:
  environmentId: ${env_id}
  configuration:
    activeRevisionsMode: Single
    registries:
      - server: ${ACR_LOGIN_SERVER}
        identity: ${tid}
    ingress:
      external: true
      targetPort: 8080
      transport: http
      allowInsecure: false
  template:
    initContainers:
      - name: trustee-setup
        image: ${SPE_LOADER_IMAGE}
        command: ["bash", "/app/scripts/trustee-setup.sh", "/keys"]
        resources: {cpu: 0.25, memory: 0.5Gi}
        volumeMounts: [{volumeName: keys, mountPath: /keys}]
    containers:
      - name: kbs
        image: ${TRUSTEE_KBS_IMAGE}@${TRUSTEE_KBS_DIGEST}
        command: ["/usr/local/bin/kbs", "--config-file", "/opt/confidential-containers/kbs/user-keys/kbs-config.toml"]
        env: [{name: RUST_LOG, value: info}]
        resources: {cpu: 0.5, memory: 1Gi}
        volumeMounts:
          - {volumeName: keys, mountPath: /opt/confidential-containers/kbs/user-keys}
          - {volumeName: data, mountPath: /opt/confidential-containers/storage}
    scale: {minReplicas: 1, maxReplicas: 1}
    volumes:
      - {name: keys, storageType: AzureFile, storageName: ${SHARE_TRUSTEE_KEYS}}
      - {name: data, storageType: AzureFile, storageName: ${SHARE_TRUSTEE_DATA}}
YAML
  if az containerapp show -n "$TRUSTEE_APP" -g "$RG" -o none 2>/dev/null; then
    az containerapp update -n "$TRUSTEE_APP" -g "$RG" --yaml "$spec" -o none
  else
    az containerapp create -n "$TRUSTEE_APP" -g "$RG" --yaml "$spec" -o none
  fi
  state_set TRUSTEE_FQDN "$(az containerapp show -n "$TRUSTEE_APP" -g "$RG" --query properties.configuration.ingress.fqdn -o tsv)"
  need "$TRUSTEE_FQDN" "the FQDN of ${TRUSTEE_APP}"
  ok "${TRUSTEE_APP}: https://${TRUSTEE_FQDN}"

  spec="$WORK/admin.yaml"
  cat >"$spec" <<YAML
location: ${LOCATION}
identity:
  type: UserAssigned
  userAssignedIdentities:
    ${tid}: {}
properties:
  environmentId: ${env_id}
  configuration:
    triggerType: Manual
    replicaTimeout: ${JOB_TIMEOUT_SECONDS}
    replicaRetryLimit: 0
    manualTriggerConfig: {parallelism: 1, replicaCompletionCount: 1}
    registries:
      - server: ${ACR_LOGIN_SERVER}
        identity: ${tid}
    secrets:
      - {name: hub-neo4j-password, value: "$(neo4j_password)"}
  template:
    containers:
      - name: trustee-admin
        image: ${SPE_LOADER_IMAGE}
        command: ["spe-loader"]
        args: ["trustee-configure"]
        # The extract is built in memory (export, JSONL, seal). Half of the
        # hub's 423 Synthea patients, 146,979 clinical records, overflowed
        # Node's default 1 GB heap at 2Gi (2026-12-23); 4Gi is the most a
        # Consumption job gets, and the heap leaves 1 GiB for the buffers.
        resources: {cpu: 2.0, memory: 4Gi}
        env:
          - {name: NODE_OPTIONS, value: "--max-old-space-size=3072"}
          - {name: TRUSTEE_URL, value: "http://${TRUSTEE_APP}"}
          - {name: TRUSTEE_ADMIN_TOKEN_FILE, value: /keys/admin-token}
          - {name: HUB_NEO4J_URI, value: "${NEO4J_BOLT_URI}"}
          - {name: HUB_NEO4J_USER, value: "${NEO4J_USER}"}
          - {name: HUB_NEO4J_PASSWORD, secretRef: hub-neo4j-password}
          - {name: SPE_PERMIT_ID, value: "${SPE_PERMIT_ID}"}
        volumeMounts:
          - {volumeName: keys, mountPath: /keys}
          - {volumeName: extracts, mountPath: /extracts}
    volumes:
      - {name: keys, storageType: AzureFile, storageName: ${SHARE_TRUSTEE_KEYS}}
      - {name: extracts, storageType: AzureFile, storageName: ${SHARE_SPE_EXTRACTS}}
YAML
  if az containerapp job show -n "$TRUSTEE_ADMIN_JOB" -g "$RG" -o none 2>/dev/null; then
    az containerapp job update -n "$TRUSTEE_ADMIN_JOB" -g "$RG" --yaml "$spec" -o none
  else
    az containerapp job create -n "$TRUSTEE_ADMIN_JOB" -g "$RG" --yaml "$spec" -o none
  fi
  rm -rf "$WORK"; WORK=""
  ok "${TRUSTEE_ADMIN_JOB} (identity ${TRUSTEE_IDENTITY})"

  # What Trustee enforces now, read back from its share, not from state.env
  # (which may be gone): a policy bound to permits stays bound; only a Trustee
  # with none gets deny-all (KBS's built-in default would release to any
  # non-sample TEE).
  bound="$(trustee_bound_hashes)"
  if [ "$(jq 'length' <<<"$bound")" -gt 0 ]; then
    state_set SPE_POLICY_HASHES "$bound"
    ok "Trustee's resource policy is bound to $(jq -r 'keys | join(", ")' <<<"$bound"); kept"
    run_admin spe-loader trustee-configure --resource-policy-template /app/trustee/policies/resource-azure.rego.tmpl \
      --policy-hashes "$bound"
  else
    run_admin kbs-client --url "http://${TRUSTEE_APP}" config --admin-token-file /keys/admin-token set-resource-policy --deny-all
    ok "no permit bound yet: deny-all until --policy"
  fi
  # The attestation policy goes with every --trustee run, beside the
  # reference values when there are some: TCB minimums where RVPS holds
  # snp_<component>_min, the upstream lists where it does not (ADR-073).
  # Trustee keeps it across restarts (its built-in default_cpu is written
  # only when the store has none).
  local configure=(trustee-configure --attestation-policy /app/trustee/policies/attestation-ear-cpu.rego)
  if [ -n "$rv" ]; then
    [ -s "$rv" ] || { err "no reference values file ${rv}"; exit 1; }
    configure+=(--reference-values "$(jq -c . "$rv")")
  fi
  run_admin spe-loader "${configure[@]}"
  ok "attestation policy: $(trustee_attestation_policy)"
  if [ -n "$rv" ]; then
    ok "reference values set from ${rv}; now re-run spe-unlock in each group: $0 --workspaces (a redeploy)," \
      "or az container stop then az container start -n mvhd-spe-<n> -g ${RG}; az container restart does not re-run the init container"
  fi
}

# ── --extracts ──────────────────────────────────────────────────────────────
extracts() {
  local rekey="$1" n tag dig held=""
  log "Phase 21 --extracts: sealed extracts, keys into Trustee (Art. 73(2))"
  for n in 1 2; do
    if trustee_holds_key "$n"; then held="${held} SPE-${n}"; fi
  done
  if [ -n "$held" ] && [ "$rekey" != 1 ]; then
    err "Trustee already holds extract keys for${held}. A new extract replaces them, and the"
    err "running workspaces could then not unlock on their next start. Run again with --rekey"
    err "to do it anyway, followed by: $0 --tls-keys --policy --workspaces"
    exit 1
  fi
  local store="${SPE_PREBUILT_STORE:-1}"
  if [ "$store" = 1 ]; then
    # ADR-110: the store builder is the loader with the workspaces' Neo4j;
    # built with the loader, so a state.env from before it has none yet.
    [ -n "${SPE_LOADER_IMAGE:-}" ] && [ -n "${SPE_STORE_BUILDER_IMAGE:-}" ] || build_images
    ADMIN_IMAGE="$SPE_STORE_BUILDER_IMAGE" run_admin bash /app/scripts/extract-all.sh /extracts --store
  else
    [ -n "${SPE_LOADER_IMAGE:-}" ] || build_images
    run_admin bash /app/scripts/extract-all.sh /extracts
  fi
  workdir
  tag="$(date -u +%Y%m%d%H%M)"
  for n in 1 2; do
    files download --share-name "$SHARE_SPE_EXTRACTS" --path "spe-${n}.enc" --dest "$WORK/spe.enc" -o none
    [ -s "$WORK/spe.enc" ] || { err "spe-${n}.enc is missing or empty on ${SHARE_SPE_EXTRACTS}"; exit 1; }
    # Ciphertext only: the key went from the job straight into Trustee.
    printf 'FROM %s\nCOPY spe.enc /extracts/spe.enc\n' "$SPE_LOADER_IMAGE" >"$WORK/Dockerfile"
    if [ "$store" = 1 ]; then
      # The same data as a Neo4j store, sealed under the same key (ADR-110).
      files download --share-name "$SHARE_SPE_EXTRACTS" --path "spe-${n}.store.enc" --dest "$WORK/spe.store.enc" -o none
      [ -s "$WORK/spe.store.enc" ] || { err "spe-${n}.store.enc is missing or empty on ${SHARE_SPE_EXTRACTS}"; exit 1; }
      printf 'COPY spe.store.enc /extracts/spe.store.enc\n' >>"$WORK/Dockerfile"
    fi
    az acr build -r "$ACR_NAME" -t "${SPE_LOADER_REPO}-spe${n}:${tag}" --platform linux/amd64 -f "$WORK/Dockerfile" "$WORK" -o none
    dig="$(digest_of "${SPE_LOADER_REPO}-spe${n}" "$tag")"
    need "$dig" "the digest of ${SPE_LOADER_REPO}-spe${n}:${tag}"
    state_set "SPE${n}_LOADER_IMAGE" "${ACR_LOGIN_SERVER}/${SPE_LOADER_REPO}-spe${n}@${dig}"
    ok "SPE-${n}: ${ACR_LOGIN_SERVER}/${SPE_LOADER_REPO}-spe${n}@${dig}"
    rm -f "$WORK/spe.enc" "$WORK/spe.store.enc"
  done
  rm -rf "$WORK"; WORK=""
  if [ -n "$held" ]; then
    warn "Re-keyed${held}: the running workspaces cannot unlock their old extracts any more,"
    warn "and fail to unlock on their next start until the new ones are deployed:"
    warn "  $0 --tls-keys --policy --workspaces"
  else
    echo "  Next: $0 --tls-keys, then --policy (the images changed, so the policy hashes do)"
  fi
}

# ── --tls-keys ──────────────────────────────────────────────────────────────
# ADR-105 decision 1: the key is made in the admin job and goes straight into
# Trustee; the request it writes to the share is public, and its presence
# means Trustee holds the key it belongs to. What this decides per SPE:
#   --rekey-tls                     a new key and request (replaces both)
#   Trustee holds no key            a new key and request (a request still on
#                                   the share belongs to a key that is gone)
#   key held, request on the share  nothing new; the certificate is signed
#                                   again only if it does not fit the request,
#                                   is not the CA's or expires within 30 days
#   key held, request gone          stop: no certificate can be made for a
#                                   key nobody can read; --rekey-tls
cert_fits() {  # cert_fits <public.crt> <request.csr>: the CA's, for the request's key, 30 days left
  local crt="$1" csr="$2" a b
  [ -s "$crt" ] && [ -s "${SPE_CA_DIR}/ca.crt" ] || return 1
  openssl verify -CAfile "${SPE_CA_DIR}/ca.crt" "$crt" >/dev/null 2>&1 || return 1
  openssl x509 -in "$crt" -noout -checkend 2592000 >/dev/null 2>&1 || return 1
  a="$(openssl x509 -in "$crt" -noout -pubkey 2>/dev/null)" || return 1
  b="$(openssl req -in "$csr" -noout -pubkey 2>/dev/null)" || return 1
  [ -n "$a" ] && [ "$a" = "$b" ]
}

tls_keys() {
  local rekey="$1" n fqdn tls csr made
  local -a extra
  log "Phase 21 --tls-keys: each workspace's Bolt key made beside Trustee, only its request out (ADR-105)"
  need "${TRUSTEE_FQDN:-}" "TRUSTEE_FQDN (run --trustee)"
  # The admin job runs the loader image; tls-key is in it from ADR-105 on.
  build_images
  for n in 1 2; do
    fqdn="$(fqdn_of "$n")"
    tls="${SPE_STATE_DIR}/tls-${n}"
    csr="spe-${n}-tls.csr"
    made=0
    extra=()
    if [ "$rekey" = 1 ]; then
      extra=(--rekey)
    elif ! trustee_holds_tls_key "$n"; then
      if csr_on_share "$n"; then warn "SPE-${n}: a request on the share but no key in Trustee; making both anew"; fi
      extra=(--rekey)
    elif ! csr_on_share "$n"; then
      err "SPE-${n}: Trustee holds default/spe-${n}/tls-key but its request ${csr} is gone from ${SHARE_SPE_EXTRACTS}."
      err "No certificate can be made for a key nobody can read. Make a new one:"
      err "  $0 --tls-keys --rekey-tls, then --policy --workspaces"
      exit 1
    fi
    if [ "${#extra[@]}" -gt 0 ]; then
      run_admin spe-loader tls-key --spe "$n" --fqdn "$fqdn" --csr-out "/extracts/${csr}" "${extra[@]}"
      made=1
    else
      ok "SPE-${n}: Trustee holds default/spe-${n}/tls-key; kept"
    fi
    mkdir -p "$tls"
    chmod 700 "$tls"
    files download --share-name "$SHARE_SPE_EXTRACTS" --path "$csr" --dest "${tls}/server.csr.tmp" -o none
    [ -s "${tls}/server.csr.tmp" ] || { err "${csr} is missing or empty on ${SHARE_SPE_EXTRACTS}"; exit 1; }
    mv "${tls}/server.csr.tmp" "${tls}/server.csr"
    if [ "$made" = 0 ] && cert_fits "${tls}/public.crt" "${tls}/server.csr"; then
      ok "SPE-${n}: ${tls}/public.crt fits the key in Trustee; kept"
    else
      "${SCRIPT_DIR}/spe-tls.sh" "$SPE_CA_DIR" "${tls}/server.csr" "$tls" "$fqdn"
      chmod 700 "$SPE_CA_DIR"
      ok "SPE-${n}: certificate for the key in Trustee in ${tls}/public.crt"
    fi
    if [ -e "${tls}/private.key" ]; then
      warn "SPE-${n}: ${tls}/private.key is the old laptop-made key (before ADR-105). Nothing reads it once"
      warn "  --workspaces has deployed the groups that take their key from Trustee; then delete it:"
      warn "  rm ${tls}/private.key"
    fi
  done
  echo "  Next: $0 --policy, then --workspaces (the template changed, so the policy hashes do)"
}

# ── --coordinator-cert ──────────────────────────────────────────────────────
# The workspaces' gateways accept one client: the coordinator, with a
# certificate from the SPE CA (SPE_GATEWAY_CLIENT_CA, measured). Signing it
# needs the CA, which is here until ADR-100 moves it to the access body.
coordinator_cert() {
  local csr="$1" out="${SPE_STATE_DIR}/coordinator"
  log "Phase 21 --coordinator-cert: the coordinator's client certificate for the gateways (ADR-100)"
  [ -s "${SPE_CA_DIR}/ca.key" ] || { err "no SPE CA in ${SPE_CA_DIR}: run --tls-keys first"; exit 1; }
  "${SCRIPT_DIR}/sign-coordinator-cert.sh" "$SPE_CA_DIR" "$csr" "$out"
  chmod 700 "$SPE_CA_DIR" "$out"
  ok "coordinator: ${out}/client.crt, valid until $(openssl x509 -in "${out}/client.crt" -noout -enddate | cut -d= -f2)"
  echo "  The key stays where the request was made. The proxy gets both in the Key Vault step."
}

# ── --bolt-client-auth ──────────────────────────────────────────────────────
# REQUIRE before the proxy presents the coordinator's certificate would cut
# the federation and the spe chain's sync off at once (ADR-106). The check
# reads the names of the proxy's settings, never a value.
bolt_client_auth() {
  local v="$1" names n
  case "$v" in OPTIONAL | REQUIRE) ;; *) err "--bolt-client-auth takes OPTIONAL or REQUIRE"; exit 2 ;; esac
  log "Phase 21 --bolt-client-auth ${v}: Neo4j's Bolt client_auth for the next --policy (ADR-106)"
  if [ "$v" = REQUIRE ]; then
    names="$(az containerapp show -n "$NEO4J_PROXY_APP" -g "$RG" \
      --query "properties.template.containers[0].env[].name" -o tsv 2>/dev/null || true)"
    for n in NEO4J_SPE_CLIENT_KEY NEO4J_SPE_CLIENT_CERT; do
      if ! grep -qxE "${n}(_FILE)?" <<<"$names"; then
        err "${NEO4J_PROXY_APP} has no ${n} or ${n}_FILE: with REQUIRE it could reach no workspace."
        err "Give the proxy the coordinator's client certificate first (the Key Vault step), then --check."
        exit 1
      fi
    done
  fi
  state_set SPE_BOLT_CLIENT_AUTH "$v"
  ok "SPE_BOLT_CLIENT_AUTH=${v}; it takes effect with --policy --workspaces (a new policy hash)"
}

# ── --policy ────────────────────────────────────────────────────────────────
# The secret volume carries the certificate and the password, never the
# private key: Trustee releases that to the attested workspace (ADR-105).
params_file() {  # params_file <n> <file> <with-secrets:0|1>
  local n="$1" out="$2" secrets="$3" tls="${SPE_STATE_DIR}/tls-${1}" pid pw auth="" pwb="" loader
  pid="$(az identity show -n "$SPE_PULL_IDENTITY" -g "$RG" --query id -o tsv)"
  need "$pid" "the identity ${SPE_PULL_IDENTITY}"
  loader="$(eval "printf '%s' \"\${SPE${n}_LOADER_IMAGE:-}\"")"
  need "$loader" "SPE${n}_LOADER_IMAGE (run --extracts)"
  [ -s "${tls}/public.crt" ] || { err "no Bolt certificate for SPE-${n} in ${tls}: run --tls-keys"; exit 1; }
  # The gateway trusts this CA for the coordinator's certificate; it is an
  # environment value, so it is measured into the policy hash (ADR-100).
  [ -s "${SPE_CA_DIR}/ca.crt" ] || { err "no SPE CA at ${SPE_CA_DIR}/ca.crt: run --tls-keys"; exit 1; }
  if [ "$secrets" = 1 ]; then
    pw="$(az keyvault secret show --vault-name "$KEY_VAULT_NAME" --name "$(eval "printf '%s' \"\$KV_SPE${n}_NEO4J_PASSWORD\"")" --query value -o tsv)"
    need "$pw" "the Neo4j password of SPE-${n}"
    auth="$(printf 'neo4j/%s' "$pw" | base64 | tr -d '\n')"
    pwb="$(printf '%s' "$pw" | base64 | tr -d '\n')"
    pw=""
  fi
  jq -n \
    --arg name "$(group_of "$n")" --arg location "$LOCATION" --arg n "$n" \
    --arg loader "$loader" \
    --arg neo4j "${NEO4J_IMAGE}" --arg dns "mvhd-spe-${n}-${SPE_DNS_SUFFIX}" \
    --arg trustee "https://${TRUSTEE_FQDN}" --arg registry "$ACR_LOGIN_SERVER" --arg pull "$pid" \
    --arg cert "$(base64 <"${tls}/public.crt" | tr -d '\n')" \
    --arg fedca "$(base64 <"${SPE_CA_DIR}/ca.crt" | tr -d '\n')" \
    --arg clientauth "${SPE_BOLT_CLIENT_AUTH:-OPTIONAL}" \
    --arg auth "${auth:-cGxhY2Vob2xkZXI=}" --arg pw "${pwb:-cGxhY2Vob2xkZXI=}" \
    '{"$schema":"https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#",
      contentVersion:"1.0.0.0",
      parameters:{name:{value:$name},location:{value:$location},speNumber:{value:$n},
        loaderImage:{value:$loader},neo4jImage:{value:$neo4j},dnsLabel:{value:$dns},
        trusteeUrl:{value:$trustee},registryServer:{value:$registry},pullIdentity:{value:$pull},
        boltTlsCert:{value:$cert},federationCaCert:{value:$fedca},boltClientAuth:{value:$clientauth},
        neo4jAuth:{value:$auth},neo4jPassword:{value:$pw}}}' >"$out"
  chmod 600 "$out"
}

policy() {
  local pprincipal acr_id n s hash hashes="{}" tmpl
  log "Phase 21 --policy: passwords, ccePolicy per group, the permit's hash"
  for s in SPE1_LOADER_IMAGE SPE2_LOADER_IMAGE TRUSTEE_FQDN; do
    [ -n "${!s:-}" ] || { err "${s} unknown: run --trustee and --extracts first"; exit 1; }
  done
  for n in 1 2; do
    [ -s "${SPE_STATE_DIR}/tls-${n}/public.crt" ] ||
      { err "no Bolt certificate for SPE-${n}: run --tls-keys first (ADR-105)"; exit 1; }
  done
  az confcom --help >/dev/null 2>&1 || { err "az confcom missing: az extension add --name confcom"; exit 1; }
  need "$(identity_ensure "$SPE_PULL_IDENTITY")" "the identity ${SPE_PULL_IDENTITY}"
  pprincipal="$(az identity show -n "$SPE_PULL_IDENTITY" -g "$RG" --query principalId -o tsv)"
  acr_id="$(az acr show -n "$ACR_NAME" --query id -o tsv)"
  grant "$pprincipal" AcrPull "$acr_id"
  az acr login -n "$ACR_NAME" >/dev/null

  for n in 1 2; do
    s="$(eval "printf '%s' \"\$KV_SPE${n}_NEO4J_PASSWORD\"")"
    if [ "$(kv_state "$s")" = missing ]; then
      workdir
      # No trailing newline: a Key Vault reference keeps it, the shell does
      # not, and the proxy was refused by the workspace (#774).
      printf '%s' "$(openssl rand -base64 24 | tr -d '/+=\n' | cut -c1-28)" >"$WORK/pw"
      az keyvault secret set --vault-name "$KEY_VAULT_NAME" --name "$s" --file "$WORK/pw" --encoding utf-8 -o none
      rm -rf "$WORK"; WORK=""
      ok "created ${s} in ${KEY_VAULT_NAME} (not displayed)"
    fi
    chmod 700 "$SPE_CA_DIR" "${SPE_STATE_DIR}/tls-${n}"

    # The policy covers images (by digest, layer by layer), commands, env and
    # mounts; never a secret's value, so placeholders are enough here.
    workdir
    tmpl="$WORK/template.json"
    cp "$TEMPLATE" "$tmpl"
    params_file "$n" "$WORK/params.json" 0
    policygen "$tmpl" "$WORK/params.json"
    jq -e '.resources[0].properties.confidentialComputeProperties.ccePolicy | length > 0' "$tmpl" >/dev/null ||
      { err "acipolicygen left ccePolicy empty for SPE-${n}"; exit 1; }
    cp "$tmpl" "${SPE_STATE_DIR}/template-spe${n}.json"
    hash="sha256:$(jq -r '.resources[0].properties.confidentialComputeProperties.ccePolicy' "$tmpl" | base64 -d | shasum -a 256 | cut -c1-64)"
    rm -rf "$WORK"; WORK=""
    [[ "$hash" =~ ^sha256:[0-9a-f]{64}$ ]] || { err "no policy hash for SPE-${n}"; exit 1; }
    state_set "SPE${n}_POLICY_HASH" "$hash"
    ok "SPE-${n} policy hash (= SEV-SNP HOST_DATA): ${hash}"
    run_admin spe-loader record-permit --spe "$n" --policy-hash "$hash"
    hashes="$(jq -c --arg k "spe-${n}" --arg v "$hash" '. + {($k): $v}' <<<"$hashes")"
  done
  state_set SPE_POLICY_HASHES "$hashes"
  run_admin spe-loader trustee-configure --resource-policy-template /app/trustee/policies/resource-azure.rego.tmpl \
    --policy-hashes "$hashes"
  ok "Trustee releases default/spe-<n>/extract-key and tls-key only to HOST_DATA = the permit's hash"
}

# ── --workspaces ────────────────────────────────────────────────────────────
# ACI refuses a changed CPU or memory on an existing group
# (InvalidContainerGroupUpdate, 2026-12-25). Delete the group first. The role
# assignments made on it go with it; 18-offhours-jobs.sh grants them again.
# Commands: docs/knowledge/runbooks/spe-attestation-azure.md, "Phase 21".
workspaces() {
  local n
  log "Phase 21 --workspaces: mvhd-spe-1, mvhd-spe-2 (ACI, sku Confidential)"
  for n in 1 2; do
    [ -s "${SPE_STATE_DIR}/template-spe${n}.json" ] || { err "no generated template for SPE-${n}: run --policy"; exit 1; }
    workdir
    params_file "$n" "$WORK/params.json" 1
    az deployment group create -g "$RG" -n "spe-${n}-workspace" \
      -f "${SPE_STATE_DIR}/template-spe${n}.json" -p "@$WORK/params.json" -o none
    rm -rf "$WORK"; WORK=""
    ok "$(group_of "$n"): bolt+s://$(fqdn_of "$n"):7687, gateway https://$(fqdn_of "$n"):8443/federated/run"
  done
  echo "  Off hours (ADR-053): run scripts/azure/18-offhours-jobs.sh once more, so id-mvhd-offhours"
  echo "  may stop and start the groups (custom role mvhd-aci-power, nothing else)."
}

# ── --wire-proxy / --unwire-proxy ───────────────────────────────────────────
proxy_env_names_json() { printf '%s\n' "${PROXY_ENV_NAMES[@]}" | jq -R . | jq -s -c .; }

wire_proxy() {
  local identity kv n ca="${SPE_CA_DIR}/ca.crt" names
  log "Phase 21 --wire-proxy: ${NEO4J_PROXY_APP} federates over the workspaces"
  [ -s "$ca" ] || { err "no CA certificate at ${ca}: run --policy first (or restore ${SPE_CA_DIR})"; exit 1; }
  need "${TRUSTEE_FQDN:-}" "TRUSTEE_FQDN (run --trustee)"
  # What this replaces, once: the proxy's settings before the first wiring.
  if [ ! -s "$PROXY_BEFORE" ]; then
    names="$(proxy_env_names_json)"
    az containerapp show -n "$NEO4J_PROXY_APP" -g "$RG" -o json |
      jq --argjson names "$names" '{env: [.properties.template.containers[0].env[]? | select(.name as $n | $names | index($n))],
        identities: (.identity.userAssignedIdentities // {} | keys)}' >"${PROXY_BEFORE}.tmp"
    az containerapp secret list -n "$NEO4J_PROXY_APP" -g "$RG" --query "[].name" -o json |
      jq -s '.[0]' >"${PROXY_BEFORE}.secrets"
    jq --slurpfile s "${PROXY_BEFORE}.secrets" '. + {secrets: $s[0]}' "${PROXY_BEFORE}.tmp" >"$PROXY_BEFORE"
    rm -f "${PROXY_BEFORE}.tmp" "${PROXY_BEFORE}.secrets"
    chmod 600 "$PROXY_BEFORE"
    ok "recorded the proxy's settings before wiring in ${PROXY_BEFORE} (names and plain values, no secret)"
  fi
  identity="$(az containerapp show -n "$NEO4J_PROXY_APP" -g "$RG" --query "keys(identity.userAssignedIdentities)[0]" -o tsv 2>/dev/null || true)"
  [ -n "$identity" ] || identity="$(az identity show -n id-mvhd-claude-federation -g "$RG" --query id -o tsv)"
  need "$identity" "an identity for ${NEO4J_PROXY_APP}"
  az containerapp identity assign -n "$NEO4J_PROXY_APP" -g "$RG" --user-assigned "$identity" -o none
  kv="$(kv_uri)"
  # The CA certificate is public, but multi-line: a secret is how ACA carries it.
  az containerapp secret set -n "$NEO4J_PROXY_APP" -g "$RG" --secrets \
    "spe-1-neo4j-password=keyvaultref:${kv}/secrets/${KV_SPE1_NEO4J_PASSWORD},identityref:${identity}" \
    "spe-2-neo4j-password=keyvaultref:${kv}/secrets/${KV_SPE2_NEO4J_PASSWORD},identityref:${identity}" \
    "spe-ca-cert=$(cat "$ca")" -o none
  az containerapp update -n "$NEO4J_PROXY_APP" -g "$RG" --set-env-vars \
    "NEO4J_SPE1_URI=bolt+s://$(fqdn_of 1):7687" "NEO4J_SPE1_USER=neo4j" "NEO4J_SPE1_PASSWORD=secretref:spe-1-neo4j-password" \
    "NEO4J_SPE2_URI=bolt+s://$(fqdn_of 2):7687" "NEO4J_SPE2_USER=neo4j" "NEO4J_SPE2_PASSWORD=secretref:spe-2-neo4j-password" \
    "NEO4J_SPE_CA_CERT=secretref:spe-ca-cert" \
    "SPE_ENVIRONMENT=azure" "TRUSTEE_URL=https://${TRUSTEE_FQDN}" "TRUSTEE_PROBE_URL=http://${TRUSTEE_APP}" \
    "TRUSTEE_VERIFIER=snp" \
    "SPE1_RUNS_ON=ACI confidential container group mvhd-spe-1 (${LOCATION})" \
    "SPE2_RUNS_ON=ACI confidential container group mvhd-spe-2 (${LOCATION})" -o none
  RESOURCE_GROUP="$RG" "${SCRIPT_DIR}/retire-stale-revisions.sh" --when-healthy "$NEO4J_PROXY_APP" ||
    warn "the previous ${NEO4J_PROXY_APP} revision is still active"
  ok "${NEO4J_PROXY_APP}: SPE-1 and SPE-2 are the ACI workspaces, CA pinned (undo: $0 --unwire-proxy)"
  for n in 1 2; do
    echo "  SPE-${n}: bolt+s://$(fqdn_of "$n"):7687"
  done
}

unwire_proxy() {
  local -a restore=() remove_secrets=()
  local s
  log "Phase 21 --unwire-proxy: ${NEO4J_PROXY_APP} back to SPE-1 = the hub graph"
  az containerapp update -n "$NEO4J_PROXY_APP" -g "$RG" --remove-env-vars "${PROXY_ENV_NAMES[@]}" -o none
  if [ -s "$PROXY_BEFORE" ]; then
    # What the proxy had before the first wiring, as it had it.
    # A while-read loop, not mapfile: macOS ships bash 3.2.
    while IFS= read -r s; do
      restore+=("$s")
    done < <(jq -r '.env[] | if .secretRef then "\(.name)=secretref:\(.secretRef)" else "\(.name)=\(.value // "")" end' "$PROXY_BEFORE")
    if [ "${#restore[@]}" -gt 0 ]; then
      az containerapp update -n "$NEO4J_PROXY_APP" -g "$RG" --set-env-vars "${restore[@]}" -o none
      ok "restored ${#restore[@]} setting(s) the proxy had before"
    fi
  else
    warn "no ${PROXY_BEFORE}: the SPE settings are removed, nothing earlier to restore"
  fi
  for s in "${PROXY_SECRET_NAMES[@]}"; do
    if [ -s "$PROXY_BEFORE" ] && jq -e --arg s "$s" '.secrets | index($s)' "$PROXY_BEFORE" >/dev/null; then continue; fi
    if az containerapp secret show -n "$NEO4J_PROXY_APP" -g "$RG" --secret-name "$s" -o none 2>/dev/null; then remove_secrets+=("$s"); fi
  done
  if [ "${#remove_secrets[@]}" -gt 0 ]; then
    az containerapp secret remove -n "$NEO4J_PROXY_APP" -g "$RG" --secret-names "${remove_secrets[@]}" -o none
  fi
  RESOURCE_GROUP="$RG" "${SCRIPT_DIR}/retire-stale-revisions.sh" --when-healthy "$NEO4J_PROXY_APP" ||
    warn "the previous ${NEO4J_PROXY_APP} revision is still active"
  rm -f "$PROXY_BEFORE"
  ok "${NEO4J_PROXY_APP}: no SPE workspace configured; SPE-1 is the hub graph again"
}

# ── --check ─────────────────────────────────────────────────────────────────
check() {
  local n g tls
  log "Phase 21 --check"
  echo "  state: ${STATE}"
  grep -E '^(TRUSTEE_FQDN|SPE[12]_POLICY_HASH|SPE[12]_LOADER_IMAGE|KBS_CLIENT_ACI_DIGEST|SPE_BOLT_CLIENT_AUTH)=' "$STATE" | sed 's/^/    /' || true
  echo "  Bolt client_auth for the next --policy: ${SPE_BOLT_CLIENT_AUTH:-OPTIONAL} (ADR-106)"
  echo "  ${NEO4J_PROXY_APP} ingress external: $(az containerapp show -n "$NEO4J_PROXY_APP" -g "$RG" \
    --query properties.configuration.ingress.external -o tsv 2>/dev/null || echo unknown) (expected false: 04-edc-services.sh creates it internal)"
  if az containerapp show -n "$TRUSTEE_APP" -g "$RG" -o none 2>/dev/null; then
    echo "  ${TRUSTEE_APP}: $(az containerapp show -n "$TRUSTEE_APP" -g "$RG" --query properties.runningStatus -o tsv)," \
      "answers HTTP $(curl -s -o /dev/null -w '%{http_code}' "https://${TRUSTEE_FQDN:-none}/kbs/v0/auth" || echo 000)," \
      "resource policy bound to: $(trustee_bound_hashes | jq -r 'keys | join(", ") | if . == "" then "nothing (deny-all)" else . end')"
    echo "  ${TRUSTEE_APP} attestation policy (default_cpu): $(trustee_attestation_policy)"
  else
    echo "  MISSING  ${TRUSTEE_APP}"
  fi
  for n in 1 2; do
    # ADR-105: the key in Trustee, the certificate here, no key on this laptop.
    tls="${SPE_STATE_DIR}/tls-${n}"
    echo "  SPE-${n} Bolt TLS: key in Trustee: $(trustee_holds_tls_key "$n" && echo yes || echo 'NO (run --tls-keys)')," \
      "certificate: $( [ -s "${tls}/public.crt" ] && openssl x509 -in "${tls}/public.crt" -noout -enddate 2>/dev/null || echo 'none')"
    if [ -e "${tls}/private.key" ]; then
      echo "    the old laptop-made ${tls}/private.key is still there; once --workspaces has deployed, delete it"
    fi
  done
  for n in 1 2; do
    g="$(group_of "$n")"
    if ! az container show -n "$g" -g "$RG" -o none 2>/dev/null; then echo "  MISSING  ${g}"; continue; fi
    az container show -n "$g" -g "$RG" --query "{group:name, state:instanceView.state, sku:sku, fqdn:ipAddress.fqdn}" -o json
    # The loader prints the attestation verdict and the claims to pin; no secret.
    echo "  ${g} spe-unlock:"
    az container logs -n "$g" -g "$RG" --container-name spe-unlock 2>/dev/null | grep -E 'attested|refused|pinnable|platform|HOST_DATA|prebuilt store' | sed 's/^/    /' || true
    echo "  ${g} spe-ingest:"
    az container logs -n "$g" -g "$RG" --container-name spe-ingest 2>/dev/null | tail -3 | sed 's/^/    /' || true
  done
  echo "  First run: Trustee refuses every key until the reference values are pinned (no unlock on"
  echo "  first use). Copy the pinnable claims into a file shaped like"
  echo "  trustee/reference-values-aci.example.json (the TCB as snp_<component>_min), check"
  echo "  snp_launch_measurement against Microsoft's endorsement, then:"
  echo "  $0 --trustee --reference-values <file>, then $0 --workspaces"
  echo "  (or az container stop, then az container start, for each group). Not az container restart:"
  echo "  it does not re-run the init container spe-unlock, so nothing attests again (docs/gotchas.md)."
  echo "  One forced refusal (ADR-105 decision 3): $0 --force-refusal 2, wait for the proxy's next sync"
  echo "  (spe.unattested for SPE-2, certificate_not_trusted, on the audit chain spe), then"
  echo "  $0 --end-refusal 2 (spe.attested once it answers with its certificate again)."
}

# ── --force-refusal / --end-refusal ─────────────────────────────────────────
# Rollout step 6 of ADR-105: Trustee refuses one workspace on purpose. Its
# permit is bound to a hash no workload has (64 zeros), the group restarts,
# spe-unlock gets no key, writes a throwaway one and no data, and the proxy,
# which trusts only the SPE CA, records spe.unattested. --end-refusal binds
# the hashes --policy recorded (state.env, not Trustee's share, which then
# holds the forced one) and restarts the group again.
force_refusal() {  # force_refusal <n> <on|off>
  local n="$1" mode="$2" hashes
  [ "$n" = 1 ] || [ "$n" = 2 ] || { err "--force-refusal / --end-refusal take 1 or 2"; exit 2; }
  need "${SPE_POLICY_HASHES:-}" "SPE_POLICY_HASHES (run --policy)"
  [ "$(jq 'length' <<<"$SPE_POLICY_HASHES")" -gt 0 ] || { err "no policy hash recorded: run --policy"; exit 1; }
  [ -n "${SPE_LOADER_IMAGE:-}" ] || build_images
  if [ "$mode" = on ]; then
    log "Phase 21 --force-refusal ${n}: Trustee refuses SPE-${n} until --end-refusal ${n}"
    hashes="$(jq -c --arg k "spe-${n}" --arg v "sha256:$(printf '%064d' 0)" '. + {($k): $v}' <<<"$SPE_POLICY_HASHES")"
  else
    log "Phase 21 --end-refusal ${n}: the permits' hashes bound again"
    hashes="$SPE_POLICY_HASHES"
  fi
  run_admin spe-loader trustee-configure --resource-policy-template /app/trustee/policies/resource-azure.rego.tmpl \
    --policy-hashes "$hashes"
  # Not az container restart: it does not re-run spe-unlock (docs/gotchas.md).
  az container stop -n "$(group_of "$n")" -g "$RG" -o none
  az container start -n "$(group_of "$n")" -g "$RG" -o none
  if [ "$mode" = on ]; then
    ok "$(group_of "$n") restarted against a hash it cannot have. Expect within a few minutes:"
    echo "  az container logs -n $(group_of "$n") -g ${RG} --container-name spe-unlock: refused, 'Bolt TLS: no key from Trustee'"
    echo "  the proxy's audit chain spe: spe.unattested for SPE-${n}, failure certificate_not_trusted"
    echo "  Then: $0 --end-refusal ${n}"
  else
    ok "$(group_of "$n") restarted against its permit's hash; the chain gets spe.attested once it answers"
  fi
}

# ── arguments ───────────────────────────────────────────────────────────────
DO_TRUSTEE=0 DO_EXTRACTS=0 DO_TLS=0 DO_POLICY=0 DO_WORKSPACES=0 DO_WIRE=0 DO_UNWIRE=0 DO_CHECK=0
REKEY=0 REKEY_TLS=0 RV="" REFUSE="" END_REFUSAL="" COORDINATOR_CSR="" CLIENT_AUTH=""
usage() { sed -n '11,101p' "${BASH_SOURCE[0]}"; exit 2; }
[ $# -gt 0 ] || usage
while [ $# -gt 0 ]; do
  case "$1" in
    --trustee) DO_TRUSTEE=1 ;;
    --reference-values) RV="${2:?--reference-values needs a file}"; DO_TRUSTEE=1; shift ;;
    --extracts) DO_EXTRACTS=1 ;;
    --rekey) REKEY=1 ;;
    --tls-keys) DO_TLS=1 ;;
    --rekey-tls) REKEY_TLS=1 ;;
    --coordinator-cert) COORDINATOR_CSR="${2:?--coordinator-cert needs the request file}"; shift ;;
    --bolt-client-auth) CLIENT_AUTH="${2:?--bolt-client-auth needs OPTIONAL or REQUIRE}"; shift ;;
    --policy) DO_POLICY=1 ;;
    --workspaces) DO_WORKSPACES=1 ;;
    --wire-proxy) DO_WIRE=1 ;;
    --unwire-proxy) DO_UNWIRE=1 ;;
    --check) DO_CHECK=1 ;;
    --force-refusal) REFUSE="${2:?--force-refusal needs 1 or 2}"; shift ;;
    --end-refusal) END_REFUSAL="${2:?--end-refusal needs 1 or 2}"; shift ;;
    *) usage ;;
  esac
  shift
done
[ "$DO_WIRE$DO_UNWIRE" != 11 ] || { err "--wire-proxy and --unwire-proxy together make no sense"; exit 2; }
[ "$REKEY_TLS" = 0 ] || [ "$DO_TLS" = 1 ] || { err "--rekey-tls goes with --tls-keys"; exit 2; }
if [ "$DO_TRUSTEE" = 1 ]; then trustee "$RV"; fi
if [ "$DO_EXTRACTS" = 1 ]; then extracts "$REKEY"; fi
if [ "$DO_TLS" = 1 ]; then tls_keys "$REKEY_TLS"; fi
if [ -n "$COORDINATOR_CSR" ]; then coordinator_cert "$COORDINATOR_CSR"; fi
if [ -n "$CLIENT_AUTH" ]; then bolt_client_auth "$CLIENT_AUTH"; fi
if [ "$DO_POLICY" = 1 ]; then policy; fi
if [ "$DO_WORKSPACES" = 1 ]; then workspaces; fi
if [ "$DO_UNWIRE" = 1 ]; then unwire_proxy; fi
if [ "$DO_WIRE" = 1 ]; then wire_proxy; fi
if [ -n "$REFUSE" ]; then force_refusal "$REFUSE" on; fi
if [ -n "$END_REFUSAL" ]; then force_refusal "$END_REFUSAL" off; fi
if [ "$DO_CHECK" = 1 ]; then check; fi
