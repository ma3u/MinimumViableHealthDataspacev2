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

import { fetchApi } from "@/lib/api";
import { buildDemoCatalog, type DemoAssetEntry } from "@/lib/demo-catalog";
import { DSP_PROTOCOL } from "@/lib/dsp-protocol";
import { didToName } from "@/lib/participant-name";
import { IS_STATIC } from "@/lib/static-export";
import OfferTerms from "@/components/OfferTerms";
import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  FileSignature,
  Loader2,
  CheckCircle2,
  Clock,
  XCircle,
  ArrowRight,
  Search,
  AlertCircle,
  BookOpen,
} from "lucide-react";
import PageIntro from "@/components/PageIntro";
import RowSourceBadge from "@/components/RowSourceBadge";
import type { RowSource } from "@/lib/row-provenance";
import { T, useT } from "@/lib/i18n/translate";
import { DEFAULT_PAGE_SIZE } from "@/lib/list-page";
import { actableContexts } from "@/lib/actable-contexts";
import {
  offerable,
  termsFingerprint,
  type DeclinedAgreement,
  type ReusableAgreement,
  type ReuseAnswer,
} from "@/lib/agreement-reuse";

interface ParticipantCtx {
  "@id": string;
  identity: string;
  participantId?: string;
  displayName?: string;
  role?: string;
  /** Whether the session may act as this context (ADR-129). */
  mayActAs?: boolean;
}

/** A HealthDCAT-AP dataset the catalog page sent here (`?dataset=`). */
interface RequestedDataset {
  title: string;
  publisher: string;
  providers: string[];
}

interface CatalogOffer {
  assetId: string;
  offerId: string;
  assignerDid: string;
  name?: string;
  description?: string;
  contentType?: string;
  /** The provider's DSP address, as the catalog's distribution names it. */
  endpoint?: string;
  /** The ODRL offer itself, shown as the terms the user agrees to (#876). */
  policy?: Record<string, unknown>;
}

/** The first distribution's DSP endpoint, in either JSON-LD spelling. */
function datasetEndpoint(ds: Record<string, unknown>): string {
  const one = (v: unknown) =>
    (Array.isArray(v) ? v[0] : v) as Record<string, unknown> | undefined;
  const dist = one(ds["distribution"] ?? ds["dcat:distribution"]);
  const svc = one(dist?.["accessService"] ?? dist?.["dcat:accessService"]);
  const url = svc?.["endpointURL"] ?? svc?.["dcat:endpointURL"] ?? "";
  return typeof url === "string" ? url : "";
}

interface Negotiation {
  "@id": string;
  state?: string;
  "edc:state"?: string;
  contractAgreementId?: string;
  "edc:contractAgreementId"?: string;
  counterPartyId?: string;
  "edc:counterPartyId"?: string;
  assetId?: string;
  [key: string]: unknown;
}

/** Read a negotiation field that may be edc:-prefixed or unprefixed */
function negField(n: Negotiation, field: string): string {
  return ((n as Record<string, unknown>)[field] ??
    (n as Record<string, unknown>)[`edc:${field}`] ??
    "") as string;
}

/**
 * Who can be asked for a catalog: anyone but the requester and a DATA_USER.
 * A DATA_USER requests data under a permit; it holds none to offer (EHDS
 * Art. 2). A context without a role (a live connector that does not say)
 * stays in the list. #876
 */
function isProviderFor(p: ParticipantCtx, consumerId: string): boolean {
  return p["@id"] !== consumerId && p.role !== "DATA_USER";
}

/** The provider to preselect: the first data holder, else any provider. */
function defaultProvider(
  list: ParticipantCtx[],
  consumerId: string,
): ParticipantCtx | undefined {
  const providers = list.filter((p) => isProviderFor(p, consumerId));
  return providers.find((p) => p.role === "DATA_HOLDER") ?? providers[0];
}

/**
 * The listed context a link names as the provider: by its context id
 * (`?providerId=`, as Discover Data sends it), else by its DID
 * (`?providerDid=`). On the EDC 1.0 stack a context id is a UUID that says
 * nothing about the DID, and the catalog request needs the context's identity.
 */
function linkedProvider(
  list: ParticipantCtx[],
  contextId: string,
  did: string,
): ParticipantCtx | undefined {
  return (
    (contextId ? list.find((p) => p["@id"] === contextId) : undefined) ??
    (did ? list.find((p) => p.identity === did) : undefined)
  );
}

/**
 * The DID built from a context id: the last resort for a provider the
 * participant list does not hold and the link names by its id only.
 */
function didFromContextId(contextId: string): string {
  return `did:web:identityhub%3A7083:${contextId
    .toLowerCase()
    .replace(/\s+/g, "-")}`;
}

/**
 * The provider a link names that the participant list does not hold, as an
 * option of the Data Provider list. The catalogue request asks it by the
 * link's DID (without one, by the DID built from its id), so the list has to
 * show it: without the option the list showed its first entry while another
 * provider was asked. The label carries the DID as Discover Data shows it
 * ("alpha-klinik.de:participant"), which tells the graph layer's AlphaKlinik
 * Berlin apart from the participant context of the same organisation.
 */
function unlistedProvider(contextId: string, did: string): ParticipantCtx {
  const asked = did || didFromContextId(contextId);
  return {
    "@id": contextId,
    identity: did,
    displayName: `${didToName(asked)} (${asked
      .replace("did:web:", "")
      .replace(/%3A/gi, ":")})`,
  };
}

/** Pretty-print an asset ID as a title */
function assetLabel(id: string): string {
  return id.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** The first of a dataset's fields that holds text. */
function firstText(ds: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = ds[key];
    if (typeof value === "string" && value) return value;
  }
  return "";
}

