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
 * ADR-108: a sign-in by someone who may start a workspace starts both
 * stopped workspaces, audited first, and starts nothing for anyone else.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const arm = vi.hoisted(() => ({
  isAzureDeployment: vi.fn(() => true),
  azureSubscriptionId: vi.fn(() => "sub"),
  azureResourceGroup: vi.fn(() => "rg-mvhd-dev"),
  getContainerGroupState: vi.fn(),
  startContainerGroup: vi.fn(async () => undefined),
  stopContainerGroup: vi.fn(async () => undefined),
}));
vi.mock("@/lib/azure-arm", async (orig) => ({
  ...(await orig<typeof import("@/lib/azure-arm")>()),
  ...arm,
}));
const audit = vi.hoisted(() => ({
  recordAdminEvent: vi.fn(async () => undefined),
  recordAdminEventAfter: vi.fn(async () => undefined),
}));
vi.mock("@/lib/admin-audit", async (orig) => ({
  ...(await orig<typeof import("@/lib/admin-audit")>()),
  ...audit,
}));

import { ArmError } from "@/lib/azure-arm";
import { startSpesAtSignIn } from "@/lib/spe-power";

const NOW = Date.parse("2026-11-30T09:00:00Z");

/** ARM's state of each group, by group name. */
function groups(states: Record<string, string>) {
  arm.getContainerGroupState.mockImplementation(
    async (_sub: string, _rg: string, group: string) => ({
      provisioningState: "Succeeded",
      state: states[group],
      startedAt: "2026-11-30T08:00:00Z",
    }),
  );
}

beforeEach(() => {
  arm.isAzureDeployment.mockReturnValue(true);
  arm.getContainerGroupState.mockReset();
  arm.startContainerGroup.mockReset();
  arm.startContainerGroup.mockResolvedValue(undefined);
  audit.recordAdminEvent.mockReset();
  audit.recordAdminEvent.mockResolvedValue(undefined);
  audit.recordAdminEventAfter.mockClear();
});

describe("startSpesAtSignIn (ADR-108)", () => {
  it("starts both stopped workspaces for the operator, each audited first", async () => {
    groups({ "mvhd-spe-1": "Stopped", "mvhd-spe-2": "Stopped" });
    const started = await startSpesAtSignIn("edcadmin", ["EDC_ADMIN"], NOW);
    expect(started).toEqual(["SPE-1", "SPE-2"]);
    expect(arm.startContainerGroup).toHaveBeenCalledTimes(2);
    expect(audit.recordAdminEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "spe-start",
        target: "SPE-1",
        actorId: "edcadmin",
        actorRole: "EDC_ADMIN",
        reason: "Started at sign-in (ADR-108)",
      }),
    );
    expect(audit.recordAdminEvent).toHaveBeenCalledTimes(2);
  });

  it("starts them for the access body and the data user too", async () => {
    groups({ "mvhd-spe-1": "Stopped", "mvhd-spe-2": "Stopped" });
    expect(
      await startSpesAtSignIn("regulator", ["HDAB_AUTHORITY"], NOW),
    ).toEqual(["SPE-1", "SPE-2"]);
    expect(await startSpesAtSignIn("researcher", ["DATA_USER"], NOW)).toEqual([
      "SPE-1",
      "SPE-2",
    ]);
  });

  it("starts nothing for a patient or a data holder, and asks ARM nothing", async () => {
    groups({ "mvhd-spe-1": "Stopped", "mvhd-spe-2": "Stopped" });
    expect(await startSpesAtSignIn("patient1", ["PATIENT"], NOW)).toEqual([]);
    expect(await startSpesAtSignIn("clinic", ["DATA_HOLDER"], NOW)).toEqual([]);
    expect(arm.getContainerGroupState).not.toHaveBeenCalled();
    expect(arm.startContainerGroup).not.toHaveBeenCalled();
  });

  it("leaves a running or starting workspace alone, and one ARM cannot tell about", async () => {
    groups({ "mvhd-spe-1": "Running", "mvhd-spe-2": "Pending" });
    expect(await startSpesAtSignIn("edcadmin", ["EDC_ADMIN"], NOW)).toEqual([]);
    arm.getContainerGroupState.mockRejectedValue(new Error("ARM slow"));
    expect(await startSpesAtSignIn("edcadmin", ["EDC_ADMIN"], NOW)).toEqual([]);
    expect(arm.startContainerGroup).not.toHaveBeenCalled();
    expect(audit.recordAdminEvent).not.toHaveBeenCalled();
  });

  it("starts only the stopped one of the two", async () => {
    groups({ "mvhd-spe-1": "Running", "mvhd-spe-2": "Stopped" });
    expect(await startSpesAtSignIn("edcadmin", ["EDC_ADMIN"], NOW)).toEqual([
      "SPE-2",
    ]);
    expect(arm.startContainerGroup).toHaveBeenCalledTimes(1);
  });

  it("starts nothing when the audit chain cannot record it", async () => {
    groups({ "mvhd-spe-1": "Stopped", "mvhd-spe-2": "Stopped" });
    audit.recordAdminEvent.mockRejectedValue(new Error("chain down"));
    expect(await startSpesAtSignIn("edcadmin", ["EDC_ADMIN"], NOW)).toEqual([]);
    expect(arm.startContainerGroup).not.toHaveBeenCalled();
  });

  it("records a start ARM refuses as a failure, and never throws", async () => {
    groups({ "mvhd-spe-1": "Stopped", "mvhd-spe-2": "Stopped" });
    arm.startContainerGroup.mockRejectedValue(new ArmError("Forbidden", 403));
    expect(await startSpesAtSignIn("edcadmin", ["EDC_ADMIN"], NOW)).toEqual([]);
    expect(audit.recordAdminEventAfter).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "spe-start",
        outcome: "failure",
        reason: "ARM 403",
      }),
    );
  });

  it("does nothing off Azure", async () => {
    arm.isAzureDeployment.mockReturnValue(false);
    expect(await startSpesAtSignIn("edcadmin", ["EDC_ADMIN"], NOW)).toEqual([]);
    expect(arm.getContainerGroupState).not.toHaveBeenCalled();
  });
});

describe("the sign-in event (ADR-108)", () => {
  it("passes the Keycloak roles and the user to the start, without waiting", async () => {
    groups({ "mvhd-spe-1": "Stopped", "mvhd-spe-2": "Stopped" });
    const { speSignInEvents } = await import("@/lib/spe-sign-in");
    const realm = { realm_access: { roles: ["EDC_ADMIN"] } };
    const result = speSignInEvents.signIn?.({
      user: { id: "u1", email: "edcadmin@example.test" },
      account: {
        provider: "keycloak",
        type: "oauth",
        providerAccountId: "u1",
      },
      profile: { ...realm, preferred_username: "edcadmin" } as never,
      isNewUser: false,
    });
    expect(result).toBeUndefined();
    await vi.waitFor(() =>
      expect(arm.startContainerGroup).toHaveBeenCalledTimes(2),
    );
    expect(audit.recordAdminEvent).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: "edcadmin@example.test" }),
    );
  });

  it("starts nothing for a wallet sign-in, which is a patient's", async () => {
    groups({ "mvhd-spe-1": "Stopped", "mvhd-spe-2": "Stopped" });
    const { speSignInEvents } = await import("@/lib/spe-sign-in");
    speSignInEvents.signIn?.({
      user: { id: "p1", roles: ["PATIENT"] } as never,
      account: null,
      isNewUser: false,
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(arm.getContainerGroupState).not.toHaveBeenCalled();
  });
});
