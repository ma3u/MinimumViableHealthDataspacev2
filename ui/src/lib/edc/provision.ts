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
import { newDidSlug } from "@/lib/cfm-participant";
import {
  createSigningKey,
  deleteKeyMapping,
  deleteSigningKey,
  putKeyMapping,
  signingKeyConfigured,
  signingKeyDescriptor,
  SIGNING_KEY_NOT_CONFIGURED,
  type SigningKey,
} from "@/lib/edc/siglet-signing-key";
import { serviceErrorSummary } from "@/lib/backend-error";

/**
 * Provisioning a dataspace participant on EDC 1.0, without CFM (ADR-078).
 *
 * The same sequence the seeds run, measured green on 1.0 from empty databases
 * (#881): 05-cp-participants.sh, seed-identityhub-participants.sh,
 * seed-cp-participant-config.sh, seed-issuer-holders.sh and
 * request-participant-credentials.sh. A failed step undoes the steps before
 * it, in reverse order, so a registration leaves a whole participant or none.
 * The MembershipCredential is requested, not awaited: the issuer delivers it
 * over DCP a few seconds later, and /api/participants/me reports when it has.
 *
 * The last three steps are what renewing an access token after its hour needs
 * (#888, siglet-signing-key.ts): a key in Vault's transit engine, its public
 * half in the DID document, and siglet's signing-key mapping. They need a
 * Vault token. A hub without one (VAULT_TOKEN unset) registers the participant
 * as before and reports the step as not done, with the script that does it.
 */

const DID_BASE =
  process.env.EDC_DID_BASE ||
  process.env.CFM_DID_BASE ||
  "did:web:identityhub%3A7083";
const CREDENTIAL_SERVICE_BASE =
  process.env.EDC_CREDENTIAL_SERVICE_BASE ||
  "http://identityhub:7082/api/credentials/v1/participants";
const PROTOCOL_BASE =
  process.env.EDC_PROTOCOL_BASE || "http://controlplane:8082/api/dsp";
const STS_TOKEN_URL =
  process.env.EDC_STS_TOKEN_URL || "http://identityhub:7084/api/sts/token";
const DSP_PROFILE = process.env.DSP_PROFILE || "http-dsp-profile-2025-1";
/** The transfer types of the push data plane, as scripts/lib/push-dataplane.sh registers them. */
const PUSH_PROFILES = [
  "HttpData-PUSH",
  "HttpStream-PUSH",
  "HttpFile-PUSH",
  "Kafka-PUSH",
  "Kafka-PULL",
];

/**
 * Where the push data plane is and how the control plane signs in to it, or
 * null where the deployment has none (Azure, until its ADR-095 step). Read at
 * call time: onboarding must not need a restart to learn of it.
 */
function pushDataplane() {
  const url = process.env.PUSH_DATAPLANE_URL;
  const clientSecret = process.env.PUSH_DATAPLANE_CLIENT_SECRET;
  if (!url || !clientSecret) return null;
  return {
    url,
    clientSecret,
    clientId: process.env.PUSH_DATAPLANE_CLIENT_ID || "dataplane-signaling",
    tokenEndpoint:
      process.env.PUSH_DATAPLANE_TOKEN_ENDPOINT ||
      "http://keycloak:8080/realms/edcv/protocol/openid-connect/token",
  };
}

const SIGLET_SIGNALING_URL =
  process.env.SIGLET_SIGNALING_URL || "http://siglet:8081/api/v1";
const ISSUER_DID =
  process.env.EDC_ISSUER_DID || "did:web:issuerservice%3A10016:issuer";
const ISSUER_CTX = process.env.EDC_ISSUER_CTX || "issuer";

export interface Registration {
  displayName: string;
  organization?: string;
  role: string;
  ehdsParticipantType?: string;
}

export interface ProvisionStep {
  step: string;
  ok: boolean;
  detail?: string;
}

export interface Provisioned {
  contextId: string;
  did: string;
  steps: ProvisionStep[];
}

/**
 * What a failed step says in the answer (ADR-137). The hub's own errors, a
 * plain Error ("Vault answered 403 creating ...", "the issuer has no
 * MembershipCredential definition"), pass as they are. A backend's own error,
 * the connector's, a failed or timed-out fetch, an answer that is not JSON or
 * a system error, becomes its status; its message goes to the log.
 */
