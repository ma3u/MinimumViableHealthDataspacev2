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
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * scripts/azure/offhours.sh stops and starts the two SPE workspaces, ACI
 * confidential container groups mvhd-spe-1 and mvhd-spe-2, and the access
 * body's Trustee (mvhd-trustee on ACA) with the rest of the stack (ADR-053,
 * ADR-069), and only once 21-aci-confidential-spe.sh has created them:
 *   - stop: both groups first, in order, then the apps, Trustee among them;
 *   - start: Trustee first; the groups stay stopped and start on demand
 *     (ADR-072), unless SPE_START_WITH_STACK=true restores the old start of
 *     both, in order, after the core apps;
 *   - idle-stop: stops a running group whose last query and start are both
 *     older than SPE_IDLE_STOP_MINUTES (ADR-072).
 * A group or app that does not exist is left out, so the evening stop never
 * fails on a missing resource.
 *
 * The real script runs with `az`, `curl` and `sleep` stubbed on PATH and the
 * scripts it calls replaced by recorders; every call lands in one log, in
 * the order it was made.
 */

const OFFHOURS = resolve(__dirname, "../../../../scripts/azure/offhours.sh");

const AZ_STUB = `#!/usr/bin/env bash
echo "az $*" >> "$STATE/all.log"
name=$(echo "$*" | sed -n 's/.*--name \\([^ ]*\\).*/\\1/p')
case "$*" in
  *"container show"*"instanceView.state"*)
    cat "$STATE/state-$name" 2>/dev/null; exit 0 ;;
  *"container show"*"currentState.startTime"*)
    cat "$STATE/start-$name" 2>/dev/null; exit 0 ;;
  *"container show --name mvhd-spe-"*)
    for g in $SPE_GROUPS_EXIST; do
      case "$*" in *"--name $g "*) echo "$g"; exit 0 ;; esac
    done
    echo "ResourceNotFound" >&2; exit 3 ;;
  *"containerapp show --name mvhd-cfm-"*)
    for a in $CFM_APPS_EXIST; do
      case "$*" in *"--name $a "*) echo "$a"; exit 0 ;; esac
    done
    echo "ResourceNotFound" >&2; exit 3 ;;
  *"containerapp show --name mvhd-trustee"*)
    if [ "$TRUSTEE_EXISTS" = 1 ]; then echo mvhd-trustee; exit 0; fi
    echo "ResourceNotFound" >&2; exit 3 ;;
  *"containerapp show --name mvhd-matchbox"*)
    if [ "$MATCHBOX_EXISTS" = 1 ]; then echo mvhd-matchbox; exit 0; fi
    echo "ResourceNotFound" >&2; exit 3 ;;
  *"containerapp show --name mvhd-dataplane"*)
    if [ "$DATAPLANE_EXISTS" = 1 ]; then echo mvhd-dataplane; exit 0; fi
    echo "ResourceNotFound" >&2; exit 3 ;;
  *"containerapp show --name mvhd-eudi-verifier"*)
    if [ "$VERIFIER_EXISTS" = 1 ]; then echo mvhd-eudi-verifier; exit 0; fi
    echo "ResourceNotFound" >&2; exit 3 ;;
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
const RECORDER = `#!/usr/bin/env bash
echo "$(basename "$0") $*" >> "$STATE/all.log"
exit 0
`;

let dir: string;

function run(
  action: "stop" | "start" | "idle-stop",
  opts: {
    groups: string[];
    trustee: boolean;
    cfm?: string[];
    matchbox?: boolean;
    dataplane?: boolean;
    verifier?: boolean;
    env?: Record<string, string>;
  },
) {
  writeFileSync(join(dir, "pg"), action === "stop" ? "Ready\n" : "Stopped\n");
  writeFileSync(join(dir, "ui_flag"), action === "stop" ? "false\n" : "true\n");
  const result = spawnSync("bash", [join(dir, "offhours.sh"), action], {
    env: {
      PATH: `${join(dir, "bin")}:${process.env.PATH ?? ""}`,
      HOME: dir,
      STATE: dir,
      SPE_GROUPS_EXIST: opts.groups.join(" "),
      TRUSTEE_EXISTS: opts.trustee ? "1" : "0",
      CFM_APPS_EXIST: (opts.cfm ?? []).join(" "),
      MATCHBOX_EXISTS: opts.matchbox ? "1" : "0",
      DATAPLANE_EXISTS: opts.dataplane ? "1" : "0",
      VERIFIER_EXISTS: opts.verifier ? "1" : "0",
      ...(opts.env ?? {}),
    },
    encoding: "utf8",
    timeout: 30000,
  });
  const log = readFileSync(join(dir, "all.log"), "utf8").trim().split("\n");
  return { status: result.status, stderr: result.stderr, log };
}

const indexOf = (log: string[], fragment: string) =>
  log.findIndex((l) => l.includes(fragment));

/** The app names a recorded call was given, without the script and verb. */
function appsOf(log: string[], prefix: string): string[] {
  const line = log.find((c) => c.startsWith(prefix));
  expect(line, `no call starting "${prefix}"`).toBeDefined();
  return line!.slice(prefix.length).trim().split(/\s+/);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "offhours-spe-"));
  const bin = join(dir, "bin");
  spawnSync("mkdir", ["-p", bin]);
  copyFileSync(OFFHOURS, join(dir, "offhours.sh"));
  const stubs: Record<string, string> = {
    "bin/az": AZ_STUB,
    // The proxy's /spe/status answers from a file, or not at all.
    "bin/curl":
      '#!/usr/bin/env bash\ncase "$*" in *"/spe/status"*) [ -f "$STATE/spe_status" ] || exit 7; cat "$STATE/spe_status" ;; *) echo 200 ;; esac\n',
    "bin/sleep": "#!/usr/bin/env bash\nexit 0\n",
    "set-app-power.sh": RECORDER,
    "retire-stale-revisions.sh": RECORDER,
    "restore-keycloak-realm.sh": RECORDER,
    "check-keycloak-health.sh": RECORDER,
  };
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(join(dir, name), body);
    chmodSync(join(dir, name), 0o755);
  }
  writeFileSync(join(dir, "all.log"), "");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/**
 * Each run spawns bash and a few dozen stubbed calls; under the full
 * parallel suite one start took 7 s, past Vitest's default 5 s.
 */
const SLOW = { timeout: 30_000 };

const BOTH = { groups: ["mvhd-spe-1", "mvhd-spe-2"], trustee: true };
const NONE = { groups: [], trustee: false };

describe("offhours.sh and the SPE workspaces on ACI (ADR-069)", SLOW, () => {
  it("stops both groups, in order, before the apps, and Trustee with the apps", () => {
    const { status, stderr, log } = run("stop", BOTH);
    expect(status, stderr).toBe(0);
    const one = indexOf(log, "az container stop --name mvhd-spe-1");
    const two = indexOf(log, "az container stop --name mvhd-spe-2");
    const apps = indexOf(log, "set-app-power.sh stop");
    expect(one).toBeGreaterThan(-1);
    expect(two).toBeGreaterThan(one);
    expect(apps).toBeGreaterThan(two);
    const stopped = appsOf(log, "set-app-power.sh stop");
    expect(stopped).toContain("mvhd-trustee");
    expect(stopped.indexOf("mvhd-trustee")).toBeGreaterThan(
      stopped.indexOf("mvhd-neo4j-proxy"),
    );
  });

  it("starts Trustee first and leaves both groups stopped: they start on demand (ADR-072)", () => {
    const { status, stderr, log } = run("start", BOTH);
    expect(status, stderr).toBe(0);
    const core = appsOf(log, "set-app-power.sh start");
    expect(core[0]).toBe("mvhd-trustee");
    expect(core).toContain("mvhd-neo4j-proxy");
    expect(log.filter((l) => / container start /.test(l))).toEqual([]);
    expect(stderr).toContain("they start on demand (ADR-072)");
  });

  it("starts both groups, in order, after Trustee, with SPE_START_WITH_STACK=true", () => {
    const { status, stderr, log } = run("start", {
      ...BOTH,
      env: { SPE_START_WITH_STACK: "true" },
    });
    expect(status, stderr).toBe(0);
    const core = appsOf(log, "set-app-power.sh start");
    expect(core[0]).toBe("mvhd-trustee");
    const coreAt = indexOf(log, "set-app-power.sh start");
    const one = indexOf(log, "az container start --name mvhd-spe-1");
    const two = indexOf(log, "az container start --name mvhd-spe-2");
    expect(one).toBeGreaterThan(coreAt);
    expect(two).toBeGreaterThan(one);
  });

  it("stops only the group that exists", () => {
    const { status, stderr, log } = run("stop", {
      groups: ["mvhd-spe-2"],
      trustee: true,
    });
    expect(status, stderr).toBe(0);
    expect(indexOf(log, "az container stop --name mvhd-spe-1")).toBe(-1);
    expect(indexOf(log, "az container stop --name mvhd-spe-2")).toBeGreaterThan(
      -1,
    );
  });

  it("does nothing to SPEs or Trustee while they do not exist, on stop", () => {
    const { status, stderr, log } = run("stop", NONE);
    expect(status, stderr).toBe(0);
    expect(log.filter((l) => / container (stop|start) /.test(l))).toEqual([]);
    const stopped = appsOf(log, "set-app-power.sh stop");
    expect(stopped).not.toContain("mvhd-trustee");
    expect(stopped).toContain("mvhd-neo4j");
  });

  it("does nothing to SPEs or Trustee while they do not exist, on start", () => {
    const { status, stderr, log } = run("start", NONE);
    expect(status, stderr).toBe(0);
    expect(log.filter((l) => / container (stop|start) /.test(l))).toEqual([]);
    expect(appsOf(log, "set-app-power.sh start")).not.toContain("mvhd-trustee");
    expect(appsOf(log, "set-app-power.sh start")).toContain("mvhd-neo4j-proxy");
  });
});

/** The nine apps #927 deleted on 2026-11-09: CFM's managers, agents and shim, JAD's data planes. */
const RETIRED = [
  "mvhd-cfm-obagent",
  "mvhd-cfm-regagent",
  "mvhd-cfm-edcvagent",
  "mvhd-cfm-kcagent",
  "mvhd-cfm-cp-shim",
  "mvhd-provision-mgr",
  "mvhd-tenant-mgr",
  "mvhd-dp-omop",
  "mvhd-dp-fhir",
];

describe("offhours.sh on EDC 1.0 (ADR-078, #927)", SLOW, () => {
  it("stops siglet before the control plane, and names none of the deleted 0.18 apps", () => {
    const { status, stderr, log } = run("stop", NONE);
    expect(status, stderr).toBe(0);
    const stopped = appsOf(log, "set-app-power.sh stop");
    expect(stopped).toContain("mvhd-siglet");
    expect(stopped.indexOf("mvhd-siglet")).toBeLessThan(
      stopped.indexOf("mvhd-controlplane"),
    );
    for (const app of RETIRED) expect(stopped).not.toContain(app);
  });

  it("starts the four EDC 1.0 apps and none of the deleted ones", () => {
    const { status, stderr, log } = run("start", NONE);
    expect(status, stderr).toBe(0);
    const started = log
      .filter((l) => l.startsWith("set-app-power.sh start"))
      .flatMap((l) =>
        l.slice("set-app-power.sh start".length).trim().split(/\s+/),
      );
    for (const app of RETIRED) expect(started).not.toContain(app);
    expect(started).toEqual(
      expect.arrayContaining([
        "mvhd-controlplane",
        "mvhd-siglet",
        "mvhd-identityhub",
        "mvhd-issuerservice",
      ]),
    );
  });
});

/**
 * The push data plane beside siglet (ADR-095) stops and starts with the stack
 * once 23-dataplane.sh has created it: it stops before every app it calls and
 * starts after the EDC apps. Its broker, an Event Hubs namespace, is not in
 * the schedule: it cannot be stopped (ADR-096).
 */
describe("offhours.sh and the push data plane (ADR-095)", SLOW, () => {
  it("stops the data plane first, before the control plane and the proxy", () => {
    const { status, stderr, log } = run("stop", { ...NONE, dataplane: true });
    expect(status, stderr).toBe(0);
    const stopped = appsOf(log, "set-app-power.sh stop");
    expect(stopped[0]).toBe("mvhd-dataplane");
    expect(stopped).toContain("mvhd-controlplane");
    expect(stopped).toContain("mvhd-neo4j-proxy");
  });

  it("starts the data plane after the EDC apps", () => {
    const { status, stderr, log } = run("start", { ...NONE, dataplane: true });
    expect(status, stderr).toBe(0);
    const edc = indexOf(log, "set-app-power.sh start mvhd-controlplane");
    const dp = indexOf(log, "set-app-power.sh start mvhd-dataplane");
    expect(edc).toBeGreaterThan(-1);
    expect(dp).toBeGreaterThan(edc);
  });

  it("leaves the data plane out while it does not exist", () => {
    for (const action of ["stop", "start"] as const) {
      const { status, stderr, log } = run(action, NONE);
      expect(status, stderr).toBe(0);
      expect(
        log.filter((l) => /set-app-power.*mvhd-dataplane/.test(l)),
      ).toEqual([]);
    }
  });

  it("never touches the Event Hubs namespace", () => {
    for (const action of ["stop", "start"] as const) {
      const { log } = run(action, { ...NONE, dataplane: true });
      expect(log.filter((l) => /eventhubs/.test(l))).toEqual([]);
    }
  });
});

/** 2026-11-02T10:00:00Z, the "now" of every idle-stop run below. */
const NOW = 1793613600;
const iso = (secondsBeforeNow: number) =>
  new Date((NOW - secondsBeforeNow) * 1000).toISOString();

function group(name: string, state: string, startedSecondsAgo?: number) {
  writeFileSync(join(dir, `state-${name}`), `${state}\n`);
  if (startedSecondsAgo !== undefined) {
    writeFileSync(join(dir, `start-${name}`), `${iso(startedSecondsAgo)}\n`);
  }
}

function proxyStatus(
  lastQueried: Record<string, number | null>,
  staged: Record<string, number | null> = {},
) {
  writeFileSync(
    join(dir, "spe_status"),
    JSON.stringify({
      environment: "azure",
      spes: Object.entries(lastQueried).map(([id, ago]) => ({
        id,
        lastQueriedAt: ago === null ? null : iso(ago),
        stagedImports: staged[id] ?? 0,
      })),
    }),
  );
}

const idle = (env: Record<string, string> = {}) =>
  run("idle-stop", { ...BOTH, env: { OFFHOURS_NOW: String(NOW), ...env } });

const stops = (log: string[]) =>
  log
    .filter((l) => l.startsWith("az container stop"))
    .map((l) => /--name (\S+)/.exec(l)?.[1]);

describe(
  "offhours.sh idle-stop: a workspace nobody queries stops itself (ADR-072)",
  SLOW,
  () => {
    it("stops the group idle for 30 minutes and keeps the one queried 10 minutes ago", () => {
      group("mvhd-spe-1", "Running", 2 * 3600);
      group("mvhd-spe-2", "Running", 2 * 3600);
      proxyStatus({ "SPE-1": 10 * 60, "SPE-2": 45 * 60 });
      const { status, stderr, log } = idle();
      expect(status, stderr).toBe(0);
      expect(stops(log)).toEqual(["mvhd-spe-2"]);
      expect(stderr).toContain(
        "mvhd-spe-1: last used 10 min ago, keeps running",
      );
    });

    it("keeps a group whose staging area holds imports for the access body", () => {
      // 2026-12-07: SPE-1 idle 30 minutes was stopped with three staged
      // imports in memory, and they were gone.
      group("mvhd-spe-1", "Running", 2 * 3600);
      group("mvhd-spe-2", "Running", 2 * 3600);
      proxyStatus(
        { "SPE-1": 45 * 60, "SPE-2": 45 * 60 },
        { "SPE-1": 3, "SPE-2": null },
      );
      const { status, stderr, log } = idle();
      expect(status, stderr).toBe(0);
      expect(stops(log)).toEqual(["mvhd-spe-2"]);
      expect(stderr).toContain(
        "mvhd-spe-1: 3 staged import(s) wait for the access body, keeps running",
      );
    });

    it("keeps a group started on demand 5 minutes ago that nobody has queried yet", () => {
      group("mvhd-spe-1", "Running", 5 * 60);
      group("mvhd-spe-2", "Stopped");
      proxyStatus({ "SPE-1": null, "SPE-2": null });
      const { status, stderr, log } = idle();
      expect(status, stderr).toBe(0);
      expect(stops(log)).toEqual([]);
      expect(stderr).toContain("mvhd-spe-2: Stopped, nothing to stop");
    });

    it("lets the start time decide when the proxy does not answer", () => {
      group("mvhd-spe-1", "Running", 3600);
      group("mvhd-spe-2", "Running", 10 * 60);
      const { status, stderr, log } = idle();
      expect(status, stderr).toBe(0);
      expect(stops(log)).toEqual(["mvhd-spe-1"]);
      expect(stderr).toContain("did not answer");
    });

    it("follows SPE_IDLE_STOP_MINUTES, and 0 turns it off", () => {
      group("mvhd-spe-1", "Running", 3600);
      group("mvhd-spe-2", "Running", 3600);
      proxyStatus({ "SPE-1": 20 * 60, "SPE-2": 5 * 60 });
      expect(stops(idle({ SPE_IDLE_STOP_MINUTES: "15" }).log)).toEqual([
        "mvhd-spe-1",
      ]);
      writeFileSync(join(dir, "all.log"), "");
      expect(stops(idle({ SPE_IDLE_STOP_MINUTES: "0" }).log)).toEqual([]);
    });

    it("leaves a running group without a start time alone, with a warning", () => {
      group("mvhd-spe-1", "Running");
      group("mvhd-spe-2", "Stopped");
      proxyStatus({ "SPE-1": null });
      const { status, stderr, log } = idle();
      expect(status, stderr).toBe(0);
      expect(stops(log)).toEqual([]);
      expect(stderr).toContain("no start time: left running");
    });

    it("stops nothing on a keep-up date, as the evening stop does", () => {
      group("mvhd-spe-1", "Running", 3600);
      group("mvhd-spe-2", "Running", 3600);
      const today = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Berlin",
      }).format(new Date());
      const { status, stderr, log } = idle({ KEEP_UP_DATES: today });
      expect(status, stderr).toBe(0);
      expect(stops(log)).toEqual([]);
      expect(stderr).toContain("no idle stop");
    });
  },
);

/**
 * The CFM apps from the fork (ADR-088) read Postgres and NATS: they stop
 * first, agents before managers, and start after the EDC apps, managers
 * before agents. Only those that exist; none of them is the case above.
 */
describe("offhours.sh and the CFM apps (ADR-088)", SLOW, () => {
  const CFM = ["mvhd-cfm-pmanager", "mvhd-cfm-tmanager", "mvhd-cfm-agents"];

  it("stops the CFM apps first, agents before managers", () => {
    const { status, stderr, log } = run("stop", { ...NONE, cfm: CFM });
    expect(status, stderr).toBe(0);
    const stopped = appsOf(log, "set-app-power.sh stop");
    expect(stopped.slice(0, 3)).toEqual([
      "mvhd-cfm-agents",
      "mvhd-cfm-tmanager",
      "mvhd-cfm-pmanager",
    ]);
    expect(stopped).toContain("mvhd-nats");
  });

  it("starts the CFM apps after the EDC apps, managers before agents", () => {
    const { status, stderr, log } = run("start", { ...NONE, cfm: CFM });
    expect(status, stderr).toBe(0);
    const edc = indexOf(log, "set-app-power.sh start mvhd-controlplane");
    const cfm = indexOf(log, "set-app-power.sh start mvhd-cfm-");
    expect(edc).toBeGreaterThan(-1);
    expect(cfm).toBeGreaterThan(edc);
    expect(log[cfm].split(/\s+/).slice(2)).toEqual(CFM);
  });

  it("leaves the CFM apps out while they do not exist", () => {
    for (const action of ["stop", "start"] as const) {
      const { status, stderr, log } = run(action, NONE);
      expect(status, stderr).toBe(0);
      expect(log.filter((l) => /set-app-power.*mvhd-cfm-/.test(l))).toEqual([]);
    }
  });
});

/**
 * Matchbox, the FHIR validator behind the proxy's $validate (ADR-097), stops
 * and starts with the stack once 22-matchbox.sh has created it: it starts
 * before the proxy that calls it and stops after it.
 */
describe("offhours.sh and Matchbox (ADR-097)", SLOW, () => {
  it("starts Matchbox before the proxy, after Trustee", () => {
    const { status, stderr, log } = run("start", { ...BOTH, matchbox: true });
    expect(status, stderr).toBe(0);
    const core = appsOf(log, "set-app-power.sh start");
    expect(core[0]).toBe("mvhd-trustee");
    expect(core[1]).toBe("mvhd-matchbox");
    expect(core.indexOf("mvhd-matchbox")).toBeLessThan(
      core.indexOf("mvhd-neo4j-proxy"),
    );
  });

  it("stops Matchbox after the proxy", () => {
    const { status, stderr, log } = run("stop", { ...NONE, matchbox: true });
    expect(status, stderr).toBe(0);
    const stopped = appsOf(log, "set-app-power.sh stop");
    expect(stopped).toContain("mvhd-matchbox");
    expect(stopped.indexOf("mvhd-matchbox")).toBeGreaterThan(
      stopped.indexOf("mvhd-neo4j-proxy"),
    );
  });

  it("leaves Matchbox out while it does not exist", () => {
    for (const action of ["stop", "start"] as const) {
      const { status, stderr, log } = run(action, NONE);
      expect(status, stderr).toBe(0);
      expect(log.filter((l) => /set-app-power.*mvhd-matchbox/.test(l))).toEqual(
        [],
      );
    }
  });
});

/**
 * The self-hosted EUDI verifier (#182) was in no list and ran every night
 * until 2026-11-29. It stops with the backend and starts after the CFM apps,
 * before the UI comes online.
 */
describe("offhours.sh and the EUDI verifier (#182)", SLOW, () => {
  it("stops the verifier with the backend", () => {
    const { status, stderr, log } = run("stop", { ...NONE, verifier: true });
    expect(status, stderr).toBe(0);
    const stopped = appsOf(log, "set-app-power.sh stop");
    expect(stopped).toContain("mvhd-eudi-verifier");
    expect(stopped).toContain("mvhd-neo4j-proxy");
  });

  it("starts the verifier after the EDC apps", () => {
    const { status, stderr, log } = run("start", { ...NONE, verifier: true });
    expect(status, stderr).toBe(0);
    const edc = indexOf(log, "set-app-power.sh start mvhd-controlplane");
    const v = indexOf(log, "set-app-power.sh start mvhd-eudi-verifier");
    expect(edc).toBeGreaterThan(-1);
    expect(v).toBeGreaterThan(edc);
  });

  it("leaves the verifier out while it does not exist", () => {
    for (const action of ["stop", "start"] as const) {
      const { status, stderr, log } = run(action, NONE);
      expect(status, stderr).toBe(0);
      expect(
        log.filter((l) => /set-app-power.*mvhd-eudi-verifier/.test(l)),
      ).toEqual([]);
    }
  });
});
