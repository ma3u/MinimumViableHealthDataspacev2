#!/usr/bin/env bash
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
# The Credential Service has to pass two of the TCK's test packages, and each
# is one run of the TCK container:
#   presentation.cs   the Verifiable Presentation Protocol (the TCK queries)
#   issuance.cs       the Credential Issuance Protocol (the TCK issues)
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
read -r -a PACKAGES <<<"${PACKAGES:-presentation.cs issuance.cs}"
export DCP_TCK_VERSION="${DCP_TCK_VERSION:-1.2.2}"
export DCP_TCK_CORRELATION_ID="${DCP_TCK_CORRELATION_ID:-mvhd-dcp-tck}"
COMPOSE=(docker compose -f "$ROOT/docker-compose.dcp-tck.yml")

mkdir -p "$REPORT_DIR"

cleanup() {
  if [ "${KEEP:-0}" != "1" ]; then
    "${COMPOSE[@]}" --profile tck down -v --remove-orphans >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

echo "Building and starting identityhub-tck ..."
"${COMPOSE[@]}" up -d --build --wait identityhub-tck

# The STS client the runtime made for the holder when it started; the TCK
# asks it for the ID tokens of its presentation queries.
STS_ENV="$("${COMPOSE[@]}" exec -T identityhub-tck cat /tmp/dcp-tck-sts.properties)"
STS_CLIENT_ID="$(printf '%s\n' "$STS_ENV" | sed -n 's/^DCP_TCK_STS_CLIENT_ID=//p')"
STS_CLIENT_SECRET="$(printf '%s\n' "$STS_ENV" | sed -n 's/^DCP_TCK_STS_CLIENT_SECRET=//p')"
if [ -z "$STS_CLIENT_ID" ] || [ -z "$STS_CLIENT_SECRET" ]; then
  echo "identityhub-tck wrote no STS client; its log:" >&2
  "${COMPOSE[@]}" logs identityhub-tck >&2 || true
  exit 2
fi

status=0
for pkg in "${PACKAGES[@]}"; do
  log="$REPORT_DIR/$pkg.log"
  echo "Running dcp-tck $DCP_TCK_VERSION, package $pkg ..."
  # Settings as IdentityHub's own TCK test (DcpPresentationFlowWithDockerTest
  # at v1.0.0-RC8), with compose hostnames. The TCK answers on 8080 under the
  # name dcp-tck: the issuer's and its own DID documents, its Storage API.
  "${COMPOSE[@]}" --profile tck run --rm --name dcp-tck \
    -e "dataspacetck.callback.address=http://dcp-tck:8080" \
    -e "dataspacetck.host=0.0.0.0" \
    -e "dataspacetck.port=8080" \
    -e "dataspacetck.launcher=org.eclipse.dataspacetck.dcp.system.DcpSystemLauncher" \
    -e "dataspacetck.did.holder=did:web:identityhub-tck%3A7083:holder" \
    -e "dataspacetck.did.issuer=did:web:dcp-tck%3A8080:issuer" \
    -e "dataspacetck.sts.url=http://identityhub-tck:9292/api/sts" \
    -e "dataspacetck.sts.client.id=$STS_CLIENT_ID" \
    -e "dataspacetck.sts.client.secret=$STS_CLIENT_SECRET" \
    -e "dataspacetck.credentials.correlation.id=$DCP_TCK_CORRELATION_ID" \
    -e "dataspacetck.test.package=org.eclipse.dataspacetck.dcp.verification.$pkg" \
    -e "dataspacetck.vc.scope.membershipcredential=org.eclipse.dspace.dcp.vc.type:MembershipCredential:read" \
    -e "dataspacetck.vc.scope.sensitivedatacredential=org.eclipse.dspace.dcp.vc.type:SensitiveDataCredential:read" \
    -e "dataspacetck.vc.scope.someothercredential=org.eclipse.dspace.dcp.vc.type:SomeOtherCredential:read" \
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
exit "$status"
