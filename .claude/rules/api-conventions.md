---
paths:
  - "ui/src/app/api/**"
  - "ui/src/lib/**"
  - "ui/src/middleware.ts"
  - "ui/public/mock/**"
  - "ui/__tests__/unit/api/**"
  - "services/**"
  - "packages/**"
  - "bruno/**"
  - "neo4j/**"
  - "jad/**"
  - "scripts/seed-*"
  - "scripts/azure/05-*"
---

# API Conventions

## Protocols

| Protocol      | Version              | Usage                                                                                                                                                                    |
| ------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| DSP           | 2025-1               | Data Sovereignty Protocol — contract negotiation, transfer                                                                                                               |
| DCP           | v1.0                 | Decentralised Claims Protocol, VC attestation (`dcp-2025-1` is only the CFM profile tag)                                                                                 |
| FHIR          | R4                   | Clinical data exchange (Patient, Condition, Observation, Medication)                                                                                                     |
| OMOP CDM      | v5.4                 | Observational analytics (Person, ConditionOccurrence, DrugExposure)                                                                                                      |
| HealthDCAT-AP | Release 9            | Dataset catalogue metadata (Catalogue, Dataset, Distribution); ADR-117                                                                                                   |
| EHDS          | Art. 3–10, 23, 51–81 | Reg. (EU) 2025/327: primary use (rights Art. 3–10, MyHealth@EU Art. 23) + secondary use (Chapter IV, Art. 51–81). Adopted numbers only: `docs/ehds-article-numbering.md` |
| GDPR          | Art. 15–22           | Patient data access, rectification, erasure rights                                                                                                                       |
| ODRL          | 2.2                  | Policy expressions on DataProduct nodes                                                                                                                                  |
| DID:web       | W3C                  | Decentralised identifiers for participants                                                                                                                               |
| OIDC          | 1.0                  | Keycloak authentication (realm: `edcv`)                                                                                                                                  |

## Next.js API Routes (`ui/src/app/api/`)

### Route file pattern

Every route exports named async handler functions:

```typescript
export async function GET(request: NextRequest): Promise<NextResponse> { ... }
export async function POST(request: NextRequest): Promise<NextResponse> { ... }
```

### Response conventions

- Success: `NextResponse.json(data, { status: 200 })` or just `NextResponse.json(data)`.
- Not found: `NextResponse.json({ error: "Not found" }, { status: 404 })`.
- Unauthorized: handled by middleware redirect to `/auth/unauthorized` before route is reached.
- All errors return `{ error: string }` shape.
- A backend that fails is named, never quoted (ADR-137): the answer says which side failed and its
  status, with `connectorErrorSummary()` from `@/lib/edc/caller-error` for the connector,
  `graphUnavailable()` or `graphErrorSummary()` for the graph and `serviceErrorSummary()` from
  `@/lib/backend-error` for any other service. The backend's message goes to `console.error`;
  `ui/__tests__/unit/api/backend-text-stays-in-the-log.test.ts` fails a route that answers with it.

### Authentication inside routes

Route handlers call `requireAuth()` from `@/lib/auth-guard`, not `getServerSession()` directly.
`requireAuth()` wraps `getServerSession(authOptions)`, extracts the roles, checks them against the
roles you pass, and returns either `{ session }` or a ready-made `NextResponse` error. Narrow the
union with the `isAuthError()` type guard:

```typescript
import { requireAuth, isAuthError } from "@/lib/auth-guard";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireAuth(["EDC_ADMIN"]);
  if (isAuthError(auth)) return auth;
  const { roles, accessToken } = auth.session;
  ...
}
```

- No argument means "any authenticated user"; a role array means 401 when unauthenticated and 403
  when the session holds none of the listed roles.
- In static-export mode `requireAuth()` returns a synthetic `EDC_ADMIN` demo session rather than an
  error, so guarded routes still render in the GitHub Pages build.
- Reach for `getServerSession(authOptions)` directly only when you need something off the session
  that `AuthSession` does not carry.

### Static export fallback

- Routes are DISABLED in the static build (folder renamed by CI workflow).
- Each feature page must handle the `NEXT_PUBLIC_STATIC_EXPORT === "true"` case by calling `fetchApi()` from `ui/src/lib/api.ts`, which returns data from `ui/public/mock/*.json`.
- Mock files must match the live API response shape exactly.

