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
 * The browser's storage, and never the server's.
 *
 * Whether sessionStorage exists used to tell a browser tab from a server
 * render. Since Node 25 it no longer does: the server has a sessionStorage
 * too, one in-memory store per process that every request shares, and a
 * localStorage that is undefined and logs an ExperimentalWarning, or, with
 * --localstorage-file, one file that every request shares. Neither belongs
 * to a visitor's tab. `window` exists only in the browser, on Node 22 and on
 * Node 26 alike, so storage is reached through it.
 */

/**
 * The tab's sessionStorage or the site's localStorage. Null during a server
 * render, and when the browser refuses storage (reading it then throws a
 * SecurityError). Writes can still throw when storage is full.
 */
export function browserStorage(
  kind: "sessionStorage" | "localStorage",
): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window[kind];
  } catch {
    return null;
  }
}
