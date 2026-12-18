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
 * The rules behind the credential actions (lib/credential-actions.ts).
 */
import { describe, expect, it } from "vitest";
import {
  actionsFor,
  effectiveStatus,
  invalidAction,
  isSnoozed,
  latestAction,
  type CredentialActionRecord,
} from "@/lib/credential-actions";
import { attentionItems } from "@/lib/operator-attention";

const NOW = new Date("2026-11-29T12:00:00Z");
const DAY = 86_400_000;

const record = (
  over: Partial<CredentialActionRecord>,
): CredentialActionRecord => ({
  actionId: "a",
  credentialId: "vc:q",
  credentialType: "DataQualityLabelCredential",
  action: "reassess",
  status: "open",
  reason: "r",
  requestedBy: "edcadmin",
  requestedAt: "2026-11-29T10:00:00Z",
  assigneeRole: "HDAB_AUTHORITY",
  ...over,
});

describe("effectiveStatus", () => {
  it("calls a credential past its expiry expired, whatever is stored", () => {
    expect(effectiveStatus("active", "2026-09-18T00:00:00Z", NOW)).toBe(
      "expired",
    );
    expect(effectiveStatus("active", "2027-03-22T00:00:00Z", NOW)).toBe(
      "active",
    );
    expect(effectiveStatus("active", null, NOW)).toBe("active");
  });

  it("keeps a revocation, which says more than the date", () => {
    expect(effectiveStatus("revoked", "2026-01-01T00:00:00Z", NOW)).toBe(
      "revoked",
    );
  });
});

describe("actionsFor", () => {
  it("routes each type to whoever may act, and never offers a delete", () => {
    expect(actionsFor("DataQualityLabelCredential")).toEqual([
      "reassess",
      "snooze",
    ]);
    expect(actionsFor("DataProcessingPurposeCredential")).toEqual([
      "flag-permit",
      "snooze",
    ]);
    expect(actionsFor("MembershipCredential")).toEqual(["renew", "snooze"]);
    expect(actionsFor("SomethingElse")).toEqual(["snooze"]);
  });
});

describe("invalidAction", () => {
  const ok = { credentialType: "MembershipCredential", reason: "Runs out" };

  it("needs a known action that fits the type, and a reason", () => {
    expect(invalidAction({ ...ok, action: "delete" }, NOW)).toBe(
      "Unknown action",
    );
    expect(invalidAction({ ...ok, action: "reassess" }, NOW)).toContain(
      "does not apply",
    );
    expect(
      invalidAction({ ...ok, action: "renew", reason: "ok" }, NOW),
    ).toContain("reason");
    expect(invalidAction({ ...ok, action: "renew" }, NOW)).toBeNull();
  });

  it("needs a snooze to end in the future, within 90 days", () => {
    const snooze = { ...ok, action: "snooze" };
    expect(invalidAction(snooze, NOW)).toContain("future");
    expect(
      invalidAction(
        { ...snooze, until: new Date(NOW.getTime() - DAY).toISOString() },
        NOW,
      ),
    ).toContain("future");
    expect(
      invalidAction(
        { ...snooze, until: new Date(NOW.getTime() + 91 * DAY).toISOString() },
        NOW,
      ),
    ).toContain("90 days");
    expect(
      invalidAction(
        { ...snooze, until: new Date(NOW.getTime() + 30 * DAY).toISOString() },
        NOW,
      ),
    ).toBeNull();
  });
});

describe("snoozing and the newest action", () => {
  const snooze = record({
    action: "snooze",
    status: "done",
    until: "2026-12-10T00:00:00Z",
  });

  it("hides an item until its snooze ends", () => {
    expect(isSnoozed("vc:q", [snooze], NOW)).toBe(true);
    expect(isSnoozed("vc:q", [snooze], new Date("2026-12-11T00:00:00Z"))).toBe(
      false,
    );
    expect(isSnoozed("vc:other", [snooze], NOW)).toBe(false);
  });

  it("leaves a snoozed credential out of the attention list", () => {
    const credentials = [
      {
        credentialId: "vc:q",
        credentialType: "DataQualityLabelCredential",
        expiresAt: "2026-09-18T00:00:00Z",
      },
    ];
    expect(attentionItems(NOW, credentials, null)).toHaveLength(1);
    expect(attentionItems(NOW, credentials, null, [snooze])).toHaveLength(0);
    expect(attentionItems(NOW, credentials, null)[0].credential).toEqual({
      id: "vc:q",
      type: "DataQualityLabelCredential",
    });
  });

  it("shows the newest action that is not a snooze", () => {
    const older = record({
      actionId: "1",
      requestedAt: "2026-11-20T00:00:00Z",
    });
    const newer = record({
      actionId: "2",
      requestedAt: "2026-11-28T00:00:00Z",
    });
    expect(latestAction("vc:q", [older, snooze, newer])?.actionId).toBe("2");
  });
});
