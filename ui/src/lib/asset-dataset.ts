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
 * The dataset an asset registered on the share page releases (ADR-130).
 *
 * The permit gate (lib/permit-gate.ts) holds a transfer of an asset to a data
 * permit for the asset's dataset, which it reads from the graph: a dataset's
 * Distribution lists the assets that release it in `assetIds`. The seed links
 * the hub's own offers (neo4j/register-dataspace-assets.cypher); this links
 * the ones a holder registers itself.
 *
 * - A holder links only to a dataset it publishes.
 * - An asset has one dataset. The gate looks an asset up by its id alone, and
 *   holders may use the same id, so a second link would stop every holder's
 *   transfers of that id, not only the new one's.
 * - The link names the holder that made it (`linkedBy`), and the gate counts it
 *   only for that holder's offers: another's asset of the same id stays unlinked.
 * - Each registered asset gets a Distribution of its own. The seed sets its
 *   Distribution's `assetIds` whole, so an id added there would be gone after
 *   the next run. The unique distributionId also keeps two requests at the
 *   same moment from linking one id twice.
 */
import { runQuery } from "@/lib/neo4j";
import { CATALOGUE_ASSETS, datasetsOfAsset } from "@/lib/permit-gate";

export interface LinkableDataset {
  datasetId: string;
  title: string;
}

/** The datasets an organisation publishes in the catalogue, by title. */
export async function publishedDatasets(
  organisationDid: string,
): Promise<LinkableDataset[]> {
  return runQuery<LinkableDataset>(
    `MATCH (d:HealthDataset)-[:PUBLISHED_BY]->(p:Participant)
     WHERE coalesce(p.participantId, p.id) = $organisationDid
       AND d.datasetId IS NOT NULL
     RETURN DISTINCT d.datasetId AS datasetId,
            coalesce(d.title, d.name, d.datasetId) AS title
     ORDER BY title, datasetId`,
    { organisationDid },
  );
}

/**
 * True for an id the gate reads without a link: a dataset's own id (ADR-128),
 * and the assets that release the catalogue's metadata.
 */
function isReserved(assetId: string): boolean {
  return assetId.startsWith("dataset:") || CATALOGUE_ASSETS.includes(assetId);
}

export interface AssetDatasets {
  /** What the asset releases when this holder provides it. */
  datasets: LinkableDataset[];
  /** Whether the holder can still link it to a dataset. */
  linkable: boolean;
}

/** What a holder's asset releases, for the holder's own page. */
export async function datasetsOfOwnAsset(
  organisationDid: string | null,
  assetId: string,
): Promise<AssetDatasets> {
  const ids = assetId.startsWith("dataset:") ? [assetId] : [];
  const links = isReserved(assetId) ? [] : await datasetsOfAsset(assetId);
  for (const link of links) {
    if (!link.linkedBy || link.linkedBy === organisationDid) {
      ids.push(link.datasetId);
    }
  }
  const datasets = ids.length
    ? await runQuery<LinkableDataset>(
        `MATCH (d:HealthDataset) WHERE d.datasetId IN $ids
         RETURN DISTINCT d.datasetId AS datasetId,
                coalesce(d.title, d.name, d.datasetId) AS title
         ORDER BY title, datasetId`,
        { ids },
      )
    : [];
  return { datasets, linkable: !isReserved(assetId) && links.length === 0 };
}

export interface LinkRefusal {
  status: 400 | 403 | 409;
  error: string;
}

/** Why `assetId` may not be linked to `datasetId`, or null when it may. */
export async function linkRefusal(link: {
  organisationDid: string | null;
  assetId: string;
  datasetId: string;
}): Promise<LinkRefusal | null> {
  const { organisationDid, assetId, datasetId } = link;
  if (isReserved(assetId)) {
    return {
      status: 400,
      error: `The asset id "${assetId}" is reserved and cannot be linked to a dataset`,
    };
  }
  const own = organisationDid ? await publishedDatasets(organisationDid) : [];
  if (!own.some((d) => d.datasetId === datasetId)) {
    return {
      status: 403,
      error: "An asset can be linked only to a dataset its holder publishes",
    };
  }
  const linked = await datasetsOfAsset(assetId);
  if (
    linked.some(
      (link) =>
        link.datasetId !== datasetId ||
        (link.linkedBy && link.linkedBy !== organisationDid),
    )
  ) {
    return {
      status: 409,
      error: `The asset id "${assetId}" is already linked to another dataset`,
    };
  }
  return null;
}

/**
 * Links the asset to the dataset. False when the graph no longer allows it:
 * the dataset is gone, or another request linked the id first.
 */
export async function linkAssetToDataset(link: {
  organisationDid: string;
  assetId: string;
  datasetId: string;
  name: string;
  contentType: string;
}): Promise<boolean> {
  // Setting assetIds locks the node, so of two requests for one asset id the
  // second reads what the first wrote.
  const rows = await runQuery<{ datasetId: string }>(
    `MATCH (ds:HealthDataset {datasetId: $datasetId})-[:PUBLISHED_BY]->(p:Participant)
     WHERE coalesce(p.participantId, p.id) = $organisationDid
     WITH DISTINCT ds
     MERGE (x:Distribution {distributionId: 'dist:asset:' + $assetId})
       ON CREATE SET x.createdAt = datetime()
     SET x.assetIds = [$assetId]
     WITH ds, x
     WHERE NOT EXISTS {
       MATCH (other:HealthDataset)-[:HAS_DISTRIBUTION]->(y:Distribution)
       WHERE $assetId IN y.assetIds AND other <> ds
     }
     SET x.linkedBy = $organisationDid,
         x.title = $name,
         x.format = $format,
         x.mediaType = $contentType,
         x.conformsTo = $conformsTo,
         x.accessURL = $accessURL,
         x.hdcatapApplicableLegislation = ['http://data.europa.eu/eli/reg/2025/327/oj']
     MERGE (ds)-[:HAS_DISTRIBUTION]->(x)
     RETURN ds.datasetId AS datasetId`,
    {
      ...link,
      format: link.contentType === "text/csv" ? "CSV" : "JSON",
      conformsTo: link.contentType.includes("fhir")
        ? "http://hl7.org/fhir/R4"
        : null,
      accessURL: `https://ehds.mabu.red/data/discover?dataset=${encodeURIComponent(
        link.datasetId,
      )}`,
    },
  );
  return rows.length > 0;
}
