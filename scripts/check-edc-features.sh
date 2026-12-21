#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

set -euo pipefail
#
# Proves each EDC runtime of the compose stack runs on Postgres and the
# HashiCorp Vault, not on EDC's in-memory defaults (#1299). From EDC
# 1.0.0-RC9 the SQL, Vault and NATS task extensions load only when an
# edc.feature.* key selects them (Connector #6277 to #6280), and a runtime
# without the key starts on in-memory stores and the in-memory vault with no
# error. The suites seed and test the same process, so they pass on that
# too. This check fails instead.
#
#   1. config:  each container carries the feature keys it needs;
#   2. log:     from RC9, the runtime logged those features at startup;
#               EDC logs the selection at debug level only (FeatureFilter
#               in Runtime-Metamodel's boot), so at the default level the
#               line is absent and the check is skipped, and says so (RC8
#               logs none either); no runtime logged EDC's in-memory vault
#               warning;
#   3. storage: every participant context in a runtime's own database is
#               served by that runtime (control plane: its DSP version
#               endpoint; IdentityHub and issuers: the DID document), and an
#               unknown one is not, so the probe can tell the two apart.
#               A runtime on in-memory stores has no rows here.
#
#   scripts/check-edc-features.sh            # the three checks
#   scripts/check-edc-features.sh --restart  # restart the EDC containers first,
#                                            # so what is served came back from storage
#
# Exit 0 when every check passes. Run it before the suites in an RC gate
# (runbook edc-1-on-azure, "Moving to the next release candidate"). The
# probes run from a throwaway curl container on the stack network. For a
# stack in another Docker context, export DOCKER_CONTEXT (e.g. orbstack).

NETWORK="${EDC_NETWORK:-health-dataspace-edcv}"
CURL_IMAGE="${CURL_IMAGE:-curlimages/curl:8.17.0}"
PG_CONTAINER="${PG_CONTAINER:-health-dataspace-postgres}"
PG_USER="${PG_USER:-cp}"
FIRST_RC_WITH_FEATURES=9

# container (without the health-dataspace- prefix), database, probe kind,
# features it needs. The probe kind says what the runtime serves per row.
RUNTIMES=(
  "controlplane controlplane_v1 dsp persistence=postgres vault=hashicorp statemachine=task events=nats"
  "identityhub identityhub_v1 did persistence=postgres vault=hashicorp events=nats"
  "issuerservice issuerservice_v1 did persistence=postgres vault=hashicorp events=nats"
  "simpl-ga-issuer simplga_v1 did persistence=postgres vault=hashicorp events=nats"
  "wellbeing-ga-issuer wellbeingga_v1 did persistence=postgres vault=hashicorp events=nats"
  "rogue-issuer rogueissuer_v1 did persistence=postgres vault=hashicorp events=nats"
)
INMEM_VAULT_WARNING="Using the InMemoryVault is not suitable for production"

pass=0
fail=0
skip=0
ok() { printf '  ok    %-58s %s\n' "$1" "$2"; pass=$((pass + 1)); }
bad() { printf '  FAIL  %-58s %s\n' "$1" "$2"; fail=$((fail + 1)); }
skipped() { printf '  skip  %-58s %s\n' "$1" "$2"; skip=$((skip + 1)); }

running() { [ "$(docker inspect -f '{{.State.Running}}' "health-dataspace-$1" 2>/dev/null)" = true ]; }
psql_rows() { docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d "$1" -At -c "$2"; }

# did:web:host%3Aport:path -> http://host:port/path/did.json
did_url() {
  local rest="${1#did:web:}"
  rest="${rest//%3A/:}"
  local host="${rest%%:*}" path="${rest#*:}"
  host="${host}:${path%%:*}"
  path="${path#*:}"
  printf 'http://%s/%s/did.json' "$host" "${path//://}"
}

# One curl container for a list of URLs: prints "<status> <url>" per line.
statuses() {
  docker run --rm --network "$NETWORK" --entrypoint sh "$CURL_IMAGE" -c \
    'for u in "$@"; do printf "%s %s\n" "$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 "$u")" "$u"; done' \
    sh "$@"
}

rc_of() { # image tag -> RC number, or "final"
  local tag="${1##*:}"
  if [[ "$tag" =~ -RC([0-9]+) ]]; then echo "${BASH_REMATCH[1]}"; else echo final; fi
}

