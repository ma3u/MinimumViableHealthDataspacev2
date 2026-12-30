#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

set -euo pipefail
# ---------------------------------------------------------------------------
# Run the Playwright suite locally the way CI runs it.
#
# Usage:
#   scripts/run-e2e-local.sh                 every spec
#   scripts/run-e2e-local.sh --changed       the specs this branch can break
#                                            against origin/main, chosen as
#                                            e2e.yml chooses them
#                                            (scripts/select-e2e-specs.sh)
#   scripts/run-e2e-local.sh journeys/12-    Playwright filters, as given
#
# What it does, as .github/workflows/e2e.yml and nightly.yml do:
#   1. a throwaway Neo4j (container mvhd-e2e-neo4j-<checkout folder>, Bolt on
#      E2E_NEO4J_PORT) with APOC, seeded with the demo graph by neo4j/seed.sh;
#      a seed that fails stops the run, as in CI
#   2. npm ci in ui/ and in the two services, where node_modules is missing
#      or older than package-lock.json
#   3. the neo4j-proxy (services/neo4j-proxy) on E2E_PROXY_PORT against it
#   4. a production build of ui/ (`npm run build`) and `next start` on E2E_PORT
#   5. Playwright, chromium, with forged sessions for the Keycloak users
#      (E2E_FORGED_SESSIONS=1), so no Keycloak is needed. One worker and no
#      retry, where CI retries once on four: a test that passes only on its
#      retry fails here.
# Every step gets the job environment of e2e.yml (CI and EUDI_DEMO_WALLET
# included), the runner's time zone (UTC), and none of the ui/.env* files
# Next.js would load: a runner has none.
# All of it is removed again on exit; the logs stay in the directory the run
# names. The shared compose stack and the run of another checkout are not
# touched. One run per checkout at a time: they would share ui/.next.
#
# Left as they are: this machine's node (CI runs Node 22; the run says so when
# it differs), variables exported in this shell, and e2e.yml's SHACL check of
# the seeded catalogue.
#
# Environment:
#   E2E_PORT=3100         the UI's port
#   E2E_NEO4J_PORT=17687  the throwaway Neo4j's Bolt port
#   E2E_PROXY_PORT=19090  the neo4j-proxy's port
#   E2E_SKIP_BUILD=1      reuse the existing ui/.next build
#   E2E_KEEP=1            leave Neo4j and the UI running afterwards
# ---------------------------------------------------------------------------

ROOT="$(git rev-parse --show-toplevel)"
PORT="${E2E_PORT:-3100}"
BOLT="${E2E_NEO4J_PORT:-17687}"
PROXY_PORT="${E2E_PROXY_PORT:-19090}"
# One Neo4j per checkout. Under one name for all, a run removed the Neo4j of a
# run in another worktree when it started, whatever ports the two used.
NEO4J_CONTAINER="mvhd-e2e-neo4j-$(printf '%s' "${ROOT##*/}" | tr -c 'A-Za-z0-9_.-' '-')"
SECRET=ci-test-secret-not-for-production

# npx starts the servers as children, so they are stopped by their port.
stop_port() {
  lsof -ti "tcp:$1" 2> /dev/null | xargs kill 2> /dev/null || true
}

# $1: the variable that sets the port, $2: the port.
require_free_port() {
  if lsof -ti "tcp:$2" > /dev/null 2>&1; then
    echo "[e2e] port $2 is in use; set $1 to a free one" >&2
    exit 2
  fi
}

cleanup() {
  echo "[e2e] logs: $LOGS"
  if [ "${E2E_KEEP:-0}" = "1" ]; then
    echo "[e2e] left running: UI http://localhost:$PORT, proxy http://localhost:$PROXY_PORT, Neo4j bolt://localhost:$BOLT ($NEO4J_CONTAINER)"
    return
  fi
  stop_port "$PORT"
  stop_port "$PROXY_PORT"
  docker rm -f "$NEO4J_CONTAINER" > /dev/null 2>&1 || true
}

# npm ci, which CI runs every time, where node_modules is missing or older
# than package-lock.json. After a pull or a rebase that changed the lockfile,
# the run built with what was installed before.
install_deps() {
  if [ ! -e node_modules/.package-lock.json ] ||
    [ package-lock.json -nt node_modules/.package-lock.json ]; then
    echo "[e2e] npm ci in ${PWD#"$ROOT"/}"
    npm ci --no-audit --no-fund > "$LOGS/npm-ci-${PWD##*/}.log"
  fi
}

filters=()
if [ "${1:-}" = "--changed" ]; then
  git -C "$ROOT" fetch -q origin main
  # As e2e.yml decides: a change to the selection or to the workflow itself
  # is proven on every spec.
  if ! git -C "$ROOT" diff --quiet origin/main...HEAD -- \
    scripts/select-e2e-specs.sh .github/workflows/e2e.yml; then
    selection=all
  else
    selection="$("$ROOT/scripts/select-e2e-specs.sh" origin/main)"
  fi
  echo "[e2e] selected: $selection"
  case "$selection" in
    none) echo "[e2e] nothing a spec exercises changed"; exit 0 ;;
    all) ;;
    *) read -r -a filters <<< "$selection" ;;
  esac
