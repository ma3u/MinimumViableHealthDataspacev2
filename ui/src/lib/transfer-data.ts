/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { isPlainId } from "@/lib/edc/path-id";
import {
  birthYear,
  patientPseudonym,
  recordPseudonym,
} from "@/lib/patient-identity";

/**
 * Reading the data a STARTED HttpData-PULL transfer gives access to (#876).
 *
 * With EDC 0.18 the consumer's control plane hands the data flow to its
 * siglet, which keeps the provider's access token for it. The consumer asks
 * its siglet for the token, then calls the provider's data plane with it. The
 * token API answers only inside the environment (internal ingress, auth off
 * as on compose, scripts/azure/17-siglet.sh); the hub calls it server side and
 * never hands the token to the browser.
 *
 * On EDC 1.0 (#881) siglet is the data plane and its token API answers with
 * the endpoint as well, the neo4j-proxy's /dataspace/data (jad/siglet-edc1.toml).
 * The provider chooses that endpoint, and the hub calls it server side with the
 * token, so it is used only when its host is in EDR_DATA_HOSTS; anything else
 * would let a provider point the hub at an internal address. Without an
 * endpoint from siglet (0.18), EDR_DATA_URL is used.
 */
const SIGLET_TOKEN_URL = process.env.SIGLET_TOKEN_URL || "http://siglet:8080";
const EDR_DATA_URL =
  process.env.EDR_DATA_URL || "http://neo4j-proxy:9090/dataspace/data";
// The neo4j-proxy serves the data on EDC 1.0 (runtimes/edc/README.md); the
// JAD data planes that once did left with EDC 0.18 (#927).
const EDR_DATA_HOSTS = (process.env.EDR_DATA_HOSTS || "neo4j-proxy")
  .split(",")
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);

/** The endpoint siglet names, if the hub may call it; otherwise EDR_DATA_URL. */
function dataEndpoint(fromSiglet: string | undefined): string {
  if (!fromSiglet) return EDR_DATA_URL;
  let url: URL;
  try {
    url = new URL(fromSiglet);
  } catch {
    throw new TransferDataError("token", `siglet named no valid endpoint`);
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !EDR_DATA_HOSTS.includes(url.hostname.toLowerCase())
  ) {
    // The host is for the log; the message reaches the caller (ADR-137).
    console.error(
      `siglet named the endpoint host ${url.hostname}, which is not in EDR_DATA_HOSTS`,
    );
    throw new TransferDataError(
      "token",
      "siglet named a data endpoint the hub does not call",
    );
  }
  return url.toString();
}

/** Larger answers are cut off rather than streamed into the page. */
const MAX_BYTES = 5_000_000;

// The one check for an id that goes into a path (lib/edc/path-id.ts), kept
// importable from here for the routes that took it from this module.
export { isPlainId };

/** Which step failed, so the page can say where the pull stopped. */
export class TransferDataError extends Error {
  constructor(
    readonly step: "token" | "data",
    message: string,
    readonly status?: number,
    /** The transfer's access has run out: only a new transfer helps. */
    readonly expired = false,
  ) {
    super(message);
  }
}

/** What siglet holds for a flow: the access token and, on 1.0, the endpoint. */
export interface FlowAccess {
  token: string;
  endpoint: string;
}

/**
 * Siglet answers 5xx when it cannot renew a flow's token after its hour, for
 * example "no signing key mapping for participant context" on EDC 1.0 RC5
 * (#881 finding 23, #888). For the user that is an expired access.
 */
const NOT_RENEWED = /signing key|expired|renew/i;

/**
 * The access token siglet holds for this flow, with the endpoint to call. The
 * flow id is the consumer's transfer process id; the correlation id is tried
 * after it, since the control plane may key the flow by either.
 */
