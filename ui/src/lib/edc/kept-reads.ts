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
 * Reads of the contract journey the hub keeps for a short while, so the
 * control plane's CPU goes to the negotiations themselves.
 *
 * Under the `contracts-stress` load test on Azure (2026-12-22, #1451) the
 * transfer list and the catalogue request before each negotiation took more
 * of the control plane's management API than starting the negotiations: 655 s
 * and 414 s of request time against 194 s at 0.5 vCPU, 451 s and 264 s
 * against 192 s at 1 vCPU
 * (docs/loadtest/2026-12-edc-1-0-measurements.md, "What follows"). Every call made the
 * control plane compact a page of JSON-LD rows, or run a whole DSP catalogue
 * request (a token from the IdentityHub, the presentation, the policy
 * evaluation), for an answer another caller had a second before. The task
 * list did the same twice per participant context on every call: under
 * `load` its p95 was 13 s with the control plane at 100 % of 0.5 vCPU.
 *
 * All of them keep only what the control plane answered, never a failure, so
 * the routes' fallbacks (the demo rows, the demo catalogue, the empty list of
 * a context the task list could not read) are as they were.
 * Kept per UI process, and any replica may answer the next request (ADR-126).
 * A person's own transfer drops what the replica that started it keeps, and
 * the transfer page asks for its list with `fresh=1`, which drops what the
 * replica that answers keeps. Any other copy is gone within its lifetime.
 */

/** How long a page of a participant's transfers is kept. */
export const TRANSFER_PAGE_KEPT_MS = 5_000;

/**
 * How long a provider's catalogue is kept for one consumer context. An offer
 * changed in the connector, or a credential that changes what the consumer
 * may see, shows in the consumer's catalogue within this time.
 */
export const CATALOG_KEPT_MS = 30_000;

/**
 * How long the task list keeps a participant's negotiations and transfers: a
 * state the connector reaches shows in the task list at most this much later.
 */
export const TASK_LIST_KEPT_MS = 5_000;

const transferPagePrefix = (participantId: string) =>
  `transfers:${participantId}:`;

const negotiationListPrefix = (participantId: string) =>
  `negotiations:${participantId}:`;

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
 * Drops every kept page of the participant's transfers, the task list's
 * included: called once the hub has asked the control plane to start or end
 * one of them, so the list read right after it shows the change.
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
  // A context id may hold a colon, and a DID always does: the pair is
  // encoded whole, so no two pairs share a key.
  return shareRecent(
    `catalog:${JSON.stringify([participantId, providerDid])}`,
    CATALOG_KEPT_MS,
    load,
  );
}

/**
 * The participant's negotiations or transfers as GET /api/tasks lists them,
 * at most TASK_LIST_KEPT_MS old. The task list asks for both lists of every
 * participant context on each call, and every open tasks page calls it every
 * 15 s. The transfers are kept under the prefix of the participant's
 * transfer pages, so forgetTransferPages() drops them with the pages.
 */
export function keptTaskList<T>(
  participantId: string,
  kind: "negotiations" | "transfers",
  load: () => Promise<T>,
): Promise<T> {
  const prefix =
    kind === "negotiations"
      ? negotiationListPrefix(participantId)
      : transferPagePrefix(participantId);
  return shareRecent(`${prefix}tasks`, TASK_LIST_KEPT_MS, load);
}

/**
 * Drops the participant's kept negotiations: called once the hub has asked
 * the control plane to start one for them, so the task list read right after
 * it shows the new negotiation.
 */
export function forgetNegotiations(participantId: string) {
  forgetRecent(negotiationListPrefix(participantId));
}
