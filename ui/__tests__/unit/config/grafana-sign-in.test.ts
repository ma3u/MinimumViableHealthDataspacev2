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
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Grafana on the live hub signs in through Keycloak. A researcher, who has no
 * Grafana role, could not get past the refusal: Keycloak reused their session
 * on every new try, and "Sign out" in Grafana signed the same user in again
 * (2026-12-30). These are the settings that open both ways out.
 */
const ROOT = resolve(__dirname, "../../../..");
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf-8");
const script = read("scripts/azure/16-observability-app.sh");

describe("Grafana's sign-in on Azure", () => {
  it("asks Keycloak to show its login page every time", () => {
    expect(script).toMatch(
      /GF_AUTH_GENERIC_OAUTH_AUTH_URL=[^"\n]*\/auth\?prompt=login"/,
    );
  });

  it("ends the Keycloak session on sign-out and returns to an allowed address", () => {
    const fn = script.match(/^signout_url\(\) \{[\s\S]*?^\}/m)?.[0];
    expect(fn).toBeDefined();
    const url = new URL(
      execFileSync(
        "bash",
        ["-c", `${fn}\nsignout_url https://grafana.ehds.mabu.red`],
        { env: { ...process.env, KC_OIDC: "https://kc.example/oidc" } },
      ).toString(),
    );
    expect(url.pathname).toBe("/oidc/logout");
    const back = url.searchParams.get("post_logout_redirect_uri") ?? "";
    expect(back).toBe("https://grafana.ehds.mabu.red/login");

    const realm = JSON.parse(read("jad/keycloak-realm.json")) as {
      clients: { clientId: string; attributes?: Record<string, string> }[];
    };
    const client = realm.clients.find(
      (c) => c.clientId === url.searchParams.get("client_id"),
    );
    const allowed =
      client?.attributes?.["post.logout.redirect.uris"].split("##") ?? [];
    expect(allowed.some((uri) => back.startsWith(uri.replace(/\*$/, "")))).toBe(
      true,
    );
  });

  it("sets the sign-out address on a deploy and when the domain is bound", () => {
    expect(
      script.match(/GF_AUTH_GENERIC_OAUTH_SIGNOUT_REDIRECT_URL=/g),
    ).toHaveLength(2);
  });

  it.each(["en", "de"])("labels the way to another user (%s)", (locale) => {
    const messages = read(
      `jad/keycloak-theme/ehds-hub/login/messages/messages_${locale}.properties`,
    );
    expect(messages).toMatch(/^reauthenticate=.+/m);
    expect(messages).toMatch(/^restartLoginTooltip=.+/m);
  });
});
