/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { forgetRecent, shareRecent } from "@/lib/server-cache";
import type { ListPage } from "@/lib/list-page";

/**
 * Two reads of the contract journey the hub keeps for a short while, so the
 * control plane's CPU goes to the negotiations themselves.
 *
 * Under the `contracts-stress` load test on Azure (2026-12-22, #1451) the
 * transfer list and the catalogue request before each negotiation took more
 * of the control plane's management API than starting the negotiations: 655 s
 * and 414 s of request time against 194 s at 0.5 vCPU, 451 s and 264 s
 * against 192 s at 1 vCPU
 * (docs/developer/edc-1-0-under-load.md, "What follows"). Every call made the
 * control plane compact a page of JSON-LD rows, or run a whole DSP catalogue
 * request (a token from the IdentityHub, the presentation, the policy
 * evaluation), for an answer another caller had a second before.
 *
 * Both keep only what the control plane answered, never a failure, so the
 * routes' fallbacks (the demo rows, the demo catalogue) are as they were.
 * Kept per UI process: on Azure sticky sessions keep a browser on one
 * replica (scripts/azure/05-ui.sh), so a person's own transfer drops what
 * that replica keeps, and another replica's copy is gone within its lifetime.
 */

/** How long a page of a participant's transfers is kept. */
export const TRANSFER_PAGE_KEPT_MS = 5_000;

/**
 * How long a provider's catalogue is kept for one consumer context. An offer
 * changed in the connector, or a credential that changes what the consumer
 * may see, shows in the consumer's catalogue within this time.
 */
export const CATALOG_KEPT_MS = 30_000;

const transferPagePrefix = (participantId: string) =>
  `transfers:${participantId}:`;

/**
 * One page of the participant's transfers as the control plane listed it, at
 * most TRANSFER_PAGE_KEPT_MS old. The transfer page polls it every 3 s while
 * a transfer settles, and each researcher's page asks for the same rows.
 */
export function keptTransferPage<T>(
  participantId: string,
  page: ListPage,
  load: () => Promise<T>,
): Promise<T> {
  return shareRecent(
    `${transferPagePrefix(participantId)}${page.limit}:${page.offset}`,
    TRANSFER_PAGE_KEPT_MS,
    load,
  );
}

/**
 * Drops every kept page of the participant's transfers: called once the hub
 * has asked the control plane to start or end one of them, so the list read
 * right after it shows the change.
 */
export function forgetTransferPages(participantId: string) {
  forgetRecent(transferPagePrefix(participantId));
}

/**
 * The provider's catalogue as this consumer context was offered it, at most
 * CATALOG_KEPT_MS old. Offers are evaluated per consumer (its credentials
 * decide what it may see), so the key holds both and one consumer is never
 * served another's catalogue. It is the key the requests in flight shared
 * before (#1088).
 */
export function keptCatalog<T>(
  participantId: string,
  providerDid: string,
  load: () => Promise<T>,
): Promise<T> {
  return shareRecent(
    `catalog:${participantId}:${providerDid}`,
    CATALOG_KEPT_MS,
    load,
  );
}
