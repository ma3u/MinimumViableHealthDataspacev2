#!/usr/bin/env bash
set -euo pipefail
# =============================================================================
# What `az confcom acipolicygen` measures into an SPE workspace's ccePolicy
# (ADR-069 decision 2, ADR-105 Context, ADR-106, #1236, discussion #1319)
# =============================================================================
#   scripts/check-confcom-measurement.sh [<template.json>]
#
# The SHA-256 of the decoded ccePolicy is the SEV-SNP report's HOST_DATA and
# the permit's policy hash: Trustee releases an SPE's keys only to it. What
# goes into the policy is therefore what a copy of the template cannot change
# without being refused. This pins it, one change at a time, on a copy of the
# real template (default scripts/azure/aci/spe-workspace.template.json):
#
#   differs   an image digest, an environment value, the init container's
#             securityContext runAsGroup (ADR-105: Neo4j's group reads the
#             TLS key), the Neo4j bind address 127.0.0.1 (changed or removed),
#             Neo4j's Bolt client_auth OPTIONAL -> REQUIRE (ADR-106: who may
#             connect to Bolt is part of the permit's hash)
#   the same  the contents of the secret volume, the exposed port
#
# The "same" rows are asserted too: when a future confcom starts measuring
# them, this fails and ADR-105's Context table is revisited.
#
# The copy is the template with every image replaced by a small public image
# pinned by digest (MCR, no login), the user-assigned identity and the
# registry credentials removed, the secret values made literal and the
# parameters filled with placeholders. So it needs no private registry, no
# Azure login and no secret. The measured hashes are not any permit's hash.
#
# confcom refuses macOS, so it always runs in the azure-cli container against
# this Docker daemon (socket mounted), with the az CLI image and the confcom
# version scripts/azure/21-aci-confidential-spe.sh pins (AZ_CLI_IMAGE and
# CONFCOM_VERSION override both, to try a new confcom). The images are pulled
# here first, as in its policygen(). Needs Docker and jq; network for the
# extension and the two images.
#
# Prints a table (and appends it to $GITHUB_STEP_SUMMARY in Actions). Exits
# 1 when a row is not what is expected, 2 when the template lacks what a row
# needs (no init container, no runAsGroup, no Neo4j container).
# =============================================================================
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEMPLATE="${1:-${ROOT}/scripts/azure/aci/spe-workspace.template.json}"
PHASE21="${ROOT}/scripts/azure/21-aci-confidential-spe.sh"

# pin <NAME>: the default of NAME="${NAME:-<default>}" in phase 21
pin() {
  local line
  line="$(grep -m1 "^$1=\"\${$1:-" "$PHASE21")" || { echo "no $1 pin in ${PHASE21}" >&2; exit 2; }
  line="${line#*:-}"
  printf '%s' "${line%\}\"}"
}
AZ_CLI_IMAGE="${AZ_CLI_IMAGE:-$(pin AZ_CLI_IMAGE)}"
CONFCOM_VERSION="${CONFCOM_VERSION:-$(pin CONFCOM_VERSION)}"

# One public repository, two linux/amd64 builds by manifest digest, with
# different layers: azurelinux busybox 1.36.1-azl3.0.20261120 and 20261116.
# The image row changes the digest only, as a rebuilt image would.
IMAGE_A="mcr.microsoft.com/azurelinux/busybox@sha256:3e909ef8b7486601ba8c396a5dbcd6354655619219b9bc2edfa4bc9058799c72"
IMAGE_B="mcr.microsoft.com/azurelinux/busybox@sha256:e65e3949a9b4945f62ed36f8eb0a946f24553610a24a8073b36aaa3c09551313"
SECRET_A="$(printf 'secret-a' | base64)"
SECRET_B="$(printf 'secret-b' | base64)"
CG='"Microsoft.ContainerInstance/containerGroups"'

