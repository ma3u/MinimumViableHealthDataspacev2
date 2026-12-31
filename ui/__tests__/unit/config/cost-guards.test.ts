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
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * Azure refuses another start date for a budget that exists, so the script
 * worked in the month it created the budget and failed in every later one.
 * The real scripts/azure/set-cost-guards.sh runs here with `az` stubbed.
 */

const ROOT = resolve(__dirname, "../../../..");
const SCRIPT = join(ROOT, "scripts/azure/set-cost-guards.sh");

const AZ_STUB = `#!/usr/bin/env bash
case "$*" in
  *"--method put"*"budgets/mvhd-monthly"*)
    while [ $# -gt 0 ]; do
      [ "$1" = --body ] && printf '%s' "$2" > "$STATE/budget.json"
      shift
    done ;;
  *"--method get"*"Microsoft.Consumption/budgets?"*)
    [ -z "\${READ_FAILS:-}" ] || exit 1
    echo "\${BUDGET_START:-}" ;;
  *"dailyQuotaGb -o tsv"*) echo -1.0 ;;
  *"account show"*) echo sub-id ;;
  *"workspace show"*) echo workspace-id ;;
esac
exit 0
`;

let dir: string;

function run(env: Record<string, string> = {}) {
  return spawnSync("bash", [SCRIPT, "1000"], {
    env: {
      PATH: `${join(dir, "bin")}:${process.env.PATH ?? ""}`,
      HOME: dir,
      STATE: dir,
      ...env,
    },
    encoding: "utf8",
    timeout: 25000,
  }).status;
}

const budgetFile = () => join(dir, "budget.json");
const startDate = () =>
  (
    JSON.parse(readFileSync(budgetFile(), "utf8")) as {
      properties: { timePeriod: { startDate: string } };
    }
  ).properties.timePeriod.startDate;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cost-guards-"));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin/az"), AZ_STUB);
  chmodSync(join(dir, "bin/az"), 0o755);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("set-cost-guards.sh and the budget", () => {
  it("keeps the start date of a budget that exists", () => {
    expect(run({ BUDGET_START: "2020-03-01T00:00:00Z" })).toBe(0);
    expect(startDate()).toBe("2020-03-01T00:00:00Z");
  });

  it("starts a new budget on the first of this month", () => {
    expect(run()).toBe(0);
    expect(startDate()).toMatch(/^20\d\d-\d\d-01T00:00:00Z$/);
  });

  it("writes no budget when it cannot tell whether one exists", () => {
    expect(run({ READ_FAILS: "1" })).not.toBe(0);
    expect(existsSync(budgetFile())).toBe(false);
  });
});
