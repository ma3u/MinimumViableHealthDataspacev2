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
 * The data permit gate.
 *
 * Regulation (EU) 2025/327: a health data user may access electronic health
 * data for secondary use only under a data permit issued by a health data
 * access body (Art. 61(1)); the body issues it after the Art. 68 assessment;
 * access then happens in a secure processing environment (Art. 73). In the
 * graph a permit is an HDABApproval with status APPROVED that APPROVES the
 * consumer's AccessApplication and GRANTS_ACCESS_TO the HealthDataset.
 *
 * POST /api/transfers calls checkPermit() before it does anything else, so a
 * refusal on /compliance really stops step 5 of the journey. Until issue #206
 * that page was read-only and the transfer route never looked at a permit.
 *
 * Which dataset (ADR-130): a permit covers a dataset, a connector agreement
 * names an asset, such as "fhir-cohort-bundle". The graph links the two: a
 * dataset's Distribution lists the assets that release it (`assetIds`,
 * neo4j/register-dataspace-assets.cypher for the seeded offers,
 * lib/asset-dataset.ts for those a holder registers). An asset is held to a permit for
 * its own dataset, whatever dataset the caller names; an asset that has a
 * dataset's id is that dataset (ADR-128); an asset no dataset lists is
 * refused. Holders may use the same asset id, so a link a holder made counts
 * only for what that holder provides (`linkedBy`), and a seeded link for the
 * organisations it names (`providedBy`). Only the catalogue assets, which
 * release metadata and no dataset,
 * pass under any valid permit. A caller with no asset at all, a query, is
 * held to the dataset it names, or to any valid permit when it names none.
 */
import { runQuery } from "@/lib/neo4j";
import { retentionCypher } from "@/lib/retention";
import { DSP_PROTOCOL } from "@/lib/dsp-protocol";
import { parseGraphTime } from "@/lib/permits";

export const PERMIT_ARTICLE =
  "Regulation (EU) 2025/327, Art. 61(1) and Art. 68";

export interface PermitRow {
  permitId: string;
  status: string;
  datasetId: string | null;
  datasetTitle: string | null;
  validUntil: string | null;
  purpose: string | null;
  applicationId: string | null;
  /** When the access body decided; an agreement is used again only after it (#1451). */
  issuedAt?: string | null;
  revokedAt?: string | null;
  revocationReason?: string | null;
  /** The application invoked the Art. 71(4) exception (ADR-062). */
  art71Exception?: boolean | null;
  /** Art. 67(2)(a): the natural persons who will access the data. */
  namedPersons?: string | null;
}

export interface PermitCheck {
  allowed: boolean;
  consumerDid: string | null;
  permitId: string | null;
  datasetId: string | null;
  datasetMatched: boolean;
  validUntil: string | null;
  purpose: string | null;
  /** When the chosen permit was issued; set only when it is allowed. */
  issuedAt?: string | null;
  reason: string;
  article: string;
  /** Art. 67(2)(a): the persons the permit's application names. */
  namedPersons?: string | null;
}

/** Every decision the access bodies have taken on this consumer's applications. */
export async function findPermits(consumerDid: string): Promise<PermitRow[]> {
  return runQuery<PermitRow>(
    `MATCH (consumer:Participant)
     WHERE coalesce(consumer.participantId, consumer.id) = $consumerDid
     MATCH (consumer)-[:SUBMITTED]->(app:AccessApplication)<-[:APPROVES]-(permit:HDABApproval)
     OPTIONAL MATCH (permit)-[:GRANTS_ACCESS_TO]->(ds:HealthDataset)
     RETURN permit.approvalId                                       AS permitId,
            toUpper(coalesce(permit.status, ''))                    AS status,
            coalesce(ds.datasetId, ds.id, app.datasetId)            AS datasetId,
            coalesce(ds.title, ds.name)                             AS datasetTitle,
            toString(permit.validUntil)                             AS validUntil,
            coalesce(permit.permittedPurpose, app.requestedPurpose) AS purpose,
            app.applicationId                                       AS applicationId,
            toString(coalesce(permit.decidedAt, permit.approvedAt, permit.validFrom))
                                                                    AS issuedAt,
            toString(permit.revokedAt)                              AS revokedAt,
            permit.revocationReason                                 AS revocationReason,
            app.art71Exception = true                               AS art71Exception,
            app.namedPersons                                        AS namedPersons
     ORDER BY permit.validUntil DESC`,
    { consumerDid },
  );
}

