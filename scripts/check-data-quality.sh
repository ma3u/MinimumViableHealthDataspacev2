#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# What is wrong with the clinical records of a hub, as a Markdown report
# (#1581): missing codes and names, codes in several units, records without a
# patient, codes with contradicting names. Read-only.
#
# It reports and does not judge: findings exit 0. A graph it cannot read, or
# one without records, exits 2, so an empty report never passes for a clean
# one (ADR-031). The report of a hub with real patients is for its operator:
# small counts are not masked.
#
#   ./scripts/check-data-quality.sh                          # local compose stack
#   NEO4J_CONTAINER= NEO4J_HOST=localhost ./scripts/check-data-quality.sh
#                                                            # own cypher-shell
set -euo pipefail

NEO4J_CONTAINER="${NEO4J_CONTAINER-health-dataspace-neo4j}"
NEO4J_USER="${NEO4J_USER:-neo4j}"
NEO4J_PASSWORD="${NEO4J_PASSWORD:-healthdataspace}"
CHECKS="$(cd "$(dirname "$0")/.." && pwd)/neo4j/check-data-quality.cypher"

shell() {
  local args=(-u "$NEO4J_USER" -p "$NEO4J_PASSWORD" --access-mode read --format plain)
  if [ -n "$NEO4J_CONTAINER" ]; then
    docker exec -i "$NEO4J_CONTAINER" cypher-shell "${args[@]}"
  else
    cypher-shell -a "bolt://${NEO4J_HOST:-localhost}:${NEO4J_PORT:-7687}" "${args[@]}"
  fi
}

if ! records=$(echo "MATCH (n:Condition|Observation|MedicationRequest|Procedure) RETURN count(n);" | shell | tail -1); then
  echo "The graph could not be read." >&2
  exit 2
fi
if [ "$records" = "0" ]; then
  echo "The graph holds no clinical records, so there is nothing to check." >&2
  exit 2
fi
if ! lines=$(shell <"$CHECKS"); then
  echo "The checks did not run to the end." >&2
  exit 2
fi

echo "## Data check"
echo
# cypher-shell prints the column name before each statement's rows, and
# quotes every string.
printf '%s\n' "$lines" | sed -e '/^line$/d' -e 's/^"//' -e 's/"$//' -e 's/\\"/"/g'