else
  filters=("$@")
fi

require_free_port E2E_PORT "$PORT"
require_free_port E2E_PROXY_PORT "$PROXY_PORT"
# A Neo4j of this checkout that E2E_KEEP=1 left behind holds the Bolt port,
# and it is ours. Checked after the two ports above, which a run of this
# checkout that is still going would hold.
docker rm -f "$NEO4J_CONTAINER" > /dev/null 2>&1 || true
require_free_port E2E_NEO4J_PORT "$BOLT"
# Only from here on is anything ours to stop. Set before the check, the trap
# killed whatever held a busy port, the very process the check had found, and
# a --changed run with nothing to test did the same to ports 3100 and 19090.
tmp="${TMPDIR:-/tmp}"
LOGS="$(mktemp -d "${tmp%/}/mvhd-e2e.XXXXXX")"
trap cleanup EXIT
echo "[e2e] logs: $LOGS"

# The job environment of e2e.yml, for every step as there.
export CI=true E2E_FORGED_SESSIONS=1 EUDI_DEMO_WALLET=true \
  NEXT_PUBLIC_STATIC_EXPORT=false PLAYWRIGHT_BASE_URL="http://localhost:$PORT" \
  NEO4J_URI="bolt://localhost:$BOLT" NEO4J_USER=neo4j NEO4J_PASSWORD=healthdataspace \
  NEO4J_PROXY_URL="http://localhost:$PROXY_PORT" \
  NEXTAUTH_SECRET="$SECRET" NEXTAUTH_URL="http://localhost:$PORT"
# A runner keeps UTC. In another zone a time near midnight in the seed falls
# on another day than the one a spec expects. The browser follows TZ as well.
export TZ=UTC
# Specs that clean up after themselves (17-patient-portal) delete through this.
export E2E_NEO4J_BOLT="bolt://localhost:$BOLT"
# CI has no EDC connector and no Keycloak. Their defaults would reach a
# compose stack running on this machine and pass journeys that fail in CI,
# so they point at a closed port, as in CI.
NOWHERE=http://127.0.0.1:9
export EDC_MANAGEMENT_URL="$NOWHERE" EDC_IDENTITY_URL="$NOWHERE" \
  EDC_ISSUER_URL="$NOWHERE" KEYCLOAK_PUBLIC_URL="$NOWHERE"

ci_node="$(awk -F'"' '/node-version:/ { print $2; exit }' "$ROOT/.github/workflows/e2e.yml")"
node_here="$(node --version)"
node_major="${node_here#v}"
if [ -n "$ci_node" ] && [ "${node_major%%.*}" != "$ci_node" ]; then
  echo "[e2e] node $node_here here, Node $ci_node in CI: on another major a server can behave otherwise"
