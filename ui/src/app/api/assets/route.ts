/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { NextRequest, NextResponse } from "next/server";
import { edcClient, EDC_CONTEXT } from "@/lib/edc";
import { EdcApiError } from "@/lib/edc/client";
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import { refuseNonPlainIds } from "@/lib/edc/path-id";
import {
  EXCHANGE_ROLES,
  actsAs,
  organisationActingAs,
  refuseForeignContext,
} from "@/lib/edc/own-context";
import {
  linkAssetToDataset,
  linkRefusal,
  unlinkAsset,
} from "@/lib/asset-dataset";
import {
  ASSET_ROLES,
  assetDataAddress,
  servedSource,
} from "@/lib/edc/asset-address";
import { offerAsset } from "@/lib/edc/asset-offer";
import { offerTermsOf } from "@/lib/offer-options";
import { promises as fs } from "fs";
import path from "path";

export const dynamic = "force-dynamic";

interface ParticipantAssets {
  participantId: string;
  identity: string;
  assets: Record<string, unknown>[];
}

/**
 * Normalise an asset object returned by the EDC-V v5alpha Management API.
 *
 * v5alpha nests properties under a `properties` sub-object:
 *   { properties: { name, description, contenttype, ... } }
 *
 * Older EDC versions (v3) used `edc:name`, `edc:description`, etc. at the top
 * level.  Many UI components still read the `edc:*` form, so we promote both
 * plain *and* `edc:*` fields for maximum compatibility.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normaliseAsset(raw: any): Record<string, unknown> {
  const props = raw?.properties ?? {};
  return {
    ...raw,
    // Plain names (preferred going forward)
    name: props.name ?? raw["edc:name"] ?? raw["@id"],
    description: props.description ?? raw["edc:description"] ?? "",
    contenttype: props.contenttype ?? raw["edc:contenttype"] ?? "",
    // Legacy edc:* names (consumed by existing pages)
    "edc:name": props.name ?? raw["edc:name"] ?? raw["@id"],
    "edc:description": props.description ?? raw["edc:description"] ?? "",
    "edc:contenttype": props.contenttype ?? raw["edc:contenttype"] ?? "",
  };
}

/**
 * An asset as another participant sees it in the list of every context: its
 * name and description, which the discover page shows, without the address
 * of the provider's backend or the properties the provider keeps private.
 * Those are for the context that holds the asset, and for the operator.
 */
function withoutBackend(
  asset: Record<string, unknown>,
): Record<string, unknown> {
  const {
    dataAddress: _dataAddress,
    privateProperties: _privateProperties,
    "edc:dataAddress": _edcDataAddress,
    "edc:privateProperties": _edcPrivateProperties,
    ...rest
  } = asset;
  return rest;
}

/** Load demo assets from the bundled mock JSON file. */
async function loadMockAssets(): Promise<ParticipantAssets[]> {
  try {
    const mockPath = path.join(process.cwd(), "public", "mock", "assets.json");
    const raw = await fs.readFile(mockPath, "utf-8");
    return JSON.parse(raw) as ParticipantAssets[];
  } catch {
    return [];
  }
}

/**
 * GET /api/assets — List data assets for a participant context.
 * Query param: ?participantId=<ctx_id>
 *
 * POST /api/assets — Create a new data asset.
 * Body: { participantId, assetId, name, description, contentType, baseUrl,
 * datasetId }. A data holder or the operator registers (ADR-137), in a
 * context the session may act as (ADR-129). The hub builds the data address
 * from `baseUrl`, which must point at a data source the deployment lists
 * (lib/edc/asset-address.ts); a whole `dataAddress` is refused. The caller
 * names the asset: a body without `assetId` is a 400 (the share page makes it
 * from the name, lib/asset-id.ts). An id the connector already holds is a
 * 409.
 *
 * `datasetId` is the dataset the asset releases, one its holder publishes: a
 * transfer needs a data permit for it (ADR-130). Without one the asset is
 * registered and its transfers are refused.
 */

