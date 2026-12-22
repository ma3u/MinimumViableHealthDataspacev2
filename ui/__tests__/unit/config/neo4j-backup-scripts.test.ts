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
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * The graph's nightly dump (ADR-107), as the scripts wire it:
 *   - offhours.sh stop starts mvhd-neo4j-backup once the apps are stopped,
 *     and only when the job exists;
 *   - offhours.sh start waits while a backup runs, before Neo4j starts;
 *   - 24-neo4j-backup.sh writes a job whose guard, dump and upload run in
 *     that order, with scripts/dump-neo4j.sh embedded, and refuses --run and
 *     --restore while Neo4j runs.
 * The real scripts run with `az` stubbed on PATH; every call lands in a log.
 * (The dump itself is tested against a real Neo4j by hand: runbook
 * docs/knowledge/runbooks/neo4j-backup.md.)
 */

const AZURE = resolve(__dirname, "../../../../scripts/azure");
const STEPS = resolve(__dirname, "../../../../scripts/dump-neo4j.sh");

const RECORDER = `#!/usr/bin/env bash
echo "$(basename "$0") $*" >> "$STATE/all.log"
exit 0
`;

// offhours.sh: enough of Azure for a stop and a start.
const OFFHOURS_AZ = `#!/usr/bin/env bash
echo "az $*" >> "$STATE/all.log"
case "$*" in
  *"containerapp job show --name mvhd-neo4j-backup"*)
    if [ "$BACKUP_EXISTS" = 1 ]; then echo mvhd-neo4j-backup; exit 0; fi
    echo "ResourceNotFound" >&2; exit 3 ;;
  *"job execution list --name mvhd-neo4j-backup"*)
    n=$(cat "$STATE/running" 2>/dev/null || echo 0)
    echo "$n"; [ "$n" -gt 0 ] && echo $((n - 1)) > "$STATE/running"; exit 0 ;;
  *"show --name mvhd-"*"--query name"*|*"container show"*) echo "ResourceNotFound" >&2; exit 3 ;;
  *"containerapp update --name mvhd-ui"*"LIVE_DEMO_OFFLINE=true"*) echo true > "$STATE/ui_flag" ;;
  *"containerapp update --name mvhd-ui"*"LIVE_DEMO_OFFLINE=false"*) echo false > "$STATE/ui_flag" ;;
  *LIVE_DEMO_OFFLINE*) cat "$STATE/ui_flag" ;;
  *minReplicas*) echo 0 ;;
  *"flexible-server show"*) cat "$STATE/pg" ;;
  *"flexible-server stop"*) echo Stopped > "$STATE/pg" ;;
  *"flexible-server start"*) echo Ready > "$STATE/pg" ;;
  *ingress.fqdn*) echo ui.example.test ;;
esac
exit 0
`;

// 24-neo4j-backup.sh: ids for everything, a job that does not exist yet, and
// the YAML it is given kept as JSON next to the log.
const PHASE_AZ = `#!/usr/bin/env bash
echo "az $*" >> "$STATE/all.log"
case "$*" in
  "account show"*) echo sub-123 ;;
  *"containerapp job show"*) echo "ERROR: (ResourceNotFound) was not found" >&2; exit 3 ;;
  *"containerapp job create"*|*"containerapp job update"*)
    f=$(echo "$*" | sed -n 's/.*--yaml \\([^ ]*\\).*/\\1/p')
    python3 -c 'import json, sys, yaml; json.dump(yaml.safe_load(open(sys.argv[1])), open(sys.argv[2], "w"))' \\
      "$f" "$STATE/job-$(ls "$STATE" | grep -c '^job-').json" ;;
  *"runningStatus"*) cat "$STATE/neo4j" ;;
  *"identity show"*"clientId"*) echo client-1 ;;
  *"identity show"*"principalId"*) echo principal-1 ;;
  *"identity.principalId"*) echo ui-principal ;;
  *"--query id"*) echo "/subscriptions/sub-123/resourceGroups/rg-mvhd-dev/providers/x/y" ;;
  *"role assignment list"*) echo assigned ;;
  *"immutabilityPeriodSinceCreationInDays"*) echo 0 ;;
  *"management-policy show"*) echo '{"rules":[{"name":"someone-elses","enabled":true}]}' ;;
  *"management-policy create"*)
    f=$(echo "$*" | sed -n 's/.*--policy @\\([^ ]*\\).*/\\1/p'); cp "$f" "$STATE/policy.json" ;;
esac
exit 0
`;

let dir: string;

function stub(name: string, body: string) {
  writeFileSync(join(dir, name), body);
  chmodSync(join(dir, name), 0o755);
}

