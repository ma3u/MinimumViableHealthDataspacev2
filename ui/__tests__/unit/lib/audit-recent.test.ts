/**
 * The newest audit chain records on the operator overview (#1342, gap 3):
 * only the admin, spe and dsp chains, each with what it acted on and words
 * for what happened.
 */
import { describe, it, expect } from "vitest";
import {
  recentEventLabel,
  toRecentEvent,
  type RecentAuditEvent,
} from "@/lib/audit-recent";

const adminResource = JSON.stringify({
  resourceType: "AuditEvent",
  subtype: [{ code: "permit-revoke" }],
  agent: [{ who: { identifier: { value: "admin@medreg.de" } } }],
  entity: [{ what: { identifier: { value: "hdab-medreg-spe-2026-001" } } }],
});

describe("toRecentEvent", () => {
  it("reads an administrative action and names what it acted on, not who", () => {
    const e = toRecentEvent({
      id: "a-1",
      chain: "admin",
      eventType: "permit-revoke",
      outcome: "success",
      recorded: "2026-11-27T07:02:10Z",
      resource: adminResource,
    });
    expect(e).toEqual({
      id: "a-1",
      chain: "admin",
      eventType: "permit-revoke",
      recorded: "2026-11-27T07:02:10Z",
      outcome: "success",
      subject: "hdab-medreg-spe-2026-001",
    });
    expect(JSON.stringify(e)).not.toContain("admin@medreg.de");
  });

  it("reads an SPE event with its workspace, from properties or the resource", () => {
    expect(
      toRecentEvent({
        id: "s-1",
        chain: "spe",
        eventType: "spe.key_refused",
        speId: "SPE-2",
        outcome: "refused",
        recorded: "2026-10-30T07:01:00Z",
      }),
    ).toMatchObject({ chain: "spe", subject: "SPE-2", outcome: "refused" });
    // An older SPE record without a chain property still counts.
    expect(
      toRecentEvent({
        id: "s-2",
        recorded: "2026-10-30T07:00:00Z",
        resource: JSON.stringify({
          subtype: [{ code: "spe.workspace_loaded" }],
          entity: [{ detail: [{ type: "speId", valueString: "SPE-1" }] }],
        }),
        eventType: "spe.workspace_loaded",
      }),
    ).toMatchObject({ chain: "spe", subject: "SPE-1" });
  });

  it("reads a DSP event without a subject", () => {
    expect(
      toRecentEvent({
        id: "d-1",
        chain: "dsp",
        eventType: "transfer-process.started",
        outcome: "success",
        recorded: "2026-10-30T08:41:02Z",
        resource: "{}",
      }),
    ).toMatchObject({ chain: "dsp", subject: null });
  });

  it("leaves out the query and record chains, whose records name a person", () => {
    for (const chain of ["query", "record"]) {
      expect(
        toRecentEvent({
          id: "x",
          chain,
          eventType: "search",
          recorded: "2026-10-30T08:00:00Z",
        }),
      ).toBeNull();
    }
  });
});

describe("recentEventLabel", () => {
  const e = (chain: RecentAuditEvent["chain"], eventType: string) =>
    ({
      id: "x",
      chain,
      eventType,
      recorded: null,
      outcome: null,
      subject: null,
    }) satisfies RecentAuditEvent;

  it("words each kind of record", () => {
    expect(recentEventLabel(e("admin", "spe-start"))).toEqual({
      key: "Workspace started",
    });
    expect(recentEventLabel(e("spe", "spe.key_release"))).toEqual({
      key: "Key released",
    });
    expect(recentEventLabel(e("dsp", "contract-negotiation.agreed"))).toEqual({
      key: "{process}: {event}",
      values: { process: "Contract negotiation", event: "agreed" },
    });
  });

  it("shows the code itself for a kind it has no words for", () => {
    expect(recentEventLabel(e("admin", "something-new"))).toEqual({
      key: "something-new",
    });
  });
});
