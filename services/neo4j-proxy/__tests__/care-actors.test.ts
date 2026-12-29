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
 * #1217 (ADR-104): Practitioner, PractitionerRole, the care organisation and
 * Device are resources the records refer to, not text. Each is served once,
 * a prescription names its prescriber, a value a device measured names the
 * device, and a record without a link keeps what it had.
 */
import { describe, it, expect, vi } from "vitest";
import {
  CARE_ACTORS_QUERY,
  actorLinkOf,
  actorRecordKeys,
  applyCareActors,
  withCareActors,
  type ActorLink,
} from "../src/care-actors.js";
import { EMDN, ISCO08, toFhirResource } from "../src/fhir-resource.js";
import { forSecondaryUse } from "../src/opt-out.js";

const GP = {
  resourceId: "prac-jana-keller",
  name: "Dr. med. Jana Keller",
  prefix: "Dr. med.",
  given: "Jana",
  family: "Keller",
  gender: "female",
  identifier: "https://ehds.mabu.red/fhir/sid/practitioner|prac-jana-keller",
};
const PRACTICE = {
  resourceId: "org-hausarztpraxis-musterstadt",
  name: "Hausarztpraxis Musterstadt (fictional)",
  typeCode: "prov",
  city: "Berlin",
  country: "DE",
};
const ROLE = {
  resourceId: "role-jana-keller-musterstadt",
  iscoCode: "2211",
  iscoDisplay: "Generalist medical practitioners",
};
const LAB = {
  resourceId: "org-alphaklinik-zentrallabor",
  name: "AlphaKlinik Berlin, Zentrallabor (fictional)",
  typeCode: "dept",
};
const ECG = {
  resourceId: "dev-ecg",
  deviceName: "Resting ECG recorder",
  emdnCode: "Z12050301",
  emdnDisplay: "GENERAL PURPOSE ELECTROCARDIOGRAPHS",
};
const TRACKER = {
  resourceId: "dev-P1-fitness-tracker",
  deviceName: "Fictional fitness tracker",
  typeText: "Consumer wearable, not a medical device",
};

const prescription = () =>
  toFhirResource(
    "MedicationRequest",
    { resourceId: "mr-1", code: "314076" },
    "P1",
  );
const labValue = (id: string, performer?: string) =>
  toFhirResource(
    "Observation",
    { resourceId: id, code: "4548-4", category: "laboratory", performer },
    "P1",
  );
const steps = () =>
  toFhirResource(
    "Observation",
    {
      resourceId: "obs-steps",
      code: "41950-7",
      category: "activity",
      performer: "Fictional fitness tracker",
    },
    "P1",
  );

const prescribed: ActorLink = {
  type: "MedicationRequest",
  id: "mr-1",
  rel: "PRESCRIBED_BY",
  label: "PractitionerRole",
  actor: ROLE,
  practitioner: GP,
  organization: PRACTICE,
};