function norm(s: string | null | undefined): string {
  return (s ?? "").trim().toLowerCase();
}

/** Assets that release the catalogue's metadata, which belongs to no dataset. */
export const CATALOGUE_ASSETS = [
  "healthdcatap-catalog",
  "federated-healthdcatap-catalog",
];

export interface AssetLink {
  datasetId: string;
  /** The organisation that linked it on the share page; null when seeded. */
  linkedBy: string | null;
  /** The organisations whose offers a seeded link is for. */
  providedBy?: string[] | null;
}

/**
 * Whether a link counts for what this organisation provides. A seeded link
 * counts for an unknown provider too: the demo's own agreements name none. A
 * graph seeded before `providedBy` existed is read as it was.
 */
export function linkCountsFor(
  link: AssetLink,
  organisation: string | null,
): boolean {
  if (link.linkedBy) return link.linkedBy === organisation;
  if (!organisation || !link.providedBy?.length) return true;
  return link.providedBy.includes(organisation);
}

/** The datasets an asset releases, as the graph's Distributions list it. */
export async function datasetsOfAsset(assetId: string): Promise<AssetLink[]> {
  return runQuery<AssetLink>(
    `MATCH (ds:HealthDataset)-[:HAS_DISTRIBUTION]->(dist:Distribution)
     WHERE $assetId IN dist.assetIds
     RETURN DISTINCT ds.datasetId AS datasetId, dist.linkedBy AS linkedBy,
            dist.providedBy AS providedBy`,
    { assetId },
  );
}

/**
 * The dataset a permit has to cover: null when any valid one will do, or why
 * none can.
 */
async function datasetToCover(input: {
  datasetId?: string | null;
  assetId?: string | null;
  provider?: string | null;
}): Promise<{ datasetId: string | null } | { refusal: string }> {
  const { assetId } = input;
  if (assetId === undefined || assetId === null) {
    return { datasetId: input.datasetId ?? null };
  }
  if (assetId.startsWith("dataset:")) return { datasetId: assetId };
  if (CATALOGUE_ASSETS.includes(assetId)) return { datasetId: null };
  if (!assetId) {
    return {
      refusal: "The transfer names no asset, so no data permit can cover it.",
    };
  }
  const provider = didFromCounterParty(input.provider);
  const datasets = [
    ...new Set(
      (await datasetsOfAsset(assetId))
        .filter((link) => linkCountsFor(link, provider))
        .map((link) => link.datasetId),
    ),
  ];
  if (datasets.length === 1) return { datasetId: datasets[0] };
  return {
    refusal: datasets.length
      ? `The asset ${assetId} is linked to several datasets (${datasets.join(
          ", ",
        )}), so it is not clear which data permit covers it.`
      : `The asset ${assetId} is not linked to a dataset in the catalogue, so no data permit can cover it.`,
  };
}

