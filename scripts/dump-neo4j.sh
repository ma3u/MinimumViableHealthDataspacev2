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
# Dump, verify and load the graph, inside the neo4j image (ADR-107)
# =============================================================================
#   dump-neo4j.sh dump   <dir>   dump the database neo4j from the stopped store
#                                at NEO4J_DATA_DIR (default /data) to <dir>/neo4j.dump
#   dump-neo4j.sh verify <dir>   load <dir>/neo4j.dump into a scratch store, start
#                                Neo4j on 127.0.0.1 only, count, check every audit
#                                chain, write <dir>/verify.json; the real store is
#                                not touched
#   dump-neo4j.sh load   <dir>   load <dir>/neo4j.dump onto the store at
#                                NEO4J_DATA_DIR, replacing the database neo4j
#
# Runs in neo4j:5.x-community, as root, with the image's entrypoint bypassed:
# each command writes a neo4j.conf of its own, so the app's settings (its heap,
# its listen address, its plugins) never apply here. Two callers:
#   - the ACA job mvhd-neo4j-backup and mvhd-neo4j-restore
#     (scripts/azure/24-neo4j-backup.sh), which embeds this file;
#   - scripts/backup-neo4j.sh on the compose stack, which mounts it.
#
# The chain check is the one verifyChain() makes in
# services/neo4j-proxy/src/audit-chain.ts: seq, the link to the record before,
# the head on AuditChain, and, with APOC (the image ships it in labs/), each
# record's hash, SHA-256 over {"chain":..,"prevHash":..,"resource":..,"seq":..},
# whose resource is already stored as its RFC 8785 canonical JSON.
#
# verify exits 0 once verify.json is written, whatever it found: the caller
# keeps a dump whose check failed (ADR-107 decision 3) and fails afterwards.
# Exit codes: 0 done, 1 the step failed, 64 usage.
# =============================================================================
NEO4J_HOME="${NEO4J_HOME:-/var/lib/neo4j}"
DATA_DIR="${NEO4J_DATA_DIR:-/data}"
VERIFY_HEAP="${VERIFY_HEAP:-768m}"
VERIFY_PAGECACHE="${VERIFY_PAGECACHE:-512m}"
VERIFY_START_SECONDS="${VERIFY_START_SECONDS:-240}"
GENESIS="0000000000000000000000000000000000000000000000000000000000000000"
export PATH="${NEO4J_HOME}/bin:${PATH}"

log() { echo "[dump-neo4j] $*" >&2; }

# make_conf <conf dir> <data dir> [setting=value ...]: the image's defaults
# with ours in place of theirs. Neo4j 5 refuses a setting declared twice, so
# each of ours removes the image's line first.
make_conf() {
  local conf="$1" data="$2" line keys=""
  shift 2
  set -- "server.directories.data=${data}" "$@"
  for line in "$@"; do keys="${keys}${line%%=*}|"; done
  mkdir -p "$conf"
  awk -v keys="|${keys}" '{ k = $0; sub(/=.*/, "", k); if (index(keys, "|" k "|") == 0) print }' \
    "${NEO4J_HOME}/conf/neo4j.conf" >"${conf}/neo4j.conf"
  {
    echo ""
    echo "# dump-neo4j.sh (ADR-107)"
    for line in "$@"; do echo "$line"; done
  } >>"${conf}/neo4j.conf"
}

cmd_dump() {
  local out="$1" conf
  mkdir -p "$out"
  conf="$(mktemp -d)"
  make_conf "$conf" "$DATA_DIR"
  log "dumping neo4j from ${DATA_DIR} to ${out}"
  # Refuses a store whose lock is held: a running Neo4j, here or elsewhere on
  # the share.
  NEO4J_CONF="$conf" neo4j-admin database dump neo4j \
    --to-path="$out" --overwrite-destination=true
  [ -s "${out}/neo4j.dump" ] || { log "no ${out}/neo4j.dump after the dump"; exit 1; }
  log "dumped: $(wc -c <"${out}/neo4j.dump") bytes"
}