## Neo4j Proxy (`services/neo4j-proxy/`, port 9090)

### Endpoints

```
GET  /fhir/Patient                    — list all patients
GET  /fhir/Patient/:id/$everything    — full FHIR bundle for one patient
POST /omop/cohort                     — OMOP cohort statistics (body: groupBy, concept, limit)
GET  /catalog/datasets                — HealthDCAT-AP datasets from Neo4j
GET  /catalog/quality                 — EU metadata quality score per dataset (hdeu-mqa-evaluator, ADR-118)
```

### Query patterns

- Uses `neo4j-driver` with parameterised Cypher (never string-interpolate user input).
- BOLT connection: `bolt://neo4j:7687` inside Docker, `bolt://localhost:7687` locally.
- Credentials: env vars `NEO4J_USER` / `NEO4J_PASSWORD` (default: `neo4j`/`healthdataspace` for local dev only).

## Roles and Access Control

Roles are injected into the JWT by the Keycloak callback in `ui/src/lib/auth.ts` and stored in the NextAuth session. Middleware enforces them at the route level.

| Role                    | Nav Group     | Access / Graph Center                                                                                       |
| ----------------------- | ------------- | ----------------------------------------------------------------------------------------------------------- |
| `EDC_ADMIN`             | Manage        | All routes incl. `/admin/*` · Graph: "Manage Dataspace"                                                     |
| `DATA_HOLDER`           | Exchange      | `/catalog`, `/data/share`, `/negotiate` · Graph: "Our Data Offerings"                                       |
| `DATA_USER`             | My Researches | `/data/discover`, `/negotiate`, `/tasks`, `/data/transfer`, `/analytics`, `/query` · Graph: "My Researches" |
| `HDAB_AUTHORITY`        | Governance    | `/compliance`, `/admin/policies` · Graph: "Govern the Dataspace"                                            |
| `TRUST_CENTER_OPERATOR` | Governance    | Trust Center graph views · Graph: "Privacy Operations"                                                      |
| `PATIENT`               | My Health     | `/patient/profile`, `/patient/research`, `/patient/insights` · Graph: "My Health"                           |
| `EDC_USER_PARTICIPANT`  | Exchange      | Base authenticated user (implied by all above)                                                              |

Every route that reads a session enforces it through `requireAuth()`, with no
exceptions. `/api/patient` was the one that did not, answering anonymous
callers while the matrix said otherwise; #357 closed that, and `/patient`
joined `PROTECTED_PATHS` in the same change so a visitor is sent to sign in
rather than shown a page whose data call refuses.

On that route the session both admits and narrows: any authenticated
participant sees the demo cohort, a `PATIENT` sees only their own record
(EHDS Art. 3, GDPR Art. 15). `bruno/MVHDv2/09 Access control/05` asserts the
401 and its `{ error }` body.

### Who sees who a patient is (#475)

A session admits; it does not by itself show a patient's identity.
`ui/src/lib/patient-identity.ts` decides, by role, never by a query
parameter such as `persona`:

- `EDC_ADMIN` and `DATA_HOLDER` see names and birth dates (primary use).
- `PATIENT` sees their own record only: `refuseForeignRecord()` in
  `ui/src/lib/patient/own-record.ts` answers 403 for any other `patientId`,
  for reading and for consenting alike. And they see it as `ownRecordView()`
  returns it (since 2026-10-07): `patientPseudonym()` for the name, an `age`
  in place of the birth date, which stays empty. A wallet login carries a
  real person's PID, so a patient session shows no name and no birth date
  anywhere: `/api/patient`, `/api/patient/profile`, `/api/overview`, the
  graph (the own node included) and the session's display name. The wallet
  request asks for the name and, where the registration certificate names
  it (`EUDI_PID_BIRTHDATE=true`, the hub), the birth date, only to compute
  the keyed fingerprint of ADR-067, and the place of birth in the same way
  (`EUDI_PID_BIRTHPLACE=true`, ADR-132); none is stored, logged or shown. It
  never asks for an age (`pidQuery()` in `ui/src/lib/eudi-verifier.ts`).
