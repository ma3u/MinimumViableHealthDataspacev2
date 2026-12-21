#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# Deprecated shim. This script was renamed to run-ehds-dataspace-checks.sh on
# 2026-09-26, because its old name claimed to be a Technology Compatibility
# Kit and it is not one: it drives administrative APIs with curl and never
# acts as a DSP protocol peer. See #338 and discussion #110.
#
# The shim exists so a compliance-runner image built before the rename keeps
# working. Remove it once the Eclipse DSP TCK lands (Phase 1 of #338).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo "NOTE: run-dsp-tck.sh is now run-ehds-dataspace-checks.sh" >&2
exec "$here/run-ehds-dataspace-checks.sh" "$@"
