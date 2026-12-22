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
 * The rules for using a contract agreement again instead of negotiating
 * (lib/agreement-reuse.ts, #1451).
 */
import { describe, it, expect } from "vitest";
import {
  admittedPurposePoints,
  candidateFromAgreement,
  judgeAgreement,
  offerable,
  policyTerms,
  purposePoint,
  termsFingerprint,
  toDeclined,
  toReusable,
  type PermitAnswer,
  type ReuseAnswer,
  type ReuseCandidate,
} from "@/lib/agreement-reuse";
import { STANDARD_POLICIES } from "@/lib/standard-policies";
import { buildDemoCatalog, type DemoAssetEntry } from "@/lib/demo-catalog";
import { readFileSync } from "fs";
import path from "path";

const ART53 = [
  "EHDS Art. 53(1)(a) - public interest in public or occupational health",
  "EHDS Art. 53(1)(b) - policymaking and regulatory activities",
  "EHDS Art. 53(1)(c) - official statistics",
  "EHDS Art. 53(1)(d) - education or teaching",
  "EHDS Art. 53(1)(e) - scientific research",
  "EHDS Art. 53(1)(f) - improvement of the delivery of care",
];

/** The terms both connectors hold, as EDC 1.0 printed them on the compose stack. */
function permitInSpeTerms() {
  return {
    permission: [
      {
        action: "use",
        constraint: [
          {
            leftOperand: "https://w3id.org/ehds/purpose",
            operator: "isAnyOf",
            rightOperand: ART53,
          },
          {
            leftOperand: "https://w3id.org/ehds/dataPermit",
            operator: "eq",
            rightOperand:
              "issued by a health data access body for this dataset",
          },
          {
            leftOperand: "inForceDate",
            operator: "lteq",
            rightOperand: "contractAgreement+365d",
          },
          {
            leftOperand: "odrl:spatial",
            operator: "isPartOf",
            rightOperand: "EU/EEA",
          },
        ],
        duty: [
          { action: "https://w3id.org/ehds/pseudonymize" },
          { action: "odrl:delete" },
        ],
      },
    ],
    prohibition: [
      { action: "https://w3id.org/ehds/reIdentify" },
      { action: "odrl:extract" },
    ],
  };
}

/** A catalogue offer: its id is new on every catalogue request. */
const OFFER = {
  "@id": "Y2QtZmhpci1wYXRpZW50:Zmhpci1wYXRpZW50LXNlYXJjaA==:NmUwM2I3OTQ",
  "@type": "Offer",
  ...permitInSpeTerms(),
};

/** The agreement made from it: other id and type, and the parties named. */
const AGREEMENT_POLICY = {
  "@id": "f8902bef-b76e-4c87-9430-77d10b2c5dad",
  "@type": "Agreement",
  ...permitInSpeTerms(),
  assignee: "did:web:identityhub%3A7083:pharmaco",
  assigner: "did:web:identityhub%3A7083:alpha-klinik",
  target: "fhir-patient-search",
};

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-22T12:00:00Z");

function candidate(over: Partial<ReuseCandidate> = {}): ReuseCandidate {
  return {
    agreementId: "agr-1",
    negotiationId: "neg-1",
    assetId: "fhir-patient-search",
    providerId: "did:web:identityhub%3A7083:alpha-klinik",
    consumerId: "did:web:identityhub%3A7083:pharmaco",
    counterPartyAddress:
      "http://controlplane:8082/api/dsp/ctx-alpha/http-dsp-profile-2025-1",
    signedAtMs: NOW - 30 * DAY,
    policy: AGREEMENT_POLICY,
    retired: false,
    source: "controlplane",
    ...over,
  };
}

function allowed(over: Record<string, unknown> = {}): PermitAnswer {
  return {
    state: "allowed",
    permit: {
      permitId: "hdab-medreg-pharmaco-2026-001",
      purpose: "SCIENTIFIC_RESEARCH",
      validUntil: "2028-12-31T23:59:59Z",
      issuedAt: "2026-02-01T10:00:00Z",
      datasetId: "dataset:omop-cdm-v54-analytics",
      datasetMatched: false,
      ...over,
    },
  };
}

describe("policyTerms and termsFingerprint", () => {
  it("give a catalogue offer and the agreement made from it the same terms", () => {
    expect(policyTerms(AGREEMENT_POLICY)).toEqual(policyTerms(OFFER));
    expect(termsFingerprint(AGREEMENT_POLICY)).toBe(termsFingerprint(OFFER));
  });

  it("read the same terms however the JSON-LD spells them", () => {
    const spelled = {
      "odrl:permission": {
        "odrl:action": { "@id": "http://www.w3.org/ns/odrl/2/use" },
        "odrl:constraint": [
          {
            "odrl:leftOperand": { "@id": "odrl:spatial" },
            "odrl:operator": { "@id": "odrl:isPartOf" },
            "odrl:rightOperand": { "@value": "EU/EEA" },
          },
          {
            leftOperand: "ehds:purpose",
            operator: "isAnyOf",
            rightOperand: [...ART53].reverse(),
          },
          {
            leftOperand: "ehds:dataPermit",
            operator: "eq",
            rightOperand:
              "issued by a health data access body for this dataset",
          },
          {
            leftOperand: "inForceDate",
            operator: "lteq",
            rightOperand: "contractAgreement+365d",
          },
        ],
        "odrl:duty": [{ action: "delete" }, { action: "ehds:pseudonymize" }],
      },
      prohibition: [{ action: "extract" }, { action: "ehds:reIdentify" }],
    };
    expect(termsFingerprint(spelled)).toBe(termsFingerprint(OFFER));
  });

  it("tell other terms apart", () => {
    const longer = permitInSpeTerms();
    longer.permission[0].constraint[2].rightOperand = "contractAgreement+730d";
    expect(termsFingerprint(longer)).not.toBe(termsFingerprint(OFFER));

    const noProhibition = { permission: permitInSpeTerms().permission };
    expect(termsFingerprint(noProhibition)).not.toBe(termsFingerprint(OFFER));
  });

  it("is sixteen hex digits", () => {
    expect(termsFingerprint(OFFER)).toMatch(/^[0-9a-f]{16}$/);
    expect(termsFingerprint({})).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("purposePoint", () => {
  it("reads the Art. 53(1) point from a code or from the policies' wording", () => {
    expect(purposePoint("SCIENTIFIC_RESEARCH")).toBe("e");
    expect(purposePoint("PUBLIC_HEALTH")).toBe("a");
    expect(purposePoint("CARE_IMPROVEMENT")).toBe("f");
    expect(purposePoint("EHDS Art. 53(1)(e) - scientific research")).toBe("e");
    expect(
      purposePoint(
        "EHDS Art. 53(1)(e) - scientific research: training and validating an AI system",
      ),
    ).toBe("e");
    expect(purposePoint("EHDS Art. 7(3) - primary use")).toBeNull();
    expect(purposePoint(null)).toBeNull();
  });
});

describe("admittedPurposePoints", () => {
  it("lists the six points of the standard policies' isAnyOf", () => {
    expect(admittedPurposePoints(OFFER)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
    ]);
  });

  it("is null when the policy restricts no purpose", () => {
    expect(admittedPurposePoints({ permission: [{ action: "use" }] })).toBe(
      null,
    );
  });

  it("admits nothing for a purpose it excludes, or names outside Art. 53(1)", () => {
    expect(
      admittedPurposePoints({
        permission: {
          action: "use",
          constraint: {
            leftOperand: "ehds:purpose",
            operator: "neq",
            rightOperand: ART53[4],
          },
        },
      }),
    ).toEqual([]);
    expect(
      admittedPurposePoints({
        permission: {
          action: "use",
          constraint: {
            leftOperand: "ehds:purpose",
            operator: "eq",
            rightOperand: "Data Act Art. 5 - the use the user agreed",
          },
        },
      }),
    ).toEqual([]);
  });

  it("reads every standard policy that names an Art. 53(1) purpose", () => {
    for (const p of STANDARD_POLICIES) {
      const points = admittedPurposePoints(p.policy);
      if (JSON.stringify(p.policy).includes("53(1)")) {
        expect(points?.length, p.id).toBeGreaterThan(0);
      }
    }
  });
});

describe("judgeAgreement", () => {
  const offerTerms = termsFingerprint(OFFER);

  it("lets a valid agreement under the current permit be used again", () => {
    expect(
      judgeAgreement(candidate(), { now: NOW, offerTerms, permit: allowed() }),
    ).toEqual({ ok: true });
  });

  it("refuses one the provider retired", () => {
    const j = judgeAgreement(candidate({ retired: true }), {
      now: NOW,
      offerTerms,
      permit: allowed(),
    });
    expect(j).toMatchObject({ ok: false, code: "retired" });
  });

  it("refuses one whose year has run out", () => {
    const j = judgeAgreement(candidate({ signedAtMs: NOW - 400 * DAY }), {
      now: NOW,
      offerTerms,
      permit: allowed(),
    });
    expect(j).toMatchObject({ ok: false, code: "expired" });
    expect(j.ok ? "" : j.date).toBe(
      new Date(NOW - 35 * DAY).toISOString().slice(0, 10),
    );
  });

  it("refuses one signed under other terms than the provider offers now", () => {
    const longer = permitInSpeTerms();
    longer.permission[0].constraint[2].rightOperand = "contractAgreement+730d";
    const j = judgeAgreement(candidate(), {
      now: NOW,
      offerTerms: termsFingerprint(longer),
      permit: allowed(),
    });
    expect(j).toMatchObject({ ok: false, code: "terms-changed" });
  });

  it("does not compare terms the page did not send", () => {
    expect(
      judgeAgreement(candidate(), { now: NOW, permit: allowed() }),
    ).toEqual({ ok: true });
  });

  it("refuses when no permit covers the request, or the register is down", () => {
    expect(
      judgeAgreement(candidate(), {
        now: NOW,
        offerTerms,
        permit: { state: "refused", reason: "Data permit x was revoked." },
      }),
    ).toMatchObject({ ok: false, code: "no-permit" });
    expect(
      judgeAgreement(candidate(), {
        now: NOW,
        offerTerms,
        permit: { state: "unreachable", reason: "Neo4j unavailable" },
      }),
    ).toMatchObject({ ok: false, code: "permit-unknown" });
  });

  it("refuses an agreement signed before the permit was issued", () => {
    const j = judgeAgreement(
      candidate({ signedAtMs: Date.parse("2026-01-15T09:00:00Z") }),
      { now: NOW, offerTerms, permit: allowed() },
    );
    expect(j).toMatchObject({
      ok: false,
      code: "permit-newer",
      permitId: "hdab-medreg-pharmaco-2026-001",
      date: "2026-02-01",
    });
  });

  it("reads the graph's nanosecond times", () => {
    const j = judgeAgreement(candidate(), {
      now: NOW,
      offerTerms,
      permit: allowed({ issuedAt: "2026-02-01T10:00:00.123456789Z" }),
    });
    expect(j).toEqual({ ok: true });
  });

  it("refuses when the dates cannot show which permit it belongs to", () => {
    expect(
      judgeAgreement(candidate(), {
        now: NOW,
        offerTerms,
        permit: allowed({ issuedAt: null }),
      }),
    ).toMatchObject({ ok: false, code: "permit-undated" });
    expect(
      judgeAgreement(candidate({ signedAtMs: 0 }), {
        now: NOW,
        offerTerms,
        permit: allowed(),
      }),
    ).toMatchObject({ ok: false, code: "permit-undated" });
  });

  it("refuses when the agreement's purpose does not cover the permit's", () => {
    const aiTraining = {
      permission: [
        {
          action: "use",
          constraint: [
            {
              leftOperand: "ehds:purpose",
              operator: "eq",
              rightOperand:
                "EHDS Art. 53(1)(e) - scientific research: training and validating an AI system",
            },
          ],
        },
      ],
    };
    const c = candidate({ policy: aiTraining });
    expect(judgeAgreement(c, { now: NOW, permit: allowed() })).toEqual({
      ok: true,
    });
    expect(
      judgeAgreement(c, {
        now: NOW,
        permit: allowed({ purpose: "PUBLIC_HEALTH" }),
      }),
    ).toMatchObject({ ok: false, code: "purpose-not-covered" });
    expect(
      judgeAgreement(c, { now: NOW, permit: allowed({ purpose: null }) }),
    ).toMatchObject({ ok: false, code: "purpose-not-covered" });
  });

  it("lets a demo record without a policy through on the permit alone", () => {
    expect(
      judgeAgreement(candidate({ policy: null, source: "demo" }), {
        now: NOW,
        offerTerms,
        permit: allowed(),
      }),
    ).toEqual({ ok: true });
  });
});

describe("candidateFromAgreement, toReusable, toDeclined", () => {
  it("reads the connector's agreement, signing time in seconds", () => {
    const c = candidateFromAgreement({
      "@id": "agr-9",
      assetId: "fhir-patient-search",
      providerId: "did:web:identityhub%3A7083:alpha-klinik",
      consumerId: "did:web:identityhub%3A7083:pharmaco",
      contractSigningDate: 1774019023,
      policy: AGREEMENT_POLICY,
      retired: false,
    });
    expect(c).toMatchObject({
      agreementId: "agr-9",
      negotiationId: "",
      signedAtMs: 1774019023000,
      retired: false,
      source: "controlplane",
    });
    expect(candidateFromAgreement({ "@id": "x", retired: true })).toMatchObject(
      { retired: true, policy: {}, signedAtMs: 0 },
    );
  });

  it("gives the answer's agreement its period end from the terms", () => {
    const signed = Date.parse("2026-03-20T15:03:43.635Z");
    const r = toReusable(
      candidate({ signedAtMs: signed }),
      (allowed() as Extract<PermitAnswer, { state: "allowed" }>).permit,
    );
    expect(r.signedAt).toBe("2026-03-20T15:03:43.635Z");
    expect(r.validUntil).toBe(new Date(signed + 365 * DAY).toISOString());
    expect(r.permit.permitId).toBe("hdab-medreg-pharmaco-2026-001");
  });

  it("keeps the permit and date a refusal names", () => {
    const d = toDeclined(candidate(), {
      ok: false,
      code: "permit-newer",
      reason: "r",
      permitId: "p-1",
      date: "2026-02-01",
    });
    expect(d).toMatchObject({
      agreementId: "agr-1",
      code: "permit-newer",
      permitId: "p-1",
      date: "2026-02-01",
    });
    expect(
      toDeclined(candidate(), { ok: false, code: "retired", reason: "r" }),
    ).not.toHaveProperty("permitId");
  });
});

describe("offerable", () => {
  const answer: ReuseAnswer = {
    reusable: toReusable(
      candidate(),
      (allowed() as Extract<PermitAnswer, { state: "allowed" }>).permit,
    ),
    declined: null,
  };
  const offer = {
    assetId: "fhir-patient-search",
    providerDid: "did:web:identityhub%3A7083:alpha-klinik",
    policy: OFFER,
  };

  it("offers the route's agreement for the same offer", () => {
    expect(offerable(answer, offer, NOW)?.agreementId).toBe("agr-1");
  });

  it("offers nothing for another asset, provider or terms", () => {
    expect(offerable(null, offer, NOW)).toBeNull();
    expect(
      offerable(answer, { ...offer, assetId: "fhir-observation-bundle" }, NOW),
    ).toBeNull();
    expect(
      offerable(
        answer,
        { ...offer, providerDid: "did:web:identityhub%3A7083:lmc" },
        NOW,
      ),
    ).toBeNull();
    expect(
      offerable(
        answer,
        { ...offer, policy: { permission: [{ action: "use" }] } },
        NOW,
      ),
    ).toBeNull();
  });

  it("offers nothing once the agreement's period is over by the browser's clock", () => {
    expect(offerable(answer, offer, NOW + 400 * DAY)).toBeNull();
  });
});

describe("the GitHub Pages fixture", () => {
  const read = (file: string) =>
    JSON.parse(readFileSync(path.resolve("public/mock", file), "utf8"));

  it("is offered for the static demo catalogue's offer from AlphaKlinik", () => {
    const answer = read("agreements_reusable.json") as ReuseAnswer;
    const reusable = answer.reusable!;
    const alpha = (read("participants.json") as { identity: string }[]).find(
      (p) => p.identity.endsWith(":alpha-klinik"),
    )!;
    // What the static negotiate page builds its offers from.
    const catalog = buildDemoCatalog(
      read("assets.json") as DemoAssetEntry[],
      alpha.identity,
    )!;
    const dataset = (
      catalog.dataset as {
        "@id": string;
        hasPolicy: Record<string, unknown>[];
      }[]
    ).find((d) => d["@id"] === reusable.assetId)!;
    const offer = dataset.hasPolicy[0];
    expect(
      offerable(
        answer,
        {
          assetId: dataset["@id"],
          providerDid: String(offer.assigner),
          policy: offer,
        },
        Date.now(),
      )?.agreementId,
    ).toBe(reusable.agreementId);
  });

  it("names an agreement the transfer page's fixture lists", () => {
    const reusable = (read("agreements_reusable.json") as ReuseAnswer)
      .reusable!;
    const negotiation = (
      read("negotiations.json") as Record<string, unknown>[]
    ).find((n) => n["@id"] === reusable.negotiationId);
    expect(negotiation).toMatchObject({
      state: "FINALIZED",
      contractAgreementId: reusable.agreementId,
      assetId: reusable.assetId,
    });
  });
});