async function flowAccess(
  participantContextId: string,
  flowIds: string[],
): Promise<FlowAccess> {
  let last = "";
  for (const flowId of flowIds.filter(isPlainId)) {
    const res = await fetch(
      `${SIGLET_TOKEN_URL}/tokens/${participantContextId}/${flowId}`,
      { cache: "no-store" },
    ).catch((err: unknown) => {
      console.error(`siglet at ${SIGLET_TOKEN_URL} did not answer:`, err);
      throw new TransferDataError("token", "siglet did not answer");
    });
    if (res.ok) {
      const body = (await res.json().catch(() => ({}))) as {
        token?: string;
        endpoint?: string;
      };
      if (body.token) {
        return { token: body.token, endpoint: dataEndpoint(body.endpoint) };
      }
      last = "siglet answered without a token";
      continue;
    }
    if (res.status >= 500) {
      const detail = await res.text().catch(() => "");
      if (NOT_RENEWED.test(detail)) {
        throw new TransferDataError(
          "token",
          "the access to this transfer has expired and could not be renewed; start a new transfer",
          res.status,
          true,
        );
      }
    }
    last = `siglet answered ${res.status} for flow ${flowId}`;
    if (res.status !== 404) break;
  }
  throw new TransferDataError(
    "token",
    last || "no flow id to ask siglet for",
    404,
  );
}

export interface PulledData {
  contentType: string;
  bytes: number;
  truncated: boolean;
  data: unknown;
}

/**
 * What a refusal from the data plane means, for the person reading it.
 * Measured on Azure on 2026-11-05: a token a few minutes old is accepted and
 * answered 404, because the data plane there is JAD's certificate demo
 * (`/api/data/certs/...`) and serves no asset's data; a token two hours old
 * is answered 401, as siglet did not renew it (#876). On 1.0 a 404 is an asset
 * the proxy has no route for (DATASET_ROUTES in the neo4j-proxy).
 */
function dataPlaneRefusal(status: number | undefined): string {
  if (status === 401 || status === 403) {
    return `the data plane refused the access token (${status}); it has expired or was revoked, so start a new transfer`;
  }
  if (status === 404) {
    return "the data plane accepted the token but serves no data for this asset (404)";
  }
  return `the data plane answered ${status ?? "nothing"}`;
}

/**
 * The data of a STARTED transfer: the flow's token from siglet, keyed by the
 * transfer id and then the correlation id, and the data with it. Shared by
 * GET /api/transfers/[id]/data and the SPE import (#876).
 */
export async function pullTransferData(
  participantContextId: string,
  transferId: string,
  transfer: Record<string, unknown>,
): Promise<PulledData> {
  const access = await flowAccess(participantContextId, [
    transferId,
    String(transfer.correlationId ?? ""),
  ]);
  return pullData(access);
}

/** GET the data endpoint with the token, as a bare token and then as Bearer. */
async function pullData({ token, endpoint }: FlowAccess): Promise<PulledData> {
  let res: Response | null = null;
  for (const authorization of [token, `Bearer ${token}`]) {
    res = await fetch(endpoint, {
      headers: { Authorization: authorization, Accept: "application/json" },
      cache: "no-store",
    }).catch((err: unknown) => {
      console.error(`the data plane at ${endpoint} did not answer:`, err);
      throw new TransferDataError("data", "the data plane did not answer");
    });
    if (res.status !== 401 && res.status !== 403) break;
  }
  if (!res || !res.ok) {
    if (res?.status === 404) {
      console.error(`the data plane at ${endpoint} answered 404`);
    }
    throw new TransferDataError(
      "data",
      dataPlaneRefusal(res?.status),
      res?.status,
      res?.status === 401 || res?.status === 403,
    );
  }

  const text = await res.text();
  const truncated = text.length > MAX_BYTES;
  const kept = truncated ? text.slice(0, MAX_BYTES) : text;
  const contentType = res.headers.get("content-type") || "";
  let data: unknown = kept;
  if (!truncated) {
    try {
      data = JSON.parse(kept);
    } catch {
      // Not JSON: hand it on as text.
    }
  }
  return { contentType, bytes: text.length, truncated, data };
}

// A holder that pseudonymised already (ADR-128) used the same key: its
// pseudonyms stay, or one person or record would have two.
const PATIENT_TAG = /^p-[0-9a-f]{8}$/;
const patientTag = (id: string) =>
  PATIENT_TAG.test(id) ? id : patientPseudonym(id).replace("Patient ", "p-");

