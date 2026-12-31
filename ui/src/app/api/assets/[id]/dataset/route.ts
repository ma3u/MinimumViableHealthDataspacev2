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
import { requireAuth, isAuthError } from "@/lib/auth-guard";
import {
  datasetsOfOwnAsset,
  linkAssetToDataset,
  linkRefusal,
  unlinkAsset,
} from "@/lib/asset-dataset";
import { datasetsOfAsset } from "@/lib/permit-gate";
import { edcClient } from "@/lib/edc";
import { EdcApiError } from "@/lib/edc/client";
import { ASSET_ROLES, servedSource } from "@/lib/edc/asset-address";
import { offerAsset } from "@/lib/edc/asset-offer";
import { refuseNonPlainIds } from "@/lib/edc/path-id";
import { offerTermsOf } from "@/lib/offer-options";
import {
  EXCHANGE_ROLES,
  organisationActingAs,
  refuseForeignContext,
} from "@/lib/edc/own-context";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

const catalogueDown = () =>
  NextResponse.json(
    { error: "The dataset catalogue could not be read" },
    { status: 503 },
  );

/**
 * GET /api/assets/[id]/dataset?participantId=<ctx_id>: the dataset an asset
 * of this context releases, and whether it can still be linked to one.
 */
export async function GET(req: NextRequest, { params }: Context) {
  const auth = await requireAuth(EXCHANGE_ROLES);
  if (isAuthError(auth)) return auth;

  const { id } = await params;
  const participantId = req.nextUrl.searchParams.get("participantId");
  if (!participantId) {
    return NextResponse.json(
      { error: "participantId is required" },
      { status: 400 },
    );
  }
  const refused = refuseNonPlainIds({ participantId, id });
  if (refused) return refused;
  const foreign = await refuseForeignContext(auth.session, participantId);
  if (foreign) return foreign;

  try {
    const organisation = await organisationActingAs(
      auth.session,
      participantId,
    );
    return NextResponse.json(await datasetsOfOwnAsset(organisation, id));
  } catch (err) {
    console.error("Failed to read the asset's dataset:", err);
    return catalogueDown();
  }
}

/**
 * PUT /api/assets/[id]/dataset: links an asset the holder registered without
 * a dataset (ADR-130). Body: { participantId, datasetId, policyId? }. The
 * rules are those of registering with one (lib/asset-dataset.ts), and the
 * connector has to hold the asset in this context. A link that fails leaves
 * the asset as it was. An asset served from a search of the neo4j-proxy is
 * then offered, as registering offers it (ADR-141); a new link whose offer
 * fails is taken back.
 */
export async function PUT(req: NextRequest, { params }: Context) {
  // It offers the asset, so it is a holder's, as registering is (ADR-137).
  const auth = await requireAuth(ASSET_ROLES);
  if (isAuthError(auth)) return auth;

  const { id } = await params;
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const { participantId, datasetId, policyId } = body ?? {};
  if (!participantId || !datasetId || typeof datasetId !== "string") {
    return NextResponse.json(
      { error: "participantId and datasetId are required" },
      { status: 400 },
    );
  }
  const refused = refuseNonPlainIds({ participantId, id });
  if (refused) return refused;
  const foreign = await refuseForeignContext(auth.session, participantId);
  if (foreign) return foreign;
  const terms = offerTermsOf(policyId);
  if ("error" in terms) {
    return NextResponse.json({ error: terms.error }, { status: 400 });
  }

  let organisationDid: string | null;
  let hadLink = false;
  try {
    organisationDid = await organisationActingAs(auth.session, participantId);
    const refusal = await linkRefusal({
      organisationDid,
      assetId: id,
      datasetId,
    });
    if (refusal) {
      return NextResponse.json(
        { error: refusal.error },
        { status: refusal.status },
      );
    }
    // Linking again is allowed; only a link this request makes is taken back.
    hadLink = (await datasetsOfAsset(id)).some(
      (link) => link.linkedBy === organisationDid,
    );
  } catch (err) {
    console.error("Failed to check the asset's dataset:", err);
    return catalogueDown();
  }

  let properties: Record<string, unknown>;
  let baseUrl: unknown;
  try {
    const asset = await edcClient.management<{
      properties?: Record<string, unknown>;
      dataAddress?: { baseUrl?: unknown };
    }>(`/v5/participants/${participantId}/assets/${id}`);
    properties = asset?.properties ?? {};
    baseUrl = asset?.dataAddress?.baseUrl;
  } catch (err) {
    if (err instanceof EdcApiError && err.status === 404) {
      return NextResponse.json(
        { error: `The connector holds no asset with the id "${id}"` },
        { status: 404 },
      );
    }
    console.error("Failed to read the asset:", err);
    return NextResponse.json(
      { error: "The connector did not answer, so the asset was not linked" },
      { status: 502 },
    );
  }

  const source = servedSource(baseUrl);
  try {
    const linked = await linkAssetToDataset({
      organisationDid: organisationDid ?? "",
      assetId: id,
      datasetId,
      name: String(properties.name ?? id),
      contentType: String(properties.contenttype ?? "application/json"),
      servedFrom: source,
    });
    if (!linked) {
      return NextResponse.json(
        { error: `The asset id "${id}" is already linked to another dataset` },
        { status: 409 },
      );
    }
  } catch (err) {
    console.error("Failed to link the asset to its dataset:", err);
    return catalogueDown();
  }
  if (!source) {
    return NextResponse.json({
      assetId: id,
      datasetId,
      offer: null,
      notOffered: "source-not-served",
    });
  }

  try {
    const offer = await offerAsset({
      participantId,
      assetId: id,
      terms: terms.terms,
    });
    return NextResponse.json({ assetId: id, datasetId, offer });
  } catch (err) {
    console.error("Failed to offer the asset:", err);
  }
  if (hadLink) {
    return NextResponse.json(
      { error: "The asset is linked to its dataset but could not be offered" },
      { status: 502 },
    );
  }
  try {
    await unlinkAsset({ organisationDid: organisationDid ?? "", assetId: id });
  } catch (err) {
    console.error("Failed to take back the link:", err);
    return NextResponse.json(
      { error: "The asset is linked to its dataset but could not be offered" },
      { status: 502 },
    );
  }
  return NextResponse.json(
    { error: "The asset could not be offered, so it was not linked" },
    { status: 502 },
  );
}
