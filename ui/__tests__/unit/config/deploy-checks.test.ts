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
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * The two checks a deploy makes on the hub, with `curl` and `sleep` stubbed.
 * On 2026-12-29 one request without an answer turned a deploy red with "realm
 * is not being served" while the hub was switched off, and every deploy at
 * night waited five minutes for a page that could not come (#1578).
 *
 * `answers` is a list of "status body" lines, one per request, the last one
 * repeated. 000 is a request without an answer: curl prints 000 and fails.
 */

const AZURE = resolve(__dirname, "../../../../scripts/azure");
const STOPPED = "404 <title>Azure Container App - Unavailable</title>";
const NOTICE = '503 {"error":"offline","staticSite":"https://example.org/"}';

const CURL_STUB = `#!/usr/bin/env bash
out="" format="" url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift ;;
    -w) format="$2"; shift ;;
    -m) shift ;;
    -*) ;;
    *) url="$1" ;;
  esac
  shift
done
echo "$url" >> "$STATE/requests"
n=$(wc -l < "$STATE/requests")
line=$(sed -n "$((n))p" "$STATE/answers")
[ -n "$line" ] || line=$(tail -n 1 "$STATE/answers")
[ "\${line%% *}" = 000 ] || echo "\${line#* }" > "\${out:-/dev/stdout}"
[ -z "$format" ] || printf '%s' "\${line%% *}"
[ "\${line%% *}" != 000 ]
`;

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "deploy-checks-"));
  for (const [name, body] of [
    ["curl", CURL_STUB],
    ["sleep", '#!/usr/bin/env bash\necho "$1" >> "$STATE/sleeps"\n'],
  ]) {
    writeFileSync(join(dir, name), body);
    chmodSync(join(dir, name), 0o755);
  }
  writeFileSync(join(dir, "requests"), "");
  writeFileSync(join(dir, "sleeps"), "");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(script: string, args: string[], answers: string[]) {
  writeFileSync(join(dir, "answers"), answers.join("\n") + "\n");
  const { status, stdout, stderr } = spawnSync(
    "bash",
    [join(AZURE, script), ...args],
    {
      encoding: "utf8",
      env: { ...process.env, STATE: dir, PATH: `${dir}:${process.env.PATH}` },
    },
  );
  const lines = (f: string) =>
    readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean);
  return {
    status,
    output: stdout + stderr,
    requests: lines("requests"),
    sleeps: lines("sleeps"),
  };
}

const SLOW = { timeout: 30_000 };

// Requests: discovery first, then authorize.
describe("check-keycloak-health.sh", SLOW, () => {
  const health = (...answers: string[]) =>
    run("check-keycloak-health.sh", ["https://auth.example.org"], answers);

  it.each([
    ["healthy", 0, ["200 {}", "400 invalid client"]],
    ["realm missing", 1, ["404 {}", "404 Realm does not exist"]],
    ["not served", 1, ["500 {}", "400 invalid client"]],
    ["database gone", 2, ["200 {}", "500 error"]],
    ["stopped", 4, [STOPPED]],
  ])("reports %s with exit %i, asking once", (_name, code, answers) => {
    const { status, output, requests } = health(...answers);
    expect(status, output).toBe(code);
    expect(requests).toHaveLength(2);
  });

  it("asks again when one request gets no answer", () => {
    const lostFirst = health("000 -", STOPPED);
    expect(lostFirst.status, lostFirst.output).toBe(4);
  });

  it("asks again when the sign-in request gets no answer", () => {
    const { status, output } = health(STOPPED, "000 -", STOPPED);
    expect(status, output).toBe(4);
    expect(output).not.toContain("000");
  });

  it("says that Keycloak did not answer, not that the realm is missing", () => {
    const { status, output, requests } = health("000 -");
    expect(status, output).toBe(3);
    expect(output).toContain("did not answer");
    expect(requests).toHaveLength(6);
  });
});

describe("wait-for-ui.sh", SLOW, () => {
  const wait = (...answers: string[]) =>
    run("wait-for-ui.sh", ["https://ui.example.org"], answers);

  it("ends at the first 200", () => {
    const { status, output, sleeps } = wait("000 -", "200 home");
    expect(status, output).toBe(0);
    expect(output).toContain("UI is healthy");
    expect(sleeps).toHaveLength(1);
  });

  it("ends at once when the UI shows the offline notice", () => {
    const { status, output, requests, sleeps } = wait("503 offline", NOTICE);
    expect(status, output).toBe(0);
    expect(output).toContain("outside office hours");
    expect(requests[1]).toBe("https://ui.example.org/api/graph");
    expect(sleeps).toHaveLength(0);
  });

  it("goes on after a 503 without the notice, and warns at the end", () => {
    const { status, output, sleeps } = wait("503 no healthy upstream");
    expect(status, output).toBe(0);
    expect(output).toContain("::warning::UI did not return 200");
    expect(sleeps).toHaveLength(30);
  });
});
