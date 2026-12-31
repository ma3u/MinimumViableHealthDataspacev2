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
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * An alert that cannot fire looks exactly like a quiet night. The real
 * scripts/azure/set-attack-alerts.sh runs here with `az` stubbed: the stub
 * keeps every rule the script hands to Azure and answers the log queries.
 */

const ROOT = resolve(__dirname, "../../../..");
const SCRIPT = join(ROOT, "scripts/azure/set-attack-alerts.sh");
const RUNBOOK = "docs/knowledge/runbooks/attacks-on-the-hub.md";
const RULES = [
  "mvhd-signin-failures",
  "mvhd-api-search",
  "mvhd-hidden-file-served",
];

const AZ_STUB = `#!/usr/bin/env bash
case "$*" in
  *"--method put"*)
    while [ $# -gt 0 ]; do
      [ "$1" = --url ] && url="$2"
      [ "$1" = --body ] && body="$2"
      shift
    done
    name="\${url##*/}"
    printf '%s' "$body" > "$STATE/\${name%%\\?*}.json" ;;
  *"actionGroups/mvhd-ops"*) exit "\${NO_GROUP:-0}" ;;
  *"log-analytics query"*)
    [ -z "\${QUERY_FAILS:-}" ] || exit 1
    echo '[{"Slice":"2026-01-02T03:30:00Z","Where":"hub.example.test","Found":"77","Day":"2026-01-02","Asked":"9","Served":"0"}]' ;;
  *"account show"*) echo sub-id ;;
  *"workspace show"*) echo workspace-id ;;
esac
exit 0
`;

interface Rule {
  properties: {
    description: string;
    enabled: boolean;
    scopes: string[];
    evaluationFrequency: string;
    windowSize: string;
    criteria: { allOf: { query: string; threshold: number }[] };
    actions: { actionGroups: string[] };
  };
}

let dir: string;

function run(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync("bash", [SCRIPT, ...args], {
    env: {
      PATH: `${join(dir, "bin")}:${process.env.PATH ?? ""}`,
      HOME: dir,
      STATE: dir,
      ...env,
    },
    encoding: "utf8",
    timeout: 25000,
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

const file = (name: string) => join(dir, `${name}.json`);
const rule = (name: string) =>
  JSON.parse(readFileSync(file(name), "utf8")) as Rule;
const query = (name: string) => rule(name).properties.criteria.allOf[0].query;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "attack-alerts-"));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin/az"), AZ_STUB);
  chmodSync(join(dir, "bin/az"), 0o755);
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("set-attack-alerts.sh apply", () => {
  it("creates nothing when there is nobody to mail", () => {
    const { status, output } = run(["apply"], { NO_GROUP: "1" });
    expect(status).not.toBe(0);
    expect(output).toContain("set-cost-guards.sh");
    expect(RULES.filter((name) => existsSync(file(name)))).toEqual([]);
  });

  it("creates the three rules, switched on and mailing the action group", () => {
    expect(run(["apply"]).status).toBe(0);
    for (const name of RULES) {
      const { properties } = rule(name);
      expect(properties.enabled).toBe(true);
      expect(properties.scopes).toEqual(["workspace-id"]);
      expect(properties.criteria.allOf[0].threshold).toBe(0);
      expect(properties.actions.actionGroups[0]).toMatch(
        /actionGroups\/mvhd-ops$/,
      );
    }
  });

  it("looks back further than the time between two runs, so late lines count", () => {
    for (const name of RULES) {
      expect(rule(name).properties.evaluationFrequency).toBe("PT15M");
      expect(rule(name).properties.windowSize).toBe("PT30M");
    }
  });

  it("names a runbook that exists", () => {
    for (const name of RULES) {
      expect(rule(name).properties.description).toContain(RUNBOOK);
    }
    expect(existsSync(join(ROOT, RUNBOOK))).toBe(true);
  });

  it("counts sign-ins the lockout refused as failed too", () => {
    expect(query("mvhd-signin-failures")).toContain(
      '"user_temporarily_disabled"',
    );
  });

  it("counts different addresses, not requests, so a load test stays quiet", () => {
    expect(query("mvhd-api-search")).toContain("dcount(Path)");
  });

  it("stays quiet when our own tests call every route without a session", () => {
    const limit = Number(query("mvhd-api-search").match(/Found > (\d+)/)![1]);
    const routes = readdirSync(join(ROOT, "ui/src/app/api"), {
      recursive: true,
    }).filter((path) => String(path).endsWith("route.ts")).length;
    expect(routes).toBeGreaterThan(50);
    expect(limit).toBeGreaterThan(routes * 1.5);
  });

  it("recognises hidden files and leaves the hub's own addresses alone", () => {
    const pattern = query("mvhd-hidden-file-served").match(
      /@"\(\?i\)(.+)"/,
    )![1];
    const hidden = new RegExp(pattern, "i");
    for (const path of [
      "/.env",
      "/api/.env.production",
      "/.git/config",
      "/backup.sql",
      "/.aws/credentials",
    ]) {
      expect(path).toMatch(hidden);
    }
    for (const path of [
      "/",
      "/.well-known/openid-configuration",
      "/api/patient/profile",
      "/docs/developer/environment",
      "/_next/static/chunks/main.js",
    ]) {
      expect(path).not.toMatch(hidden);
    }
  });
});

describe("set-attack-alerts.sh check", () => {
  it("lists when each rule would have fired", () => {
    const { status, output } = run(["check", "30"]);
    expect(status).toBe(0);
    for (const name of RULES) {
      expect(output).toContain(`${name}: would have fired in 1 slices`);
    }
    expect(output).toContain("2026-01-02T03:30Z  hub.example.test  77");
  });

  it("fails when a query fails, instead of reporting a quiet week", () => {
    const { status, output } = run(["check"], { QUERY_FAILS: "1" });
    expect(status).toBe(1);
    expect(output).not.toContain("would have fired in");
  });

  it("refuses a number of days it cannot read", () => {
    expect(run(["check", "week"]).status).toBe(64);
  });
});