/** Where a resource carries its id: FHIR's, a loaded node's, a seeded one's. */
const ID_KEYS = ["id", "fhirId", "resourceId"];
/** The elements that name a resource as `Type/<id>`; elsewhere that is a URL. */
const REFERENCE_KEYS = ["reference", "fullUrl"];
/** `Type/<id>`, relative or absolute, with or without a version after it. */
const REFERENCE =
  /^((?:.*\/)?([A-Z][A-Za-z]+)\/)([^/?#]+)(\/_history\/[^/?#]+)?$/;

function pseudonymiseReference(text: string): string {
  return text.replace(
    REFERENCE,
    (_m, path: string, type: string, id: string, version = "") =>
      `${path}${
        type === "Patient" ? patientTag(id) : recordPseudonym(id)
      }${version}`,
  );
}

/**
 * FHIR data as a role without identity may see it (#475): every Patient
 * resource keeps gender and birth year; name, contact details, address and
 * identifiers go, and its id becomes the hub's pseudonym, in the resource and
 * in every `Patient/<id>` reference that points at it. Every other resource
 * keeps its content under a pseudonymous id, in its `id`, in an `identifier`
 * that repeats it, and in every reference and fullUrl, so they still resolve.
 * A contained resource keeps its id, which means nothing outside its parent.
 *
 * services/neo4j-proxy/src/pseudonymise.ts does the same for a push, held to
 * this one by services/neo4j-proxy/__tests__/fixtures/pseudonym-vectors.json.
 */
export function pseudonymiseFhir(data: unknown): unknown {
  const ids = new Map<string, string>();
  // The hub's proxy answered graph properties before it gave FHIR ids
  // (services/neo4j-proxy/src/fhir-resource.ts): a seeded patient is known
  // by its resourceId, a loaded one by its fhirId.
  const idOf = (r: Record<string, unknown>) => {
    const id = r.id ?? r.fhirId ?? r.resourceId;
    return typeof id === "string" ? id : undefined;
  };
  const collect = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(collect);
    if (!node || typeof node !== "object") return;
    const r = node as Record<string, unknown>;
    const own = idOf(r);
    if (r.resourceType === "Patient" && own) {
      ids.set(own, patientTag(own));
    }
    Object.values(r).forEach(collect);
  };
  collect(data);

  const rewrite = (node: unknown, key?: string): unknown => {
    if (typeof node === "string") {
      if (key && REFERENCE_KEYS.includes(key)) {
        const text = pseudonymiseReference(node);
        if (text !== node) return text;
      }
      // A relative reference or a fullUrl ending in one.
      const m = /^(.*\bPatient\/)([^/?#]+)$/.exec(node);
      return m && ids.has(m[2]) ? `${m[1]}${ids.get(m[2])}` : node;
    }
    if (Array.isArray(node)) return node.map((v) => rewrite(v, key));
    if (!node || typeof node !== "object") return node;
    const r = node as Record<string, unknown>;
    if (r.resourceType === "Patient") {
      const out: Record<string, unknown> = { resourceType: "Patient" };
      const own = idOf(r);
      if (own) out.id = ids.get(own) ?? own;
      if (r.gender !== undefined) out.gender = r.gender;
      const year = birthYear(r.birthDate);
      if (year) out.birthDate = year;
      return out;
    }
    const ownIds =
      typeof r.resourceType === "string" && key !== "contained"
        ? ID_KEYS.map((k) => r[k]).filter((v) => typeof v === "string")
        : [];
    const own = (v: unknown): v is string => ownIds.includes(v as string);
    return Object.fromEntries(
      Object.entries(r).map(([k, v]) => {
        if (ID_KEYS.includes(k) && own(v)) return [k, recordPseudonym(v)];
        if (k === "identifier" && ownIds.length && Array.isArray(v)) {
          return [
            k,
            v.map((i) =>
              own(i?.value)
                ? { ...i, value: recordPseudonym(i.value) }
                : rewrite(i),
            ),
          ];
        }
        return [k, rewrite(v, k)];
      }),
    );
  };
  return rewrite(data);
}
