#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# ---------------------------------------------------------------------------
# The official DCP TCK against the hub's IdentityHub (#971)
# ---------------------------------------------------------------------------
# Unlike scripts/run-ehds-identity-checks.sh, which is our own reading of DCP
# driven through the IdentityHub and IssuerService admin APIs, this runs the
# Eclipse Dataspace TCK (https://github.com/eclipse-dataspacetck/dcp-tck) as a
# protocol peer against identityhub-tck, the hub's IdentityHub with the TCK
# hooks IdentityHub's own TCK tests install (runtimes/edc/identity-hub-tck).
# See docker-compose.dcp-tck.yml.
#
# Four of the TCK's test packages, each one run of the TCK container:
#   presentation.cs        Credential Service, the Verifiable Presentation Protocol (the TCK queries)
#   issuance.cs            Credential Service, the Credential Issuance Protocol (the TCK issues)
#   issuance.issuer        Issuer Service, the Credential Issuance Protocol (the TCK is the holder),
#                          against issuerservice-tck (runtimes/edc/issuerservice-tck)
#   presentation.verifier  Verifier, the Verifiable Presentation Protocol (the TCK is the holder
#                          and sends DSP catalogue requests), against controlplane-dcp-tck
#                          (runtimes/edc/controlplane-dcp-tck), the hub's control plane
#
# Usage:
#   ./scripts/run-eclipse-dcp-tck.sh                 # report to test-results/dcp-tck-official
#   REPORT_DIR=./reports ./scripts/run-eclipse-dcp-tck.sh
#   DCP_TCK_VERSION=1.2.1 ./scripts/run-eclipse-dcp-tck.sh
#   PACKAGES=presentation.cs ./scripts/run-eclipse-dcp-tck.sh
#   KEEP=1 ./scripts/run-eclipse-dcp-tck.sh          # leave the stack up to look at it
#
# Exit code: 0 when every test passed, 1 when any failed, 2 when a run never
# finished (its log has no "Test run complete").
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPORT_DIR="${REPORT_DIR:-$ROOT/test-results/dcp-tck-official}"
read -r -a PACKAGES <<<"${PACKAGES:-presentation.cs issuance.cs issuance.issuer presentation.verifier}"
# The release pinned in docker-compose.dcp-tck.yml (#971), unless overridden.
DCP_TCK_VERSION="${DCP_TCK_VERSION:-$(sed -n 's/.*dcp-tck-runtime:${DCP_TCK_VERSION:-\([^}]*\)}.*/\1/p' "$ROOT/docker-compose.dcp-tck.yml")}"
[ -n "$DCP_TCK_VERSION" ] || { echo "No dcp-tck version in docker-compose.dcp-tck.yml" >&2; exit 2; }
export DCP_TCK_VERSION
export DCP_TCK_CORRELATION_ID="${DCP_TCK_CORRELATION_ID:-mvhd-dcp-tck}"
COMPOSE=(docker compose -f "$ROOT/docker-compose.dcp-tck.yml")

mkdir -p "$REPORT_DIR"

