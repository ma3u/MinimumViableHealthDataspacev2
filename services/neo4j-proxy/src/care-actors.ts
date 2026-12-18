/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  fhirIdOf,
  toFhirEntry,
  toFhirResource,
  type Resource,
} from "./fhir-resource.js";
import type { Runner } from "./code-mappings.js";

// ---------------------------------------------------------------------------
// Who and what produced a record, as resources (#1217, ADR-104)
// ---------------------------------------------------------------------------
//
// The graph links a record to the nodes that produced it:
//
//   (:Observation|DiagnosticReport|Immunization)-[:PERFORMED_BY]->(:CareOrganization|PractitionerRole|Practitioner)
//   (:Observation)-[:MEASURED_BY]->(:Device)
//   (:MedicationRequest)-[:PRESCRIBED_BY]->(:PractitionerRole|Practitioner)
//   (:Encounter)-[:PARTICIPANT]->(:Practitioner), -[:SERVICE_PROVIDER]->(:CareOrganization)
//
// The facade serves each linked node once per answer, as a Practitioner,
// PractitionerRole, Organization or Device (a PractitionerRole brings its
// Practitioner and Organization), and the record refers to it by reference
// in place of the text the seeds wrote. A record without a link keeps what
// the mapper made of its text. One query per answer: every record's type
// and id go in as a parameter, and each lookup is an index seek on the
// type's resourceId constraint.

type Props = Record<string, unknown>;

export const ACTOR_RELS = [
  "PERFORMED_BY",
  "MEASURED_BY",
  "PRESCRIBED_BY",
  "PARTICIPANT",
  "SERVICE_PROVIDER",
] as const;
export type ActorRel = (typeof ACTOR_RELS)[number];

/** The record types a link starts from. */
const RECORD_TYPES = new Set([
  "Observation",
  "DiagnosticReport",
  "Immunization",
  "MedicationRequest",
  "Encounter",
]);

/** A graph label as the resource it is served as. */
const RESOURCE_OF: Record<string, string> = {
  Practitioner: "Practitioner",
  PractitionerRole: "PractitionerRole",
  CareOrganization: "Organization",
  Device: "Device",
};

export interface ActorLink {
  /** The record: its resource type and FHIR id. */
  type: string;
  id: string;
  rel: ActorRel;
  /** The linked node's label, one of RESOURCE_OF's keys. */
  label: string;
  actor: Props;
  /** A PractitionerRole's Practitioner and CareOrganization. */
  practitioner?: Props;
  organization?: Props;
  /** A Device's owning CareOrganization. */
  owner?: Props;
}

export const CARE_ACTORS_QUERY = `
UNWIND $records AS r
CALL (r) {
  MATCH (n:Observation {resourceId: r.id}) WHERE r.type = 'Observation' RETURN n
  UNION
  MATCH (n:DiagnosticReport {resourceId: r.id}) WHERE r.type = 'DiagnosticReport' RETURN n
  UNION
  MATCH (n:Immunization {resourceId: r.id}) WHERE r.type = 'Immunization' RETURN n
  UNION
  MATCH (n:MedicationRequest {resourceId: r.id}) WHERE r.type = 'MedicationRequest' RETURN n
  UNION
  MATCH (n:Encounter {resourceId: r.id}) WHERE r.type = 'Encounter' RETURN n
}
MATCH (n)-[rel:PERFORMED_BY|MEASURED_BY|PRESCRIBED_BY|PARTICIPANT|SERVICE_PROVIDER]->(a)
WHERE a:Practitioner OR a:PractitionerRole OR a:CareOrganization OR a:Device
OPTIONAL MATCH (a)-[:PRACTITIONER]->(pr:Practitioner)
OPTIONAL MATCH (a)-[:AT_ORGANIZATION]->(org:CareOrganization)
OPTIONAL MATCH (a)-[:OWNED_BY]->(own:CareOrganization)
RETURN r.type AS type, r.id AS id, type(rel) AS rel,
       [l IN labels(a) WHERE l IN ['Practitioner', 'PractitionerRole', 'CareOrganization', 'Device']][0] AS label,
       a, pr, org, own
ORDER BY type, id, rel, a.resourceId
`;

/** The (type, id) of every record a link may start from. */
export function actorRecordKeys(
  resources: Resource[],
): { type: string; id: string }[] {
  const seen = new Map<string, { type: string; id: string }>();
  for (const r of resources) {
    const type = String(r.resourceType);
    if (!RECORD_TYPES.has(type) || typeof r.id !== "string") continue;
    seen.set(`${type}/${r.id}`, { type, id: r.id });
  }
  return [...seen.values()];
}

const propsOf = (v: unknown): Props | undefined =>
  v && typeof v === "object" && "properties" in (v as object)
    ? (v as { properties: Props }).properties ?? undefined
    : undefined;

/** A query result row as an ActorLink, or undefined when it is not one. */
export function actorLinkOf(
  get: (k: string) => unknown,
): ActorLink | undefined {
  const type = get("type");
  const id = get("id");
  const rel = get("rel");
  const label = get("label");
  const actor = propsOf(get("a"));
  if (typeof type !== "string" || typeof id !== "string") return undefined;
  if (!ACTOR_RELS.includes(rel as ActorRel)) return undefined;
  if (typeof label !== "string" || !RESOURCE_OF[label] || !actor) {
    return undefined;
  }
  return {
    type,
    id,
    rel: rel as ActorRel,
    label,
    actor,
    practitioner: propsOf(get("pr")),
    organization: propsOf(get("org")),
    owner: propsOf(get("own")),
  };
}

