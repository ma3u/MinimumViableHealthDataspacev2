/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// load-tests/server-timing.js
// Reads the Server-Timing header a hub route sends about itself
// (ui/src/lib/server-timing.ts) and says where a call's time went (#1451).
// Plain functions without a k6 import, so the UI's unit tests read the header
// the route writes with them (ui/__tests__/unit/lib/server-timing.test.ts).

/** Splits `text` at `separator`, except inside a quoted string. */
function splitOutsideQuotes(text, separator) {
  const parts = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted && c === "\\" && i + 1 < text.length) {
      current += c + text[i + 1];
      i += 1;
    } else if (c === '"') {
      quoted = !quoted;
      current += c;
    } else if (c === separator && !quoted) {
      parts.push(current);
      current = "";
    } else {
      current += c;
    }
  }
  parts.push(current);
  return parts;
}

function unquote(value) {
  if (value.length < 2 || value[0] !== '"' || value[value.length - 1] !== '"')
    return value;
  return value.slice(1, -1).replace(/\\(.)/g, "$1");
}

/**
 * The entries of a Server-Timing header, in order, as `{ name, dur, desc }`:
 * `dur` in ms, 0 when the entry has none (as the W3C spec reads it), and
 * `desc` "" when it has none. No header, no entries.
 */
export function parseServerTiming(header) {
  const entries = [];
  if (!header) return entries;
  for (const raw of splitOutsideQuotes(String(header), ",")) {
    const [name, ...params] = splitOutsideQuotes(raw, ";").map((s) => s.trim());
    if (!name) continue;
    const entry = { name, dur: 0, desc: "" };
    for (const param of params) {
      const eq = param.indexOf("=");
      if (eq < 0) continue;
      const key = param.slice(0, eq).trim().toLowerCase();
      const value = unquote(param.slice(eq + 1).trim());
      if (key === "dur") {
        const dur = Number(value);
        if (Number.isFinite(dur)) entry.dur = dur;
      } else if (key === "desc") {
        entry.desc = value;
      }
    }
    entries.push(entry);
  }
  return entries;
}

/**
 * Where a call's time went, in ms: each part the route named; `handler`, the
 * rest of the route's own time (`total` minus the named parts: the session
 * check, building the answer); and `outside`, the time the call took outside
 * the route (k6's duration minus `total`: the network, the ingress, and a UI
 * replica too busy to start the route at once). Without a `total` entry,
 * only the named parts.
 */
export function partsOf(entries, durationMs) {
  const parts = {};
  let named = 0;
  let total = null;
  for (const { name, dur } of entries) {
    if (name === "total") {
      total = dur;
    } else {
      parts[name] = (parts[name] || 0) + dur;
      named += dur;
    }
  }
  if (total !== null) {
    parts.handler = Math.max(0, total - named);
    parts.outside = Math.max(0, durationMs - total);
  }
  return parts;
}

/** The part that took longest, or null when there is none. */
export function slowestPart(parts) {
  let slowest = null;
  for (const name of Object.keys(parts)) {
    if (slowest === null || parts[name] > parts[slowest]) slowest = name;
  }
  return slowest;
}