// The scripts run with nothing of the caller's environment but PATH and a
// throwaway HOME. Python finds a `pip install --user` package (PyYAML on macOS's
// /usr/bin/python3) through HOME, so the real user base is handed on as
// PYTHONUSERBASE: python3 sees the same packages, nothing else sees the real HOME.
const PYTHON_USER_BASE = spawnSync("python3", ["-m", "site", "--user-base"], {
  encoding: "utf8",
}).stdout?.trim();

function scriptEnv(home: string): Record<string, string> {
  return {
    PATH: `${join(home, "bin")}:${process.env.PATH ?? ""}`,
    HOME: home,
    ...(PYTHON_USER_BASE ? { PYTHONUSERBASE: PYTHON_USER_BASE } : {}),
  };
}

function bash(script: string, args: string[], env: Record<string, string>) {
  const result = spawnSync("bash", [script, ...args], {
    env: {
      ...scriptEnv(dir),
      STATE: dir,
      ...env,
    },
    encoding: "utf8",
    timeout: 30000,
  });
  const log = readFileSync(join(dir, "all.log"), "utf8").trim().split("\n");
  return { status: result.status, stderr: result.stderr, log };
}

const indexOf = (log: string[], fragment: string) =>
  log.findIndex((l) => l.includes(fragment));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "neo4j-backup-"));
  mkdirSync(join(dir, "bin"));
  stub("bin/sleep", "#!/usr/bin/env bash\nexit 0\n");
  stub("bin/curl", "#!/usr/bin/env bash\necho 200\n");
  writeFileSync(join(dir, "all.log"), "");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const SLOW = { timeout: 30_000 };

describe("offhours.sh and the graph's nightly dump (ADR-107)", SLOW, () => {
  function offhours(action: "stop" | "start", env: Record<string, string>) {
    copyFileSync(join(AZURE, "offhours.sh"), join(dir, "offhours.sh"));
    stub("bin/az", OFFHOURS_AZ);
    for (const s of [
      "set-app-power.sh",
      "retire-stale-revisions.sh",
      "restore-keycloak-realm.sh",
      "check-keycloak-health.sh",
    ]) {
      stub(s, RECORDER);
    }
    writeFileSync(join(dir, "pg"), action === "stop" ? "Ready\n" : "Stopped\n");
    writeFileSync(
      join(dir, "ui_flag"),
      action === "stop" ? "false\n" : "true\n",
    );
    return bash(join(dir, "offhours.sh"), [action], env);
  }

  it("starts the backup once the apps, Neo4j among them, are stopped", () => {
    const { status, stderr, log } = offhours("stop", { BACKUP_EXISTS: "1" });
    expect(status, stderr).toBe(0);
    const apps = indexOf(log, "set-app-power.sh stop");
    const job = indexOf(
      log,
      "az containerapp job start --name mvhd-neo4j-backup",
    );
    expect(log[apps]).toContain("mvhd-neo4j");
    expect(job).toBeGreaterThan(apps);
  });

  it("leaves the backup out while the job does not exist", () => {
    const { status, stderr, log } = offhours("stop", { BACKUP_EXISTS: "0" });
    expect(status, stderr).toBe(0);
    expect(indexOf(log, "job start --name mvhd-neo4j-backup")).toBe(-1);
    expect(stderr).toContain("does not exist (24-neo4j-backup.sh)");
  });

  it("waits for a running backup before it starts Neo4j", () => {
    writeFileSync(join(dir, "running"), "2\n");
    const { status, stderr, log } = offhours("start", { BACKUP_EXISTS: "1" });
    expect(status, stderr).toBe(0);
    const polls = log
      .map((l, i) =>
        l.includes("job execution list --name mvhd-neo4j-backup") ? i : -1,
      )
      .filter((i) => i >= 0);
    expect(polls).toHaveLength(3);
    expect(indexOf(log, "set-app-power.sh start")).toBeGreaterThan(
      polls[polls.length - 1],
    );
    expect(stderr).toContain("a Neo4j backup is running");
  });
});