if [ "${1:-}" = "--restart" ]; then
  names=()
  for r in "${RUNTIMES[@]}"; do
    read -r c _ <<<"$r"
    if running "$c"; then names+=("health-dataspace-$c"); fi
  done
  echo "Restarting ${#names[@]} EDC containers"
  docker restart "${names[@]}" >/dev/null
  for n in "${names[@]}"; do
    for _ in $(seq 1 60); do
      [ "$(docker inspect -f '{{.State.Health.Status}}' "$n")" = healthy ] && break
      sleep 3
    done
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$n")" = healthy ] || bad "$n healthy after restart" "not healthy"
  done
fi

for r in "${RUNTIMES[@]}"; do
  read -r c db kind features <<<"$r"
  name="health-dataspace-$c"
  if ! running "$c"; then
    skipped "$c" "not running"
    continue
  fi
  echo "$c"
  image="$(docker inspect -f '{{.Config.Image}}' "$name")"
  env="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$name")"
  logs="$(docker logs "$name" 2>&1 || true)"
  rc="$(rc_of "$image")"

  # EDC logs "Feature 'edc.feature.x': 'value', ..." at debug level only
  feature_log=yes
  grep -qF "Feature 'edc.feature." <<<"$logs" || feature_log=no
  for f in $features; do
    key="edc.feature.${f%%=*}" value="${f#*=}"
    if grep -qxF "${key}=${value}" <<<"$env"; then ok "config $key" "$value"; else bad "config $key" "missing, want $value"; fi
    if [ "$rc" != final ] && [ "$rc" -lt "$FIRST_RC_WITH_FEATURES" ]; then
      continue
    fi
    [ "$feature_log" = yes ] || continue
    if grep -F "$key" <<<"$logs" | grep -qF "$value"; then
      ok "log $key" "$value"
    else
      bad "log $key" "no startup line with $value (${image##*:})"
    fi
  done
  if [ "$rc" != final ] && [ "$rc" -lt "$FIRST_RC_WITH_FEATURES" ]; then
    skipped "log edc.feature.*" "${image##*:} logs no features (from RC${FIRST_RC_WITH_FEATURES})"
  elif [ "$feature_log" = no ]; then
    skipped "log edc.feature.*" "logged at debug level only; the storage check below proves them"
  fi
  if grep -qF "$INMEM_VAULT_WARNING" <<<"$logs"; then
    bad "vault" "the runtime logged the in-memory vault warning"
  else
    ok "vault" "no in-memory vault warning"
  fi

  rows="$(psql_rows "$db" "select participant_context_id || ' ' || identity from participant_context order by 1" 2>/dev/null || true)"
  if [ -z "$rows" ]; then
    bad "storage $db" "no participant context in Postgres"
    continue
  fi
  urls=()
  while read -r id identity; do
    if [ "$kind" = dsp ]; then
      urls+=("http://${c}:8082/api/dsp/${id}/.well-known/dspace-version")
    else
      urls+=("$(did_url "$identity")")
    fi
  done <<<"$rows"
  # an id no runtime has: must not be served
  if [ "$kind" = dsp ]; then
    urls+=("http://${c}:8082/api/dsp/no-such-participant-1299/.well-known/dspace-version")
  else
    first="$(did_url "$(head -1 <<<"$rows" | cut -d' ' -f2)")"
    urls+=("${first%/*/did.json}/no-such-participant-1299/did.json")
  fi
  served=0 missing=()
  last="${urls[${#urls[@]}-1]}"
  while read -r code url; do
    if [ "$url" = "$last" ]; then
      if [ "$code" = 404 ]; then ok "storage unknown participant not served" "404"; else bad "storage unknown participant" "got $code, want 404"; fi
    elif [ "$code" = 200 ]; then
      served=$((served + 1))
    else
      missing+=("$code $url")
    fi
  done < <(statuses "${urls[@]}")
  total=$(($(wc -l <<<"$rows")))
  if [ "${#missing[@]}" -eq 0 ]; then
    ok "storage $db: participants served" "${served} of ${total}"
  else
    bad "storage $db: participants served" "${served} of ${total}; ${missing[*]}"
  fi
done

echo
echo "${pass} passed, ${fail} failed, ${skip} skipped"
[ "$fail" -eq 0 ]
