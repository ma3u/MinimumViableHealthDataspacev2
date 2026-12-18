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
 * The administration's pages (#782, ADR-070) translate texts that are not a
 * t("...") literal: labels from a library or a map in the page, status
 * values, messages kept in state as their English key. The i18n test cannot
 * see those, so this one lists them and checks that the admin area knows
 * each, in every language.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { MESSAGES } from "@/messages";
import {
  PERMIT_HASH_CHECK_TEXTS,
  SPE_EVENT_LABELS,
  SPE_POWER_REASONS,
  SPE_POWER_STATES,
  attestationVerdict,
  policyCheckDepth,
  speLabelText,
} from "@/lib/spe";
import { CITIZEN_WALLET } from "@/lib/wallet-config";
import { TABS } from "@/app/admin/audit/_components/constants";
import { LAYER_META } from "@/app/admin/components/_components/constants";
import { GRAFANA_DASHBOARDS } from "@/lib/deployed-components";
import { ATTENTION_MESSAGES } from "@/lib/operator-attention";
import { CREDENTIAL_ACTION_LABELS } from "@/lib/credential-actions";
import {
  MANAGED_BILLING_LABELS,
  MANAGED_CATEGORY_LABELS,
  MANAGED_SERVICE_NAMES,
} from "@/lib/managed-services";

const admin = MESSAGES.en.admin;
const src = (f: string) => readFileSync(path.resolve(f), "utf8");
const all = (f: string, re: RegExp, from?: string) => {
  // from: only the block that starts there, up to its closing "};"
  let s = src(f);
  if (from) s = s.slice(s.indexOf(from), s.indexOf("};", s.indexOf(from)));
  return [...s.matchAll(re)].map((m) => m[1]);
};
const missing = (texts: string[]) => texts.filter((x) => !(x in admin));

