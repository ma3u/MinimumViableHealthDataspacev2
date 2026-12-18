#!/bin/bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# Software bills of materials for every deployable part of the repository,
# in CycloneDX JSON, written to docs/sbom/ so they are reviewed with the code
# that changes them (BSI TR-03161 O.TrdP; BSI C5:2020 PSS-02, third-party
# library vulnerabilities, https://www.bsi.bund.de/SharedDocs/Downloads/EN/BSI/CloudComputing/ComplianceControlsCatalogue/2020/C5_2020.pdf#page=114).
#
#   scripts/security/generate-sbom.sh            # write them
#   scripts/security/generate-sbom.sh --check    # fail if a committed one is stale
#
# Needs syft (brew install syft). The npm projects are read from their
# lockfiles, so no node_modules is required. The iPhone app has no third-party
# package at all; its bill lists the Apple frameworks it links, derived from
# the import statements by generate-ios-sbom.py, so that claim is checkable
# without reading the build files.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$ROOT/docs/sbom"
CHECK=0
[ "${1:-}" = "--check" ] && CHECK=1

command -v syft >/dev/null || { echo "syft not found: brew install syft" >&2; exit 2; }
mkdir -p "$OUT"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# name:path, one per deployable
PARTS=(
  "ui:ui"
  "neo4j-proxy:services/neo4j-proxy"
  "epa-ingest:services/epa-ingest"
  "claude-federation:services/claude-federation"
)

stale=0
emit() {
  local name="$1" file="$2"
  # syft stamps a serial number and a timestamp; strip both so the file only
  # changes when the components do.
  python3 - "$file" <<'PY'
import json, sys
p = sys.argv[1]
d = json.load(open(p))
d.pop("serialNumber", None)
d.get("metadata", {}).pop("timestamp", None)
d["components"] = sorted(d.get("components", []), key=lambda c: (c.get("name", ""), c.get("version", "")))
json.dump(d, open(p, "w"), indent=2, sort_keys=True)
open(p, "a").write("\n")
PY
  if [ "$CHECK" = 1 ]; then
    if ! cmp -s "$file" "$OUT/$name.cdx.json"; then
      echo "stale: docs/sbom/$name.cdx.json (run scripts/security/generate-sbom.sh)" >&2
      stale=1
    fi
  else
    cp "$file" "$OUT/$name.cdx.json"
  fi
  local n
  n=$(python3 -c "import json,sys;print(len(json.load(open(sys.argv[1])).get('components',[])))" "$file")
  printf '%-18s %4s components\n' "$name" "$n"
}

for part in "${PARTS[@]}"; do
  name="${part%%:*}"; path="${part#*:}"
  [ -d "$ROOT/$path" ] || continue
  # Only the lockfile: an installed node_modules (or a build output) would add
  # every package's own CI workflow files and make the bill depend on the
  # machine it ran on.
  syft "dir:$ROOT/$path" -o "cyclonedx-json=$TMP/$name.cdx.json" -q \
    --exclude '**/node_modules/**' --exclude '**/.next/**' --exclude '**/dist/**' --exclude '**/coverage/**' --exclude '**/test-results/**' --exclude '**/playwright-report/**'
  emit "$name" "$TMP/$name.cdx.json"
done

python3 "$ROOT/scripts/security/generate-ios-sbom.py" "$ROOT/clients/ios" > "$TMP/klarbefund-ios.cdx.json"
emit "klarbefund-ios" "$TMP/klarbefund-ios.cdx.json"

[ "$stale" = 0 ] || exit 1
