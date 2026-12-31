/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { edcClient, EDC_CONTEXT } from "@/lib/edc";
import { EdcApiError } from "@/lib/edc/client";
import { STANDARD_POLICIES } from "@/lib/standard-policies";
import type { OfferTerms } from "@/lib/offer-options";

/**
 * The offer of an asset a holder registered (ADR-141): a contract definition
 * in the holder's context that selects the asset alone, so the holder's DSP
 * catalogue lists it.
 *
 * Who may see the offer stays open, as for the seeded clinic offers
 * (jad/seed-data-assets.sh); what a contract binds is the standard policy the
 * holder chose (ADR-077). The callers have checked the context's id and that
 * the session acts as it (ADR-129) before they call.
 */

/** The access policy of every registered offer: a use without constraints. */
const OFFER_ACCESS_POLICY = "mvhd-open-access";
const OPEN_ACCESS = {
  "@type": "Set",
  permission: [{ action: "use", constraint: [] }],
};

/** The EDC property an assets selector compares with the asset's id. */
const ASSET_ID_PROPERTY = "https://w3id.org/edc/v0.0.1/ns/id";

export interface AssetOffer {
  contractDefinitionId: string;
  accessPolicyId: string;
  contractPolicyId: OfferTerms;
}

/** The contract definition that offers a registered asset. */
function offerIdOf(assetId: string): string {
  return `offer-${assetId}`;
}

/** Creates the policy definition, and leaves one the context holds as it is. */
async function ensurePolicy(
  participantId: string,
  id: string,
  policy: Record<string, unknown>,
): Promise<void> {
  try {
    await edcClient.management(
      `/v5/participants/${participantId}/policydefinitions`,
      "POST",
      {
        "@context": [EDC_CONTEXT],
        "@type": "PolicyDefinition",
        "@id": id,
        policy,
      },
    );
  } catch (err) {
    if (err instanceof EdcApiError && err.status === 409) return;
    throw err;
  }
}

/**
 * Offers the asset under the chosen terms. Throws when the connector refuses
 * or does not answer; the caller takes back what it made before.
 */
export async function offerAsset(offer: {
  participantId: string;
  assetId: string;
  terms: OfferTerms;
}): Promise<AssetOffer> {
  const { participantId, assetId, terms } = offer;
  const standard = STANDARD_POLICIES.find((p) => p.id === terms);
  if (!standard) throw new Error(`No standard policy ${terms}`);
  await ensurePolicy(participantId, OFFER_ACCESS_POLICY, OPEN_ACCESS);
  await ensurePolicy(participantId, terms, standard.policy);

  const contractDefinitionId = offerIdOf(assetId);
  const definition = {
    "@context": [EDC_CONTEXT],
    "@type": "ContractDefinition",
    "@id": contractDefinitionId,
    accessPolicyId: OFFER_ACCESS_POLICY,
    contractPolicyId: terms,
    assetsSelector: [
      {
        "@type": "Criterion",
        operandLeft: ASSET_ID_PROPERTY,
        operator: "=",
        operandRight: assetId,
      },
    ],
  };
  const path = `/v5/participants/${participantId}/contractdefinitions`;
  try {
    await edcClient.management(path, "POST", definition);
  } catch (err) {
    if (!(err instanceof EdcApiError && err.status === 409)) throw err;
    // Left by an earlier asset of this id, which is gone: it now offers this one.
    await edcClient.management(path, "PUT", definition);
  }
  return {
    contractDefinitionId,
    accessPolicyId: OFFER_ACCESS_POLICY,
    contractPolicyId: terms,
  };
}
