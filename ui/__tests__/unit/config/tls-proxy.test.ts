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
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * All four public names go through one container, mvhd-tls-proxy (ADR-115). On
 * 2026-12-30 Azure restarted it 13 times, twice in the middle of the soak
 * test. The real scripts/azure/25-tls-proxy.sh runs here with `az` stubbed;
 * the stub keeps the definition the script hands to `az container create`.
 */

const ROOT = resolve(__dirname, "../../../..");
const SCRIPT = join(ROOT, "scripts/azure/25-tls-proxy.sh");

const AZ_STUB = `#!/usr/bin/env bash
case "$*" in
  *"container create"*)
    while [ $# -gt 0 ]; do [ "$1" = --file ] && cp "$2" "$STATE/group.yaml"; shift; done ;;
  *"workspace show"*) echo workspace-id ;;
  *"get-shared-keys"*) echo workspace-key ;;
  *"account keys list"*) echo storage-key ;;
  *"credential show"*) echo registry-password ;;
  *"env show"*) echo apps.example.test ;;
esac
exit 0
`;

let dir: string;
let group: string;
let output: string;

/** The number after `name:` in the definition, or undefined. */
function seconds(name: string): number | undefined {
  const value = group.match(new RegExp(`^\\s*${name}: (\\d+)$`, "m"))?.[1];
  return value === undefined ? undefined : Number(value);
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "tls-proxy-"));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin/az"), AZ_STUB);
  chmodSync(join(dir, "bin/az"), 0o755);
  // It ends with an error, because the check after the update finds no group.
  const result = spawnSync("bash", [SCRIPT], {
    env: {
      PATH: `${join(dir, "bin")}:${process.env.PATH ?? ""}`,
      HOME: dir,
      STATE: dir,
      CUSTOM_DOMAIN: "hub.example.test",
    },
    encoding: "utf8",
    timeout: 55000,
  });
  output = result.stdout + result.stderr;
  group = readFileSync(join(dir, "group.yaml"), "utf8");
}, 60000);

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the TLS proxy's container group", () => {
  it("gives a health check more than Azure's default of one second", () => {
    expect(seconds("timeoutSeconds")).toBeGreaterThanOrEqual(5);
  });

  it("needs several misses in a row before the proxy is restarted", () => {
    expect(seconds("failureThreshold")).toBeGreaterThanOrEqual(5);
  });

  it("finishes one health check before the next one starts", () => {
    expect(seconds("timeoutSeconds")!).toBeLessThan(seconds("periodSeconds")!);
  });

  it("sends its log and Azure's events to the workspace, so a restart can be explained", () => {
    expect(group).toMatch(
      /diagnostics:\n\s+logAnalytics:\n\s+workspaceId: workspace-id\n\s+workspaceKey: workspace-key\n/,
    );
  });

  it("prints none of the keys it hands over", () => {
    expect(output).not.toMatch(/workspace-key|storage-key|registry-password/);
  });
});