export async function GET(req: NextRequest) {
  const auth = await requireAuth(EXCHANGE_ROLES);
  if (isAuthError(auth)) return auth;

  const participantId = req.nextUrl.searchParams.get("participantId");
  // The id goes into a management path the hub's service token opens.
  if (participantId) {
    const refused = refuseNonPlainIds({ participantId });
    if (refused) return refused;
    // The session's own context, or any for an operator (ADR-129).
    const foreign = await refuseForeignContext(auth.session, participantId);
    if (foreign) return foreign;
  }
  // Every context's assets, each as this session may see it.
  const shown = (list: ParticipantAssets[]): ParticipantAssets[] =>
    list.map((p) =>
      actsAs(auth.session, p.identity)
        ? p
        : { ...p, assets: p.assets.map(withoutBackend) },
    );

  try {
    if (participantId) {
      // List assets for a specific participant
      const assets = await edcClient.management<Record<string, unknown>[]>(
        `/v5/participants/${participantId}/assets/request`,
        "POST",
        {
          "@context": [EDC_CONTEXT],
          "@type": "QuerySpec",
          filterExpression: [],
        },
      );
      return NextResponse.json((assets ?? []).map(normaliseAsset));
    }

    // List all participant contexts, then aggregate assets
    const participants =
      await edcClient.management<
        { "@id": string; identity: string; state?: string }[]
      >("/v5/participants");

    // Only include ACTIVATED participants — skip stale CREATED contexts
    const active = (Array.isArray(participants) ? participants : []).filter(
      (p) => (p.state ?? "ACTIVATED") === "ACTIVATED",
    );

    const allAssets: ParticipantAssets[] = [];
    for (const p of active) {
      try {
        const assets = await edcClient.management<Record<string, unknown>[]>(
          `/v5/participants/${p["@id"]}/assets/request`,
          "POST",
          {
            "@context": [EDC_CONTEXT],
            "@type": "QuerySpec",
            filterExpression: [],
          },
        );
        allAssets.push({
          participantId: p["@id"],
          identity: p.identity,
          assets: (assets ?? []).map(normaliseAsset),
        });
      } catch {
        allAssets.push({
          participantId: p["@id"],
          identity: p.identity,
          assets: [],
        });
      }
    }

    // Merge with demo assets so the discover page is always demonstrable
    const mockAssets = await loadMockAssets();
    const realIdentities = new Set(allAssets.map((a) => a.identity));
    for (const mock of mockAssets) {
      if (realIdentities.has(mock.identity)) {
        // Merge mock assets into existing participant, dedup by @id
        const real = allAssets.find((a) => a.identity === mock.identity)!;
        const existingIds = new Set(real.assets.map((a) => a["@id"] as string));
        for (const ma of mock.assets) {
          if (!existingIds.has(ma["@id"] as string)) {
            real.assets.push(ma);
          }
        }
      } else {
        allAssets.push(mock);
      }
    }

    return NextResponse.json(shown(allAssets));
  } catch (err) {
    console.warn("Controlplane assets unavailable, using demo data:", err);
    // Fall back to mock data entirely
    const mockAssets = await loadMockAssets();
    return NextResponse.json(shown(mockAssets));
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(ASSET_ROLES);
  if (isAuthError(auth)) return auth;

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const {
    participantId,
    assetId,
    name,
    description,
    contentType,
    baseUrl,
    dataAddress,
    datasetId,
    policyId,
  } = body ?? {};

  if (!participantId || !assetId || !name) {
    return NextResponse.json(
      { error: "participantId, assetId, and name are required" },
      { status: 400 },
    );
  }
  const refused = refuseNonPlainIds({ participantId });
  if (refused) return refused;
  // An asset goes into the session's own context, or any for an operator.
  const foreign = await refuseForeignContext(auth.session, participantId);
  if (foreign) return foreign;

  // What the data plane will fetch is the hub's to build, not the caller's.
  if (dataAddress !== undefined) {
    return NextResponse.json(
      {
        error:
          "The hub builds the data address from baseUrl; a dataAddress is not accepted",
      },
      { status: 400 },
    );
  }
  const built = assetDataAddress(baseUrl);
  if ("error" in built) {
    return NextResponse.json({ error: built.error }, { status: 400 });
  }
  // The terms of the offer (ADR-141): a standard policy for record-level data
  // under a data permit, the first one unless the form chose the other.
  const terms = offerTermsOf(policyId);
  if ("error" in terms) {
    return NextResponse.json({ error: terms.error }, { status: 400 });
  }

  // Checked before the connector is asked: a refused link registers nothing.
  let organisationDid: string | null = null;
  if (datasetId) {
    const notPlain = refuseNonPlainIds({ assetId });
    if (notPlain) return notPlain;
    if (typeof datasetId !== "string") {
      return NextResponse.json(
        { error: "datasetId must be a string" },
        { status: 400 },
      );
    }
    try {
      organisationDid = await organisationActingAs(auth.session, participantId);
      const refusal = await linkRefusal({
        organisationDid,
        assetId,
        datasetId,
      });
      if (refusal) {
        return NextResponse.json(
          { error: refusal.error },
          { status: refusal.status },
        );
      }
    } catch (err) {
      console.error("Failed to check the asset's dataset:", err);
      return NextResponse.json(
        {
          error:
            "The dataset catalogue could not be read, so the asset was not registered",
        },
        { status: 503 },
      );
    }
  }

  const assetPayload = {
    "@context": [EDC_CONTEXT],
    "@type": "Asset",
    "@id": assetId,
    properties: {
      name,
      description: description || "",
      contenttype: contentType || "application/json",
      version: "1.0.0",
    },
    dataAddress: built.address,
  };

  let result: Record<string, unknown>;
  try {
    result = await edcClient.management<Record<string, unknown>>(
      `/v5/participants/${participantId}/assets`,
      "POST",
      assetPayload,
    );
  } catch (err) {
    // A name the holder registered before makes the same id again: say so,
    // rather than report the connector as unreachable.
    if (err instanceof EdcApiError && err.status === 409) {
      return NextResponse.json(
        { error: `An asset with the id "${assetId}" already exists` },
        { status: 409 },
      );
    }
    console.error("Failed to create asset:", err);
    return NextResponse.json(
      { error: "Failed to create asset" },
      { status: 502 },
    );
  }

  // The search of the neo4j-proxy the asset is served from, if any: only then
  // is it offered (ADR-141).
  const source = servedSource(built.address.baseUrl);
  if (!datasetId || !organisationDid) {
    return NextResponse.json(
      { ...result, offer: null, notOffered: "no-dataset" },
      { status: 201 },
    );
  }

  let linked = false;
  try {
    linked = await linkAssetToDataset({
      organisationDid,
      assetId,
      datasetId,
      name: String(name),
      contentType: assetPayload.properties.contenttype,
      servedFrom: source,
    });
  } catch (err) {
    console.error("Failed to link the asset to its dataset:", err);
  }
  if (linked && !source) {
    return NextResponse.json(
      { ...result, datasetId, offer: null, notOffered: "source-not-served" },
      { status: 201 },
    );
  }
  let offered: Awaited<ReturnType<typeof offerAsset>> | null = null;
  if (linked && source) {
    try {
      offered = await offerAsset({
        participantId,
        assetId,
        terms: terms.terms,
      });
    } catch (err) {
      console.error("Failed to offer the asset:", err);
    }
  }
  if (offered) {
    return NextResponse.json(
      { ...result, datasetId, offer: offered },
      { status: 201 },
    );
  }

  // Registering is all or nothing: an asset without its link, or linked and
  // not offered, could not be registered again under its id, so what this
  // request made is taken back and the holder can retry.
  const failed = linked ? "offered" : "linked to its dataset";
  try {
    if (linked) await unlinkAsset({ organisationDid, assetId });
    await edcClient.management(
      `/v5/participants/${participantId}/assets/${assetId}`,
      "DELETE",
    );
  } catch (err) {
    console.error("Failed to take back the asset:", err);
    return NextResponse.json(
      {
        error: `The asset "${assetId}" was registered but could not be ${failed}, so it cannot be transferred`,
      },
      { status: 502 },
    );
  }
  return NextResponse.json(
    {
      error: `The asset could not be ${failed}, so it was not registered`,
    },
    { status: 502 },
  );
}
