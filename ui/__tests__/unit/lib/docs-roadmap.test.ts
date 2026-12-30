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
 * The roadmap behind /docs/roadmap (ui/src/lib/docs/roadmap.ts): its data must
 * stay consistent with the plan (#725) and with the GitHub Project the plan
 * is edited in (scripts/sync-roadmap-project.mjs).
 */
import { describe, it, expect } from "vitest";
import {
  DISCUSSIONS,
  EPICS,
  ISSUE_PROGRESS,
  ITEMS,
  LANES,
  MILESTONES,
  NEXT,
  ROADMAP_PLANNED_ON,
  WAITING,
  ROADMAP_PROJECT,
  epicOf,
  epicPercent,
  epicStatus,
  epicWindow,
  issuePercent,
  roadmapTargets,
} from "@/lib/docs/roadmap";

const P1_DUE = "2027-03-26";
const P2_DUE = "2029-03-26";

describe("the roadmap data", () => {
  it("has one item per issue, in a known lane", () => {
    const issues = ITEMS.map((i) => i.issue);
    expect(new Set(issues).size).toBe(issues.length);
    const lanes = LANES.map((l) => l.id);
    for (const i of ITEMS) expect(lanes, `#${i.issue}`).toContain(i.lane);
    for (const m of MILESTONES) expect(lanes, m.id).toContain(m.lane);
  });

  it("gives every item a valid window, P1 due by 26 March 2027 and P2 by 26 March 2029", () => {
    for (const i of ITEMS) {
      expect(Number.isNaN(Date.parse(i.start)), `#${i.issue} start`).toBe(
        false,
      );
      expect(i.start <= i.end, `#${i.issue} window`).toBe(true);
      if (i.priority === "P1")
        expect(i.end <= P1_DUE, `#${i.issue}`).toBe(true);
      if (i.priority === "P2")
        expect(i.end <= P2_DUE, `#${i.issue}`).toBe(true);
    }
  });

  it("carries the plan's P1 items and the Iceberg spike under #716", () => {
    const p1 = ITEMS.filter((i) => i.priority === "P1" && i.status !== "done");
    expect(p1.map((i) => i.issue).sort((a, b) => a - b)).toEqual([
      442, 708, 709, 711, 928, 934, 1167, 1285, 1386, 1451, 1465, 1581,
    ]);
    const spike = ITEMS.find((i) => i.issue === 649);
    expect(spike?.lane).toBe("processing");
    expect(spike?.note).toContain("#716");
  });

  it("keeps the bar labels short", () => {
    for (const i of ITEMS)
      expect(i.short.length, `#${i.issue}`).toBeLessThan(40);
    for (const m of MILESTONES) expect(m.label.length, m.id).toBeLessThan(30);
  });

  it("names the GitHub Project the plan is edited in", () => {
    expect(ROADMAP_PROJECT).toBe("https://github.com/users/ma3u/projects/1");
  });

  it("gives every bar and marker an id of its own, usable as an anchor", () => {
    const ids = roadmapTargets().map((t) => t.taskId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^(i\d+|e\d+|m_\w+)$/);
  });

  it("links every bar to its issue and every milestone to an https source", () => {
    const targets = roadmapTargets();
    expect(targets).toHaveLength(
      ITEMS.length + EPICS.length + MILESTONES.length,
    );
    for (const i of ITEMS) {
      expect(targets).toContainEqual(
        expect.objectContaining({
          taskId: `i${i.issue}`,
          href: `https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/${i.issue}`,
        }),
      );
    }
    for (const t of targets) expect(t.href).toMatch(/^https:\/\//);
  });

  it("links every tagged part of a title, a note or a lane driver, and uses every link", () => {
    const texts = [
      ...LANES.map((l) => ({ id: l.id, texts: [l.driver], links: l.links })),
      ...ITEMS.map((i) => ({
        id: `#${i.issue}`,
        texts: [i.title, i.note],
        links: i.links,
      })),
      ...EPICS.map((e) => ({
        id: `epic #${e.issue}`,
        texts: [e.title, e.note],
        links: e.links,
      })),
    ];
    for (const { id, texts: parts, links } of texts) {
      const tags = parts.flatMap((t) =>
        [...t.matchAll(/<(\w+)>[\s\S]*?<\/\1>/g)].map((m) => m[1]),
      );
      for (const tag of tags)
        expect(links, `${id} <${tag}>`).toHaveProperty(tag);
      for (const [tag, href] of Object.entries(links ?? {})) {
        expect(tags, `${id} ${tag} is never used`).toContain(tag);
        expect(href, `${id} ${tag}`).toMatch(/^(https:\/\/|\/docs\/)/);
      }
    }
  });

  it("cites the EHDS by article on EUR-Lex, never by a front page", () => {
    const item = (n: number) => ITEMS.find((i) => i.issue === n)!;
    // Art. 53 sets the purposes; Art. 54 is prohibited secondary use.
    expect(item(717).title).toContain("<a53>Art. 53</a53> purposes");
    expect(item(717).links?.a53).toBe(
      "https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_53",
    );
    expect(item(716).links?.a73).toMatch(/#art_73$/);
    expect(LANES.find((l) => l.id === "processing")?.links?.a68).toMatch(
      /#art_68$/,
    );
  });

  it("dates the milestones as their sources do", () => {
    const m = (id: string) => MILESTONES.find((x) => x.id === id)!;
    // 2026/2099 Art. 4(2): assurance level high "From 26 March 2030".
    expect(m("assurance-high").date).toBe("2030-03-26");
    expect(m("assurance-high").href).toBe(
      "https://eur-lex.europa.eu/eli/reg_impl/2026/2099/oj/eng#004.002",
    );
    // The Digital Ministry: "Zum Launch am 2. Januar 2027".
    expect(m("d-you").date).toBe("2027-01-02");
    expect(m("d-you").href).toContain("bmds.bund.de");
    // A provisional agreement is not an adoption.
    expect(m("business-wallet").date).toBe("2026-12-11");
    expect(m("business-wallet").detail).toContain("Formal adoption");
    expect(m("ehds-2027").detail).not.toMatch(/with the EUDI Wallet/);
    // Hamburg by its release tag; Innsbruck has no tag and no new date.
    expect(m("hamburg").date).toBe("2026-11-05");
    expect(m("hamburg").href).toContain("v4.1.0");
    expect(m("innsbruck").detail).toContain("this plan's assumption");
    // Not adopted: the marker stands at the deadline of Art. 75(12).
    expect(m("healthdata-eu-act").date).toBe("2027-03-26");
  });

  it("writes the tooltips without the link tags", () => {
    for (const t of roadmapTargets()) expect(t.label).not.toMatch(/<\/?\w+>/);
    expect(roadmapTargets().find((t) => t.taskId === "i717")!.label).toContain(
      "Applications: Art. 53 purposes, Art. 81 complaints",
    );
  });

  it("puts every issue in one epic at most, in a lane of its own", () => {
    const lanes = LANES.map((l) => l.id);
    const seen = new Map<number, number>();
    for (const e of EPICS) {
      expect(lanes, `epic #${e.issue}`).toContain(e.lane);
      expect(e.short.length, `epic #${e.issue}`).toBeLessThan(30);
      for (const n of [...e.open.P1, ...e.open.P2, ...e.open.P3, ...e.done]) {
        expect(seen.get(n), `#${n} in #${e.issue}`).toBeUndefined();
        seen.set(n, e.issue);
      }
    }
    // Each of the four lanes outside the six drivers is one epic's.
    for (const id of ["klarbefund", "operations", "quality", "demos"])
      expect(EPICS.filter((e) => e.lane === id)).toHaveLength(1);
    // A dated item's epic holds it at the item's priority, unless it is done.
    for (const i of ITEMS) {
      const e = epicOf(i.issue);
      if (e && i.status !== "done")
        expect(e.open[i.priority], `#${i.issue}`).toContain(i.issue);
    }
  });

  it("draws an epic over its work, not to the legal deadline", () => {
    const e = (n: number) => EPICS.find((x) => x.issue === n)!;
    // #711 and #934 started first; #719 waits longest, for Innsbruck.
    expect(epicWindow(e(960))).toEqual({
      start: "2026-11-08",
      end: "2027-04-15",
    });
    for (const x of EPICS) {
      const w = epicWindow(x);
      expect(w.start <= w.end, `epic #${x.issue}`).toBe(true);
      expect(w.end < "2027-07-01", `epic #${x.issue}`).toBe(true);
    }
    // An epic without a dated issue falls back to its priority's deadline.
    expect(
      epicWindow({
        ...e(964),
        open: { P1: [], P2: [1120], P3: [] },
        done: [],
      }),
    ).toEqual({ start: ROADMAP_PLANNED_ON, end: "2029-03-26" });
    expect(epicStatus(e(959))).toBe("in-progress");
    expect(epicStatus({ ...e(959), open: { P1: [709], P2: [], P3: [] } })).toBe(
      "planned",
    );
    expect(epicStatus({ ...e(959), open: { P1: [], P2: [], P3: [] } })).toBe(
      "done",
    );
  });

  it("gives every open issue one epic, and every epic's open issue its progress", () => {
    const held = EPICS.flatMap((e) => [
      ...e.open.P1,
      ...e.open.P2,
      ...e.open.P3,
      ...Object.values(e.nested ?? {}).flat(),
    ]);
    expect(new Set(held).size).toBe(held.length);
    expect([...held].sort((a, b) => a - b)).toEqual(
      Object.keys(ISSUE_PROGRESS).map(Number),
    );
    for (const [n, p] of Object.entries(ISSUE_PROGRESS)) {
      expect(p.total, `#${n}`).toBeGreaterThan(0);
      expect(p.done <= p.total, `#${n}`).toBe(true);
      if (p.status === "done") expect(p.done, `#${n}`).toBe(p.total);
    }
    // A bar says the same as the list.
    for (const i of ITEMS)
      if (i.status !== "done")
        expect(ISSUE_PROGRESS[i.issue]?.status, `#${i.issue}`).toBe(i.status);
  });

  it("starts what is under way in the past and what is planned in the future", () => {
    for (const i of ITEMS) {
      if (i.status === "planned")
        expect(i.start > ROADMAP_PLANNED_ON, `#${i.issue}`).toBe(true);
      else expect(i.start <= ROADMAP_PLANNED_ON, `#${i.issue}`).toBe(true);
      if (i.status === "done")
        expect(i.end <= ROADMAP_PLANNED_ON, `#${i.issue}`).toBe(true);
      else expect(i.end > ROADMAP_PLANNED_ON, `#${i.issue}`).toBe(true);
    }
  });

  it("counts progress from tasks, a closed issue in full", () => {
    expect(issuePercent(710)).toBe(100);
    expect(issuePercent(709)).toBe(0);
    const p = ISSUE_PROGRESS[1386];
    expect(issuePercent(1386)).toBe(Math.round((100 * p.done) / p.total));
    const e = EPICS.find((x) => x.issue === 959)!;
    // One closed issue and one untouched issue: half done.
    expect(
      epicPercent({ ...e, open: { P1: [709], P2: [], P3: [] }, done: [710] }),
    ).toBe(50);
    expect(
      epicPercent({ ...e, open: { P1: [], P2: [], P3: [] }, done: [] }),
    ).toBe(0);
  });

  it("orders the next issues: open, dated, and each once", () => {
    const n = [...NEXT, ...WAITING].map((x) => x.issue);
    expect(new Set(n).size).toBe(n.length);
    for (const x of n) {
      const i = ITEMS.find((y) => y.issue === x);
      expect(i, `#${x} has a bar`).toBeDefined();
      expect(i!.status, `#${x}`).not.toBe("done");
    }
    // Every open P1 item is either next or waiting.
    for (const i of ITEMS)
      if (i.priority === "P1" && i.status !== "done")
        expect(n, `#${i.issue}`).toContain(i.issue);
  });

  it("lists each open discussion once", () => {
    const n = DISCUSSIONS.map((d) => d.number);
    expect(new Set(n).size).toBe(n.length);
    expect(DISCUSSIONS.find((d) => d.number === 1385)?.issues).toEqual([1386]);
  });
});