- Everyone else (`DATA_USER`, `HDAB_AUTHORITY`, `TRUST_CENTER_OPERATOR`) sees
  `patientPseudonym()`, the birth year and no residence, in the graph, the
  node view and the cohort list. The NLQ proxy refuses any query that would
  read a Patient's name, birth date, address or record id unless the UI sends
  `X-Patient-Identity: shown` (`revealsPatientIdentity()` in
  `packages/query-rules/src/patient-identity.ts`). Across SPEs, on
  `/federated/query` and in each workspace's gateway it applies whatever the
  header says, and a node with no label counts as a possible patient (#1236):
  a count masks a small group, not the name it groups by.

An app account (`KB-…`, label `OwnUseOnly`) is a real person's record. Only that
person, on their own record's pages, and `EDC_ADMIN` see it: no clinic, no other
patient, no research role, and nobody in the graph overview (ADR-142). A route
that reads person-level nodes runs its query through `forRoles()`, one that reads
by element id asks `shownTo()` (`ui/src/lib/opt-out.ts`).
`bruno/MVHDv2/09 Access control/69` asserts it for the clinic's patient list.

A new route that returns Patient fields asks `seesPatientIdentity()` first.
`bruno/MVHDv2/09 Access control/28` to `/30` assert it against a real server.

### Who is left out of secondary use (#694, ADR-062)

A person may opt out of secondary use at any time (Regulation (EU) 2025/327,
Art. 71). While an opt-out is open, their Patient, OMOPPerson and person-level
nodes carry the `OptedOut` label, and every secondary-use query excludes it:

- A UI route that reads person-level data (Patient, the FHIR resources, the
  OMOP rows) for `DATA_USER`, `HDAB_AUTHORITY` or `TRUST_CENTER_OPERATOR`
  passes its Cypher through `forRoles(cypher, roles)` or `secondaryUseView()`
  from `@/lib/opt-out`. `EDC_ADMIN`, `DATA_HOLDER` and `PATIENT` read for care
  or for themselves and are not narrowed. The exception is `PATIENT` on
  `/api/analytics`: the cohort statistics are other people's records, so a
  patient reads them through `secondaryUseView()` (#951, J313).
- In the proxy, a route that serves secondary use runs through
  `secondaryUseSession()` or `runSecondaryUse()` from `src/opt-out.ts`, and a
  FHIR response drops any node `releasable()` refuses.
- The only way past the filter is an approved Art. 71(4) exception on the
  ODRL scope (`art71Exception`), built on the server.
- The two copies of the rewrite share `services/neo4j-proxy/__tests__/fixtures/opt-out-vectors.json`;
  a new pattern the rewrite must handle goes there, and both suites run it.

Study participation is a separate GDPR consent (`PatientConsent`, Art.
9(2)(a), withdrawable under Art. 7(3)); never label it as the EHDS opt-out.

### Every route needs a session (ADR-044)

Decided 2026-10-02 (#404): every API route needs a session. Middleware skips
`/api/*`, so the route itself is the only gate, and the gate is
`requireAuth()` in every handler. This replaced the earlier list of routes
that were public by decision: `/api/nlq/backend` (#377), the access body's
register, information page, results register and activity report (Art. 57(1)(j),
58, 61(4), 59; #206) and `/api/graph`. Those now answer any signed-in participant,
and their pages (`/graph`, `/permits`, `/information`, `/activity-report`)
are in `PROTECTED_PATHS`, so an anonymous visitor is sent to sign in. So are `/catalog`, `/analytics`, `/query`,
`/eehrxf` and `/tasks`, whose APIs needed a session before: a page that
reads the API redirects a signed-out visitor rather than showing empty panels.

The only routes that answer without a session are the ones that make
signing in possible, the probe that keeps the container alive, and the
Klarbefund app's account creation:

- `/api/auth/[...nextauth]`, `/api/auth/eudi/start`, `/api/auth/eudi/status`:
  the sign-in flows themselves.
- `/api/keycloak-config`: tells the sign-in banner where Keycloak is.
- `/api/health`: the liveness and readiness probe (`k8s/probes.yaml`).
- `/api/app-accounts/challenge` and `/api/app-accounts`: the Klarbefund app
  creates a sandbox account for itself, with an empty record and the phone
  connected. Creation answers only a request whose Apple App Attest
  attestation verifies (ADR-054); the challenge route hands out nothing but a
  signed five-minute challenge. `DELETE /api/patient/app/account` takes the
  app's token and deletes it again.
- `/api/auth/eudi/register`: creates a sandbox account from a verified PID
  during the wallet sign-in, only for a `sid` the status route refused with
  `canRegister`; the verified PID takes the place of App Attest as the guard,
  with the same rate limit (ADR-067).

The start page's TestFlight form (`/api/testflight-request`, ADR-048) is gone:
Klarbefund's beta is joined by Apple's public link (ADR-050).

One route takes a machine credential instead of, or as well as, a session:
`/api/mock-dsp/[participant]/catalog/request`, which the catalog crawler
POSTs to every five minutes (ADR-020). It calls `requireSessionOrToken()`
from `@/lib/service-auth`: a session, or `Authorization: Bearer
<DSP_CATALOG_TOKEN>`. The token lives once in Key Vault and reaches the UI
and the crawler as a `keyvaultref` (ADR-036,
`scripts/azure/wire-dsp-catalog-token.sh`); the crawler sends it only to
`DSP_CATALOG_TOKEN_HOSTS`. A wrong token is a 401, never a fallback to the
session.

`ui/__tests__/unit/api/every-route-needs-a-session.test.ts` enforces this per
handler, not per file (a file-level scan passed `GET /api/compliance/results`
because its `POST` was gated), and fails on a listed route that no longer
exists. `bruno/MVHDv2/09 Access control/19` to `/24` assert the 401 and its
`{ error }` body on the six routes gated by #404. A new anonymous route needs
a superseding ADR, not a line in this list.

**Route tests do not check the gate.** `ui/__tests__/setup.ts` mocks
`@/lib/auth-guard` open, so `requireAuth()` returns an `EDC_ADMIN` and
`isAuthError()` returns false for every test that does not say otherwise. That
is deliberate, so route tests exercise business logic, but it means a route
that forgets `requireAuth()` passes its unit tests. A test that means to pin a
gate must close the guard itself: either `vi.unmock("@/lib/auth-guard")` at the top of the
file, so the real `requireAuth()` runs against the mocked `getServerSession` (the admin and
patient route tests do this), or override it per test as the no-session block in
`ui/__tests__/unit/api/patient-route.test.ts` does. The API collection's
`09 Access control` folder is the check that runs against a real server.

### An id goes into a connector path only when it is plain

The hub calls the management API and IdentityHub with its own service token,
which reaches every participant context. A handler that puts a caller's
`participantId`, `[id]` or `policyId` into such a path calls
`refuseNonPlainIds({ participantId, id })` from `@/lib/edc/path-id` first:
400 `{ error }` unless each is one segment of `[A-Za-z0-9._:@~-]`, not `.` or
`..`. `fetch` reads `../`, `?` and `#` in a path as URL syntax, and
`encodeURIComponent` leaves `.` and `..` alone (`docs/gotchas.md`,
2026-12-22). An id read from the graph is checked the same way
(`POST /api/credentials/actions`). `ui/__tests__/unit/api/connector-path-ids.test.ts`
reads the routes with the TypeScript compiler and fails on a handler that
puts a value into such a path, itself or through a helper, without a check
before it; values the server chose are listed there by handler and variable,
with the reason. The check keeps each request on its route's endpoint.

### A session acts only as its own participant context (ADR-129)

The same service token reaches every context, so the hub decides which one a
session may act as: a context of its own organisation, or any for
`EDC_ADMIN`. A handler that takes a context from the caller, a `participantId`
in the query or body or the `[id]` of `api/participants/[id]`, gates with
`requireAuth(EXCHANGE_ROLES)` (every role but `PATIENT`), checks the id with
`refuseNonPlainIds()`, then calls `refuseForeignContext(auth.session,
participantId)` from `@/lib/edc/own-context` before the id is used: 403
`{ error, reason }`, without the id. The organisation comes from the login
(`userToParticipantId()`) and from the context's identity; a login that maps
to none, a forged `@ci.test` one included, acts as no context. Whose permit a
transfer needs is `organisationActingAs()`, never a DID from the body.
`GET /api/participants` marks the contexts a session may act as
(`mayActAs`); a page offers only those, through `actableContexts()`.
`GET /api/participants/me` returns only those. A handler that lists the
control plane's contexts admits only `EDC_ADMIN` or asks `actsAs()` for each.
`ui/__tests__/unit/api/every-context-is-the-callers.test.ts` reads every
handler and fails on one that uses such an id without the check, unless it is
listed there as operator-only with its reason, or that lists contexts without
asking; `bruno/MVHDv2/09 Access control/51` to `/55` assert the 403 against a
real server.

### What the hub's tokens reach is the hub's choice (ADR-137)

A caller names a context; everything else a backend acts on with the hub's
tokens is the hub's to decide:

- **Assets**: `requireAuth(ASSET_ROLES)` (`DATA_HOLDER`, `EDC_ADMIN`) from
  `@/lib/edc/asset-address`. The data address is `assetDataAddress(baseUrl)`,
  for an origin in `ASSET_BACKEND_ORIGINS` (default the neo4j-proxy); no
  `baseUrl` is the proxy at `NEO4J_PROXY_URL`, or `http://neo4j-proxy:9090`
  where that is a localhost address; a `dataAddress` in the body is a 400.
- **Offers** (ADR-141): registering, or linking later with
  `PUT /api/assets/[id]/dataset` (also `ASSET_ROLES`), offers an asset linked
  to a dataset its holder publishes whose address is one of the proxy's
  searches (`servedSource()`: `/fhir/Patient`, `/fhir/Observation`).
  `offerAsset()` from `@/lib/edc/asset-offer` creates `offer-<assetId>` with
  the access policy `mvhd-open-access` and a contract policy from
  `OFFER_TERMS`; what fails is taken back. The proxy serves such an asset only
  from that search, for the dataset's patients, pseudonymised, and only for
  the holder that linked it (`providerLink()` in
  `services/neo4j-proxy/src/registered-assets.ts`), never from the address.
- **DSP addresses**: a negotiation or transfer sends the connector
  `knownDspAddress()` from `@/lib/edc/dsp-address` (this hub's DSP base and a
  context it knows), never the caller's address; none is a 400, unless the
  offer or agreement is one the demonstrator recorded itself.
- **Data after the start**: a route that hands out a transfer's data calls
  `refuseWithoutPermit()` from `@/lib/transfer-permit` after the STARTED
  check, on every call (Art. 63(3)).
- **Participants**: `POST /api/participants` is `EDC_ADMIN` only; a
  `PATCH` of `api/participants/[id]` takes the ten contact details of the
  settings page and nothing else, an operator's body included.
- **Credentials**: the register reads with `EXCHANGE_ROLES`; revoking is
  `EDC_ADMIN`, sets `status = 'revoked'` after `recordAdminEvent()`, never
  deletes; a request takes a type from `SELF_REQUESTED` for the caller's own
  `participantContextId` (`refuseForeignContext()`).
- **Answers**: a caller gets `connectorErrorSummary(err)` from
  `@/lib/edc/caller-error`, never `err.message`; the message goes to
  `console.error`, the full reason to the audit trail. An id that goes into a
  proxy path refuses `.` and `..` as `refuseNonPlainIds()` does.

`ui/__tests__/unit/api/role-gates.test.ts` runs each gate with the real guard;
`bruno/MVHDv2/09 Access control/56` to `/65` assert the refusals against a
real server.

## Data Models

### FHIR R4 node (Neo4j)

```
(:Patient { resourceId, patientId, name, birthDate, gender, city, country })
  -[:HAS_CONDITION]-> (:Condition { resourceId, code, display, onset })
  -[:HAS_OBSERVATION]-> (:Observation { resourceId, code, display, value, unit, effectiveDate })
  -[:HAS_MEDICATION_REQUEST]-> (:MedicationRequest { resourceId, medicationCode, display })
```

### OMOP CDM node (Neo4j)

```
(:OMOPPerson { personId, genderConceptId, yearOfBirth })
  -[:HAS_CONDITION_OCCURRENCE]-> (:OMOPConditionOccurrence { conditionConceptId, startDate })
  -[:HAS_MEASUREMENT]-> (:OMOPMeasurement { measurementConceptId, valueAsNumber, unit })
  -[:HAS_DRUG_EXPOSURE]-> (:OMOPDrugExposure { drugConceptId, startDate })
```

### DSP contract chain (Neo4j)

```
(:Participant)-[:OFFERS]->(:DataProduct)-[:GOVERNED_BY]->(:OdrlPolicy)
(:DataProduct)-[:SUBJECT_TO]->(:HDABApproval)
(:Contract { contractId, status, signedAt })-[:COVERS]->(:DataProduct)
(:TransferEvent { transferId, timestamp, senderDid, receiverDid })-[:UNDER]->(:Contract)
```

### HealthDCAT-AP (Neo4j)

```
(:Catalogue)-[:CONTAINS]->(:HealthDataset {
  datasetId, title, description, license, conformsTo[], publisher
})-[:HAS_DISTRIBUTION]->(:Distribution { format, accessUrl })
```

## Mock JSON Fixtures (`ui/public/mock/`)

Each mock file maps 1:1 to an API endpoint:

| File                            | API endpoint                        |
| ------------------------------- | ----------------------------------- |
| `catalog.json`                  | `/api/catalog`                      |
| `catalog_quality.json`          | `/api/catalog/quality`              |
| `graph.json`                    | `/api/graph`                        |
| `patient.json`                  | `/api/patient`                      |
| `patient_profile_list.json`     | `/api/patient/profile`              |
| `patient_profile_patient1.json` | `/api/patient/profile?patientId=P1` |
| `patient_profile_patient2.json` | `/api/patient/profile?patientId=P2` |
| `patient_insights.json`         | `/api/patient/insights`             |
| `patient_research.json`         | `/api/patient/research`             |
| `patient_programmes.json`       | `/api/patient/programmes`           |
| `compliance.json`               | `/api/compliance`                   |
| `analytics.json`                | `/api/analytics`                    |
| `credentials.json`              | `/api/credentials`                  |
| `credential_definitions.json`   | `/api/credentials/definitions`      |
| `trust_center.json`             | `/api/trust-center`                 |

When adding a new API route, always add a corresponding mock fixture. `__tests__/unit/lib/static-mock-coverage.test.ts`
fails when a page GETs an `/api/...` path that resolves to no file under `public/mock/`.

## DID Conventions

Two `did:web` forms coexist, and they belong to different layers. Confusing them
cost a day (#345): a seed copied the first form into the EDC layer, where no
host serves a `did.json` for it, so the IssuerService could never resolve a
holder and CI never issued a credential.

**Graph and UI layer** (Neo4j seeds, mocks, UI tests, docs). Stable identifiers
for the fictional organisations. Nothing resolves them and nothing needs to:

```
did:web:alpha-klinik.de:participant   — AlphaKlinik Berlin (DATA_HOLDER)
did:web:pharmaco.de:research          — PharmaCo Research AG (DATA_USER)
did:web:medreg.de:hdab                — MedReg DE (HDAB_AUTHORITY)
did:web:lmc.nl:clinic                 — Limburg Medical Centre (DATA_HOLDER)
did:web:irs.fr:hdab                   — Institut de Recherche Santé (HDAB)
did:web:alphakasse.de:insurer         — AlphaKasse DE (insurer, second data space, #934)
```

**EDC layer** (control plane participant contexts, IdentityHub, IssuerService
holders). The DID the connector actually resolves, hosted by the IdentityHub's
DID endpoint as other containers reach it. On the compose stack and in CI:

```
did:web:identityhub%3A7083:alpha-klinik     → http://identityhub:7083/alpha-klinik/did.json
did:web:identityhub%3A7083:pharmaco
did:web:identityhub%3A7083:medreg
did:web:identityhub%3A7083:lmc
did:web:identityhub%3A7083:irs
did:web:identityhub%3A7083:alphakasse       (AlphaKasse DE, second data space, #934)
did:web:issuerservice%3A10016:issuer        (the issuer's own DID)
did:web:simpl-ga-issuer%3A10016:simpl-ga    (Simpl test Governance Authority, #710)
did:web:wellbeing-ga-issuer%3A10016:wellbeing-ga  (its second data space's authority, #934)
```

CFM creates the EDC-layer contexts locally; `scripts/azure/05-cp-participants.sh`
(`DID_HOST`), `scripts/seed-identityhub-participants.sh` and
`scripts/seed-issuer-holders.sh` create them where CFM is absent, and all three
must carry the same id and DID for a participant or the suites cannot match
them. A context they create also needs the config CFM would write (STS client
id, token URL, secret alias), or every DSP call for it answers 500;
`scripts/seed-cp-participant-config.sh` writes it (#710). The compliance suites match on the slug inside the identity, so either
form satisfies them; only the EDC layer's protocol flows need the resolvable one.
