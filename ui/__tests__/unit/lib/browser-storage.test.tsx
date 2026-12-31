/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// @vitest-environment node
/**
 * A server render never reaches browser storage. Since Node 25 the server
 * has a sessionStorage of its own: one in-memory store per process, shared
 * by every request. Whether sessionStorage exists therefore no longer tells
 * a browser tab from a server render, so the UI asks browserStorage(), which
 * goes by `window`. CI runs Node 22, whose server has no sessionStorage, so
 * every test here gives the server one, as Node 26 does.
 */
import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserStorage } from "@/lib/browser-storage";
import { storedLanguage, storeLanguage } from "@/lib/metadata-language";
import {
  clearRecentSearches,
  readRecentSearches,
  rememberSearch,
} from "@/lib/recent-searches";
import {
  clearDemoPersona,
  setDemoPersona,
  useDemoPersona,
} from "@/lib/use-demo-persona";
import { markSessionSwitch, useTabSession } from "@/lib/use-tab-session";

/** A Storage that notes every call made to it. */
function recordingStorage(): { storage: Storage; calls: string[] } {
  const calls: string[] = [];
  const items = new Map<string, string>();
  const storage: Storage = {
    get length() {
      calls.push("length");
      return items.size;
    },
    clear() {
      calls.push("clear");
      items.clear();
    },
    getItem(key) {
      calls.push(`getItem ${key}`);
      return items.get(key) ?? null;
    },
    key(index) {
      calls.push(`key ${index}`);
      return [...items.keys()][index] ?? null;
    },
    removeItem(key) {
      calls.push(`removeItem ${key}`);
      items.delete(key);
    },
    setItem(key, value) {
      calls.push(`setItem ${key}`);
      items.set(key, String(value));
    },
  };
  return { storage, calls };
}

let serverSession: ReturnType<typeof recordingStorage>;
let serverLocal: ReturnType<typeof recordingStorage>;

beforeEach(() => {
  serverSession = recordingStorage();
  serverLocal = recordingStorage();
  vi.stubGlobal("sessionStorage", serverSession.storage);
  vi.stubGlobal("localStorage", serverLocal.storage);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Every call the server's stores received, so a failure names its caller. */
function touched(): string[] {
  return [
    ...serverSession.calls.map((c) => `sessionStorage.${c}`),
    ...serverLocal.calls.map((c) => `localStorage.${c}`),
  ];
}

describe("a server render on Node 25 and later", () => {
  it("has a sessionStorage and no window", () => {
    expect(typeof sessionStorage).toBe("object");
    expect(typeof window).toBe("undefined");
  });

  it("gets no storage from browserStorage()", () => {
    expect(browserStorage("sessionStorage")).toBeNull();
    expect(browserStorage("localStorage")).toBeNull();
    expect(touched()).toEqual([]);
  });

  it("renders useTabSession and useDemoPersona without touching storage", () => {
    function Probe() {
      const { session, status } = useTabSession();
      const persona = useDemoPersona();
      const who = session?.username ?? "no snapshot";
      return <span>{`${who}, ${status}, ${persona?.username ?? "none"}`}</span>;
    }

    const html = renderToString(<Probe />);

    expect(html).toContain("no snapshot, authenticated, edcadmin");
    expect(touched()).toEqual([]);
  });

  it("writes nothing when the setters run during a server render", () => {
    function SwitchesWhileRendering() {
      markSessionSwitch();
      setDemoPersona("patient1");
      clearDemoPersona();
      return null;
    }

    renderToString(<SwitchesWhileRendering />);

    expect(touched()).toEqual([]);
  });

  it("keeps the language choice and the recent searches out of it", () => {
    expect(storedLanguage()).toBeNull();
    storeLanguage("de");
    expect(readRecentSearches()).toEqual([]);
    expect(rememberSearch("diabetes")).toEqual(["diabetes"]);
    clearRecentSearches();
    expect(touched()).toEqual([]);
  });
});

describe("browserStorage() in a browser", () => {
  it("gives the window's sessionStorage and localStorage", () => {
    const tab = recordingStorage().storage;
    const site = recordingStorage().storage;
    vi.stubGlobal("window", { sessionStorage: tab, localStorage: site });

    expect(browserStorage("sessionStorage")).toBe(tab);
    expect(browserStorage("localStorage")).toBe(site);
  });

  it("gives nothing when the browser refuses storage", () => {
    vi.stubGlobal("window", {
      get sessionStorage(): Storage {
        throw new DOMException("Access is denied", "SecurityError");
      },
    });

    expect(browserStorage("sessionStorage")).toBeNull();
  });
});

describe("the UI's source", () => {
  const SRC = path.resolve(__dirname, "../../../src");

  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return sources(full);
      return /\.tsx?$/.test(name) ? [full] : [];
    });
  }

  // On a Node 25 server the storage globals exist, so a check on them lets
  // the server through. browserStorage() goes by `window` instead.
  it("never tells the browser from the server by the storage globals", () => {
    const checksStorageGlobal =
      /typeof\s+(?:window\.|globalThis\.)?(?:sessionStorage|localStorage)\b/;
    const offenders = sources(SRC)
      .filter((file) => checksStorageGlobal.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(SRC, file));

    expect(offenders).toEqual([]);
  });
});