fi

echo "[e2e] starting Neo4j on bolt://localhost:$BOLT ($NEO4J_CONTAINER)"
docker run -d --name "$NEO4J_CONTAINER" -p "$BOLT:7687" \
  -e NEO4J_AUTH=neo4j/healthdataspace -e 'NEO4J_PLUGINS=["apoc"]' \
  -v "$ROOT/neo4j:/seed:ro" neo4j:5-community > /dev/null

echo "[e2e] seeding the demo graph (neo4j/seed.sh)"
# As e2e.yml's "Wait for the seed". Before, the run went on after a failed
# seed, and the journeys failed on a graph loaded in part.
if ! docker exec -e SEED_ONE_SESSION=1 -e NEO4J_HOST=localhost "$NEO4J_CONTAINER" \
  bash /seed/seed.sh > "$LOGS/seed.log" 2>&1; then
  tail -n 20 "$LOGS/seed.log" >&2
  echo "[e2e] the seed failed, and CI stops there as well" >&2
  exit 1
fi
nodes="$(docker exec "$NEO4J_CONTAINER" cypher-shell -u neo4j -p healthdataspace \
  --format plain "MATCH (n) RETURN count(n)" | tail -1)"
echo "[e2e] graph holds $nodes nodes"

echo "[e2e] starting the neo4j-proxy on http://localhost:$PROXY_PORT"
cd "$ROOT/services/neo4j-proxy"
install_deps
npm run build > "$LOGS/neo4j-proxy-build.log"
PORT="$PROXY_PORT" node dist/index.js > "$LOGS/neo4j-proxy.log" 2>&1 &
for _ in $(seq 1 30); do
  curl -sf "http://localhost:$PROXY_PORT/health" > /dev/null 2>&1 && break
  sleep 1
done

echo "[e2e] building the SPE loader (J1135)"
cd "$ROOT/services/spe-loader"
install_deps
npm run build > "$LOGS/spe-loader-build.log"

cd "$ROOT/ui"
install_deps
# next build and next start load ui/.env.local, .env.production and .env: the
# compose stack's settings on this machine, nothing on a runner. @next/env
# applies none of them once __NEXT_PROCESSED_ENV is set, its own mark that
# they were applied already. The probe stops the run if this Next.js no
# longer works that way.
export __NEXT_PROCESSED_ENV=true
probe="$(mktemp -d)"
printf 'MVHD_E2E_PROBE=loaded\n' > "$probe/.env.local"
loaded="$(node -e 'require("@next/env").loadEnvConfig(process.argv[1], false, { info() {}, error() {} });
process.stdout.write(process.env.MVHD_E2E_PROBE || "")' "$probe")"
rm -rf "$probe"
if [ -n "$loaded" ]; then
  echo "[e2e] this Next.js loads ui/.env* files although __NEXT_PROCESSED_ENV is set; CI has none of them" >&2
  exit 2
fi

if [ "${E2E_SKIP_BUILD:-0}" != "1" ]; then
  # npm run build, as CI: its prebuild writes the site search index
  # (public/pagefind, ADR-082) and copies Swagger UI. `npx next build` skipped
  # both, and spec 54's searches found nothing.
  echo "[e2e] building the UI"
  npm run build > "$LOGS/ui-build.log"
fi

echo "[e2e] starting the UI on http://localhost:$PORT"
npx next start -p "$PORT" > "$LOGS/ui.log" 2>&1 &
for _ in $(seq 1 60); do
  curl -sf "http://localhost:$PORT/api/health" > /dev/null 2>&1 && break
  sleep 1
done

echo "[e2e] running Playwright ${filters[*]:-(every spec)}"
npx playwright test --project=chromium --retries=0 \
  ${filters[@]+"${filters[@]}"}
