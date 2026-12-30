/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */
"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { fetchApi } from "@/lib/api";
import { useT } from "@/lib/i18n/translate";

interface Dataset {
  datasetId: string;
  title: string;
}

/** GET /api/assets/[id]/dataset */
interface AssetDatasets {
  datasets: Dataset[];
  linkable: boolean;
}

const label = (d: Dataset) => `${d.title} (${d.datasetId})`;

/**
 * The dataset one of the holder's assets releases, and a picker for an asset
 * registered without one: its transfers are refused until it has a dataset
 * (ADR-130).
 */
export default function AssetDatasetLink({
  participantId,
  assetId,
}: {
  participantId: string;
  assetId: string;
}) {
  const t = useT("holder");
  const [state, setState] = useState<AssetDatasets | "loading" | "error">(
    "loading",
  );
  /** What the participant publishes; asked for only when a link is missing. */
  const [own, setOwn] = useState<Dataset[]>([]);
  const [chosen, setChosen] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What linking did to the offer (ADR-141); null before a link here. */
  const [offer, setOffer] = useState<"offered" | "source-not-served" | null>(
    null,
  );

  const path = `/api/assets/${encodeURIComponent(assetId)}/dataset`;
  const query = `?participantId=${encodeURIComponent(participantId)}`;

  useEffect(() => {
    let current = true;
    const read = async () => {
      const res = await fetchApi(path + query);
      const link = res.ok ? ((await res.json()) as AssetDatasets) : null;
      if (!Array.isArray(link?.datasets)) return "error" as const;
      if (link.linkable) {
        const list = await fetchApi(`/api/assets/datasets${query}`);
        const rows: unknown = list.ok ? await list.json() : null;
        if (!Array.isArray(rows)) return "error" as const;
        if (current) setOwn(rows as Dataset[]);
      }
      return link;
    };
    read()
      .catch(() => "error" as const)
      .then((next) => {
        if (current) setState(next);
      });
    return () => {
      current = false;
    };
  }, [path, query]);

  const link = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetchApi(path, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ participantId, datasetId: chosen }),
      });
      if (res.ok) {
        const linked = await res.json().catch(() => ({}));
        setOffer(
          linked?.offer
            ? "offered"
            : linked?.notOffered === "source-not-served"
              ? "source-not-served"
              : null,
        );
        setState({
          datasets: own.filter((d) => d.datasetId === chosen),
          linkable: false,
        });
      } else {
        const body = await res.json();
        setError(body.error || t("The dataset could not be linked."));
      }
    } catch {
      setError(t("The dataset could not be linked."));
    } finally {
      setSaving(false);
    }
  };

  const selectId = `link-${participantId}-${assetId}`;
  return (
    <div
      className="px-4 py-2 border-b border-(--border)"
      data-testid="asset-dataset-link"
    >
      <label
        htmlFor={selectId}
        className="block text-[10px] text-(--text-secondary) uppercase tracking-wide mb-1"
      >
        {t("Dataset")}
      </label>
      {state === "loading" ? (
        <Loader2 size={14} className="animate-spin" aria-hidden />
      ) : state === "error" ? (
        <p className="text-xs text-(--text-secondary)">
          {t("The dataset of this asset could not be loaded.")}
        </p>
      ) : state.datasets.length > 0 ? (
        <>
          <p className="text-sm text-(--text-primary)">
            {state.datasets.map(label).join(", ")}
          </p>
          <p className="text-xs text-(--text-secondary)">
            {t("A transfer of this offer needs a data permit for its dataset.")}
          </p>
          {offer && (
            <p
              data-testid="asset-offer-state"
              className="text-xs text-(--text-secondary)"
            >
              {offer === "offered"
                ? t("Offered in the dataspace catalogue.")
                : t(
                    "Its data source is not a search of the hub, so it is not offered.",
                  )}
            </p>
          )}
        </>
      ) : !state.linkable ? (
        <p className="text-xs text-(--text-secondary)">
          {t("This asset releases no dataset and cannot be linked to one.")}
        </p>
      ) : (
        <>
          <p className="text-xs text-(--text-secondary) mb-2">
            {t(
              "An offer without a dataset cannot be transferred, because no data permit can cover it.",
            )}
            {own.length === 0 && (
              <>
                {" "}
                {t(
                  "This participant publishes no dataset in the catalogue yet.",
                )}
              </>
            )}
          </p>
          {own.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <select
                id={selectId}
                value={chosen}
                onChange={(e) => setChosen(e.target.value)}
                className="min-w-0 flex-1 px-3 py-1.5 bg-(--surface-2) border border-gray-600 rounded-sm text-sm"
              >
                <option value="">{t("No dataset")}</option>
                {own.map((d) => (
                  <option key={d.datasetId} value={d.datasetId}>
                    {label(d)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={link}
                disabled={!chosen || saving}
                className="px-3 py-1.5 rounded-sm text-sm border border-layer2 text-teal-800 dark:text-teal-300 disabled:opacity-60"
              >
                {t("Link dataset")}
              </button>
            </div>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="mt-1 text-xs text-(--role-admin-text)">
          {t("Error: {detail}", { detail: error })}
        </p>
      )}
    </div>
  );
}
