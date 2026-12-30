#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# Wait until the UI just deployed answers, for up to five minutes.
# =============================================================================
# Two answers end the wait:
#   - HTTP 200 on the home page;
#   - HTTP 503 with the offline notice on /api/graph. Outside office hours the
#     UI runs and says so (ADR-053); no 200 will come before the morning start.
# A 503 without the notice comes from the ingress, while no replica is ready,
# so the wait goes on.
#
# A UI that never answers is a warning, as it always was. The check that fails a
# deploy is the sign-in after it (check-keycloak-health.sh).
#
# Usage: scripts/azure/wait-for-ui.sh URL
# =============================================================================
set -euo pipefail

URL="${1:?usage: wait-for-ui.sh URL}"
URL="${URL%/}"

echo "Waiting for ${URL} ..."
for i in $(seq 1 30); do
  # curl prints 000 itself when nothing answers (docs/gotchas.md, 2026-11-06).
  code="$(curl -s -o /dev/null -m 20 -w '%{http_code}' "$URL" 2>/dev/null)" || code=000
  if [ "$code" = "200" ]; then
    echo "UI is healthy (HTTP 200)"
    exit 0
  fi
  if [ "$code" = "503" ]; then
    notice="$(curl -s -m 20 "${URL}/api/graph" 2>/dev/null)" || notice=""
    if grep -q '"staticSite"' <<<"$notice"; then
      echo "UI is up and shows the offline notice: outside office hours (ADR-053)"
      exit 0
    fi
  fi
  echo "  attempt ${i}: HTTP ${code}"
  sleep 10
done
echo "::warning::UI did not return 200 within 5 minutes"