export function stepErrorDetail(step: string, err: unknown): string {
  const hubs =
    err instanceof Error &&
    err.constructor === Error &&
    (err as { code?: unknown }).code === undefined;
  if (hubs) return err.message.split("\n")[0];
  console.error(
    "Provisioning: %s failed:",
    step,
    err instanceof Error ? err.message : err,
  );
  return serviceErrorSummary("the service", err);
}

/**
 * A step failed; `steps` says which, and what was undone. `unreachable` when
 * the first step got no answer at all: a stopped stack (ADR-053's off hours),
 * not a refused registration.
 */
export class ProvisioningError extends Error {
  constructor(
    message: string,
    readonly steps: ProvisionStep[],
    readonly unreachable = false,
  ) {
    super(message);
  }
}

/** apiRequest's own error for an HTTP answer; anything else is transport. */
const answered = (err: unknown) =>
  err instanceof Error && err.message.startsWith("EDC API error");

/**
 * A 2xx whose body is empty or not JSON is a success: apiRequest skips the
 * parse only for a 204, and its JSON parse throws a SyntaxError otherwise.
 */
async function bodyNotNeeded(call: Promise<unknown>): Promise<void> {
  try {
    await call;
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
  }
}

/** The registration's details, kept on the control plane's context. */
function contextProperties(r: Registration): Record<string, string> {
  return {
    displayName: r.displayName,
    organization: r.organization || r.displayName,
    role: r.role,
    ehdsParticipantType: r.ehdsParticipantType || r.role,
    registeredAt: new Date().toISOString(),
  };
}

/** The IdentityHub manifest: DID, a generated key, and the two endpoints. */
export function identityManifest(contextId: string, did: string) {
  return {
    participantContextId: contextId,
    did,
    active: true,
    roles: ["participant"],
    // A service id is a URI since IdentityHub 1.0.0 (#1339): the DID with a
    // fragment. A bare "<context id>-dsp" is refused with 400.
    serviceEndpoints: [
      {
        type: "CredentialService",
        serviceEndpoint: `${CREDENTIAL_SERVICE_BASE}/${contextId}`,
        id: `${did}#credential-service`,
      },
      {
        type: "ProtocolEndpoint",
        serviceEndpoint: `${PROTOCOL_BASE}/${contextId}/${DSP_PROFILE}`,
        id: `${did}#dsp`,
      },
    ],
    keys: [
      {
        keyId: `${did}#key1`,
        // A fresh Vault alias per context: 1.0 will not generate a key under
        // an alias Vault already holds (#881 finding 18). Without the DID: the
        // compose Vault's file storage turns an alias of 93 characters or more
        // into a file name over 255 bytes ("file name too long"), and a
        // registered name makes a DID of up to 74 (measured 2026-11-05).
        privateKeyAlias: `${contextId}-key1`,
        active: true,
        keyGeneratorParams: { algorithm: "EdDSA" },
        usage: ["sign_token", "sign_presentation", "sign_credentials"],
      },
    ],
  };
}

/** The STS settings the control plane needs before it can send DSP for the context. */
function stsConfig(contextId: string, did: string) {
  return {
    "@context": [EDC_CONTEXT],
    "@type": "ParticipantContextConfig",
    entries: {
      "edc.participant.id": did,
      "edc.iam.issuer.id": did,
      "edc.iam.sts.oauth.client.id": did,
      "edc.iam.sts.oauth.token.url": STS_TOKEN_URL,
      "edc.iam.sts.oauth.client.secret.alias": `${contextId}-sts-client-secret`,
    },
    privateEntries: {},
  };
}

/**
 * The credential format of each DCP profile an IssuerService registers
 * (IdentityHub 1.0.0, #1345: a definition names its profile, not a format).
 */
const FORMAT_OF_DCP_PROFILE: Record<string, string> = {
  "vc20-bssl/jwt": "VC2_0_JOSE",
  "vc11-sl2021/jwt": "VC1_0_JWT",
};

