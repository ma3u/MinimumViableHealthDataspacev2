/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  EGRESS_INFRA_BASELINE_GB,
  EGRESS_PER_PARTICIPANT_MB,
} from "./constants";

export function computeEgressGiB(participantCount: number): number {
  const fromParticipants =
    (EGRESS_PER_PARTICIPANT_MB * participantCount) / 1024;
  return Math.ceil(fromParticipants + EGRESS_INFRA_BASELINE_GB);
}
