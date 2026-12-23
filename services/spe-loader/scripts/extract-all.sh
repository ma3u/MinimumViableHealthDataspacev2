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
# One sealed extract per SPE, its key into Trustee (ADR-068, #774)
# =============================================================================
#   extract-all.sh <out-dir> [--store]
#
# The holder's upload of Art. 73(2), run as the access body: for each SPE in
# SPE_NUMBERS (default "1 2") export the patients its permit grants (ADR-121:
# the datasets SPE_PERMIT_ID GRANTS_ACCESS_TO that the SPE's holder holds;
# a permit that gives an SPE nothing stops the run at that SPE, before its key),
# seal it under a new key, put the key into Trustee at
# default/spe-<n>/extract-key and write <out-dir>/spe-<n>.enc (ciphertext
# only). The permit (SPE_PERMIT_ID) records the policy hash. Used by the
# compose overlay's spe-extract service and by the Azure job mvhd-spe-extract.
#
# --store (ADR-110) also writes <out-dir>/spe-<n>.store.enc: the same data as
# a prebuilt Neo4j store, sealed under the same key, so a workspace starts
# on it instead of loading the extract. Only in the store builder image
# (store-builder.Dockerfile), which has the workspaces' Neo4j in it. A store
# left from an earlier run is removed either way: it belongs to a key that
# this run replaces.
# =============================================================================
out="${1:?usage: extract-all.sh <out-dir> [--store]}"
store="${2:-}"
if [ -n "$store" ] && [ "$store" != "--store" ]; then
  echo "usage: extract-all.sh <out-dir> [--store]" >&2
  exit 1
fi
mkdir -p "$out"
for n in ${SPE_NUMBERS:-1 2}; do
  args=(extract --spe "$n" --out "${out}/spe-${n}.enc.tmp" --record-permit)
  if [ -n "$store" ]; then args+=(--store-out "${out}/spe-${n}.store.enc.tmp"); fi
  rm -f "${out}/spe-${n}.store.enc"
  spe-loader "${args[@]}"
  if [ -n "$store" ]; then mv "${out}/spe-${n}.store.enc.tmp" "${out}/spe-${n}.store.enc"; fi
  mv "${out}/spe-${n}.enc.tmp" "${out}/spe-${n}.enc"
done
ls -l "$out"