export async function checkPermit(input: {
  consumerDid: string | null;
  datasetId?: string | null;
  assetId?: string | null;
  /** Who provides the asset, as the connector's agreement names it. */
  provider?: string | null;
  /** Prefer a permit that names this person (#1236); any valid one otherwise. */
  person?: GatePerson;
  now?: Date;
}): Promise<PermitCheck> {
  const base: Omit<PermitCheck, "allowed" | "reason"> = {
    consumerDid: input.consumerDid,
    permitId: null,
    datasetId: null,
    datasetMatched: false,
    validUntil: null,
    purpose: null,
    article: PERMIT_ARTICLE,
  };
  if (!input.consumerDid) {
    return {
      ...base,
      allowed: false,
      reason:
        "The consumer of this contract could not be identified, so no data permit can be verified.",
    };
  }
  const now = (input.now ?? new Date()).getTime();
  const rows = await findPermits(input.consumerDid);
  if (rows.length === 0) {
    return {
      ...base,
      allowed: false,
      reason: `${input.consumerDid} holds no data permit: no health data access body has decided on an access application for this participant.`,
    };
  }
  const approved = rows.filter((r) => r.status === "APPROVED");
  if (approved.length === 0) {
    const revoked = rows.find((r) => r.status === "REVOKED");
    if (revoked) {
      return {
        ...base,
        allowed: false,
        permitId: revoked.permitId,
        reason: `Data permit ${revoked.permitId} was revoked on ${(
          revoked.revokedAt ?? ""
        ).slice(0, 10)} (Art. 63(3))${
          revoked.revocationReason ? `: ${revoked.revocationReason}` : ""
        }.`,
      };
    }
    return {
      ...base,
      allowed: false,
      permitId: rows[0].permitId,
      reason: `The health data access body refused the access application of ${input.consumerDid} (${rows[0].permitId}); no data permit exists.`,
    };
  }
  const unexpired = approved.filter((r) => {
    const t = parseGraphTime(r.validUntil);
    return t === null || t >= now;
  });
  // Several permits may cover the caller's organisation; the one that names
  // the signed-in person is the one their access runs under (#1236).
  const naming = input.person
    ? unexpired.filter((r) => personIsNamed(r.namedPersons, input.person!))
    : [];
  const valid = naming.length ? naming : unexpired;
  if (valid.length === 0) {
    return {
      ...base,
      allowed: false,
      permitId: approved[0].permitId,
      validUntil: approved[0].validUntil,
      reason: `Data permit ${approved[0].permitId} expired on ${(
        approved[0].validUntil ?? ""
      ).slice(0, 10)}.`,
    };
  }

  const cover = await datasetToCover(input);
  if ("refusal" in cover) {
    return { ...base, allowed: false, reason: cover.refusal };
  }
  const { datasetId } = cover;
  const wanted = norm(datasetId);
  if (wanted) {
    const hit = valid.find((r) => norm(r.datasetId) === wanted);
    if (!hit) {
      // A permit for exactly this dataset that the body took back is the
      // reason that matters, not the other permits the consumer still holds.
      const revokedHere = rows.find(
        (r) => r.status === "REVOKED" && norm(r.datasetId) === wanted,
      );
      if (revokedHere) {
        return {
          ...base,
          allowed: false,
          permitId: revokedHere.permitId,
          datasetId,
          reason: `Data permit ${
            revokedHere.permitId
          } for ${datasetId} was revoked on ${(
            revokedHere.revokedAt ?? ""
          ).slice(0, 10)} (Art. 63(3))${
            revokedHere.revocationReason
              ? `: ${revokedHere.revocationReason}`
              : ""
          }.`,
        };
      }
      return {
        ...base,
        allowed: false,
        datasetId,
        reason: `${input.consumerDid} holds ${
          valid.length === 1 ? "a data permit" : "data permits"
        } for ${valid
          .map((r) => r.datasetId ?? "an unnamed dataset")
          .join(", ")}, none for ${datasetId}.`,
      };
    }
    return {
      ...base,
      allowed: true,
      permitId: hit.permitId,
      datasetId: hit.datasetId,
      datasetMatched: true,
      validUntil: hit.validUntil,
      purpose: hit.purpose,
      issuedAt: hit.issuedAt ?? null,
      namedPersons: hit.namedPersons ?? null,
      reason: `Covered by data permit ${hit.permitId} for ${hit.datasetId}.`,
    };
  }

  const chosen = valid[0];
  return {
    ...base,
    allowed: true,
    permitId: chosen.permitId,
    datasetId: chosen.datasetId,
    datasetMatched: false,
    validUntil: chosen.validUntil,
    purpose: chosen.purpose,
    issuedAt: chosen.issuedAt ?? null,
    namedPersons: chosen.namedPersons ?? null,
    reason: input.assetId
      ? `Covered by data permit ${chosen.permitId}; the asset ${input.assetId} releases the catalogue's metadata, not a dataset.`
      : `Covered by data permit ${chosen.permitId}; no dataset was named to check it against.`,
  };
}

/** The audit headers a permitted access carries to the neo4j-proxy. */
function permitHeaders(check: PermitCheck): Record<string, string> {
  if (!check.allowed || !check.permitId) return {};
  const headers: Record<string, string> = { "X-Permit": check.permitId };
  if (check.datasetId) headers["X-Dataset"] = check.datasetId;
  if (check.purpose) headers["X-Purpose"] = check.purpose;
  return headers;
}

/**
 * Headers that tell the neo4j-proxy which permit, dataset and purpose an
 * access runs under, so its audit record (TransferEvent) says more than the
 * endpoint. Empty when the consumer holds no valid permit. Never throws: an
 * audit detail must not break the query it describes.
 */
