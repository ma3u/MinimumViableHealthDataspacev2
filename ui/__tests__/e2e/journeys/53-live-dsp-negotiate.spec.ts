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
 * J1090–J1092: a contract negotiation started from /negotiate reaches the
 * connector and finalizes, on the live hub, and the page hears of each state
 * over the state stream rather than only at its next poll (J1092, #1430).
 *
 * The API collection walks the same DSP flow (bruno/MVHDv2/03 Data User/15
 * to 20), but it sends what it chooses, not what the page sends. On
 * 2026-11-05 it was green while every negotiation started from the page
 * stayed REQUESTING: the page sent a fixed http://controlplane:8082, the
 * compose host, which does not resolve on Azure (#876). Only a click through
 * the page catches that.
 *
 * Runs only with LIVE_DSP_FLOW=true: Demo Smoke, against
 * https://ehds.mabu.red, and the compose stack on localhost:3003, where the
 * compose host name is the right address (#1430). Each run leaves one
 * negotiation on the connector.
 *
 * The researcher signs in with the realm's address (realmMail): a session acts
 * only as its own organisation's context (ADR-129), and a forged test address
 * belongs to none, so the page would offer no participant to ask as.
 */
import { test, expect } from "@playwright/test";
import { signInPage, NO_FORGED_SESSION } from "../helpers/forged-session";

const LIVE = process.env.LIVE_DSP_FLOW === "true";
// On the compose stack http://controlplane:8082 is the address; only a
// deployment must never be sent it.
const ON_COMPOSE = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(
  process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
);

test.describe("Live DSP negotiation from the page (#876)", () => {
  test.skip(!LIVE, "LIVE_DSP_FLOW is not set: only the live hub runs this");
  test.setTimeout(150_000);

  test("J1090 — the catalogue comes from the connector, not the demo catalogue", async ({
    page,
  }) => {
    expect(
      await signInPage(page, "researcher", { realmMail: true }),
      NO_FORGED_SESSION,
    ).toBe(true);
    await page.goto("/negotiate");

    // The defaults: the data user asks, a data holder is asked.
    await expect(
      page
        .getByLabel("Requesting as (your participant)")
        .locator("option:checked"),
    ).toHaveText(/PharmaCo Research AG/);
    await expect(
      page.getByLabel("Data Provider").locator("option:checked"),
    ).toHaveText(/AlphaKlinik Berlin/);

    const catalog = page.waitForResponse((r) =>
      r.url().includes("catalog=true"),
    );
    await page.getByRole("button", { name: "Discover Offers" }).click();
    const body = (await (await catalog).json()) as {
      demo?: boolean;
      upstreamError?: string;
    };

    expect(
      body.demo,
      `demo catalogue served: ${body.upstreamError ?? ""}`,
    ).not.toBe(true);
    await expect(page.getByText(/offer\(s\) found/)).toBeVisible();
    await expect(page.getByText(/demonstrator's own catalogue/)).toHaveCount(0);
  });

  test("J1091–J1092 — a negotiation started from the page reaches FINALIZED, and the state stream says so", async ({
    page,
  }) => {
    expect(
      await signInPage(page, "researcher", { realmMail: true }),
      NO_FORGED_SESSION,
    ).toBe(true);
    await page.goto("/negotiate");
    await page.getByRole("button", { name: "Discover Offers" }).click();
    await expect(page.getByText(/offer\(s\) found/)).toBeVisible({
      timeout: 30_000,
    });
    const lookup = page
      .waitForResponse((r) => r.url().includes("/api/agreements/reusable?"), {
        timeout: 30_000,
      })
      .catch(() => null);
    await page
      .getByRole("button", { name: /Fhir Patient Search/i })
      .first()
      .click();
    // The hub holds earlier agreements for this offer and offers one before
    // a new negotiation (#1451); this journey negotiates, so it takes
    // "Negotiate anew".
    await lookup;
    await expect(page.getByTestId("agreement-reuse-checking")).toHaveCount(0, {
      timeout: 30_000,
    });
    if (await page.getByTestId("negotiate-anew").isVisible()) {
      await page.getByTestId("negotiate-anew").click();
    }

    const started = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/negotiations") &&
        r.request().method() === "POST",
    );
    // The terms are shown and must be agreed before anything starts.
    await expect(page.getByTestId("offer-policy-description")).toContainText(
      /may use the data/,
    );
    await expect(
      page.getByRole("button", { name: "Start Negotiation" }),
    ).toBeDisabled();
    // J1092: the page follows the negotiation over the state stream (#1430).
    const pageStream = page.waitForRequest(
      (r) => /\/api\/negotiations\/[^/]+\/events\?participantId=/.test(r.url()),
      { timeout: 30_000 },
    );
    await page.getByTestId("offer-terms-accept").check();
    await page.getByRole("button", { name: "Start Negotiation" }).click();
    const response = await started;
    const createdAt = Date.now();
    const sent = response.request().postDataJSON() as {
      participantId: string;
      counterPartyAddress?: string;
    };
    const created = (await response.json()) as { "@id": string };

    expect(response.status(), JSON.stringify(created)).toBe(201);
    expect(created["@id"], "recorded as a demo negotiation").not.toMatch(
      /^demo-/,
    );
    if (!ON_COMPOSE) {
      expect(sent.counterPartyAddress ?? "", "a compose host name").not.toMatch(
        /\/\/controlplane:/,
      );
    }

    expect(
      (await pageStream).url(),
      "the page did not open the state stream",
    ).toContain(`/api/negotiations/${encodeURIComponent(created["@id"])}/`);

    // A listener of the test's own on the same stream, in the page, so it
    // carries the session: every state the connector reports, with when it
    // arrived. It resolves on the final state or after 100 s.
    const streamed = page.evaluate(
      ({ id, participantId, startedAt }) =>
        new Promise<{ event: string; ms: number }[]>((resolve) => {
          const t0 = startedAt;
          const seen: { event: string; ms: number }[] = [];
          const es = new EventSource(
            `/api/negotiations/${encodeURIComponent(
              id,
            )}/events?participantId=${encodeURIComponent(participantId)}`,
          );
          const done = () => {
            es.close();
            resolve(seen);
          };
          es.addEventListener("state", (e) => {
            const { event } = JSON.parse((e as MessageEvent).data) as {
              event: string;
            };
            seen.push({ event, ms: Date.now() - t0 });
            if (["finalized", "terminated", "failed"].includes(event)) done();
          });
          es.onerror = () => {
            seen.push({ event: "stream-error", ms: Date.now() - t0 });
            done();
          };
          setTimeout(done, 100_000);
        }),
      {
        id: created["@id"],
        participantId: sent.participantId,
        startedAt: createdAt,
      },
    );

    // The page follows the negotiation itself and leads on to the transfer:
    // a demo user must not be left at "Negotiation initiated". Watched from
    // the start, so the time is the page's, not this test's poll. Timed by a
    // MutationObserver in the page: expect().toBeVisible() retries after 100,
    // 250, 500 and 1000 ms, so it could only ever report 350 or 850 ms.
    const shown = page.evaluate(
      (startedAt) =>
        new Promise<number>((resolve, reject) => {
          const visible = () =>
            [...document.querySelectorAll("a")].some(
              (a) =>
                /Continue to transfer/.test(a.textContent ?? "") &&
                a.getClientRects().length > 0,
            );
          if (visible()) return resolve(Date.now() - startedAt);
          const seen = new MutationObserver(() => {
            if (!visible()) return;
            seen.disconnect();
            resolve(Date.now() - startedAt);
          });
          seen.observe(document.body, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
          setTimeout(() => {
            seen.disconnect();
            reject(new Error("the transfer link did not appear in 100 s"));
          }, 100_000);
        }),
      createdAt,
    );

    await expect
      .poll(
        async () => {
          const res = await page.request.get(
            `/api/negotiations?participantId=${sent.participantId}`,
          );
          const rows = (await res.json()) as {
            "@id": string;
            state?: string;
          }[];
          return rows.find((n) => n["@id"] === created["@id"])?.state;
        },
        {
          message: `negotiation ${created["@id"]} did not finalize`,
          timeout: 90_000,
          intervals: [5_000],
        },
      )
      .toBe("FINALIZED");
    const shownMs = await shown;
    await expect(
      page.getByRole("link", { name: /Continue to transfer/ }),
    ).toBeVisible();

    // The stream delivered the agreement. It opened after the 201, so a
    // negotiation that finalized first is answered with that one event.
    // Times are from the 201; the page's own poll runs every 3 s.
    const events = await streamed;
    test.info().annotations.push({
      type: "time to agreement",
      description:
        `stream: ${events.map((e) => `${e.event}@${e.ms}ms`).join(", ")}; ` +
        `page showed FINALIZED at ${shownMs} ms`,
    });
    expect(
      events.map((e) => e.event),
      `stream for ${created["@id"]}: ${JSON.stringify(events)}`,
    ).toContain("finalized");
    expect(events.map((e) => e.event)).not.toContain("stream-error");
  });
});
