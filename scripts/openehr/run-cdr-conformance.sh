#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0
#
# Can this openEHR CDR feed the hub? (#1386 A10)
#
#   scripts/openehr/run-cdr-conformance.sh <openEHR REST base URL> [--no-validate]
#
# The base is the CDR's ITS-REST root, e.g.
#   http://localhost:8101/ehrbase/rest/openehr/v1   (the overlay's EHRbase)
# OPENEHR_USER / OPENEHR_PASSWORD: basic auth (default: the overlay's EHRbase user).
# OPENFHIR_URL: the openFHIR that maps for every CDR (default http://localhost:8102).
# The report goes to scripts/openehr/report/conformance/<cdr>.{json,md}; see
# scripts/openehr/conformance.py for the checks. Exit 1 when a check fails.
set -euo pipefail

if [[ $# -lt 1 || "$1" == -* ]]; then
  echo "usage: $0 <openEHR REST base URL> [--no-validate]" >&2
  exit 2
fi
base="${1%/}"
shift

cd "$(dirname "$0")/../.."
OPENEHR_REST_URL="$base" exec python3 scripts/openehr/conformance.py "$@"