export async function activePermitHeaders(
  consumerDid: string | null,
): Promise<Record<string, string>> {
  if (!consumerDid) return {};
  try {
    return permitHeaders(await checkPermit({ consumerDid }));
  } catch {
    return {};
  }
}

/**
 * Whether Art. 61(1) applies to this caller. A health data user (DATA_USER)
 * accesses data for secondary use and needs a permit. A data holder looking
 * at its own data, the access body supervising, the trust centre operator
 * and the dataspace operator are not data users in that sense.
 */
const EXEMPT_ROLES = [
  "EDC_ADMIN",
  "DATA_HOLDER",
  "HDAB_AUTHORITY",
  "TRUST_CENTER_OPERATOR",
];

export function needsPermit(roles: string[]): boolean {
  return (
    roles.includes("DATA_USER") && !roles.some((r) => EXEMPT_ROLES.includes(r))
  );
}

/** The signed-in person, as the gate compares them with a permit's named persons. */
export interface GatePerson {
  email?: string | null;
  username?: string | null;
  name?: string | null;
}

/**
 * Whether the person is one of those the permit's application names (draft
 * SPE implementing act Art. 5(3); Regulation (EU) 2025/327 Art. 67(2)(a),
 * #1236). The application names them in free text; a person is named when
 * their e-mail address or login appears in it as a whole word.
 */
export function personIsNamed(
  namedPersons: string | null | undefined,
  person: GatePerson,
): boolean {
  const text = norm(namedPersons);
  if (!text) return false;
  return [person.email, person.username]
    .map(norm)
    .filter((k) => k.length >= 3)
    .some((k) =>
      new RegExp(
        `(^|[^a-z0-9@._-])${k.replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&",
        )}($|[^a-z0-9@._-])`,
      ).test(text),
    );
}

export type SecondaryUseGate =
  | {
      allowed: true;
      /** The permit the access runs under; null when the caller is exempt. */
      check: PermitCheck | null;
      headers: Record<string, string>;
    }
  | {
      allowed: false;
      status: 403 | 503;
      body: {
        error: string;
        reason: string;
        article: string;
        consumerDid: string;
        permitId: string | null;
        odrlEnforced: true;
      };
    };

/**
 * The gate in front of the secure processing environment (Art. 73): the
 * query and analytics routes call it before they touch any data. A data
 * user without an approved, unexpired permit is refused with the article
 * (Art. 61(1)); the body's refusal or revocation on /compliance therefore
 * stops the next query, not only the next transfer (issue #206, M3 and M4).
 * When the caller names a dataset the check is strict on it, as it is for
 * transfers. An exempt caller passes and still gets the audit headers of
 * any permit it happens to hold.
 */
export async function gateSecondaryUse(input: {
  consumerDid: string;
  roles: string[];
  datasetId?: string | null;
  /** The word the refusal uses: "query", "analysis". */
  what: string;
  /** The signed-in person; a data user must be named in the permit (#1236). */
  person?: GatePerson;
  now?: Date;
}): Promise<SecondaryUseGate> {
  if (!needsPermit(input.roles)) {
    return {
      allowed: true,
      check: null,
      headers: await activePermitHeaders(input.consumerDid),
    };
  }
  let check: PermitCheck;
  try {
    check = await checkPermit({
      consumerDid: input.consumerDid,
      datasetId: input.datasetId ?? null,
      person: input.person,
      now: input.now,
    });
  } catch (err) {
    return {
      allowed: false,
      status: 503,
      body: {
        error: `The data permit register is unreachable; a ${input.what} is not allowed without it`,
        reason: err instanceof Error ? err.message : String(err),
        article: PERMIT_ARTICLE,
        consumerDid: input.consumerDid,
        permitId: null,
        odrlEnforced: true,
      },
    };
  }
  if (!check.allowed) {
    return {
      allowed: false,
      status: 403,
      body: {
        error: `No data permit covers this ${input.what}`,
        reason: check.reason,
        article: check.article,
        consumerDid: input.consumerDid,
        permitId: check.permitId,
        odrlEnforced: true,
      },
    };
  }
  // Only the persons the permit names may use it (draft SPE act Art. 5(3)).
  if (input.person && !personIsNamed(check.namedPersons, input.person)) {
    return {
      allowed: false,
      status: 403,
      body: {
        error: `You are not one of the persons named in data permit ${check.permitId}`,
        reason: check.namedPersons
          ? `The application for data permit ${check.permitId} names who may access the data (Art. 67(2)(a)); your account is not among them. The applicant can ask the health data access body to amend the permit.`
          : `The application for data permit ${check.permitId} names no person who may access the data (Art. 67(2)(a)), so no one can use it until the health data access body amends it.`,
        article:
          "Regulation (EU) 2025/327, Art. 67(2)(a); draft SPE implementing act, Art. 5(3)",
        consumerDid: input.consumerDid,
        permitId: check.permitId,
        odrlEnforced: true,
      },
    };
  }
  return { allowed: true, check, headers: permitHeaders(check) };
}

