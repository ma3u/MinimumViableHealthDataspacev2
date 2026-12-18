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
 * The control plane trusts each issuer for the credential types it may issue
 * (#710, ADR-064). ui/src/content/trusted-issuers.json is the list /compliance
 * shows; docker-compose.jad.yml is what the connector runs with. This keeps
 * the two equal on every PR; TRUST-6.1 in scripts/run-ehds-identity-checks.sh
 * checks the running container the same way.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import trusted from "@/content/trusted-issuers.json";

const ROOT = join(__dirname, "../../../..");
const compose = readFileSync(join(ROOT, "docker-compose.jad.yml"), "utf-8");

/** One service's block of the compose file, up to the next service. */
function service(name: string): string {
  const start = compose.indexOf(`\n  ${name}:\n`);
  if (start < 0) throw new Error(`no service ${name}`);
  const rest = compose.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

/** alias -> { id, types } from the control plane's edc.iam.trustedissuer.* keys. */
const configured: Record<string, { id?: string; types?: string[] }> = {};
for (const m of service("controlplane").matchAll(
  /^\s+edc\.iam\.trustedissuer\.([^.]+)\.(id|supportedtypes):\s*(.+)$/gm,
)) {
  const value = m[3].trim().replace(/^(['"])(.*)\1$/, "$2");
  configured[m[1]] ??= {};
  if (m[2] === "id") configured[m[1]].id = value;
  else configured[m[1]].types = JSON.parse(value);
}

const onCompose = trusted.issuers.filter((i) =>
  i.environments.includes("compose"),
);

/**
 * The same keys on Azure: -D lines of the controlplane block in
 * scripts/azure/migrate-edc-to-v1.sh, which go into JAVA_TOOL_OPTIONS (until
 * #927 they were in migrate-edc-to-v018.sh, and 1.0 inherited them).
 */
const migrate = readFileSync(
  join(ROOT, "scripts/azure/migrate-edc-to-v1.sh"),
  "utf-8",
);
const envSh = readFileSync(join(ROOT, "scripts/azure/env.sh"), "utf-8");
const cpBlock = migrate.slice(
  migrate.indexOf("controlplane) cat <<EOF"),
  migrate.indexOf("\nEOF", migrate.indexOf("controlplane) cat <<EOF")),
);
const onAzure: Record<string, { id?: string; raw?: string }> = {};
for (const m of cpBlock.matchAll(
  /^-Dedc\.iam\.trustedissuer\.([^.]+)\.(id|supportedtypes)=(.+)$/gm,
)) {
  onAzure[m[1]] ??= {};
  if (m[2] === "id") onAzure[m[1]].id = m[3];
  else onAzure[m[1]].raw = m[3];
}
/** ISSUER_DID as the script builds it from env.sh's ISSUER_APP. */
const issuerApp = envSh.match(/ISSUER_APP="([^"]+)"/)?.[1];
const issuerDidTemplate = migrate.match(/^ISSUER_DID="([^"]+)"/m)?.[1];

describe("trusted issuers (#710)", () => {
  it("compose trusts exactly the issuers the list names for compose", () => {
    expect(Object.keys(configured).sort()).toEqual(
      onCompose.map((i) => i.alias).sort(),
    );
  });

  it("each with the listed DID and the listed types, never every type", () => {
    for (const issuer of onCompose) {
      const c = configured[issuer.alias];
      expect(c.id, issuer.alias).toBe(issuer.did);
      expect(c.types, issuer.alias).toBeDefined();
      expect([...(c.types ?? [])].sort(), issuer.alias).toEqual(
        [...issuer.types].sort(),
      );
      expect(c.types).not.toContain("*");
    }
  });

  it("Azure trusts the issuers listed for azure, under their Azure DID, for the listed types", () => {
    const listed = trusted.issuers.filter((i) =>
      i.environments.includes("azure"),
    );
    expect(Object.keys(onAzure).sort()).toEqual(
      listed.map((i) => i.alias).sort(),
    );
    for (const issuer of listed) {
      const a = onAzure[issuer.alias];
      const did = (a.id ?? "").replace(
        "${ISSUER_DID}",
        (issuerDidTemplate ?? "").replace("${ISSUER_APP}", issuerApp ?? ""),
      );
      expect(did, issuer.alias).toBe(
        "azureDid" in issuer ? issuer.azureDid : issuer.did,
      );
      // Single quotes: JAVA_TOOL_OPTIONS strips double quotes, and the
      // control plane would get [MembershipCredential,...], which is not JSON.
      expect(a.raw, issuer.alias).toMatch(/^'\[.*\]'$/);
      const types = JSON.parse((a.raw ?? "").slice(1, -1)) as string[];
      expect([...types].sort(), issuer.alias).toEqual([...issuer.types].sort());
    }
  });

  it("trusts the Simpl Governance Authority for membership only (ADR-064)", () => {
    const ga = trusted.issuers.find((i) => i.alias === "simpl-ga");
    expect(ga?.types).toEqual(["MembershipCredential"]);
    expect(ga?.did).toBe("did:web:simpl-ga-issuer%3A10016:simpl-ga");
    expect(ga?.name).toMatch(/fictional/);
  });

  it("trusts the second data space's authority for membership and its members' purpose, run on demand (#934, ADR-090)", () => {
    const ga = trusted.issuers.find((i) => i.alias === "wellbeing-ga");
    // The purpose is what the bonus programme policy's ehds:attestedPurpose checks.
    expect(ga?.types).toEqual([
      "MembershipCredential",
      "DataProcessingPurposeCredential",
    ]);
    expect(ga?.did).toBe("did:web:wellbeing-ga-issuer%3A10016:wellbeing-ga");
    expect(ga?.name).toMatch(/fictional/);
    expect(ga?.environments).not.toContain("azure");
    expect(service("wellbeing-ga-issuer")).toMatch(
      /edc\.hostname: "wellbeing-ga-issuer"/,
    );
    expect(service("wellbeing-ga-issuer")).toMatch(/profiles: \["wellbeing"\]/);
  });

  it("runs the authority as its own IssuerService, and the rogue issuer only on demand", () => {
    expect(service("simpl-ga-issuer")).toMatch(
      /edc\.hostname: "simpl-ga-issuer"/,
    );
    expect(service("simpl-ga-issuer")).not.toMatch(/profiles:/);
    expect(service("rogue-issuer")).toMatch(/profiles: \["trust-check"\]/);
    // The rogue issuer is on no list.
    expect(trusted.issuers.map((i) => i.did)).not.toContain(
      "did:web:rogue-issuer%3A10016:rogue",
    );
  });
});
