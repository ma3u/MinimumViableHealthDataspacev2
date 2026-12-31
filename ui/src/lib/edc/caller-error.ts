/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { EdcApiError } from "@/lib/edc/client";
import { TransferDataError } from "@/lib/transfer-data";

/**
 * What a caller is told when the connector, siglet or a data plane fails
 * (ADR-137).
 *
 * An EDC error carries the method, the management path, the status and the
 * upstream body (lib/edc/client.ts), and a failed fetch can name an internal
 * host. That belongs in the server's log, which the routes write before they
 * answer. The caller gets what it can act on: which side failed and the
 * status, never a path, a host or an upstream body. A transfer's own errors
 * (lib/transfer-data.ts) are written for the person and name no host, so they
 * pass as they are.
 */
export function connectorErrorSummary(err: unknown): string {
  if (err instanceof TransferDataError) return err.message;
  if (err instanceof EdcApiError) return `the connector answered ${err.status}`;
  // The hub's own lookup (lib/edc/context-lookup.ts), naming the caller's DID.
  if (
    err instanceof Error &&
    err.message.startsWith("No participant context has the identity ")
  ) {
    return err.message;
  }
  if (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  ) {
    return "the connector did not answer in time";
  }
  return "the connector could not be reached";
}
