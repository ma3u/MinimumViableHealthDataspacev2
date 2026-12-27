# ADR-129: A session acts only as its own participant context

Date: 2026-12-25

**Status:** Proposed (2026-12-25)
**Relates to:** [ADR-044](ADR-044-every-api-route-needs-a-session.md) (every route needs a session), [ADR-078](ADR-078-edc-1-on-container-apps-without-cfm.md) (participants are control plane contexts)

## Context

On EDC 1.0 a participant is a control plane context (ADR-078). The hub calls the management API
with one service token, and that token reaches every context. The connector cannot tell for whom a
request is made; only the hub knows who is signed in.

The routes of the exchange (negotiations, transfers, agreements, assets) name the context they act
as with a `participantId` the page sends. ADR-044 settles that a caller has a session; it does not
say which contexts that session may name. The transfer's data permit gate (Regulation (EU)
2025/327, Art. 61(1)) needs the same answer: whose permit counts for a transfer is a question of
who the transfer is for.

The hub already knows which organisation a login belongs to: `userToParticipantId()` in
[`odrl-engine.ts`](../../ui/src/lib/odrl-engine.ts) maps the realm's users to their organisation's
DID for the access log and the ODRL scope. A context's identity names its organisation too:
`did:web:identityhub%3A7083:pharmaco` is PharmaCo's, on every deployment, whatever the host.

## Decision

1. A session acts as a participant context only when the context belongs to the session's own
   organisation. EDC_ADMIN operates the hub and acts as any context. An organisation may have more
   than one context; its people act as each of them.
2. A login that maps to no organisation acts as no context. Neither does a forged test login
   (`did:web:ci.test:<persona>`), which names no organisation by design.
3. The routes of the exchange admit every role but PATIENT. A patient is a citizen, not a
   participant of the data space, and has no Exchange pages.
4. One helper decides, [`own-context.ts`](../../ui/src/lib/edc/own-context.ts): a handler gates
   with `requireAuth(EXCHANGE_ROLES)`, checks the id with `refuseNonPlainIds()`, then calls
   `refuseForeignContext()` before the id reaches a connector path, a kept read or a demo record.
   The answer is 403 `{ error: "Forbidden", reason }`, without the id. A context reaches a handler
   as a `participantId` in the query or the body, or as the `[id]` of `api/participants/[id]`,
   which is the control plane context id (ADR-078): reading a context's credentials and changing
   its details are bound the same way.
5. A context's organisation is read from the identity the control plane holds for it, kept a
   minute. When the control plane does not name the id, the bundled participants
   (`public/mock/participants.json`, the list the pages show without a control plane) decide.
6. The consumer whose permit a transfer is checked against is the organisation the session acts
   for: its own for a participant, the context's for an operator. Nothing in the request names it,
   and neither does the agreement's counterparty. The agreement-reuse look-up uses the same.
7. `GET /api/participants` still lists every context, the counterparties a session negotiates
   with, and marks those the session may act as (`mayActAs`). The pages offer only those as "your
   participant". `GET /api/tasks` lists the tasks of those contexts only. `GET /api/assets` without
   a context lists every context's assets, and another organisation's come without their
   `dataAddress` and `privateProperties`. `GET /api/participants/me`, the list the onboarding and
   settings pages read, returns only the contexts the session may act as; a registration this
   process recorded without a context goes to the operator alone.

## Consequences

- `ui/__tests__/unit/api/every-context-is-the-callers.test.ts` reads every handler: one that takes
  a context from the caller must gate on a role list and call `refuseForeignContext()` before it
  uses the id, or be listed as operator-only with its reason, and one that lists the control
  plane's contexts admits only EDC_ADMIN or asks `actsAs()` for each. It calls each handler with
  the real guard, as a patient and as a data user naming another organisation's context.
  `bruno/MVHDv2/09 Access control/51` to `/55` assert the same against a running hub.
- The settings page shows HDAB_AUTHORITY its own organisation's contexts, no longer every one:
  only EDC_ADMIN acts as every context.
- A transfer an operator starts as a data holder is checked against the holder's permit, not the
  counterparty's. A demo that wants a permitted transfer acts as the data user.
- The forged sessions of the API collection and the E2E helpers that act as a participant need the
  realm's mail of a person of that organisation; the clinic user's now has it, as the researcher's
  had. A test login can still read and be refused, which is what the refusal tests need.
- A participant onboarded through the hub has no people until a login maps to its DID: until then
  only the operator acts as its context. Deriving the organisation from a token claim instead of
  the map is the change that would lift this.

## Alternatives considered

- **Bind one context per login in the map.** Lost to organisations with more than one context: the
  compose stack keeps stale contexts after a re-seed, and a holder may run two.
- **Let the page's choice stand and check it in the connector.** The connector sees the hub's
  service token only, so it cannot know the person.
- **Gate each route by the narrowest role of its page** (DATA_HOLDER for sharing, DATA_USER for
  transfers). Lost for now: the navigation gives the Exchange pages to every participant role, and
  the binding, not the role, is what keeps one organisation out of another's context. A narrower
  list per handler stays possible on top of this.
