#!/bin/sh
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# Tests and packs one launcher; runs in the build stage of the Dockerfile:
#   build-launcher.sh controlplane
#
# Maven Central answers 429 to some of GitHub's runners. It refuses the
# runner's address, not a burst: four tries over six minutes were all refused,
# from the first file on (2026-12-04, -22 and -23, #1578). So after a 429 the
# build goes on at once with Google's copy of Maven Central (MAVEN_MIRROR, read
# by settings.gradle.kts), and only a 429 from there as well is waited out. The
# first try always asks Maven Central alone.
#
# Only a 429 is tried again. A failing test or any other error fails the build
# at once.
#
# POSIX sh: the gradle image is Alpine and has no bash.
set -eu

runtime="${1:?usage: build-launcher.sh <runtime>}"
mirror="https://maven-central.storage-download.googleapis.com/maven2/"
log="$(mktemp)"

for attempt in 1 2 3 4; do
  if gradle --no-daemon -q ":${runtime}:test" ":${runtime}:shadowJar" >"$log" 2>&1; then
    cat "$log"
    exit 0
  fi
  cat "$log"
  if [ "$attempt" -eq 4 ] || ! grep -q "status code 429" "$log"; then
    exit 1
  fi
  if [ -z "${MAVEN_MIRROR:-}" ]; then
    export MAVEN_MIRROR="$mirror"
    echo "Maven Central refused this address (429); going on with $mirror"
  else
    wait=$(((attempt - 1) * 60))
    echo "The mirror answered 429 as well, attempt $attempt; trying again in $wait s"
    sleep "$wait"
  fi
done