cmd_load() {
  local dir="$1" conf
  [ -s "${dir}/neo4j.dump" ] || { log "no ${dir}/neo4j.dump to load"; exit 1; }
  conf="$(mktemp -d)"
  make_conf "$conf" "$DATA_DIR"
  log "loading ${dir}/neo4j.dump onto ${DATA_DIR} (replaces the database neo4j)"
  NEO4J_CONF="$conf" neo4j-admin database load neo4j \
    --from-path="$dir" --overwrite-destination=true
  # The image's user owns the store on a local volume; on an SMB share the
  # mount decides and chown fails, which does not matter there.
  if id neo4j >/dev/null 2>&1; then
    chown -R neo4j:neo4j "${DATA_DIR}/databases/neo4j" "${DATA_DIR}/transactions/neo4j" 2>/dev/null || true
  fi
  log "loaded"
}

# ── verify ──────────────────────────────────────────────────────────────────
SCRATCH=""
CONF=""
PW=""

stop_scratch() {
  if [ -n "$CONF" ]; then NEO4J_CONF="$CONF" neo4j stop >/dev/null 2>&1 || true; fi
  if [ -n "$SCRATCH" ]; then rm -rf "$SCRATCH"; fi
}

# q <cypher>: the single value the query returns, or empty on an error.
q() {
  cypher-shell -a bolt://127.0.0.1:7687 -u neo4j -p "$PW" --format plain "$1" 2>/dev/null |
    tail -n 1 | tr -d '"' || true
}

int_or_null() { case "$1" in '' | *[!0-9]*) echo null ;; *) echo "$1" ;; esac; }

