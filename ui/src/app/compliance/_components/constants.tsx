/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";

import type { ComplianceLevel } from "./types";

export const COMPLIANCE_LABELS: Record<ComplianceLevel, string> = {
  full: "Compliant",
  approved: "Approved",
  pending: "Pending",
  rejected: "Rejected",
  review: "Under Review",
  governance: "HDAB Authority",
  revoked: "Revoked",
  none: "No chain",
};
