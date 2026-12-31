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
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";

/**
 * "Unit Tests" is a required check, and the pre-push hook runs only the tests a
 * change reaches (#1578). So the job must not be green while a test job failed
 * or never ran. The real scripts of test.yml run here.
 */

interface Step {
  id?: string;
  run?: string;
}
interface Job {
  name: string;
  needs?: string | string[];
  if?: string;
  steps: Step[];
}
const WORKFLOW = parse(
  readFileSync(
    resolve(__dirname, "../../../../.github/workflows/test.yml"),
    "utf8",
  ),
) as {
  on: { push: { paths: string[] }; pull_request: { paths?: string[] } };
  jobs: Record<string, Job>;
};
const SUMMARY = WORKFLOW.jobs["unit-tests"];
const NEEDS = SUMMARY.needs as string[];

function summary(
  results: Record<string, string>,
  { tests = "true", confcom = "false" } = {},
) {
  const needs = Object.fromEntries(
    NEEDS.map((job) => [
      job,
      {
        result:
          results[job] ??
          (job === "confcom-measurement" && confcom === "false"
            ? "skipped"
            : "success"),
      },
    ]),
  );
  return spawnSync("bash", ["-c", SUMMARY.steps[0].run!], {
    env: {
      PATH: process.env.PATH ?? "",
      TESTS: tests,
      CONFCOM: confcom,
      RESULTS: JSON.stringify(needs),
    },
    encoding: "utf8",
  });
}

describe("the required check Unit Tests", () => {
  it("reports on every pull request", () => {
    expect(SUMMARY.name).toBe("Unit Tests");
    expect(SUMMARY.if).toBe("always()");
    expect(WORKFLOW.on.pull_request.paths).toBeUndefined();
  });

  it("waits for every job but the scans", () => {
    const others = Object.keys(WORKFLOW.jobs).filter(
      (job) => job !== "unit-tests" && job !== "trivy-scan",
    );
    expect([...NEEDS].sort()).toEqual(others.sort());
  });

  it("is green when every test job is", () => {
    expect(summary({}).status).toBe(0);
  });

  it.each(["failure", "cancelled", "skipped"])(
    "is red when the UI tests end as %s",
    (result) => {
      const run = summary({ "ui-tests": result });
      expect(run.status).toBe(1);
      expect(run.stdout).toContain("Not green: ui-tests");
    },
  );

  it("is green when the change touches nothing that is tested here", () => {
    const skipped = Object.fromEntries(
      NEEDS.filter((job) => job !== "changes").map((job) => [job, "skipped"]),
    );
    expect(summary(skipped, { tests: "false" }).status).toBe(0);
  });

  it("is red when the look at the changed paths failed", () => {
    const run = summary(
      Object.fromEntries(
        NEEDS.map((job) => [job, job === "changes" ? "failure" : "skipped"]),
      ),
      { tests: "", confcom: "" },
    );
    expect(run.status).toBe(1);
  });
});

describe("the paths a pull request is tested for", () => {
  const script = WORKFLOW.jobs.changes.steps.find((s) => s.id === "diff")!.run!;
  const pattern = new RegExp(
    script.match(/!= pull_request \] \|\| grep -qE '([^']+)'/)![1],
  );

  it.each(WORKFLOW.on.push.paths)("include %s, as a push does", (glob) => {
    expect(glob.replace("**", "some/file.ts")).toMatch(pattern);
  });

  it.each(["docs/gotchas.md", "neo4j/seed.sh", "docs/ui/notes.md"])(
    "leave out %s",
    (file) => {
      expect(file).not.toMatch(pattern);
    },
  );
});