cmd_verify() {
  local dir="$1" out restored=false nodes="" chains="" events="" heads="" links="" hashes="" \
    hashes_checked=false intact=false version reason=""
  out="${dir}/verify.json"
  version="$(neo4j-admin --version 2>/dev/null | tail -n 1 || echo unknown)"
  SCRATCH="$(mktemp -d)"
  CONF="${SCRATCH}/conf"
  trap stop_scratch EXIT
  mkdir -p "${SCRATCH}/plugins"
  local jar
  for jar in "${NEO4J_HOME}"/labs/apoc-*-core.jar; do
    [ -f "$jar" ] && cp "$jar" "${SCRATCH}/plugins/"
  done
  make_conf "$CONF" "${SCRATCH}/data" \
    "server.directories.plugins=${SCRATCH}/plugins" \
    "server.directories.logs=${SCRATCH}/logs" \
    "server.directories.run=${SCRATCH}/run" \
    "server.directories.import=${SCRATCH}/import" \
    "server.default_listen_address=127.0.0.1" \
    "server.bolt.listen_address=127.0.0.1:7687" \
    "server.http.enabled=false" \
    "server.https.enabled=false" \
    "server.memory.heap.initial_size=${VERIFY_HEAP}" \
    "server.memory.heap.max_size=${VERIFY_HEAP}" \
    "server.memory.pagecache.size=${VERIFY_PAGECACHE}" \
    "dbms.security.procedures.unrestricted=apoc.*"
  PW="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"

  if ! NEO4J_CONF="$CONF" neo4j-admin database load neo4j --from-path="$dir" --overwrite-destination=true >&2; then
    reason="neo4j-admin database load failed"
  elif ! NEO4J_CONF="$CONF" neo4j-admin dbms set-initial-password "$PW" >/dev/null 2>&1; then
    reason="could not set the scratch store's password"
  elif ! NEO4J_CONF="$CONF" neo4j start >&2; then
    reason="the scratch Neo4j did not start"
  else
    local waited=0
    until [ "$(q 'RETURN 1')" = 1 ]; do
      if [ "$waited" -ge "$VERIFY_START_SECONDS" ]; then
        reason="the scratch Neo4j did not answer within ${VERIFY_START_SECONDS} s"
        break
      fi
      sleep 5
      waited=$((waited + 5))
    done
  fi

  if [ -z "$reason" ]; then
    restored=true
    nodes="$(q 'MATCH (n) RETURN count(n)')"
    chains="$(q 'MATCH (c:AuditChain) RETURN count(c)')"
    events="$(q 'MATCH (e:AuditEvent) RETURN count(e)')"
    # A head whose seq is not the number of records, or whose hash is not the
    # newest record's.
    heads="$(q "MATCH (c:AuditChain)
      OPTIONAL MATCH (e:AuditEvent {chain: c.id})
      WITH c, count(e) AS n
      OPTIONAL MATCH (h:AuditEvent {chain: c.id, seq: c.seq})
      WITH c, n, h
      WHERE n <> coalesce(c.seq, 0)
         OR (coalesce(c.seq, 0) > 0 AND (h IS NULL OR h.hash <> c.head))
      RETURN count(c)")"
    # A record whose prevHash is not its predecessor's hash (the first
    # record's predecessor is the genesis hash).
    links="$(q "MATCH (e:AuditEvent)
      OPTIONAL MATCH (p:AuditEvent {chain: e.chain, seq: e.seq - 1})
      WITH e, p
      WHERE (e.seq = 1 AND e.prevHash <> '${GENESIS}')
         OR (e.seq > 1 AND (p IS NULL OR p.hash <> e.prevHash))
         OR e.seq < 1
      RETURN count(e)")"
    hashes="$(q "MATCH (e:AuditEvent)
      WHERE apoc.util.sha256(['{\"chain\":\"', e.chain, '\",\"prevHash\":\"', e.prevHash,
        '\",\"resource\":', e.resource, ',\"seq\":', toString(e.seq), '}']) <> e.hash
      RETURN count(e)")"
    case "$hashes" in '' | *[!0-9]*) hashes="" ;; *) hashes_checked=true ;; esac
    if [ -z "$nodes" ] || [ -z "$events" ] || [ -z "$heads" ] || [ -z "$links" ]; then
      reason="the scratch store did not answer every check"
    elif [ "$heads" != 0 ] || [ "$links" != 0 ] || { [ "$hashes_checked" = true ] && [ "$hashes" != 0 ]; }; then
      reason="audit chain: ${heads} wrong head(s), ${links} broken link(s), ${hashes:-unchecked} wrong hash(es)"
    else
      intact=true
    fi
  fi

  cat >"$out" <<JSON
{
  "restored": ${restored},
  "chainIntact": ${intact},
  "hashesChecked": ${hashes_checked},
  "nodes": $(int_or_null "$nodes"),
  "auditChains": $(int_or_null "$chains"),
  "auditEvents": $(int_or_null "$events"),
  "wrongHeads": $(int_or_null "$heads"),
  "brokenLinks": $(int_or_null "$links"),
  "wrongHashes": $(int_or_null "$hashes"),
  "dumpBytes": $(int_or_null "$(wc -c <"${dir}/neo4j.dump" 2>/dev/null | tr -d ' ')"),
  "neo4j": "${version}",
  "verifiedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "reason": "${reason}"
}
JSON
  if [ "$intact" = true ]; then
    log "verified: restored, ${nodes} nodes, ${events} audit events in ${chains} chain(s), every chain intact$([ "$hashes_checked" = true ] || echo ' (hashes unchecked: no APOC)')"
  else
    log "NOT verified: ${reason}"
  fi
  cat "$out"
}

case "${1:-}:${2:-}" in
  dump:?*) cmd_dump "$2" ;;
  verify:?*) cmd_verify "$2" ;;
  load:?*) cmd_load "$2" ;;
  *) sed -n '13,22p' "$0" >&2; exit 64 ;;
esac