/** Parse ODRL offers from a DCAT catalog response (handles multiple JSON-LD shapes) */
function parseOffers(catalog: Record<string, unknown>): CatalogOffer[] {
  const offers: CatalogOffer[] = [];
  let datasets = catalog["dataset"] ?? catalog["dcat:dataset"] ?? [];
  if (!Array.isArray(datasets)) datasets = [datasets];

  for (const ds of datasets as Record<string, unknown>[]) {
    const assetId = (ds["@id"] ?? ds["id"] ?? "") as string;
    // An EDC 1.0 catalogue gives the asset's own properties as edc:name and
    // edc:contenttype, next to an empty description.
    const name = firstText(ds, ["name", "dct:title", "title", "edc:name"]);
    const description = firstText(ds, [
      "description",
      "dct:description",
      "edc:description",
    ]);
    const contentType = firstText(ds, ["contenttype", "edc:contenttype"]);
    const endpoint = datasetEndpoint(ds);

    let policies = ds["hasPolicy"] ?? ds["odrl:hasPolicy"] ?? [];
    if (!Array.isArray(policies)) policies = [policies];

    for (const p of policies as Record<string, unknown>[]) {
      const offerId = (p["@id"] ?? "") as string;
      const assigner = p["assigner"] ?? p["odrl:assigner"] ?? "";
      const assignerDid =
        typeof assigner === "object"
          ? ((assigner as Record<string, unknown>)["@id"] as string) ?? ""
          : (assigner as string);
      if (assetId && offerId) {
        offers.push({
          assetId,
          offerId,
          assignerDid,
          name,
          description,
          contentType,
          ...(endpoint ? { endpoint } : {}),
          policy: p,
        });
      }
    }
  }
  return offers;
}

/**
 * How long the page follows a negotiation: every 3 s for two minutes. Next to
 * the poll, the page listens to the negotiation's state changes
 * (/api/negotiations/[id]/events, #1430) and asks again the moment one
 * arrives, so FINALIZED shows when it happens rather than at the next tick.
 * The poll stays: the static site has no stream, and the proxy's second
 * replica may be the one the connector called back.
 */
const TRACK_INTERVAL_MS = 3000;
const TRACK_POLLS = 40;

/**
 * What happens after "Negotiation initiated": who has to act (nobody), the
 * state the connectors have reached, and the way on to the transfer.
 */
function NegotiationProgress({
  tracked,
  provider,
  consumerCtx,
}: {
  tracked: {
    state: string;
    agreementId: string;
    error: string;
    gaveUp: boolean;
  };
  provider: string;
  consumerCtx: string;
}) {
  const t = useT("research");
  const box = "mb-4 p-3 rounded text-sm flex gap-2";
  if (tracked.state === "FINALIZED" && tracked.agreementId) {
    return (
      <div
        data-testid="negotiation-progress"
        className={`${box} items-center justify-between bg-(--badge-active-bg) border border-(--badge-active-border) text-(--badge-active-text)`}
      >
        <span className="flex gap-2">
          <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
          {t("Contract agreed with {provider}. Next step: the transfer.", {
            provider,
          })}
        </span>
        <Link
          href={`/data/transfer?participantId=${encodeURIComponent(
            consumerCtx,
          )}&contractId=${encodeURIComponent(tracked.agreementId)}`}
          className="flex items-center gap-1 font-medium hover:underline whitespace-nowrap"
        >
          {t("Continue to transfer")} <ArrowRight size={14} />
        </Link>
      </div>
    );
  }
  if (tracked.state === "TERMINATED") {
    return (
      <div
        data-testid="negotiation-progress"
        className={`${box} bg-(--badge-inactive-bg) border border-(--badge-inactive-border) text-(--badge-inactive-text)`}
      >
        <XCircle size={16} className="shrink-0 mt-0.5" />
        {t("The negotiation ended without a contract: {detail}", {
          detail: tracked.error || tracked.state,
        })}
      </div>
    );
  }
  return (
    <div
      data-testid="negotiation-progress"
      className={`${box} bg-(--surface-2) border border-(--border) text-(--text-secondary)`}
    >
      {tracked.gaveUp ? (
        <AlertCircle size={16} className="shrink-0 mt-0.5" />
      ) : (
        <Loader2 size={16} className="shrink-0 mt-0.5 animate-spin" />
      )}
      <span>
        {tracked.gaveUp
          ? t(
              "No answer from {provider} after two minutes. The negotiation stays in the history below; if it does not move, the provider's connector cannot be reached.",
              { provider },
            )
          : t(
              "Waiting for {provider} to agree ({state}). Its connector checks the request against its offer and answers on its own: nobody at {provider} has to sign in.",
              { provider, state: tracked.state },
            )}
      </span>
    </div>
  );
}

/** "2026-03-20" from an ISO time, "" from nothing. */
function isoDay(iso: string | null | undefined): string {
  return (iso ?? "").slice(0, 10);
}

/**
 * The agreement this consumer already holds for the offer (#1451), offered
 * next to a new negotiation and never used silently. A negotiation takes
 * seconds on the hub, and the control plane's CPU caps how many agree per
 * second (docs/developer/edc-1-0-under-load.md); using a valid agreement
 * again skips it. The rules are in lib/agreement-reuse.ts.
 */
