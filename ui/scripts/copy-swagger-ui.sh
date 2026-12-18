#!/bin/sh
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# POSIX sh — runs under Alpine (Docker), Ubuntu CI, and macOS.
set -eu
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
UI_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
SRC="${UI_ROOT}/node_modules/swagger-ui-dist"
DEST="${UI_ROOT}/public/swagger-ui"

if [ ! -d "$SRC" ]; then
  echo "swagger-ui-dist not installed; skipping asset copy" >&2
  exit 0
fi

mkdir -p "$DEST"
for f in swagger-ui.css swagger-ui-bundle.js swagger-ui-standalone-preset.js; do
  cp -f "${SRC}/${f}" "${DEST}/${f}"
done
echo "Copied Swagger UI assets to ${DEST}"
