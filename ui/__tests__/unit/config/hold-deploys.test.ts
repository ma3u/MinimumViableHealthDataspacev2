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
import { describe, it, expect, afterAll } from "vitest";
import { spawn } from "node:child_process";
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
 * `hold-deploys.sh wait` keeps a deploy back while a load test runs, for up to
 * three hours, and its Azure login has to last that long. On 2026-12-30 it did
 * not: the deploy that waited for the soak test failed after 51 minutes (#1578).
 *
 * Time is a file that the stubbed `sleep` moves on. The stubbed `az` behaves as
 * Azure CLI 2.94 does: an access token lasts 60 minutes and is renewed in its
 * last five, from the GitHub token of the last login, which lasts five minutes;
 * a new login keeps an access token that is still good, and only `az account
 * clear` drops it.
 */

const HOLD = resolve(__dirname, "../../../../scripts/azure/hold-deploys.sh");

const AZ_STUB = `#!/usr/bin/env bash
now=$(<"$STATE/now")
echo "$now az $1 $2" >> "$STATE/log"
renew() {
  token=-99999
  [ ! -f "$STATE/token" ] || token=$(<"$STATE/token")
  [ $((now - token)) -lt 3300 ] && return 0
  if [ $((now - $(<"$STATE/assertion"))) -ge 300 ]; then
    echo "ERROR: AADSTS700024: Client assertion is not within its valid time range." >&2
    return 1
  fi
  echo "$now" > "$STATE/token"
}
case "$*" in
  "account clear"*) rm -f "$STATE/token" ;;
  "account set"*) ;;
  login*) echo "$now" > "$STATE/assertion"; renew ;;
  *"job execution list"*)
    renew || exit 1
    [ "$now" -ge "$RUN_ENDS" ] || printf 'mvhd-load-test-abc\\t%s\\n' "$(date -u +%Y-%m-%dT%H:%M:%S)"
    ;;
esac
`;

const STUBS: Record<string, string> = {
  sleep:
    '#!/usr/bin/env bash\necho $(($(<"$STATE/now") + $1)) > "$STATE/now"\n',
  // No marker of a run from the laptop.
  gh: "#!/usr/bin/env bash\nexit 0\n",
  // The runner's OIDC endpoint. OIDC_DOWN: it gives no token.
  curl: `#!/usr/bin/env bash
[ -z "$OIDC_DOWN" ] || exit 22
echo '{"value":"github-token"}'
`,
};

const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** Starts four minutes after the job's own login, as a deploy does. */
async function wait(
  runEndsAfterMinutes: number,
  env: Record<string, string> = {},
  az = AZ_STUB,
) {
  const dir = mkdtempSync(join(tmpdir(), "hold-deploys-"));
  dirs.push(dir);
  for (const [name, body] of Object.entries({ ...STUBS, az })) {
    writeFileSync(join(dir, name), body);
    chmodSync(join(dir, name), 0o755);
  }
  writeFileSync(join(dir, "log"), "");
  writeFileSync(join(dir, "now"), "240\n");
  writeFileSync(join(dir, "token"), "0\n");
  writeFileSync(join(dir, "assertion"), "0\n");
  const child = spawn("bash", [HOLD, "wait"], {
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      STATE: dir,
      RUN_ENDS: String(runEndsAfterMinutes * 60),
      GITHUB_REPOSITORY: "example/repo",
      ACTIONS_ID_TOKEN_REQUEST_URL: "https://oidc.example.org/?v=1",
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: "request-token",
      AZURE_CLIENT_ID: "client",
      AZURE_TENANT_ID: "tenant",
      AZURE_SUBSCRIPTION_ID: "subscription",
      ...env,
    },
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const status = await new Promise((done) => child.on("close", done));
  const read = (f: string) => Number(readFileSync(join(dir, f), "utf8"));
  return {
    status,
    output,
    minutes: read("now") / 60,
    tokenAge: () => (read("now") - read("token")) / 60,
    log: readFileSync(join(dir, "log"), "utf8"),
  };
}

const SLOW = { timeout: 60_000 };

// Each case has its own directory, so they run at the same time.
describe.concurrent("hold-deploys.sh wait", SLOW, () => {
  it("outlasts the hour of an Azure login without one failed read", async () => {
    const { status, output, minutes, tokenAge } = await wait(70);
    expect(status, output).toBe(0);
    expect(output).toContain("no load test runs");
    expect(output).not.toContain("::warning::");
    expect(minutes).toBeGreaterThanOrEqual(70);
    // The steps after it deploy with this login.
    expect(tokenAge()).toBe(0);
  });

  it("logs in again when a read fails", async () => {
    // Access tokens of 200 s: the third look finds the login dead.
    const { status, output } = await wait(
      10,
      {},
      AZ_STUB.replace("-lt 3300", "-lt 200"),
    );
    expect(status, output).toBe(0);
    expect(output).toContain("read 1 of the load test hold failed");
    expect(output).not.toContain("read 2 of the load test hold failed");
  });

  it("keeps the old login when GitHub gives no token", async () => {
    const { status, output, log } = await wait(32, { OIDC_DOWN: "1" });
    expect(status, output).toBe(0);
    expect(output).toContain("could not fetch a GitHub OIDC token");
    expect(log).not.toContain("account clear");
  });

  it("stops the deploy when the hold stays unreadable", async () => {
    const { status, output } = await wait(70, { OIDC_DOWN: "1" });
    expect(status, output).toBe(1);
    expect(output).toContain("could not be read 3 times in a row");
  });
});