cleanup() {
  if [ "${KEEP:-0}" != "1" ]; then
    "${COMPOSE[@]}" --profile tck down -v --remove-orphans >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

RUNTIMES=(identityhub-tck issuerservice-tck controlplane-dcp-tck)
# One at a time: three Gradle builds at once wait on each other's cache lock
# and one of them gives up (journal-1.lock, seen on 2026-11-29).
for runtime in "${RUNTIMES[@]}"; do
  echo "Building $runtime ..."
  "${COMPOSE[@]}" build "$runtime"
done
echo "Starting ${RUNTIMES[*]} ..."
"${COMPOSE[@]}" up -d --wait "${RUNTIMES[@]}"

# The STS client a runtime made for its participant when it started; the TCK
# asks it for the ID tokens it sends to that runtime.
STS_CLIENT_ID=""
STS_CLIENT_SECRET=""
read_sts() {
  local env
  env="$("${COMPOSE[@]}" exec -T "$1" cat /tmp/dcp-tck-sts.properties 2>/dev/null || true)"
  STS_CLIENT_ID="$(printf '%s\n' "$env" | sed -n 's/^DCP_TCK_STS_CLIENT_ID=//p')"
  STS_CLIENT_SECRET="$(printf '%s\n' "$env" | sed -n 's/^DCP_TCK_STS_CLIENT_SECRET=//p')"
  if [ -z "$STS_CLIENT_ID" ] || [ -z "$STS_CLIENT_SECRET" ]; then
    echo "$1 wrote no STS client; its log:" >&2
    "${COMPOSE[@]}" logs "$1" >&2 || true
    exit 2
  fi
}

# Only the runtime a package tests stays up. Every run of the TCK answers under
# the same name, dcp-tck, and a runtime goes on retrying what an earlier run
# left open. The IssuerService delivered a credential of issuance.issuer to the
# TCK of presentation.verifier, which presented it next to its own, and the
# control plane rightly refused the unknown issuer: a 401 in about one run of
# ten, each time in another test (#1578, ADR-134).
only() {
  local runtime
  for runtime in "${RUNTIMES[@]}"; do
    [ "$runtime" = "$1" ] || "${COMPOSE[@]}" stop "$runtime" >/dev/null 2>&1
  done
  "${COMPOSE[@]}" up -d --wait "$1" >/dev/null 2>&1 || { echo "$1 did not come up" >&2; exit 2; }
}

status=0
for pkg in "${PACKAGES[@]}"; do
  log="$REPORT_DIR/$pkg.log"
  # Settings as IdentityHub's own TCK tests (DcpPresentationFlowWithDockerTest
  # and DcpIssuerIssuanceFlowWithDockerTest at v1.0.0-RC8), with compose
  # hostnames. The TCK answers on 8080 under the name dcp-tck: its DID
  # documents, its issuer or holder, and its Storage API.
  case "$pkg" in
    presentation.cs | issuance.cs)
      only identityhub-tck
      read_sts identityhub-tck
      sut=(
        -e "dataspacetck.did.holder=did:web:identityhub-tck%3A7083:holder"
        -e "dataspacetck.did.issuer=did:web:dcp-tck%3A8080:issuer"
        -e "dataspacetck.sts.url=http://identityhub-tck:9292/api/sts"
        -e "dataspacetck.vc.scope.membershipcredential=org.eclipse.dspace.dcp.vc.type:MembershipCredential:read"
        -e "dataspacetck.vc.scope.sensitivedatacredential=org.eclipse.dspace.dcp.vc.type:SensitiveDataCredential:read"
        -e "dataspacetck.vc.scope.someothercredential=org.eclipse.dspace.dcp.vc.type:SomeOtherCredential:read"
      ) ;;
    issuance.issuer)
      only issuerservice-tck
      read_sts issuerservice-tck
      sut=(
        -e "dataspacetck.did.issuer=did:web:issuerservice-tck%3A7083:issuer"
        -e "dataspacetck.sts.url=http://issuerservice-tck:9292/api/sts"
      ) ;;
    presentation.verifier)
      # As EDC's own verifier TCK test (DcpPresentationFlowWithDockerTest at
      # v1.0.0-RC8): the TCK is the holder, its third party and the issuer,
      # and starts each flow with a DSP catalogue request to the verifier's
      # participant context. No STS: the TCK signs its own ID tokens.
      only controlplane-dcp-tck
      STS_CLIENT_ID="unused"
      STS_CLIENT_SECRET="unused"
      sut=(
        -e "dataspacetck.did.verifier=did:web:controlplane-dcp-tck%3A7083:verifier"
        -e "dataspacetck.did.holder=did:web:dcp-tck%3A8080:holder"
        -e "dataspacetck.did.thirdparty=did:web:dcp-tck%3A8080:thirdparty"
        -e "dataspacetck.did.issuer=did:web:dcp-tck%3A8080:issuer"
        -e "dataspacetck.vpp.trigger.endpoint=http://controlplane-dcp-tck:8282/api/dsp/verifier/http-dsp-profile-2025-1/catalog/request"
      ) ;;
    *)
      echo "unknown package $pkg" >&2
      exit 2 ;;
  esac
  echo "Running dcp-tck $DCP_TCK_VERSION, package $pkg ..."
  "${COMPOSE[@]}" --profile tck run --rm --name dcp-tck \
    -e "dataspacetck.callback.address=http://dcp-tck:8080" \
    -e "dataspacetck.host=0.0.0.0" \
    -e "dataspacetck.port=8080" \
    -e "dataspacetck.launcher=org.eclipse.dataspacetck.dcp.system.DcpSystemLauncher" \
    -e "dataspacetck.sts.client.id=$STS_CLIENT_ID" \
    -e "dataspacetck.sts.client.secret=$STS_CLIENT_SECRET" \
    -e "dataspacetck.credentials.correlation.id=$DCP_TCK_CORRELATION_ID" \
    -e "dataspacetck.test.package=org.eclipse.dataspacetck.dcp.verification.$pkg" \
    "${sut[@]}" \
    dcp-tck >"$log" 2>&1 || true

  if ! grep -qi "test run complete" "$log"; then
    echo "  $pkg: the TCK did not finish; see $log" >&2
    status=2
    continue
  fi
  # The TCK logs "Started:" and then "SUCCESSFUL:" or another outcome for each
  # test; a test that started and did not succeed is a failure.
  started="$(grep -c 'Started: ' "$log" || true)"
  passed="$(grep -c 'SUCCESSFUL: ' "$log" || true)"
  echo "  $pkg: $passed of $started passed"
  if [ "$started" -eq 0 ] || [ "$passed" -ne "$started" ] || grep -qi "there were failing tests" "$log"; then
    grep -E '\] [A-Z]+: ' "$log" | grep -vE 'Started: |SUCCESSFUL: ' | sed 's/^/    /' || true
    [ "$status" -eq 0 ] && status=1
  fi
done

"${COMPOSE[@]}" logs identityhub-tck >"$REPORT_DIR/identityhub-tck.log" 2>&1 || true
"${COMPOSE[@]}" logs issuerservice-tck >"$REPORT_DIR/issuerservice-tck.log" 2>&1 || true
"${COMPOSE[@]}" logs controlplane-dcp-tck >"$REPORT_DIR/controlplane-dcp-tck.log" 2>&1 || true
exit "$status"
