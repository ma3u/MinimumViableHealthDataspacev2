/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The participant contexts a session may act as, as `GET /api/participants`
 * marks them (`mayActAs`, ADR-129): its own organisation's, or every one for
 * an operator. The pages offer only these as "your participant"; the full
 * list stays the directory of counterparties. An entry without the mark is
 * kept, so a list from before it still fills the pickers; the routes refuse
 * a context the session may not act as whatever a page offers.
 */
export function actableContexts<T extends { mayActAs?: boolean }>(
  list: readonly T[],
): T[] {
  return list.filter((p) => p.mayActAs !== false);
}