function ReusePanel({
  agreement,
  consumerCtx,
  provider,
  onAnew,
}: {
  agreement: ReusableAgreement;
  consumerCtx: string;
  provider: string;
  onAnew: () => void;
}) {
  const t = useT("research");
  const query = new URLSearchParams({
    participantId: consumerCtx,
    contractId: agreement.agreementId,
    // Lets the transfer page find an agreement older than its first page.
    ...(agreement.negotiationId
      ? { negotiationId: agreement.negotiationId }
      : {}),
  });
  const permitUntil = isoDay(agreement.permit.validUntil);
  return (
    <div
      data-testid="agreement-reuse"
      className="mb-4 p-3 rounded text-sm bg-(--badge-active-bg) border border-(--badge-active-border) text-(--badge-active-text)"
    >
      <p className="flex flex-wrap items-center gap-2 font-medium">
        <CheckCircle2 size={16} className="shrink-0" />
        {t("You already hold an agreement with {provider} for this offer.", {
          provider,
        })}
        <RowSourceBadge source={agreement.source} />
      </p>
      <p className="mt-1 text-xs">
        {agreement.signedAt &&
          `${t("Signed on {date}.", { date: isoDay(agreement.signedAt) })} `}
        {permitUntil
          ? t("Data permit {permit} covers it and is valid until {date}.", {
              permit: agreement.permit.permitId,
              date: permitUntil,
            })
          : t("Data permit {permit} covers it.", {
              permit: agreement.permit.permitId,
            })}{" "}
        {agreement.validUntil
          ? t("The agreement allows use until {date}.", {
              date: isoDay(agreement.validUntil),
            })
          : t("The agreement sets no end date.")}
      </p>
      <p className="mt-1 text-xs">
        {t(
          "Using it goes straight to the transfer, without a new negotiation. The data permit is checked again when the transfer starts.",
        )}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <Link
          data-testid="use-existing-agreement"
          href={`/data/transfer?${query}`}
          className="flex items-center gap-1 px-3 py-1.5 rounded-sm bg-(--accent) text-white dark:text-gray-900 font-medium hover:bg-(--accent-hover)"
        >
          {t("Use the existing agreement")} <ArrowRight size={14} />
        </Link>
        <button
          type="button"
          data-testid="negotiate-anew"
          onClick={onAnew}
          className="text-xs underline hover:opacity-80"
        >
          {t("Negotiate anew")}
        </button>
      </div>
    </div>
  );
}

/** Why the newest agreement for the offer is not offered again. */
function ReuseDeclined({ declined }: { declined: DeclinedAgreement }) {
  const t = useT("research");
  const permit = declined.permitId ?? "";
  const date = declined.date ?? "";
  let text: string;
  switch (declined.code) {
    case "retired":
      text = t(
        "Your earlier agreement for this offer cannot be used again: the provider has retired it.",
      );
      break;
    case "not-finalized":
      text = t(
        "Your earlier agreement for this offer cannot be used again: its negotiation is not finalized.",
      );
      break;
    case "expired":
      text = t(
        "Your earlier agreement for this offer cannot be used again: its period ended on {date}.",
        { date },
      );
      break;
    case "terms-changed":
      text = t(
        "Your earlier agreement for this offer cannot be used again: the provider offers other terms now.",
      );
      break;
    case "no-permit":
      text = t(
        "Your earlier agreement for this offer cannot be used again: no data permit covers this request, and no transfer starts without one.",
      );
      break;
    case "permit-unknown":
      text = t(
        "Your earlier agreement for this offer cannot be used now: the data permit register did not answer.",
      );
      break;
    case "permit-newer":
      text = t(
        "Your earlier agreement for this offer cannot be used again: it was signed before data permit {permit} was issued on {date}.",
        { permit, date },
      );
      break;
    case "permit-undated":
      text = t(
        "Your earlier agreement for this offer cannot be used again: it cannot be shown that it was made under data permit {permit}.",
        { permit },
      );
      break;
    case "purpose-not-covered":
      text = t(
        "Your earlier agreement for this offer cannot be used again: its purpose does not cover the purpose of data permit {permit}.",
        { permit },
      );
      break;
    default:
      text = declined.reason;
  }
  return (
    <p
      data-testid="agreement-reuse-declined"
      className="mb-4 flex gap-2 text-xs text-(--text-secondary)"
    >
      <AlertCircle size={14} className="shrink-0 mt-0.5" />
      <span>{text}</span>
    </p>
  );
}

export default function NegotiatePage() {
  const tc = useT("common");
  return (
    <Suspense
      fallback={
        <div className="flex items-center gap-2 text-(--text-secondary) p-10">
          <Loader2 size={16} className="animate-spin" />
          {tc("Loading…")}
        </div>
      }
    >
      <NegotiateContent />
    </Suspense>
  );
}