/**
 * The issuer's MembershipCredential definition: its id, and the format it
 * issues in. The request names that format. From IdentityHub 1.0.0-RC6 a
 * definition takes the format of the issuer's DCP profile (IdentityHub #1248),
 * and the holder refuses a delivered credential whose format differs from the
 * request with 403 (RC5 accepted it). Up to RC9 the definition said its
 * format; from 1.0.0 it names its profile instead (#1345).
 */
async function membershipDefinition(): Promise<{ id: string; format: string }> {
  const defs = await edcClient.issuer<
    {
      id?: string;
      credentialType?: string;
      format?: string;
      profile?: string;
    }[]
  >(`/v1/participants/${ISSUER_CTX}/credentialdefinitions/query`, "POST", {});
  const def = (Array.isArray(defs) ? defs : []).find(
    (d) => d.credentialType === "MembershipCredential",
  );
  if (!def?.id) {
    throw new Error("the issuer has no MembershipCredential definition");
  }
  const format =
    def.format || FORMAT_OF_DCP_PROFILE[def.profile ?? ""] || "VC1_0_JWT";
  return { id: def.id, format };
}

/**
 * Provisions one participant. Throws ProvisioningError after undoing what it
 * had created; on success the credential request is on its way.
 */
export async function provisionParticipant(
  r: Registration,
): Promise<Provisioned> {
  const did = `${DID_BASE}:${newDidSlug(r.displayName)}`;
  const steps: ProvisionStep[] = [];
  const undo: { step: string; run: () => Promise<unknown> }[] = [];
  let contextId = "";

  const run = async (step: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      steps.push({ step, ok: true });
    } catch (err) {
      const detail = stepErrorDetail(step, err);
      steps.push({ step, ok: false, detail });
      for (const u of undo.reverse()) {
        try {
          await u.run();
          steps.push({ step: `undo: ${u.step}`, ok: true });
        } catch (e) {
          steps.push({
            step: `undo: ${u.step}`,
            ok: false,
            detail: stepErrorDetail(`undo: ${u.step}`, e),
          });
        }
      }
      throw new ProvisioningError(
        `${step} failed: ${detail}`,
        steps,
        steps.length === 1 && !answered(err),
      );
    }
  };

  // The context stays CREATED: 1.0 accepts a PUT to ACTIVATED with 204 and
  // keeps the state (measured 2026-11-05), as it does for the seeded five, and
  // GET /api/participants lists CREATED contexts when none is ACTIVATED.
  await run("control plane context", async () => {
    const created = await edcClient.management<{ "@id"?: string }>(
      "/v5/participants",
      "POST",
      {
        "@context": [EDC_CONTEXT],
        "@type": "ParticipantContext",
        identity: did,
        properties: contextProperties(r),
      },
    );
    contextId = created?.["@id"] ?? "";
    if (!contextId) throw new Error("the control plane returned no context id");
    undo.push({
      step: "control plane context",
      run: () =>
        edcClient.management(`/v5/participants/${contextId}`, "DELETE"),
    });
  });

  await run("IdentityHub participant", async () => {
    await edcClient.identity(
      "/v1/participants",
      "POST",
      identityManifest(contextId, did),
    );
    undo.push({
      step: "IdentityHub participant",
      run: () => edcClient.identity(`/v1/participants/${contextId}`, "DELETE"),
    });
  });

  await run("context config", () =>
    edcClient.management(
      `/v5/participants/${contextId}/config`,
      "PUT",
      stsConfig(contextId, did),
    ),
  );

  await run("DSP profile", () =>
    edcClient.management(`/v5/participants/${contextId}/profiles`, "PUT", {
      "@context": [EDC_CONTEXT],
      "@type": "AssociateDataspaceProfile",
      profiles: [DSP_PROFILE],
    }),
  );

  // 1.0 answers 200 with an empty body here, not 204 (measured 2026-11-05).
  await run("data plane (siglet)", () =>
    bodyNotNeeded(
      edcClient.management(`/v5/participants/${contextId}/dataplanes`, "PUT", {
        dataplaneId: `siglet-${contextId}`,
        endpoint: `${SIGLET_SIGNALING_URL}/${contextId}/dataflows`,
        // RC6 renamed transferTypes to profiles (Connector #6196); EDC ignores
        // the field it does not know, so both keep RC5 (Azure) and RC6 working.
        profiles: ["HttpData-PULL"],
        transferTypes: ["HttpData-PULL"],
      }),
    ),
  );

  // The push data plane (ADR-095), where a deployment has one: siglet alone
  // lets the participant pull, and not push or stream into an SPE. The
  // authorization profile is what the control plane calls it with (a token of
  // the Keycloak client) and what it verifies its callbacks against (jwksUri).
  const push = pushDataplane();
  if (push) {
    await run("data plane (push)", () =>
      bodyNotNeeded(
        edcClient.management(
          `/v5/participants/${contextId}/dataplanes`,
          "PUT",
          {
            dataplaneId: `mvhd-dp-${contextId}`,
            endpoint: `${push.url}/api/v1/${contextId}/dataflows`,
            profiles: PUSH_PROFILES,
            authorization: {
              type: "oauth2_client_credentials",
              tokenEndpoint: push.tokenEndpoint,
              clientId: push.clientId,
              clientSecret: push.clientSecret,
              jwksUri: `${push.url}/.well-known/jwks.json`,
            },
          },
        ),
      ),
    );
  }

  // Before the credential request, which cannot be recalled once it is sent:
  // a participant whose transfers stop after an hour is not a whole one, so a
  // failure here still undoes everything.
  if (signingKeyConfigured()) {
    let key: SigningKey | undefined;
    await run("siglet signing key (Vault transit)", async () => {
      key = await createSigningKey(contextId, did);
      undo.push({
        step: "siglet signing key (Vault transit)",
        run: () => deleteSigningKey(contextId),
      });
    });
    // Removed with the IdentityHub participant, so it needs no undo of its own.
    await run("siglet signing key in the DID document", () =>
      bodyNotNeeded(
        edcClient.identity(
          `/v1/participants/${contextId}/keypairs`,
          "PUT",
          signingKeyDescriptor(key as SigningKey),
        ),
      ),
    );
    await run("siglet signing-key mapping", async () => {
      await putKeyMapping(contextId, key as SigningKey);
      undo.push({
        step: "siglet signing-key mapping",
        run: () => deleteKeyMapping(contextId),
      });
    });
  } else {
    steps.push({
      step: "siglet signing key",
      ok: false,
      detail: SIGNING_KEY_NOT_CONFIGURED,
    });
  }

  // Keyed by the context id, not the DID as the seeds do: a did:web carries
  // '%3A', and the IssuerService's Jetty refuses any path holding '%25' (400
  // "Ambiguous URI path encoding"), so a holder keyed by its DID can never be
  // deleted again. The issuer finds the holder by its DID either way.
  await run("issuer holder", async () => {
    // Created answers 2xx with an empty body (measured 2026-11-05).
    await bodyNotNeeded(
      edcClient.issuer(`/v1/participants/${ISSUER_CTX}/holders`, "POST", {
        holderId: contextId,
        did,
        name: r.displayName,
      }),
    );
    undo.push({
      step: "issuer holder",
      run: () =>
        edcClient.issuer(
          `/v1/participants/${ISSUER_CTX}/holders/${contextId}`,
          "DELETE",
        ),
    });
  });

  await run("MembershipCredential request", async () => {
    const definition = await membershipDefinition();
    // A 2xx whose body is the bare holderPid, not JSON, is a success.
    await bodyNotNeeded(
      edcClient.identity(
        `/v1/participants/${contextId}/credentials/request`,
        "POST",
        {
          issuerDid: ISSUER_DID,
          credentials: [
            {
              id: definition.id,
              type: "MembershipCredential",
              format: definition.format,
            },
          ],
        },
      ),
    );
  });

  return { contextId, did, steps };
}

/** Whether a participant holds a MembershipCredential the issuer delivered. */
export async function holdsMembership(contextId: string): Promise<boolean> {
  try {
    const creds = await edcClient.identity<
      { verifiableCredential?: { credential?: { type?: string[] } } }[]
    >(`/v1/participants/${contextId}/credentials?type=MembershipCredential`);
    return Array.isArray(creds) && creds.length > 0;
  } catch {
    return false;
  }
}
