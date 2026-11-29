/**
 * The overview's status line comes from the components (#1342, gap 3); it
 * used to say "SYSTEMS NOMINAL" whatever their state.
 */
import { describe, it, expect } from "vitest";
import { hubStatus } from "@/lib/admin-status";

const of = (...statuses: string[]) => ({
  components: statuses.map((status) => ({ status })),
});

describe("hubStatus", () => {
  it("is unknown without components to read", () => {
    expect(hubStatus(null)).toEqual({ tone: "unknown" });
    expect(hubStatus({})).toEqual({ tone: "unknown" });
    expect(hubStatus(of())).toEqual({ tone: "unknown" });
  });

  it("is ok when every component is running or healthy", () => {
    expect(hubStatus(of("running", "healthy"))).toEqual({
      tone: "ok",
      total: 2,
    });
  });

  it("reports stopped components apart, as off hours stop them", () => {
    expect(hubStatus(of("stopped", "running", "stopped"))).toEqual({
      tone: "stopped",
      stopped: 2,
      total: 3,
    });
  });

  it("asks for attention when one is unhealthy or unknown", () => {
    expect(hubStatus(of("running", "unhealthy", "unknown", "stopped"))).toEqual(
      { tone: "attention", attention: 2, total: 4 },
    );
  });
});
