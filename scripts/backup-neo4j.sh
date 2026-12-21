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
# Back up, verify and restore the compose stack's Neo4j (ADR-107)
# =============================================================================
#   backup-neo4j.sh dump [dir]           stop Neo4j, dump and verify into dir
#                                        (default backups/neo4j/<UTC timestamp>),
#                                        start Neo4j again
#   backup-neo4j.sh verify <dir>         restore <dir>/neo4j.dump into a throwaway
#                                        container and check every audit chain;
#                                        the running store is not touched
#   backup-neo4j.sh restore <dir> --yes  stop Neo4j, dump the current store to
#                                        <dir>/../pre-restore-<timestamp>, load
#                                        <dir>/neo4j.dump, start Neo4j again
#
# NEO4J_CONTAINER (default health-dataspace-neo4j) names the container; its
# image and its /data volume are read from it, so this works from a worktree
# whatever the compose project is called. The steps themselves are
# scripts/dump-neo4j.sh, the same file the Azure job runs.
#
# Exit codes: 0 done (verify: chain intact), 1 failed or chain not intact, 64 usage.
# =============================================================================
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
CONTAINER="${NEO4J_CONTAINER:-health-dataspace-neo4j}"
STEPS="${SCRIPT_DIR}/dump-neo4j.sh"

log() { echo "[backup-neo4j] $*" >&2; }
die() { log "$*"; exit 1; }
usage() { sed -n '13,22p' "$0" >&2; exit 64; }

image_of() { docker inspect -f '{{.Config.Image}}' "$CONTAINER"; }
data_volume() {
  docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$CONTAINER"
}
running() { [ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null)" = true ]; }

# steps <host dir> <command> [mount /data]: dump-neo4j.sh in the container's image
steps() {
  local dir="$1" cmd="$2" data="${3:-}" image
  image="$(image_of)"
  local -a mounts=(-v "${dir}:/backup" -v "${STEPS}:/dump-neo4j.sh:ro")
  if [ -n "$data" ]; then mounts+=(-v "${data}:/data"); fi
  docker run --rm --entrypoint /bin/bash "${mounts[@]}" "$image" /dump-neo4j.sh "$cmd" /backup
}

abs_dir() { mkdir -p "$1" && (cd "$1" && pwd); }

was_running=false
stop_neo4j() {
  if running; then
    was_running=true
    log "stopping ${CONTAINER}"
    docker stop "$CONTAINER" >/dev/null
  fi
}
start_again() {
  if [ "$was_running" = true ]; then
    log "starting ${CONTAINER} again"
    docker start "$CONTAINER" >/dev/null || log "could not start ${CONTAINER}: docker start ${CONTAINER}"
  fi
}

chain_intact() { grep -q '"chainIntact": true' "$1/verify.json"; }

docker inspect "$CONTAINER" >/dev/null 2>&1 || die "no container ${CONTAINER} (NEO4J_CONTAINER)"
[ -f "$STEPS" ] || die "missing ${STEPS}"

case "${1:-}" in
  dump)
    dir="$(abs_dir "${2:-${REPO_ROOT}/backups/neo4j/$(date -u +%Y-%m-%dT%H%M%SZ)}")"
    vol="$(data_volume)"
    [ -n "$vol" ] || die "${CONTAINER} has no volume at /data"
    trap start_again EXIT
    stop_neo4j
    steps "$dir" dump "$vol"
    start_again
    trap - EXIT
    was_running=false
    steps "$dir" verify >/dev/null
    log "dump in ${dir}: $(wc -c <"${dir}/neo4j.dump" | tr -d ' ') bytes"
    chain_intact "$dir" || die "verify: $(grep '"reason"' "${dir}/verify.json")"
    log "verified: restored and every audit chain intact"
    ;;
  verify)
    [ -n "${2:-}" ] || usage
    dir="$(abs_dir "$2")"
    [ -s "${dir}/neo4j.dump" ] || die "no ${dir}/neo4j.dump"
    steps "$dir" verify
    chain_intact "$dir" || die "not verified"
    ;;
  restore)
    [ -n "${2:-}" ] || usage
    [ "${3:-}" = --yes ] || die "restore replaces the database neo4j in ${CONTAINER}; run again with --yes"
    dir="$(abs_dir "$2")"
    [ -s "${dir}/neo4j.dump" ] || die "no ${dir}/neo4j.dump"
    vol="$(data_volume)"
    [ -n "$vol" ] || die "${CONTAINER} has no volume at /data"
    pre="$(abs_dir "$(dirname "$dir")/pre-restore-$(date -u +%Y-%m-%dT%H%M%SZ)")"
    trap start_again EXIT
    stop_neo4j
    log "the current store first, to ${pre}"
    steps "$pre" dump "$vol"
    steps "$dir" load "$vol"
    start_again
    trap - EXIT
    log "restored ${dir}/neo4j.dump; the store before it is in ${pre}"
    ;;
  *) usage ;;
esac
