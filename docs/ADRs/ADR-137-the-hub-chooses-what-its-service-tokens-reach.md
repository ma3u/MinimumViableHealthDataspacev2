# ADR-137: The hub chooses what its service tokens reach

Date: 2026-12-29

**Status:** Proposed (2026-12-29)
**Relates to:** [ADR-129](ADR-129-a-session-acts-only-as-its-own-participant-context.md) (a session acts only as its own context), [ADR-130](ADR-130-a-dataspace-offer-is-held-to-the-permit-for-its-own-dataset.md) (the permit for the asset's own dataset), [ADR-045](ADR-045-observability-and-regulatory-audit-trail.md) (the audit trail), [ADR-078](ADR-078-edc-1-on-container-apps-without-cfm.md) (participants are control plane contexts)

## Context

The hub calls the management API, IdentityHub and the IssuerService with its own service tokens,
and the permit register with its own graph account. ADR-129 decided which participant context a
session may name. A request names more than its context, and each of these reaches a backend with
the hub's authority, not the caller's:

- An asset's **data address** is what the provider's data plane fetches once a transfer runs, with
  the deployment's network access. The connector stores whatever address it is given.
- A negotiation's or transfer's **counterparty address** is where the connector sends its DSP
  messages for the participant. The connector cannot tell an address the hub chose from one a page
  sent.
- **Registering a participant** provisions a control plane context, an IdentityHub participant and
  a membership credential. **Changing a participant** writes properties on its context, among them
  the role, the EHDS participant type and `registeredAt`, which decides whether the hub may remove
  the context again.
- A **credential** in the register is evidence of what a participant was attested to be. Deleting
  one leaves no trace; an issuer's credentials such as the data quality label follow an
  assessment, not a request.
- A **STARTED pull transfer** gives access for as long as the provider keeps it open, while the
  health data access body may revoke the permit it runs under (Regulation (EU) 2025/327, Art.
  63(3)) or let it run out. The permit was checked once, at the start.

Errors had a second problem: a route passed the backend's message to the caller, with management
API paths, internal host names and the connector's response body.

## Decision

1. **Assets.** A data holder or the operator registers an asset (`ASSET_ROLES`: `DATA_HOLDER`,
   `EDC_ADMIN`), in its own context (ADR-129). The hub builds the data address itself: an
   `HttpData` address whose `baseUrl` is `http` or `https`, carries no credentials and is on an
   origin the deployment lists in `ASSET_BACKEND_ORIGINS` (comma separated; by default the
   neo4j-proxy, as the compose stack and `NEO4J_PROXY_URL` name it). No `baseUrl` means the neo4j-proxy
   itself. A `dataAddress` in the request is refused. The Share Data page is offered to those
   two roles only.
2. **DSP addresses.** The connector gets only this hub's DSP base (`EDC_PROTOCOL_URL`) with a
   participant context the hub knows, rebuilt on the server as `<base>/<context>/<profile>`
   ([`dsp-address.ts`](../../ui/src/lib/edc/dsp-address.ts)). A negotiation names the context by
   `counterPartyId` or in the address's path. Any other address is refused with 400 before the
   connector is asked. An offer or agreement the demonstrator recorded itself keeps its demo record
   and never reaches the connector.
3. **Data after the start.** `GET /api/transfers/[id]/data` and `POST /api/transfers/[id]/import`
   check the permit again on every call, before any data leaves
   ([`transfer-permit.ts`](../../ui/src/lib/transfer-permit.ts)): the permit the start recorded
   must still be approved, unexpired and the permit of the organisation the session acts for;
   another permit that organisation holds does not stand in. A transfer the hub has no record of
   gets the check a start makes, for the dataset its asset releases (ADR-130) and, where the
   asset's links are for named providers, the provider its agreement names. The answer is 403, or
   503 while the register cannot be read; a refusal is on the DSP audit trail.
4. **Participants.** Registering one is the operator's, as the onboarding page it serves:
   `POST /api/participants` admits `EDC_ADMIN` only. `PATCH /api/participants/[id]` changes
   contact details only (`displayName`, `organization`, `contactPerson`, `email`, `phone`,
   `address`, `city`, `postalCode`, `country`, `website`), each text of at most 512 characters.
   The role, the EHDS participant type and `registeredAt` are set when the hub provisions the
   context; nobody changes them there, the operator neither.
5. **Credentials.** The register (`GET /api/credentials`) is the dataspace participants', read by
   every role but `PATIENT`. Revoking is the operator's: `DELETE /api/credentials/[id]` sets the
   status to `revoked` with `revokedAt` and `revokedBy`, and the credential stays. The revocation
   is recorded on the admin audit chain (`credential-revoke`) before it takes effect, and is not
   made when the chain cannot record it. A participant requests only the
   `MembershipCredential` and the `EHDSParticipantCredential`, for its own context; the other
   credential types are issued after an assessment.
6. **Answers.** A caller learns what failed in the hub's words: the connector answered a status,
   could not be reached, or did not answer in time
   ([`caller-error.ts`](../../ui/src/lib/edc/caller-error.ts)). The backend's message goes to the
   log, and the audit trail keeps the full reason. Routes only the operator calls keep their
   detail.
7. **Ids in proxy paths.** A dataset id of `.` or `..` is refused with 400 on
   `/api/catalog/quality` and `/api/catalog/jsonld`, as `refuseNonPlainIds()` does for connector
   paths. A kept read's key is the JSON of its parts, so two pairs of ids never share one.

## Consequences

- `ui/__tests__/unit/api/role-gates.test.ts` calls each gated handler with the real guard and
  fails when a gate falls back to any session. `every-context-is-the-callers.test.ts` reads
  `participantContextId` as a caller's context too, so the credential request is held to ADR-129.
  `dsp-address.test.ts`, `transfer-permit.test.ts` and the route tests pin the rest;
  `bruno/MVHDv2/09 Access control/56` to `/65` assert the refusals against a running hub.
- A holder whose data is served from another origin than the neo4j-proxy needs that origin in
  `ASSET_BACKEND_ORIGINS` before it can register the asset.
- The hub negotiates and transfers only with participant contexts it hosts. A federation of hubs
  would add a list of the DSP endpoints this hub trusts; until then, another hub's connector is
  not a counterparty.
- The credentials page shows Revoke to the operator only, and offers the two self-requested
  credential types. A revoked credential stays in the list, marked as revoked.
- `HDAB_AUTHORITY`, `TRUST_CENTER_OPERATOR` and `DATA_USER` no longer see Share Data: they hold no
  data to offer.
- A transfer whose permit is revoked stops giving data at the next read, while the connector may
  keep the flow open; terminating it at the provider stays the connector's.

## Alternatives considered

- **Check a caller's data address against a list of internal ranges.** Lost to names inside the
  network (`neo4j:7474`), redirects and DNS answers that change after the check; an allow list the
  deployment names fails closed.
- **Let every participant role register assets**, as the Exchange pages are given to every role.
  Lost: an asset is a data holder's offer, and a data user or an access body has none.
- **Keep deleting a revoked credential.** Lost: the credential is evidence of what was valid and
  when; a status keeps it.
- **Check the permit only when a transfer starts.** Lost: a revocation under Art. 63(3) must stop
  the access, not only the next start.