[ -s "$TEMPLATE" ] || { echo "no template: ${TEMPLATE}" >&2; exit 2; }
command -v jq >/dev/null || { echo "jq missing" >&2; exit 2; }
command -v docker >/dev/null || { echo "docker missing" >&2; exit 2; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# on_group <filter> <in> <out> [jq args]: apply a jq filter to the container
# group's .properties
on_group() {
  local filter="$1" in="$2" out="$3"
  shift 3
  jq "$@" ".resources |= map(if .type == ${CG} then .properties |= (${filter}) else . end)" "$in" >"$out"
}
group() {  # group <filter> [jq args]: read from the base copy's .properties
  local filter="$1"
  shift
  jq -r "$@" ".resources[] | select(.type == ${CG}) | .properties | ${filter}" "${WORK}/base.json"
}

# ── the base copy ───────────────────────────────────────────────────────────
jq -e ".resources | map(select(.type == ${CG})) | length == 1" "$TEMPLATE" >/dev/null ||
  { echo "the template has not exactly one container group" >&2; exit 2; }
jq --arg a "$IMAGE_A" --arg s "$SECRET_A" "
  del(.outputs)
  | .resources |= map(if .type == ${CG} then
      del(.identity)
      | .properties |= (
          del(.imageRegistryCredentials)
          | .confidentialComputeProperties.ccePolicy = \"\"
          | .initContainers = ((.initContainers // []) | map(.properties.image = \$a))
          | .containers |= map(.properties.image = \$a)
          | .volumes = ((.volumes // []) | map(if .secret then .secret |= with_entries(.value = \$s) else . end)))
    else . end)" "$TEMPLATE" >"${WORK}/copy.json"

# Every parameter without a default gets a placeholder (its first allowed
# value where it has a list). None of them reaches an image or a secret.
jq '{
  "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#",
  contentVersion: "1.0.0.0",
  parameters: (.parameters // {} | with_entries(select(.value | has("defaultValue") | not)
    | .value = {value: (if .value.allowedValues then .value.allowedValues[0]
                        elif .value.type == "int" then 1
                        elif .value.type == "bool" then false
                        else "placeholder-" + .key end)}))
}' "$TEMPLATE" >"${WORK}/params.json"

# The Neo4j container: the one with NEO4J_ settings. Its bind address is the
# first *listen__address variable (ADR-100 step 3); when the template has none
# yet, the base gets NEO4J_server_default__listen__address=127.0.0.1, so the
# rows measure the pin either way.
neo4j_idx="$(jq -r ".resources[] | select(.type == ${CG}) | .properties.containers
  | to_entries | map(select([.value.properties.environmentVariables[]?.name | startswith(\"NEO4J_\")] | any))
  | first | .key // empty" "${WORK}/copy.json")"
[ -n "$neo4j_idx" ] || { echo "no Neo4j container (none has a NEO4J_ variable)" >&2; exit 2; }
on_group "
  .containers[${neo4j_idx}].properties.environmentVariables |= (
    if any(.[]; .name | endswith(\"listen__address\")) then
      map(if .name | endswith(\"listen__address\") then
            (if (.value // \"\") | test(\"127\\\\.0\\\\.0\\\\.1\") then . else .value = \"127.0.0.1\" end)
          else . end)
    else . + [{name: \"NEO4J_server_default__listen__address\", value: \"127.0.0.1\"}] end)" \
  "${WORK}/copy.json" "${WORK}/base.json"

# Bolt client_auth (ADR-106): a template parameter, OPTIONAL until the
# rollout switches it. The base gets the literal OPTIONAL, so the row compares
# exactly OPTIONAL with REQUIRE whether or not confcom resolves defaults.
client_auth="NEO4J_dbms_ssl_policy_bolt_client__auth"
jq -e ".resources[] | select(.type == ${CG}) | .properties.containers[${neo4j_idx}].properties.environmentVariables
  | any(.[]; .name == \"${client_auth}\")" "${WORK}/base.json" >/dev/null ||
  { echo "the Neo4j container has no ${client_auth} (ADR-106 depends on it)" >&2; exit 2; }
on_group ".containers[${neo4j_idx}].properties.environmentVariables |= map(if .name == \"${client_auth}\" then .value = \"OPTIONAL\" else . end)" \
  "${WORK}/base.json" "${WORK}/base-auth.json"
mv "${WORK}/base-auth.json" "${WORK}/base.json"

# What the rows need from the template
[ "$(group '.initContainers | length')" -ge 1 ] || { echo "no init container" >&2; exit 2; }
run_as_group="$(group '.initContainers[0].properties.securityContext.runAsGroup // empty')"
[[ "$run_as_group" =~ ^[0-9]+$ ]] ||
  { echo "the init container has no numeric securityContext.runAsGroup (ADR-105 depends on it)" >&2; exit 2; }
init_name="$(group '.initContainers[0].name')"
neo4j_name="$(group ".containers[${neo4j_idx}].name")"
listen="$(group ".containers[${neo4j_idx}].properties.environmentVariables[] | select(.name | endswith(\"listen__address\")) | .name" | head -1)"
listen_value="$(group ".containers[${neo4j_idx}].properties.environmentVariables[] | select(.name == \"${listen}\") | .value")"
# The environment row: the first literal value outside the bind address.
read -r env_cidx env_vidx env_name < <(group "
  [.containers | to_entries[] | .key as \$c | .value.properties.environmentVariables // [] | to_entries[]
   | select((.value.value | type) == \"string\" and (.value.value | startswith(\"[\") | not)
            and (.value.name | endswith(\"listen__address\") | not))
   | \"\(\$c) \(.key) \(.value.name)\"] | first // empty") || true
[ -n "${env_name:-}" ] || { echo "no container has a literal environment value" >&2; exit 2; }
env_container="$(group ".containers[${env_cidx}].name")"
ports="$(group '[.ipAddress.ports[]?.port, .containers[].properties.ports[]?.port] | unique | map(tostring) | join(",")')"
[ -n "$ports" ] || { echo "no exposed port" >&2; exit 2; }

# ── the variants, one change each ───────────────────────────────────────────
# case|expected|change
CASES=(
  "base-again|same|the base copy, measured a second time (determinism)"
  "image|differs|${init_name} image: another digest"
  "env|differs|${env_container} ${env_name}: another value"
  "run-as-group|differs|${init_name} securityContext runAsGroup ${run_as_group} -> $((run_as_group + 1))"
  "bind-address|differs|${neo4j_name} ${listen}: ${listen_value} -> 0.0.0.0"
  "bind-removed|differs|${neo4j_name} ${listen}: removed"
  "client-auth|differs|${neo4j_name} ${client_auth}: OPTIONAL -> REQUIRE"
  "secret|same|secret volume: other contents"
  "port|same|exposed port ${ports}: each +1"
)
cp "${WORK}/base.json" "${WORK}/base-again.json"
# shellcheck disable=SC2016 # $b is jq's, not the shell's
on_group '.initContainers[0].properties.image = $b' "${WORK}/base.json" "${WORK}/image.json" --arg b "$IMAGE_B"
on_group ".containers[${env_cidx}].properties.environmentVariables[${env_vidx}].value += \"-changed\"" \
  "${WORK}/base.json" "${WORK}/env.json"
on_group '.initContainers[0].properties.securityContext.runAsGroup += 1' "${WORK}/base.json" "${WORK}/run-as-group.json"
on_group ".containers[${neo4j_idx}].properties.environmentVariables |= map(if .name == \"${listen}\" then .value |= sub(\"127\\\\.0\\\\.0\\\\.1\"; \"0.0.0.0\") else . end)" \
  "${WORK}/base.json" "${WORK}/bind-address.json"
on_group ".containers[${neo4j_idx}].properties.environmentVariables |= map(select(.name != \"${listen}\"))" \
  "${WORK}/base.json" "${WORK}/bind-removed.json"
on_group ".containers[${neo4j_idx}].properties.environmentVariables |= map(if .name == \"${client_auth}\" then .value = \"REQUIRE\" else . end)" \
  "${WORK}/base.json" "${WORK}/client-auth.json"
# shellcheck disable=SC2016 # $s is jq's
on_group '.volumes |= map(if .secret then .secret |= with_entries(.value = $s) else . end)' \
  "${WORK}/base.json" "${WORK}/secret.json" --arg s "$SECRET_B"
on_group '(.ipAddress.ports[]?.port, .containers[].properties.ports[]?.port) |= . + 1' \
  "${WORK}/base.json" "${WORK}/port.json"

# A variant that changed nothing would pass a "same" row trivially.
for c in "${CASES[@]}"; do
  name="${c%%|*}"
  [ "$name" = base-again ] && continue
  [ "$(jq -cS . "${WORK}/${name}.json")" != "$(jq -cS . "${WORK}/base.json")" ] ||
    { echo "the ${name} variant changed nothing in the template" >&2; exit 2; }
done

# ── measure ─────────────────────────────────────────────────────────────────
echo "confcom ${CONFCOM_VERSION} in ${AZ_CLI_IMAGE}; template ${TEMPLATE#"${ROOT}/"}"
for img in "$IMAGE_A" "$IMAGE_B"; do
  docker pull --platform linux/amd64 -q "$img" >/dev/null
done
files=("${WORK}/base.json")
for c in "${CASES[@]}"; do files+=("${WORK}/${c%%|*}.json"); done
# The same flags as policygen() in phase 21: the policy is written into each
# template's ccePolicy.
docker run --rm --platform linux/amd64 \
  -v /var/run/docker.sock:/var/run/docker.sock -v "${WORK}:${WORK}" -w "$WORK" \
  "$AZ_CLI_IMAGE" sh -c '
    set -e
    v="$1"; p="$2"; shift 2
    az extension add --name confcom --version "$v" -y >/dev/null 2>&1
    for t in "$@"; do
      az confcom acipolicygen -a "$t" -p "$p" -y --only-show-errors >/dev/null 2>"$t.log" ||
        { cat "$t.log" >&2; echo "acipolicygen failed on $(basename "$t")" >&2; exit 1; }
    done' sh "$CONFCOM_VERSION" "${WORK}/params.json" "${files[@]}"

sha256() { if command -v sha256sum >/dev/null; then sha256sum; else shasum -a 256; fi; }
hash_of() {
  local policy
  policy="$(jq -r ".resources[] | select(.type == ${CG}) | .properties.confidentialComputeProperties.ccePolicy" "$1")"
  [ -n "$policy" ] || { echo "acipolicygen left ccePolicy empty in $(basename "$1")" >&2; exit 1; }
  printf '%s' "$policy" | base64 -d | sha256 | cut -c1-64
}

base_hash="$(hash_of "${WORK}/base.json")"
failed=0
rows=()
for c in "${CASES[@]}"; do
  name="${c%%|*}"
  rest="${c#*|}"
  expected="${rest%%|*}"
  change="${rest#*|}"
  h="$(hash_of "${WORK}/${name}.json")"
  if [ "$h" = "$base_hash" ]; then got=same; else got=differs; fi
  if [ "$got" = "$expected" ]; then verdict=ok; else verdict=FAIL; failed=1; fi
  rows+=("${change}|${h}|${expected}|${got}|${verdict}")
done

printf '\nHOST_DATA of the base copy: %s\n\n' "$base_hash"
printf '%-68s  %-64s  %-8s  %-8s  %s\n' "Change to the template" "SHA-256 of the ccePolicy" "expected" "measured" ""
for r in "${rows[@]}"; do
  IFS='|' read -r change h expected got verdict <<<"$r"
  printf '%-68s  %-64s  %-8s  %-8s  %s\n' "$change" "$h" "$expected" "$got" "$verdict"
done

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### What confcom ${CONFCOM_VERSION} measures into the ccePolicy (HOST_DATA)"
    echo
    echo "Base copy: \`${base_hash}\`"
    echo
    echo "| Change to the template | SHA-256 of the ccePolicy | expected | measured | |"
    echo "| --- | --- | --- | --- | --- |"
    for r in "${rows[@]}"; do
      IFS='|' read -r change h expected got verdict <<<"$r"
      echo "| ${change} | \`${h}\` | ${expected} | ${got} | ${verdict} |"
    done
  } >>"$GITHUB_STEP_SUMMARY"
fi

if [ "$failed" -ne 0 ]; then
  echo
  echo "FAIL: confcom ${CONFCOM_VERSION} measures differently from ADR-105's Context table." >&2
  echo "      Revisit what HOST_DATA covers (ADR-069 decision 2, ADR-105) before deploying." >&2
  exit 1
fi
echo
echo "confcom ${CONFCOM_VERSION}: HOST_DATA covers images, environment, runAsGroup, the bind address and Bolt client_auth; not secret contents or ports"
