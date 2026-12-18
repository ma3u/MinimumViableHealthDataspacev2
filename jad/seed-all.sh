#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# Health Dataspace v2 — Unified Seed Script
# =============================================================================
# Runs all seed scripts in correct dependency order to fully populate the
# dataspace with tenants, credentials, policies, assets, and negotiations.
#
# Execution order:
#   1. ../scripts/seed-identity-layer.sh: the five participants on EDC 1.0
#      (control plane contexts, IdentityHub, the issuer's identity, holders, a
#      MembershipCredential each; ADR-078).
#   2. seed-ehds-credentials.sh — Register EHDS credential types on IssuerService
#   3. seed-ehds-policies.sh    — Create ODRL policies for all participants
#   4. seed-data-assets.sh      — Register data assets + contracts on EDC-V
#   5. ../scripts/seed-siglet-key-mappings.sh: each participant's signing key
#      for renewing an access token after its hour (#888), then
#      seed-contract-negotiation.sh — PharmaCo↔AlphaKlinik negotiations + data planes
#   6. seed-federated-catalog.sh  — MedReg↔LMC federated catalog negotiation
#   7. seed-data-transfer.sh    — Verify EDR tokens and data plane transfers
#
# Usage:
#   ./jad/seed-all.sh              # Run all seed phases
#   ./jad/seed-all.sh --from 3     # Resume from step 3 (policies)
#   ./jad/seed-all.sh --only 5     # Run only step 5
#
# Prerequisites:
#   - JAD stack running (bootstrap-jad.sh or docker compose up)
# =============================================================================
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log()   { echo -e "${BLUE}[SEED]${NC} $*"; }
ok()    { echo -e "${GREEN}[SEED]${NC} $*"; }
warn()  { echo -e "${YELLOW}[SEED]${NC} $*"; }
error() { echo -e "${RED}[SEED]${NC} $*" >&2; }

FROM_STEP=1
ONLY_STEP=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --from) FROM_STEP="$2"; shift 2 ;;
    --only) ONLY_STEP="$2"; shift 2 ;;
    --help|-h)
      echo "Usage: $0 [--from N] [--only N] [--help]"
      echo ""
      echo "  --from N   Start from step N (1-7)"
      echo "  --only N   Run only step N"
      echo "  --help     Show this help"
      exit 0
      ;;
    *) error "Unknown option: $1"; exit 1 ;;
  esac
done

should_run() {
  local step="$1"
  if [ "$ONLY_STEP" -gt 0 ]; then
    [ "$step" -eq "$ONLY_STEP" ]
  else
    [ "$step" -ge "$FROM_STEP" ]
  fi
}

# Phases are strictly ordered (CLAUDE.md gotcha #2): phase 4 needs phase 3, and
# so on. A failed phase therefore invalidates every phase after it, so this
# aborts instead of downgrading the failure to a warning and carrying on.
# Set SEED_CONTINUE_ON_ERROR=true to push past a failure while debugging; the
# run still exits non-zero at the end, so it can never report success (ADR-031).
FAILED_STEPS=()

run_step() {
  local step="$1"
  local name="$2"
  local script="$3"

  if ! should_run "$step"; then
    return 0
  fi

  echo ""
  log "════════════════════════════════════════════════════"
  log "  Step $step/7: $name"
  log "════════════════════════════════════════════════════"

  if [ ! -f "$SCRIPT_DIR/$script" ]; then
    error "Step $step FAILED: script not found: $SCRIPT_DIR/$script"
    FAILED_STEPS+=("$step ($name): script not found")
    [ "${SEED_CONTINUE_ON_ERROR:-false}" = "true" ] && return 0
    finish
  fi

  local rc=0
  bash "$SCRIPT_DIR/$script" || rc=$?

  if [ "$rc" -eq 0 ]; then
    ok "Step $step complete: $name"
    return 0
  fi

  error "Step $step FAILED: $name (exit $rc)"
  FAILED_STEPS+=("$step ($name): exit $rc")

  if [ "${SEED_CONTINUE_ON_ERROR:-false}" = "true" ]; then
    warn "SEED_CONTINUE_ON_ERROR=true, continuing into steps that depend on this one"
    return 0
  fi

  error "Steps are strictly ordered, so everything after step $step would run on"
  error "incomplete state. Aborting. Fix the failure, then resume with:"
  error "  $0 --from $step"
  finish
}

# Prints the verdict and exits with a status that matches it.
finish() {
  echo ""
  if [ ${#FAILED_STEPS[@]} -eq 0 ]; then
    echo "╔══════════════════════════════════════════════════════════════╗"
    echo "║   Seed Pipeline Complete                                   ║"
    echo "╚══════════════════════════════════════════════════════════════╝"
    ok "All seed steps completed successfully."
    echo ""
    exit 0
  fi

  echo "╔══════════════════════════════════════════════════════════════╗"
  echo "║   Seed Pipeline FAILED                                     ║"
  echo "╚══════════════════════════════════════════════════════════════╝"
  error "${#FAILED_STEPS[@]} step(s) failed:"
  local f
  for f in "${FAILED_STEPS[@]}"; do
    error "  - $f"
  done
  echo ""
  exit 1
}

echo ""
echo "╔══════════════════════════════════════════════════════════════╗"
echo "║   Health Dataspace v2 — Full Seed Pipeline                 ║"
echo "╚══════════════════════════════════════════════════════════════╝"

run_step 1 "Participants and their identity (EDC 1.0)" "../scripts/seed-identity-layer.sh"
run_step 2 "EHDS Credential Types (IssuerService)"    "seed-ehds-credentials.sh"
run_step 3 "EHDS ODRL Policies (EDC-V)"               "seed-ehds-policies.sh"
run_step 4 "Data Assets & Contracts (EDC-V)"           "seed-data-assets.sh"
# Two scripts, one phase. The signing-key mappings belong to the data plane as
# the transfers do: siglet's memory backend loses both on a restart, so the
# phase one runs again after a restart (--only 5) has to bring both back. They
# come first because a transfer without one is dead an hour after it started.
run_step 5 "Signing keys for token renewal (siglet)"   "../scripts/seed-siglet-key-mappings.sh"
run_step 5 "Contract Negotiations & Data Planes"       "seed-contract-negotiation.sh"
run_step 6 "Federated Catalog (HealthDCAT-AP)"         "seed-federated-catalog.sh"
run_step 7 "Data Transfer Verification"                "seed-data-transfer.sh"

finish