describe("the admin area knows every label its pages take from elsewhere", () => {
  it("the SPE labels, verdicts and event names of lib/spe", () => {
    const texts = [
      ...Object.values(SPE_EVENT_LABELS),
      ...(["simulated", "node", "workload"] as const).map((scope) =>
        speLabelText({
          simulated: scope === "simulated",
          attestationScope: scope === "simulated" ? null : scope,
        }),
      ),
      attestationVerdict({}).text,
      attestationVerdict({ attestation: att("fail") }).text,
      attestationVerdict({ status: "refused", attestation: att("pass") }).text,
      attestationVerdict({ attestation: att("pass") }).text,
      attestationVerdict({ keyReleasedAt: "x", attestation: att("pass") }).text,
      policyCheckDepth({
        policyCheckedByHardware: true,
        attestationScope: "workload",
        simulated: false,
      }).text,
    ];
    expect(texts).toHaveLength(18);
    expect(missing(texts)).toEqual([]);
  });

  it("whether hardware checks a permit's policy hash (#833)", () => {
    const texts = Object.values(PERMIT_HASH_CHECK_TEXTS);
    expect(texts).toHaveLength(2);
    expect(missing(texts)).toEqual([]);
    for (const lang of ["de", "fr", "nl", "es"] as const) {
      const d = MESSAGES[lang].admin as Record<string, string>;
      expect(
        texts.filter((x) => !(x in d)),
        lang,
      ).toEqual([]);
    }
  });

  it("the SPE power states and the reasons a caller may not start one (ADR-072)", () => {
    const texts = [...SPE_POWER_STATES, ...Object.values(SPE_POWER_REASONS)];
    expect(texts).toHaveLength(6);
    expect(missing(texts)).toEqual([]);
    for (const lang of ["de", "fr", "nl", "es"] as const) {
      const d = MESSAGES[lang].admin as Record<string, string>;
      expect(
        texts.filter((x) => !(x in d)),
        lang,
      ).toEqual([]);
    }
  });

  it("the wallet's description and footnote", () => {
    expect(
      missing([CITIZEN_WALLET.description, CITIZEN_WALLET.alternatives]),
    ).toEqual([]);
  });

  it("the audit tabs and the component layers", () => {
    expect(
      missing([
        ...TABS.map((t) => t.label),
        ...Object.values(LAYER_META).map((m) => m.label),
        ...GRAFANA_DASHBOARDS.flatMap((d) => [d.title, d.description]),
        ...Object.values(MANAGED_CATEGORY_LABELS),
        ...Object.values(MANAGED_SERVICE_NAMES),
        ...Object.values(MANAGED_BILLING_LABELS),
        ...ATTENTION_MESSAGES,
        ...Object.values(CREDENTIAL_ACTION_LABELS),
        "critical",
        "warning",
      ]),
    ).toEqual([]);
  });

  it("the maps inside the pages", () => {
    const texts = [
      ...all("src/app/admin/page.tsx", /\b(?:title|ago): "([^"]+)"/g),
      ...all("src/app/admin/page.tsx", /label: "([^"]+)",\s*href/g),
      ...all(
        "src/app/admin/policies/page.tsx",
        /\b(?:label|description):\s*"([^"]+)"/g,
      ),
      ...all(
        "src/app/admin/policies/page.tsx",
        /"(?:odrl|edc):\w+": "([^"]+)"/g,
        "const FRIENDLY_NAMES",
      ),
      ...all(
        "src/app/onboarding/page.tsx",
        /\b(?:category|label|desc): "([^"]+)"/g,
      ),
      ...all("src/app/onboarding/page.tsx", /^\s+"([^"]+\.)",$/gm),
      ...all(
        "src/app/admin/attestation/_components/AttestationCard.tsx",
        /^\s+\w+:\s*"([^"]+)"/gm,
        "const SCOPE_TEXT",
      ),
      ...all("src/app/admin/attestation/page.tsx", /: "([^"]+)",/g),
      ...all("src/components/spe/SpeStatusCard.tsx", /^\s+\w+: "([^"]+)",/gm),
    ];
    expect(texts.length).toBeGreaterThan(70);
    expect(missing(texts)).toEqual([]);
  });

  it("the role names of the tenants page, from the common area or its own", () => {
    const roles = all("src/app/admin/tenants/page.tsx", /\blabel: "([^"]+)"/g);
    expect(roles.length).toBeGreaterThan(5);
    expect(
      roles.filter((r) => !(r in admin) && !(r in MESSAGES.en.common)),
    ).toEqual([]);
  });

  it("the status values, severities and messages kept in state", () => {
    const texts = [
      // SpeStatusText, StatusBadge, SeverityDot
      "ready",
      "loading",
      "refused",
      "unreachable",
      "healthy",
      "running",
      "unhealthy",
      "stopped",
      "unknown",
      "critical",
      "warning",
      // shown with t() when the state holds them
      "Failed to load participants",
      "Data Protection Officer",
      "is any of",
      // the wallet sign-in's messages, kept as their English key
      ...all(
        "src/lib/use-wallet-sign-in.ts",
        /^const (?:HUB_COULD_NOT_CREATE|SIMULATION_ONLY) =\s*"([^"]+)";$/gm,
      ),
      // a key with double quotes inside, written in single quotes
      ...all(
        "src/app/admin/components/_components/AzureCostEstimatorPanel.tsx",
        /t\(\s*'([^']+)'/g,
      ),
    ];
    expect(texts.length).toBe(17);
    expect(missing(texts)).toEqual([]);
  });

  it("every <T> text of the admin pages, also where tags hide it from the i18n test", () => {
    const files = [
      "src/app/admin/tenants/page.tsx",
      "src/app/admin/policies/page.tsx",
      "src/app/admin/components/page.tsx",
      "src/app/admin/components/_components/SpeTopologySection.tsx",
      "src/app/admin/audit/_components/RetentionLine.tsx",
      "src/app/admin/attestation/_components/AttestationExplainer.tsx",
      "src/components/wallet/WalletSignInStatus.tsx",
      "src/app/auth/unauthorized/page.tsx",
      "src/app/settings/page.tsx",
      "src/components/spe/SpeStatusCard.tsx",
      "src/components/spe/SpePermitBindings.tsx",
    ];
    const texts = files.flatMap((f) =>
      all(f, /\{\s*"((?:[^"\\]|\\.)*)"\s*\}\s*<\/T>/g),
    );
    expect(texts.length).toBeGreaterThanOrEqual(files.length);
    expect(missing(texts)).toEqual([]);
  });
});

function att(result: "pass" | "fail") {
  return {
    verifier: null,
    result,
    evidenceDigest: null,
    tokenIssuedAt: null,
    tokenExpiresAt: null,
    policyId: null,
    claims: null,
    refusalReason: null,
  };
}
