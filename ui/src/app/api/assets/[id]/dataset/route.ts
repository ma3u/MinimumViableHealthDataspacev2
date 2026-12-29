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
} from "@/lib/asset-dataset";
import { edcClient } from "@/lib/edc";
import { EdcApiError } from "@/lib/edc/client";
import { refuseNonPlainIds } from "@/lib/edc/path-id";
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
 * a dataset (ADR-130). Body: { participantId, datasetId }. The rules are
 * those of registering with one (lib/asset-dataset.ts), and the connector has
 * to hold the asset in this context. A link that fails leaves the asset as it
 * was.
 */
export async function PUT(req: NextRequest, { params }: Context) {
  const auth = await requireAuth(EXCHANGE_ROLES);
  if (isAuthError(auth)) return auth;

  const { id } = await params;
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const { participantId, datasetId } = body ?? {};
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

  let organisationDid: string | null;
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
  } catch (err) {
    console.error("Failed to check the asset's dataset:", err);
    return catalogueDown();
  }

  let properties: Record<string, unknown>;
  try {
    const asset = await edcClient.management<{
      properties?: Record<string, unknown>;
    }>(`/v5/participants/${participantId}/assets/${id}`);
    properties = asset?.properties ?? {};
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

  try {
    const linked = await linkAssetToDataset({
      organisationDid: organisationDid ?? "",
      assetId: id,
      datasetId,
      name: String(properties.name ?? id),
      contentType: String(properties.contenttype ?? "application/json"),
    });
    if (linked) return NextResponse.json({ assetId: id, datasetId });
  } catch (err) {
    console.error("Failed to link the asset to its dataset:", err);
    return catalogueDown();
  }
  return NextResponse.json(
    { error: `The asset id "${id}" is already linked to another dataset` },
    { status: 409 },
  );
}