const ref = (resource: Resource) => ({
  reference: `${resource.resourceType}/${resource.id}`,
  ...(displayOf(resource) ? { display: displayOf(resource) } : {}),
});

function displayOf(r: Resource): string | undefined {
  if (typeof r.name === "string") return r.name;
  const name = (r.name as { text?: string }[] | undefined)?.[0]?.text;
  if (name) return name;
  return (r.deviceName as { name?: string }[] | undefined)?.[0]?.name;
}

/**
 * Serve the linked nodes and point the records at them, in place. Returns
 * the actor resources, each once, in the order they were first linked.
 *
 * Only links that start from one of `resources` count. A link from another
 * record would serve its actor here, and a patient's own wearable would then
 * be served as `patientId`'s: the facade sample once gave P2's fitness ring
 * to P1 that way.
 */
export function applyCareActors(
  resources: Resource[],
  links: ActorLink[],
  patientId?: string,
): Resource[] {
  const records = new Set(
    resources.map((r) => `${String(r.resourceType)}/${String(r.id)}`),
  );
  const actors = new Map<string, Resource>();
  const serve = (label: string, props: Props, extra: Props = {}) => {
    const type = RESOURCE_OF[label];
    const id = fhirIdOf(props);
    if (!id) return undefined;
    const key = `${type}/${id}`;
    if (!actors.has(key)) {
      actors.set(key, toFhirResource(type, { ...props, ...extra }, patientId));
    }
    return actors.get(key)!;
  };

  const byRecord = new Map<string, Map<ActorRel, Resource[]>>();
  for (const l of links) {
    if (!records.has(`${l.type}/${l.id}`)) continue;
    let actor: Resource | undefined;
    if (l.label === "PractitionerRole") {
      const pr = l.practitioner && serve("Practitioner", l.practitioner);
      const org = l.organization && serve("CareOrganization", l.organization);
      actor = serve("PractitionerRole", l.actor, {
        practitionerId: pr?.id,
        organizationId: org?.id,
      });
    } else if (l.label === "Device") {
      const owner = l.owner && serve("CareOrganization", l.owner);
      actor = serve("Device", l.actor, { ownerId: owner?.id });
    } else {
      actor = serve(l.label, l.actor);
    }
    if (!actor) continue;
    const key = `${l.type}/${l.id}`;
    const rels = byRecord.get(key) ?? new Map<ActorRel, Resource[]>();
    const list = rels.get(l.rel) ?? [];
    if (!list.includes(actor)) list.push(actor);
    rels.set(l.rel, list);
    byRecord.set(key, rels);
  }

  for (const r of resources) {
    const rels = byRecord.get(`${r.resourceType}/${r.id}`);
    if (!rels) continue;
    const performers = (rels.get("PERFORMED_BY") ?? []).filter(
      (a) => a.resourceType !== "Device",
    );
    const devices = rels.get("MEASURED_BY") ?? [];
    const prescribers = rels.get("PRESCRIBED_BY") ?? [];
    switch (r.resourceType) {
      case "Observation":
        // A value a device measured names the device, not a performer; a
        // laboratory value keeps the mapper's "unknown" if no one is linked.
        if (performers.length) r.performer = performers.map(ref);
        else if (devices.length && !isLaboratory(r)) delete r.performer;
        if (devices.length) r.device = ref(devices[0]);
        break;
      case "DiagnosticReport":
        if (performers.length) r.performer = performers.map(ref);
        break;
      case "Immunization":
        if (performers.length) {
          r.performer = performers.map((a) => ({ actor: ref(a) }));
        }
        break;
      case "MedicationRequest":
        if (prescribers.length) r.requester = ref(prescribers[0]);
        break;
      case "Encounter": {
        const participants = rels.get("PARTICIPANT") ?? [];
        const provider = rels.get("SERVICE_PROVIDER")?.[0];
        if (participants.length) {
          r.participant = participants.map((a) => ({ individual: ref(a) }));
        }
        if (provider) r.serviceProvider = ref(provider);
        break;
      }
    }
  }
  return [...actors.values()];
}

function isLaboratory(r: Resource): boolean {
  return JSON.stringify(r.category ?? "").includes('"laboratory"');
}

/**
 * Look up the actors of these records (one query), point the records at
 * them, and return the actors' bundle entries.
 */
export async function withCareActors(
  runner: Runner,
  resources: Resource[],
  patientId: string | undefined,
  base: string,
): Promise<ReturnType<typeof toFhirEntry>[]> {
  const records = actorRecordKeys(resources);
  if (records.length === 0) return [];
  const result = await runner.run(CARE_ACTORS_QUERY, { records });
  const links = (result?.records ?? [])
    .map((r) => actorLinkOf((k) => r.get(k)))
    .filter((l): l is ActorLink => l !== undefined);
  return applyCareActors(resources, links, patientId).map((a) =>
    toFhirEntry(a, base),
  );
}
