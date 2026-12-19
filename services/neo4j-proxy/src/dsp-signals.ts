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
 * A negotiation or transfer changed state: the connector's callback says so
 * the moment it happens, and the hub's page should not wait for its next
 * poll to show it (#1430, ADR-111).
 *
 * POST /audit/dsp publishes each connector event here once it is on the
 * chain; GET /audit/dsp/stream/:processId hands them to the UI as
 * server-sent events. A signal carries the process id, the state and when
 * the connector reported it, nothing else: the page re-reads the negotiation
 * through the hub's own route, which checks who may see it.
 *
 * In memory, per proxy replica. With two replicas a callback can land on the
 * other one; the page then still learns the state from its poll, as before.
 */
import { EventEmitter } from "node:events";
import type { DspProcess } from "./dsp-audit.js";

export interface DspSignal {
  process: DspProcess;
  processId: string;
  /** The connector's state, lower case: requested, agreed, finalized, ... */
  event: string;
  /** When the connector reported it (ISO 8601). */
  at: string;
}

/** The states after which nothing more happens to a negotiation or transfer. */
export const FINAL_EVENTS = new Set([
  "finalized",
  "terminated",
  "completed",
  "failed",
]);

/** The last signal of each recent process, so a stream opened late still gets it. */
const LAST_KEPT = 2000;
const last = new Map<string, DspSignal>();
const bus = new EventEmitter();
// One listener per open stream; the default of 10 would warn at the 11th page.
bus.setMaxListeners(0);

export function publishDspSignal(signal: DspSignal): void {
  last.delete(signal.processId);
  last.set(signal.processId, signal);
  if (last.size > LAST_KEPT) {
    const oldest = last.keys().next().value;
    if (oldest !== undefined) last.delete(oldest);
  }
  bus.emit(signal.processId, signal);
}

export function lastDspSignal(processId: string): DspSignal | undefined {
  return last.get(processId);
}

/** Calls `listener` for each new signal of `processId`; returns the unsubscribe. */
export function onDspSignal(
  processId: string,
  listener: (signal: DspSignal) => void,
): () => void {
  bus.on(processId, listener);
  return () => {
    bus.off(processId, listener);
  };
}

/** For tests: forget every signal and listener. */
export function resetDspSignals(): void {
  last.clear();
  bus.removeAllListeners();
}