// Asked of python3 as the script will see it (scriptEnv), not as this process
// does: PyYAML in the real HOME's user site would pass here and fail there.
function scriptPythonHasYaml(): boolean {
  const home = mkdtempSync(join(tmpdir(), "neo4j-backup-probe-"));
  try {
    return (
      spawnSync("python3", ["-c", "import yaml"], {
        env: scriptEnv(home),
        encoding: "utf8",
      }).status === 0
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

const hasPyYaml = scriptPythonHasYaml();

describe.skipIf(!hasPyYaml)("24-neo4j-backup.sh (ADR-107)", SLOW, () => {
  function phase(args: string[], neo4j = "Stopped") {
    mkdirSync(join(dir, "scripts/azure"), { recursive: true });
    for (const f of ["24-neo4j-backup.sh", "env.sh"]) {
      copyFileSync(join(AZURE, f), join(dir, "scripts/azure", f));
    }
    copyFileSync(STEPS, join(dir, "scripts/dump-neo4j.sh"));
    stub("bin/az", PHASE_AZ);
    writeFileSync(join(dir, "neo4j"), `${neo4j}\n`);
    return bash(join(dir, "scripts/azure/24-neo4j-backup.sh"), args, {});
  }

  type Container = {
    name: string;
    image: string;
    args: string[];
    env: { name: string; value: string }[];
    resources: { cpu: number; memory: string };
    volumeMounts: { volumeName: string; mountPath: string }[];
  };
  type Job = {
    properties: {
      configuration: {
        triggerType: string;
        registries: { identity: string }[];
      };
      template: {
        initContainers: Container[];
        containers: Container[];
        volumes: { name: string; storageType: string; storageName?: string }[];
      };
    };
  };
  const job = (): Job =>
    JSON.parse(readFileSync(join(dir, "job-0.json"), "utf8")) as Job;
  const all = (j: Job) => [
    ...j.properties.template.initContainers,
    ...j.properties.template.containers,
  ];

  it("guards, dumps and uploads, in that order, on demand only", () => {
    const { status, stderr } = phase([]);
    expect(status, stderr).toBe(0);
    const j = job();
    expect(j.properties.configuration.triggerType).toBe("Manual");
    expect(all(j).map((c) => c.name)).toEqual(["guard", "dump", "upload"]);
    expect(j.properties.template.containers.map((c) => c.name)).toEqual([
      "upload",
    ]);
    const [guard, dump] = all(j);
    expect(guard.args[0]).toContain('if [ "$st" != Stopped ]');
    expect(dump.image).toMatch(/\/neo4j:5\.26\.\d+-community$/);
    expect(dump.args[0]).toContain("dump-neo4j.sh dump /work/dump");
    expect(dump.args[0]).toContain("dump-neo4j.sh verify /work/dump");
    expect(dump.volumeMounts).toContainEqual({
      volumeName: "neo4j-data",
      mountPath: "/data",
    });
  });

  it("embeds this checkout's dump-neo4j.sh, and pulls with its own identity", () => {
    phase([]);
    const dump = all(job())[1];
    const b64 = dump.env.find((e) => e.name === "STEPS_B64")!.value;
    expect(Buffer.from(b64, "base64").toString("utf8")).toBe(
      readFileSync(STEPS, "utf8"),
    );
    expect(job().properties.configuration.registries[0].identity).toMatch(
      /^\/subscriptions\//,
    );
  });

  it("adds up to 2 vCPU and 4 GiB, a valid Container Apps size", () => {
    phase([]);
    const cs = all(job());
    const cpu = cs.reduce((t, c) => t + c.resources.cpu, 0);
    const gib = cs.reduce((t, c) => t + parseFloat(c.resources.memory), 0);
    expect(cpu).toBe(2);
    expect(gib).toBe(4);
  });

  it("writes container bodies bash can parse", () => {
    phase([]);
    for (const c of all(job())) {
      const r = spawnSync("bash", ["-n"], {
        input: c.args[0],
        encoding: "utf8",
      });
      expect(r.status, `${c.name}: ${r.stderr}`).toBe(0);
    }
  });

  it("keeps the account's other lifecycle rules and adds its own", () => {
    phase([]);
    const policy = JSON.parse(
      readFileSync(join(dir, "policy.json"), "utf8"),
    ) as { rules: { name: string; definition?: unknown }[] };
    expect(policy.rules.map((r) => r.name)).toEqual([
      "someone-elses",
      "mvhd-neo4j-backup-daily",
      "mvhd-neo4j-backup-monthly",
      "mvhd-neo4j-backup-pre-restore",
    ]);
    expect(JSON.stringify(policy.rules[1].definition)).toContain(
      '"prefixMatch":["neo4j-backup/daily/"]',
    );
  });

  it("refuses --restore without --yes, and while Neo4j runs", () => {
    const noYes = phase(["--restore", "daily/2026-11-30T191512Z"]);
    expect(noYes.status).toBe(1);
    expect(noYes.stderr).toContain("add --yes");
    const live = phase(
      ["--restore", "daily/2026-11-30T191512Z", "--yes"],
      "Running",
    );
    expect(live.status).toBe(1);
    expect(live.stderr).toContain("is Running");
    expect(readdirSync(dir).filter((f) => f.startsWith("job-"))).toEqual([]);
  });

  it("refuses a --restore prefix that is not a dump's", () => {
    const r = phase(["--restore", "../neo4j-data", "--yes"]);
    expect(r.status).toBe(64);
  });
});