function NegotiateContent() {
  const t = useT("research");
  const tn = useT("nav");
  const searchParams = useSearchParams();
  const preAssetId = searchParams.get("assetId") || "";
  const preProviderId = searchParams.get("providerId") || "";
  const preProviderDid = searchParams.get("providerDid") || "";
  // The catalog's "Request Access" sends the HealthDCAT-AP dataset id. It is
  // not a DSP asset id, so it cannot select an offer; it names the dataset
  // and, through its publisher, the participant to ask. #876
  const preDataset = searchParams.get("dataset") || "";
  const [requested, setRequested] = useState<RequestedDataset | null>(null);
  const datasetHolderApplied = useRef(false);

  const [participants, setParticipants] = useState<ParticipantCtx[]>([]);
  const [negotiations, setNegotiations] = useState<Negotiation[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCtx, setSelectedCtx] = useState("");

  // Step 1 — Catalog discovery
  const [selectedProviderCtx, setSelectedProviderCtx] = useState(
    preProviderId || "",
  );
  const [providerCtxId, setProviderCtxId] = useState(preProviderId);
  const [providerDid, setProviderDid] = useState(preProviderDid);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogNote, setCatalogNote] = useState<string | null>(null);
  const [offers, setOffers] = useState<CatalogOffer[]>([]);
  const [selectedOffer, setSelectedOffer] = useState<CatalogOffer | null>(null);

  // Step 2 — Negotiation form (populated from selected offer)
  const [assetId, setAssetId] = useState(preAssetId);
  const [offerId, setOfferId] = useState("");
  // The user has read the offer's terms and agrees to them (#876).
  const [termsAccepted, setTermsAccepted] = useState(false);
  // The offer a negotiation was started for. While it is the selected offer
  // the page offers no second "Start Negotiation": the contract is under way
  // or agreed, and another click would open a second one (#876).
  const [negotiatedOffer, setNegotiatedOffer] = useState<string | null>(null);
  const [initiating, setInitiating] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [resultIsError, setResultIsError] = useState(false);
  // The negotiation just started, followed until the provider answers. The
  // provider's connector agrees on its own when the request matches its
  // offer; nobody at the data holder signs in for it. Without this the page
  // said "Negotiation initiated" and nothing more, and a demo user waited for
  // a step that does not exist (#876).
  const [tracked, setTracked] = useState<{
    id: string;
    state: string;
    agreementId: string;
    error: string;
    gaveUp: boolean;
  } | null>(null);
  // An agreement this consumer already holds for the selected offer, or why
  // its newest one cannot be used again (#1451).
  const [reuse, setReuse] = useState<{
    key: string;
    checking: boolean;
    reusable: ReusableAgreement | null;
    declined: DeclinedAgreement | null;
  } | null>(null);
  // The offer the user chose to negotiate anew although an agreement exists.
  const [anewFor, setAnewFor] = useState<string | null>(null);

  useEffect(() => {
    fetchApi("/api/participants")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => {
        const list: ParticipantCtx[] = Array.isArray(d)
          ? d
          : d.participants ?? [];
        setParticipants(list);
        // The requester is a data user when there is one: they are the ones
        // who negotiate access. The provider used to be list[0] as well, the
        // requester itself, which the dropdown could not show (it leaves the
        // requester out), so it displayed the next entry while the catalog
        // request asked the requester for its own offers. #876
        // Only a context the session may act as can be the requester.
        const own = actableContexts(list);
        const consumer =
          own.find((p) => p.role === "DATA_USER") ?? own[0] ?? undefined;
        if (consumer) setSelectedCtx(consumer["@id"]);
        // A provider the link names is chosen as the list would choose it,
        // so the catalog request carries its identity. Built from the id, the
        // DID named no context where ids are UUIDs: the catalogue answered
        // 502 until the provider was chosen again by hand.
        const linked = linkedProvider(list, preProviderId, preProviderDid);
        if (linked && isProviderFor(linked, consumer?.["@id"] ?? "")) {
          chooseProvider(linked);
        } else if (consumer && (linked || !preProviderId)) {
          // No link, or one that names a provider the list leaves out (the
          // requester itself, a health data user): the first data holder is
          // asked, as the list shows, and the page says why. A provider the
          // list does not hold at all stays as the link names it.
          chooseProvider(defaultProvider(list, consumer["@id"]));
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!preDataset) return;
    fetchApi("/api/catalog")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => {
        const list = (
          Array.isArray(d) ? d : d.datasets ?? d.catalog ?? []
        ) as Record<string, unknown>[];
        const ds = list.find(
          (x) => x.id === preDataset || x.title === preDataset,
        );
        setRequested({
          title: (ds?.title as string) || preDataset,
          publisher: (ds?.publisher as string) || "",
          providers: Array.isArray(ds?.providers)
            ? (ds.providers as string[])
            : [],
        });
      })
      .catch(() =>
        setRequested({ title: preDataset, publisher: "", providers: [] }),
      );
  }, [preDataset]);

  // The participant that holds the requested dataset, if it is one of ours
  const datasetHolder = requested
    ? participants.find(
        (p) =>
          isProviderFor(p, selectedCtx) &&
          !!p.displayName &&
          [requested.publisher, ...requested.providers].includes(p.displayName),
      )
    : undefined;

  useEffect(() => {
    if (datasetHolderApplied.current || preProviderId || !datasetHolder) return;
    datasetHolderApplied.current = true;
    chooseProvider(datasetHolder);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetHolder]);

  // The Data Provider list shows the provider the catalogue request asks.
  // A provider the link names that the list leaves out (the requester itself:
  // Discover Data lists the requester's own assets too; a health data user)
  // is not asked, and the page says why. One the participant list does not
  // hold at all (the graph layer's AlphaKlinik Berlin, an asset group of
  // /api/assets and no participant context) is asked by the link's DID, so
  // the list offers it as an option of its own.
  const fromLink = linkedProvider(participants, preProviderId, preProviderDid);
  const leftOut =
    fromLink && !isProviderFor(fromLink, selectedCtx) ? fromLink : undefined;
  const providerOptions = [
    ...(participants.length > 0 && !fromLink && preProviderId
      ? [unlistedProvider(preProviderId, preProviderDid)]
      : []),
    ...participants.filter((p) => isProviderFor(p, selectedCtx)),
  ];

  useEffect(() => {
    if (!selectedCtx) return;
    setLoading(true);
    fetchApi(
      `/api/negotiations?participantId=${selectedCtx}&limit=${DEFAULT_PAGE_SIZE}`,
    )
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => {
        setNegotiations(Array.isArray(d) ? d : d.negotiations ?? []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [selectedCtx]);

  useEffect(() => {
    if (preAssetId && offers.length > 0) {
      const match = offers.find((o) => o.assetId === preAssetId);
      if (match) selectOffer(match);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offers]);

  function chooseProvider(chosen: ParticipantCtx | undefined) {
    setSelectedProviderCtx(chosen?.["@id"] ?? "");
    setProviderCtxId(chosen?.["@id"] ?? "");
    // identity holds the real DID; participantId is the UUID context ID
    setProviderDid(chosen?.identity ?? "");
    // Reset previous catalog results when provider changes
    setOffers([]);
    setSelectedOffer(null);
    setCatalogError(null);
    setCatalogNote(null);
  }

  /** Step 1: DCP catalog discovery via v1alpha participants/{ctxId}/catalog */
  const handleDiscoverCatalog = async () => {
    if (!selectedCtx || (!providerDid && !providerCtxId)) return;
    setCatalogLoading(true);
    setCatalogError(null);
    setCatalogNote(null);
    setOffers([]);
    setSelectedOffer(null);

    // The DID built from the context id is the last resort, for a provider
    // the participant list does not hold.
    const did = providerDid || didFromContextId(providerCtxId);

    try {
      // The static build has no API route, and fetchApi() would answer the
      // catalog request with negotiations.json. Build the same demo catalog
      // the route falls back to on the hub, from the same assets file.
      const res = IS_STATIC
        ? await fetchApi("/api/assets")
        : await fetchApi(
            `/api/negotiations?participantId=${selectedCtx}&catalog=true&providerDid=${encodeURIComponent(
              did,
            )}`,
          );
      const data = IS_STATIC
        ? buildDemoCatalog((await res.json()) as DemoAssetEntry[], did) ?? {
            dataset: [],
          }
        : await res.json();

      if (!res.ok) {
        const errData = data as Record<string, unknown>;
        setCatalogError(
          (errData.detail as string) ||
            (errData.error as string) ||
            t("Failed to fetch catalog"),
        );
        return;
      }

      const payload = data as Record<string, unknown>;
      if (payload.demo === true) {
        setCatalogNote(
          (payload.demoReason as string) ||
            t(
              "These offers come from the demonstrator's own catalogue, not from a live DSP request.",
            ),
        );
      }

      const parsed = parseOffers(payload);
      setOffers(parsed);
      if (parsed.length === 0) {
        setCatalogError(
          t(
            "No datasets with offers found. Ensure the provider has contract definitions and active participant contexts (VPAs in ACTIVE state).",
          ),
        );
      }
    } catch {
      setCatalogError(t("Network error fetching catalog"));
    } finally {
      setCatalogLoading(false);
    }
  };

  function selectOffer(o: CatalogOffer) {
    // Agreeing is per offer: a new offer has new terms.
    if (o.offerId !== selectedOffer?.offerId) {
      setTermsAccepted(false);
      setNegotiatedOffer(null);
      setTracked(null);
      setResult(null);
    }
    setSelectedOffer(o);
    setAssetId(o.assetId);
    setOfferId(o.offerId);
  }

  /** Step 2: Submit DSP ContractRequest with real offer ID */
  const trackedId = tracked?.id;
  useEffect(() => {
    if (!trackedId) return;
    let polls = 0;
    let stopped = false;
    // A check the stream asked for does not count towards the two minutes.
    const check = async (fromStream = false) => {
      if (!fromStream) polls += 1;
      try {
        const res = await fetchApi(
          `/api/negotiations?participantId=${selectedCtx}&limit=${DEFAULT_PAGE_SIZE}`,
        );
        const body = await res.json();
        const list = (
          Array.isArray(body) ? body : body.negotiations ?? []
        ) as Negotiation[];
        const row = list.find((n) => n["@id"] === trackedId);
        const state = row ? negField(row, "state").toUpperCase() : "";
        const done = state === "FINALIZED" || state === "TERMINATED";
        if (stopped) return;
        setNegotiations(list);
        setTracked((t) =>
          t && t.id === trackedId
            ? {
                ...t,
                state: state || t.state,
                agreementId: row ? negField(row, "contractAgreementId") : "",
                error: String(row?.errorDetail ?? ""),
                gaveUp: !done && polls >= TRACK_POLLS,
              }
            : t,
        );
        if (done || polls >= TRACK_POLLS) stopped = true;
      } catch {
        // A failed poll is not an answer; the next one asks again.
      }
    };
    void check();
    // Any error, including the stream's normal end, closes it: EventSource
    // would otherwise reconnect every few seconds, and the poll is there.
    const events =
      !IS_STATIC && typeof EventSource === "function"
        ? new EventSource(
            `/api/negotiations/${encodeURIComponent(
              trackedId,
            )}/events?participantId=${encodeURIComponent(selectedCtx)}`,
          )
        : null;
    events?.addEventListener("state", () => {
      if (!stopped) void check(true);
    });
    if (events) events.onerror = () => events.close();
    const timer = setInterval(() => {
      if (stopped) {
        clearInterval(timer);
        events?.close();
      } else void check();
    }, TRACK_INTERVAL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
      events?.close();
    };
  }, [trackedId, selectedCtx]);

  // Whenever another offer is selected, look for an agreement this consumer
  // already holds for it. The form stays usable meanwhile: the look-up reads
  // the connector, and a person who wants a new contract need not wait.
  const reuseKey =
    selectedOffer && selectedCtx
      ? `${selectedCtx}|${selectedOffer.offerId}`
      : "";
  useEffect(() => {
    const offer = selectedOffer;
    const provider = offer?.assignerDid || providerDid;
    if (!offer || !selectedCtx || !provider) return;
    const key = `${selectedCtx}|${offer.offerId}`;
    let cancelled = false;
    setReuse({ key, checking: true, reusable: null, declined: null });
    const query = new URLSearchParams({
      participantId: selectedCtx,
      assetId: offer.assetId,
      providerDid: provider,
      ...(providerCtxId ? { providerId: providerCtxId } : {}),
      ...(offer.policy ? { offerTerms: termsFingerprint(offer.policy) } : {}),
    });
    fetchApi(`/api/agreements/reusable?${query}`)
      .then((r) => (r.ok ? (r.json() as Promise<ReuseAnswer>) : null))
      .then((answer) => {
        if (cancelled) return;
        setReuse({
          key,
          checking: false,
          reusable: offerable(
            answer,
            {
              assetId: offer.assetId,
              providerDid: provider,
              policy: offer.policy,
            },
            Date.now(),
          ),
          declined: answer?.declined ?? null,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setReuse({ key, checking: false, reusable: null, declined: null });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedOffer, selectedCtx, providerDid, providerCtxId]);

  const negotiated =
    !!selectedOffer && negotiatedOffer === selectedOffer.offerId;
  const reuseHere = reuse && reuse.key === reuseKey ? reuse : null;
  const reusable =
    selectedOffer && !negotiated && anewFor !== selectedOffer.offerId
      ? reuseHere?.reusable ?? null
      : null;

  /** Back to the agreement step for the same offer, on purpose. */
  function negotiateAgain() {
    setAnewFor(selectedOffer?.offerId ?? null);
    setNegotiatedOffer(null);
    setTracked(null);
    setResult(null);
    setTermsAccepted(false);
  }

  const handleNegotiate = async (e: React.FormEvent) => {
    e.preventDefault();
    setInitiating(true);
    setResult(null);
    setResultIsError(false);
    setTracked(null);

    try {
      const res = await fetchApi("/api/negotiations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantId: selectedCtx,
          assetId,
          // The address the provider's catalog gave, else the server's own
          // DSP base. Never a fixed host: http://controlplane does not
          // resolve on Azure (#876).
          counterPartyAddress: selectedOffer?.endpoint,
          counterPartyId: providerCtxId,
          providerDid: selectedOffer?.assignerDid || providerDid,
          offerId,
          // The terms the user agreed to, sent back whole (ADR-077).
          policy: selectedOffer?.policy,
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        setNegotiatedOffer(offerId);
        setResult(
          data.demo === true
            ? t("Demo negotiation recorded: {id}. {reason}", {
                id: String(data["@id"]),
                reason: String(data.demoReason ?? ""),
              })
            : t("Negotiation initiated: {id}", {
                id: String(data["@id"] || JSON.stringify(data)),
              }),
        );
        if (data.demo !== true && !IS_STATIC && data["@id"]) {
          setTracked({
            id: String(data["@id"]),
            state: "REQUESTED",
            agreementId: "",
            error: "",
            gaveUp: false,
          });
        }
        const updated = await fetchApi(
          `/api/negotiations?participantId=${selectedCtx}&limit=${DEFAULT_PAGE_SIZE}`,
        );
        const ud = await updated.json();
        const list = (Array.isArray(ud) ? ud : ud.negotiations ?? []) as
          | Negotiation[]
          | [];
        // The API now keeps a demo negotiation in memory and returns it from this
        // refetch, so prepend it only if the refetch did not carry it: the row can
        // then neither vanish (which looks like a failure) nor appear twice.
        const missing =
          data.demo === true &&
          !list.some((n) => n["@id"] === (data["@id"] as string));
        setNegotiations(
          missing ? [data as unknown as Negotiation, ...list] : list,
        );
      } else {
        const err = (await res.json()) as Record<string, unknown>;
        setResultIsError(true);
        setResult(
          t("Error: {detail}", {
            detail:
              (err.detail as string) ||
              (err.error as string) ||
              t("Negotiation failed"),
          }),
        );
      }
    } catch {
      setResultIsError(true);
      setResult(
        t("Error: {detail}", {
          detail: t("Failed to initiate negotiation"),
        }),
      );
    } finally {
      setInitiating(false);
    }
  };

  function stateIcon(state: string) {
    const s = state?.toUpperCase() || "";
    if (s.includes("FINALIZED") || s.includes("AGREED"))
      return <CheckCircle2 size={16} className="text-(--success-text)" />;
    if (s.includes("TERMINATED") || s.includes("ERROR"))
      return <XCircle size={16} className="text-(--danger-text)" />;
    return <Clock size={16} className="text-(--warning-text)" />;
  }

  function displayId(p: ParticipantCtx) {
    if (p.displayName) return p.displayName;
    const did = p.participantId ?? p.identity ?? "";
    return (
      did.replace("did:web:", "").replace(/%3A/gi, ":").split(":").pop() ||
      p["@id"].slice(0, 12)
    );
  }

  return (
    <div className="min-h-screen bg-(--bg)">
      <div className="max-w-5xl mx-auto px-6 py-10">
        <PageIntro
          title={t("Contract Negotiation")}
          icon={FileSignature}
          description={t(
            "Negotiate data access contracts via the Dataspace Protocol using ODRL policies. Select a consumer participant, choose a dataset, and initiate a contract negotiation request that the data holder can accept or reject.",
          )}
          prevStep={{ href: "/data/discover", label: t("Discover Data") }}
          nextStep={{ href: "/data/transfer", label: t("Data Transfer") }}
          infoText={t(
            "Two steps: (1) choose a data provider and click Discover Offers to see what datasets are available; (2) select a dataset and click Start Negotiation to request access.",
          )}
          docLink={{
            href: "https://eclipse-dataspace-protocol-base.github.io/DataspaceProtocol/2025-1/",
            label: t("DSP Specification"),
            external: true,
          }}
        />

        {/* Consumer context selector */}
        <div className="mb-6">
          <label className="text-xs text-(--text-secondary) mb-1 block">
            {t("Requesting as (your participant)")}
          </label>
          <select
            aria-label={t("Requesting as (your participant)")}
            value={selectedCtx}
            onChange={(e) => {
              setSelectedCtx(e.target.value);
              if (e.target.value === selectedProviderCtx) {
                chooseProvider(defaultProvider(participants, e.target.value));
              }
            }}
            className="w-full max-w-md px-3 py-2 bg-(--surface-2) border border-(--border-ui) rounded-sm text-sm"
          >
            {actableContexts(participants).map((p) => (
              <option key={p["@id"]} value={p["@id"]}>
                {displayId(p)}
                {p.role ? ` [${p.role}]` : ""}
              </option>
            ))}
          </select>
        </div>

        {requested && (
          <div
            data-testid="requested-dataset"
            className="mb-5 p-3 rounded-sm bg-(--surface-2)/60 border border-(--border) text-sm text-(--text-primary) flex gap-2"
          >
            <BookOpen size={16} className="shrink-0 mt-0.5" />
            <span>
              {datasetHolder
                ? t(
                    "You asked for access to “{title}”, published by {publisher}. In this demonstrator a catalogue dataset is requested through its holder's DSP offers, so {holder} is preselected below: discover the offers and choose the one that covers this dataset.",
                    {
                      title: requested.title,
                      publisher:
                        requested.publisher || datasetHolder.displayName || "",
                      holder: datasetHolder.displayName ?? "",
                    },
                  )
                : t(
                    "No participant of this dataspace offers “{title}” yet, so there is nothing to negotiate for it. Choose a data provider below to see what can be negotiated.",
                    { title: requested.title },
                  )}
            </span>
          </div>
        )}

        {leftOut && (
          <div
            data-testid="linked-provider-note"
            className="mb-5 p-3 rounded-sm bg-(--surface-2)/60 border border-(--border) text-sm text-(--text-primary) flex gap-2"
          >
            <AlertCircle size={16} className="shrink-0 mt-0.5" />
            <span>
              {leftOut["@id"] === selectedCtx
                ? t(
                    "The asset you chose is offered by {provider}, the participant you request as. There is nothing to negotiate with yourself, so the list below leaves it out: choose a data provider to see what can be negotiated.",
                    { provider: displayId(leftOut) },
                  )
                : t(
                    "The asset you chose is offered by {provider}, a health data user. Health data users request data here and are not asked for offers, so the list below leaves it out: choose a data provider to see what can be negotiated.",
                    { provider: displayId(leftOut) },
                  )}
            </span>
          </div>
        )}

        {/* ── Step 1: Catalog discovery ── */}
        <div className="border border-(--border) rounded-xl p-5 mb-5">
          <div className="flex items-center gap-2 mb-1">
            <Search size={16} className="text-teal-800 dark:text-teal-300" />
            <h2 className="font-semibold text-sm">
              {t("Step 1: Choose Data Provider")}
            </h2>
          </div>
          <p className="text-xs text-(--text-secondary) mb-4">
            {t(
              "Choose a data provider below; the catalog will be fetched automatically.",
            )}
          </p>

          <div className="mb-4">
            <label className="text-xs text-(--text-secondary) mb-1 block">
              {t("Data Provider")}
            </label>
            <select
              aria-label={t("Data Provider")}
              value={selectedProviderCtx}
              onChange={(e) => {
                const chosen = providerOptions.find(
                  (p) => p["@id"] === e.target.value,
                );
                if (chosen) chooseProvider(chosen);
              }}
              className="w-full max-w-md px-3 py-2 bg-(--surface-2) border border-(--border-ui) rounded-sm text-sm"
              disabled={participants.length === 0}
            >
              {participants.length === 0 && (
                <option value="">{t("Loading participants…")}</option>
              )}
              {providerOptions.map((p) => (
                <option key={p["@id"]} value={p["@id"]}>
                  {displayId(p)}
                  {p.role ? ` [${p.role}]` : ""}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            disabled={catalogLoading || !selectedCtx || !selectedProviderCtx}
            onClick={handleDiscoverCatalog}
            className="flex items-center gap-2 px-4 py-2 bg-gray-700 text-white rounded-sm text-sm font-medium hover:bg-gray-600 disabled:opacity-50"
          >
            {catalogLoading ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <BookOpen size={14} />
            )}
            {t("Discover Offers")}
          </button>

          {catalogError && (
            <div className="mt-3 p-3 rounded-sm bg-red-100 dark:bg-red-900/30 border border-red-300 dark:border-red-700 text-red-800 dark:text-red-300 text-xs flex gap-2">
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <span>{catalogError}</span>
            </div>
          )}

          {catalogNote && (
            <div className="mt-3 p-3 rounded-sm bg-amber-100 dark:bg-amber-900/30 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs flex gap-2">
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <span>{catalogNote}</span>
            </div>
          )}

          {offers.length > 0 && (
            <div className="mt-4 space-y-2">
              <p className="text-xs text-(--text-secondary) mb-2">
                {t("{n} offer(s) found. Select one to negotiate:", {
                  n: offers.length,
                })}
              </p>
              {offers.map((o) => (
                <button
                  key={o.offerId}
                  type="button"
                  onClick={() => selectOffer(o)}
                  className={`w-full text-left p-3 rounded-lg border text-sm transition-colors ${
                    selectedOffer?.offerId === o.offerId
                      ? "border-layer2 bg-layer2/10"
                      : "border-(--border) hover:border-gray-500 bg-(--surface-2)/50"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-(--text-primary)">
                      {o.name || assetLabel(o.assetId)}
                    </span>
                    <div className="flex items-center gap-2">
                      {o.contentType && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-sm bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200">
                          {o.contentType}
                        </span>
                      )}
                      {selectedOffer?.offerId === o.offerId && (
                        <CheckCircle2
                          size={14}
                          className="text-teal-800 dark:text-teal-300"
                        />
                      )}
                    </div>
                  </div>
                  {o.description && (
                    <p className="text-xs text-(--text-secondary) mt-0.5 truncate">
                      {o.description}
                    </p>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ── Step 2: Negotiation ── */}
        <div className="border border-(--border) rounded-xl p-5 mb-8">
          <div className="flex items-center gap-2 mb-1">
            <FileSignature
              size={18}
              className="text-teal-800 dark:text-teal-300"
            />
            <h2 className="font-semibold text-sm">
              {t("Step 2: Initiate Negotiation")}
            </h2>
          </div>
          <p className="text-xs text-(--text-secondary) mb-4">
            <T
              area="research"
              tags={{ c: <code className="text-(--text-secondary)" /> }}
            >
              {
                "Submit a DSP <c>ContractRequest</c> with the selected ODRL offer. Protocol:"
              }
            </T>{" "}
            <code className="text-(--text-secondary)">{DSP_PROTOCOL}</code>
          </p>

          {result && (
            <div
              className={`mb-4 p-3 rounded text-sm ${
                resultIsError
                  ? "bg-(--badge-inactive-bg) border border-(--badge-inactive-border) text-(--badge-inactive-text)"
                  : "bg-(--badge-active-bg) border border-(--badge-active-border) text-(--badge-active-text)"
              }`}
            >
              {result}
            </div>
          )}

          {tracked && (
            <NegotiationProgress
              tracked={tracked}
              provider={didToName(providerDid)}
              consumerCtx={selectedCtx}
            />
          )}

          {!selectedOffer && (
            <div className="mb-4 p-3 rounded-sm bg-yellow-100 dark:bg-yellow-900/20 border border-yellow-300 dark:border-yellow-700/40 text-yellow-800 dark:text-yellow-400 text-xs flex gap-2">
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <span>
                {t(
                  "Complete Step 1 first: select a dataset offer above to negotiate.",
                )}
              </span>
            </div>
          )}

          {selectedOffer && (
            <div className="mb-4 p-3 rounded-sm bg-(--surface-2)/60 border border-(--border) text-sm">
              <span className="text-(--text-secondary)">{t("Selected:")}</span>{" "}
              <span className="text-(--text-primary) font-medium">
                {selectedOffer.name || assetLabel(selectedOffer.assetId)}
              </span>
              {selectedOffer.contentType && (
                <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded-sm bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200">
                  {selectedOffer.contentType}
                </span>
              )}
            </div>
          )}

          {selectedOffer && !negotiated && reuseHere?.checking && (
            <p
              data-testid="agreement-reuse-checking"
              className="mb-3 flex items-center gap-2 text-xs text-(--text-secondary)"
            >
              <Loader2 size={12} className="animate-spin" />
              {t("Looking for an agreement you already hold for this offer…")}
            </p>
          )}

          {reusable && (
            <ReusePanel
              agreement={reusable}
              consumerCtx={selectedCtx}
              provider={didToName(selectedOffer?.assignerDid || providerDid)}
              onAnew={() => setAnewFor(selectedOffer?.offerId ?? null)}
            />
          )}

          {selectedOffer && !negotiated && !reusable && reuseHere?.declined && (
            <ReuseDeclined declined={reuseHere.declined} />
          )}

          {selectedOffer?.policy && (
            <OfferTerms
              policy={selectedOffer.policy}
              providerDid={selectedOffer.assignerDid || providerDid}
              providerName={didToName(selectedOffer.assignerDid || providerDid)}
              consumerName={
                participants.find((p) => p["@id"] === selectedCtx)
                  ?.displayName ?? didToName(selectedCtx)
              }
              accepted={termsAccepted}
              onAcceptedChange={
                negotiated || reusable ? undefined : setTermsAccepted
              }
              agreed={
                (negotiated && tracked?.state === "FINALIZED") || !!reusable
              }
            />
          )}

          {negotiated ? (
            <button
              type="button"
              data-testid="negotiate-again"
              onClick={negotiateAgain}
              className="text-xs text-(--text-secondary) underline hover:text-(--text-primary)"
            >
              {t("Negotiate this offer again")}
            </button>
          ) : reusable ? null : (
            <form onSubmit={handleNegotiate} className="space-y-3">
              {/* Hidden fields — populated automatically from Step 1 */}
              <input type="hidden" value={assetId} />
              <input type="hidden" value={offerId} />
              <button
                type="submit"
                disabled={
                  initiating ||
                  !offerId ||
                  (!!selectedOffer?.policy && !termsAccepted)
                }
                className="flex items-center gap-2 px-4 py-2 bg-(--accent) text-white dark:text-gray-900 rounded-sm text-sm font-medium hover:bg-(--accent-hover) disabled:opacity-50"
              >
                {initiating ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <FileSignature size={14} />
                )}
                {t("Start Negotiation")}
              </button>
            </form>
          )}
        </div>

        {/* Negotiation history */}
        <h2 className="font-semibold text-sm mb-3">
          {t("Negotiation History")}
        </h2>
        {loading ? (
          <div className="flex items-center gap-2 text-(--text-secondary)">
            <Loader2 size={16} className="animate-spin" />
            {t("Loading negotiations…")}
          </div>
        ) : negotiations.length === 0 ? (
          <p className="text-(--text-secondary) text-sm">
            {t("No negotiations found")}
          </p>
        ) : (
          <div className="grid gap-2">
            {negotiations.map((n) => {
              const agreementId = negField(n, "contractAgreementId");
              const state = negField(n, "state");
              const counterParty = negField(n, "counterPartyId");
              // On a PROVIDER-side negotiation the counter-party is the one
              // who asked, so it is the consumer, not the provider.
              const counterPartyIsConsumer = negField(n, "type") === "PROVIDER";
              return (
                <div
                  key={n["@id"]}
                  className="flex items-center gap-3 p-3 border border-(--border) rounded-lg"
                >
                  {stateIcon(state)}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-(--text-primary) truncate">
                      {n.assetId
                        ? assetLabel(n.assetId as string)
                        : n["@id"].slice(0, 12)}
                    </p>
                    <p className="text-xs text-(--text-secondary)">
                      {counterPartyIsConsumer ? t("Consumer:") : t("Provider:")}{" "}
                      {counterParty ? didToName(counterParty) : "—"}
                      {state === "FINALIZED" && ` · ${t("Agreement ready")}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {/* A demo or sample negotiation is not one a DSP
                        counter-party agreed to. The row has to say so: an
                        unmarked FINALIZED badge in front of a regulator would
                        claim an agreement that nobody ever signed. #358 */}
                    <RowSourceBadge
                      source={
                        (n.source as RowSource | undefined) ??
                        (n.demo === true ? "demo" : undefined)
                      }
                      reason={n.demoReason as string | undefined}
                    />
                    <span
                      className={`text-xs px-2 py-0.5 rounded-full ${
                        state.includes("FINALIZED")
                          ? "bg-(--badge-active-bg) text-(--badge-active-text) border border-(--badge-active-border)"
                          : state.includes("ERROR")
                            ? "bg-(--badge-inactive-bg) text-(--badge-inactive-text) border border-(--badge-inactive-border)"
                            : "bg-yellow-100 dark:bg-yellow-900/40 text-yellow-800 dark:text-yellow-400"
                      }`}
                    >
                      {state || "UNKNOWN"}
                    </span>
                    {agreementId && (
                      // A Link, not an <a>: Next adds the GitHub Pages base
                      // path to it, and a bare "/data/transfer" left the site
                      // for ma3u.github.io/data/transfer, a 404. #876
                      <Link
                        href={`/data/transfer?participantId=${encodeURIComponent(
                          selectedCtx,
                        )}&contractId=${encodeURIComponent(agreementId)}`}
                        className="flex items-center gap-1 text-xs text-teal-800 dark:text-teal-300 hover:underline"
                      >
                        {tn("Transfer")} <ArrowRight size={12} />
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