describe("care actors in the FHIR facade", () => {
  it("names the prescriber and serves the role, the practitioner and the practice once", () => {
    const mr = prescription();
    const mr2 = toFhirResource(
      "MedicationRequest",
      { resourceId: "mr-2", code: "617310" },
      "P1",
    );
    const actors = applyCareActors(
      [mr, mr2],
      [prescribed, { ...prescribed, id: "mr-2" }],
      "P1",
    );
    expect(mr.requester).toEqual({
      reference: "PractitionerRole/role-jana-keller-musterstadt",
    });
    expect(mr2.requester).toEqual(mr.requester);
    expect(actors.map((a) => `${a.resourceType}/${a.id}`)).toEqual([
      "Practitioner/prac-jana-keller",
      "Organization/org-hausarztpraxis-musterstadt",
      "PractitionerRole/role-jana-keller-musterstadt",
    ]);
    const role = actors[2];
    expect(role.practitioner).toEqual({
      reference: "Practitioner/prac-jana-keller",
    });
    expect(role.organization).toEqual({
      reference: "Organization/org-hausarztpraxis-musterstadt",
    });
    expect(role.code).toEqual([
      {
        coding: [
          {
            system: ISCO08,
            code: "2211",
            display: "Generalist medical practitioners",
          },
        ],
      },
    ]);
    expect(actors[0].name).toEqual([
      {
        text: "Dr. med. Jana Keller",
        family: "Keller",
        given: ["Jana"],
        prefix: ["Dr. med."],
      },
    ]);
  });

  it("points a laboratory value at its laboratory, by reference", () => {
    const obs = labValue("obs-hba1c", LAB.name);
    applyCareActors(
      [obs],
      [
        {
          type: "Observation",
          id: "obs-hba1c",
          rel: "PERFORMED_BY",
          label: "CareOrganization",
          actor: LAB,
        },
      ],
    );
    expect(obs.performer).toEqual([
      {
        reference: "Organization/org-alphaklinik-zentrallabor",
        display: "AlphaKlinik Berlin, Zentrallabor (fictional)",
      },
    ]);
  });

  it("names the device that measured a value, not a performer", () => {
    const obs = steps();
    const actors = applyCareActors(
      [obs],
      [
        {
          type: "Observation",
          id: "obs-steps",
          rel: "MEASURED_BY",
          label: "Device",
          actor: TRACKER,
        },
      ],
      "P1",
    );
    expect(obs.performer).toBeUndefined();
    expect(obs.device).toEqual({
      reference: "Device/dev-P1-fitness-tracker",
      display: "Fictional fitness tracker",
    });
    // A wearable belongs to the patient and has no EMDN code.
    expect(actors[0]).toMatchObject({
      resourceType: "Device",
      patient: { reference: "Patient/P1" },
      type: { text: "Consumer wearable, not a medical device" },
    });
    expect(actors[0].type).not.toHaveProperty("coding");
  });

  it("codes a department's device in EMDN and gives it its owner", () => {
    const obs = labValue("obs-hr");
    const [lab, device] = applyCareActors(
      [obs],
      [
        {
          type: "Observation",
          id: "obs-hr",
          rel: "MEASURED_BY",
          label: "Device",
          actor: ECG,
          owner: LAB,
        },
      ],
      "P1",
    );
    expect(lab.resourceType).toBe("Organization");
    expect(device).toMatchObject({
      owner: { reference: "Organization/org-alphaklinik-zentrallabor" },
      type: {
        coding: [
          {
            system: EMDN,
            code: "Z12050301",
            display: "GENERAL PURPOSE ELECTROCARDIOGRAPHS",
          },
        ],
      },
    });
    expect(device).not.toHaveProperty("patient");
    // A laboratory value with no linked performer keeps "unknown".
    expect(JSON.stringify(obs.performer)).toContain("data-absent-reason");
  });

  it("leaves a record without a link as the mapper made it", () => {
    const obs = labValue("obs-x", "Some laboratory");
    const before = JSON.stringify(obs);
    // The link starts from mr-1, which is not among the records: nothing is
    // served for it.
    expect(applyCareActors([obs], [prescribed])).toEqual([]);
    expect(JSON.stringify(obs)).toBe(before);
  });

  it("serves a wearable only with its own patient's records", () => {
    const ring = {
      resourceId: "dev-P2-fitness-ring",
      deviceName: "Fictional fitness ring",
      typeText: "Consumer wearable, not a medical device",
    };
    const p2Steps = toFhirResource(
      "Observation",
      { resourceId: "obs-p2-steps", code: "41950-7", category: "activity" },
      "P2",
    );
    const links: ActorLink[] = [
      {
        type: "Observation",
        id: "obs-steps",
        rel: "MEASURED_BY",
        label: "Device",
        actor: TRACKER,
      },
      {
        type: "Observation",
        id: "obs-p2-steps",
        rel: "MEASURED_BY",
        label: "Device",
        actor: ring,
      },
    ];
    // Both patients' links handed over, as the facade sample once did.
    const p1 = applyCareActors([steps()], links, "P1");
    const p2 = applyCareActors([p2Steps], links, "P2");
    expect(p1.map((a) => [a.id, a.patient])).toEqual([
      ["dev-P1-fitness-tracker", { reference: "Patient/P1" }],
    ]);
    expect(p2.map((a) => [a.id, a.patient])).toEqual([
      ["dev-P2-fitness-ring", { reference: "Patient/P2" }],
    ]);
  });

  it("reads a result row, and skips one that is not a link", () => {
    const row: Record<string, unknown> = {
      type: "MedicationRequest",
      id: "mr-1",
      rel: "PRESCRIBED_BY",
      label: "PractitionerRole",
      a: { properties: ROLE },
      pr: { properties: GP },
      org: null,
      own: null,
    };
    expect(actorLinkOf((k) => row[k])).toMatchObject({
      label: "PractitionerRole",
      practitioner: GP,
      organization: undefined,
    });
    expect(actorLinkOf((k) => ({ ...row, rel: "KNOWS" })[k])).toBeUndefined();
    expect(
      actorLinkOf((k) => ({ ...row, label: "Patient" })[k]),
    ).toBeUndefined();
    expect(actorLinkOf((k) => ({ ...row, a: null })[k])).toBeUndefined();
  });

  it("asks once per answer, for the record types a link starts from", async () => {
    const run = vi.fn().mockResolvedValue({ records: [] });
    const resources = [
      toFhirResource("Patient", { resourceId: "P1" }),
      prescription(),
      labValue("obs-1"),
      toFhirResource("Condition", { resourceId: "c-1", code: "44054006" }),
    ];
    expect(actorRecordKeys(resources)).toEqual([
      { type: "MedicationRequest", id: "mr-1" },
      { type: "Observation", id: "obs-1" },
    ]);
    await withCareActors({ run }, resources, "P1", "http://x/fhir");
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toBe(CARE_ACTORS_QUERY);
    run.mockClear();
    await withCareActors({ run }, [resources[0]], "P1", "http://x/fhir");
    expect(run).not.toHaveBeenCalled();
  });

  it("seeks each record by its label and key, and reads no person", () => {
    for (const label of [
      "Observation",
      "DiagnosticReport",
      "Immunization",
      "MedicationRequest",
      "Encounter",
    ]) {
      expect(CARE_ACTORS_QUERY).toContain(
        `MATCH (n:${label} {resourceId: r.id})`,
      );
    }
    expect(CARE_ACTORS_QUERY).not.toMatch(/IN labels\(n\)/);
    // The opt-out rewrite narrows the person-level records as everywhere
    // else (ADR-062): an opted-out person's records name no one.
    expect(forSecondaryUse(CARE_ACTORS_QUERY)).toContain(
      "MATCH (n:(Observation)&!OptedOut&!OwnUseOnly {resourceId: r.id})",
    );
  });
});