const SLUG_TO_DID: Record<string, string> = {
  pharmaco: "did:web:pharmaco.de:research",
  "alpha-klinik": "did:web:alpha-klinik.de:participant",
  alphaklinik: "did:web:alpha-klinik.de:participant",
  lmc: "did:web:lmc.nl:clinic",
  medreg: "did:web:medreg.de:hdab",
  irs: "did:web:irs.fr:hdab",
};

/**
 * The consumer DID behind an agreement's counterparty id. EDC-V identities
 * look like "did:web:identityhub%3A7083:pharmaco"; the fixtures also carry
 * plain did:web ids. Null when nothing recognisable is there.
 */
export function didFromCounterParty(
  counterPartyId: string | null | undefined,
): string | null {
  if (!counterPartyId) return null;
  let decoded = counterPartyId;
  try {
    decoded = decodeURIComponent(counterPartyId);
  } catch {
    // keep the raw value
  }
  if (/^did:web:/i.test(decoded) && !/identityhub/i.test(decoded)) {
    return decoded;
  }
  const slug = decoded.split(":").pop()?.toLowerCase() ?? "";
  return SLUG_TO_DID[slug] ?? null;
}

/**
 * Record a permitted transfer in the audit graph so /admin/audit shows which
 * permit it ran under (Art. 73(1)(e)). Fire and forget: a failure here must
 * not undo a transfer the connector has already accepted.
 */
export async function recordPermittedTransfer(t: {
  transferId: string;
  contractId: string;
  assetId: string;
  consumerDid: string;
  permitId: string;
  datasetId: string | null;
  demo: boolean;
}): Promise<void> {
  try {
    await runQuery(
      `MERGE (t:DataTransfer {id: $transferId})
       SET t.status       = 'STARTED',
           t.timestamp    = toString(datetime()),
           t.transferDate = toString(date()),
           t.contractId   = $contractId,
           t.assetId      = $assetId,
           t.consumerDid  = $consumerDid,
           t.permitId     = $permitId,
           t.protocol     = $protocol,
           t.retainUntil  = toString(datetime() + duration({months: 12})),
           t.demo         = $demo
       WITH t
       OPTIONAL MATCH (consumer:Participant)
         WHERE coalesce(consumer.participantId, consumer.id) = $consumerDid
       FOREACH (_ IN CASE WHEN consumer IS NOT NULL THEN [1] ELSE [] END |
         MERGE (t)-[:TRANSFERRED_BY]->(consumer))
       WITH t
       OPTIONAL MATCH (permit:HDABApproval {approvalId: $permitId})
       FOREACH (_ IN CASE WHEN permit IS NOT NULL THEN [1] ELSE [] END |
         MERGE (t)-[:UNDER_PERMIT]->(permit))
       WITH t, permit
       ${retentionCypher("t", "permit")}
       WITH t
       OPTIONAL MATCH (ds:HealthDataset)
         WHERE $datasetId IS NOT NULL AND coalesce(ds.datasetId, ds.id) = $datasetId
       FOREACH (_ IN CASE WHEN ds IS NOT NULL THEN [1] ELSE [] END |
         MERGE (t)-[:TRANSFERS]->(ds))`,
      // protocol is not part of the caller's shape: it is the dataspace
      // profile id the connector registers its dispatcher under, and it
      // belongs to the audit record rather than to the request (#180).
      { ...t, protocol: DSP_PROTOCOL },
    );
  } catch (err) {
    console.warn(
      "Could not record the permitted transfer in the audit graph:",
      err,
    );
  }
}
