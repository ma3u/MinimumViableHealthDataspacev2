# ADR-141: A registered asset is offered, and served from the proxy's own searches

Date: 2026-12-30

**Status:** Proposed (2026-12-30)
**Relates to:** [ADR-130](ADR-130-a-dataspace-offer-is-held-to-the-permit-for-its-own-dataset.md) (the permit for the asset's own dataset), [ADR-137](ADR-137-the-hub-chooses-what-its-service-tokens-reach.md) (the hub chooses what its service tokens reach), [ADR-121](ADR-121-the-permit-chooses-what-an-spe-workspace-receives.md) (a dataset's patients), [ADR-128](ADR-128-the-openehr-offer-checks-its-permit-at-every-read.md) (the holder pseudonymises), [ADR-077](ADR-077-a-minimal-set-of-standard-data-sharing-policies.md) (the standard policies), [ADR-095](ADR-095-a-push-data-plane-on-the-dataplane-sdk-beside-siglet.md) decision 8 (the push token)

## Context

A data holder registers an asset on the Share Data page (`POST /api/assets`). The connector stores
it with an `HttpData` address, and that is all:

- No contract definition selects it, so no DSP catalogue lists it. Another participant sees it on
  `/data/discover`, which lists the connector's assets, and finds no offer for it on `/negotiate`.
  The page said the asset "becomes visible in the federated catalog once published"; nothing
  published it.
- On EDC 1.0 nobody fetches the data address. siglet gives every consumer the same endpoint, the
  neo4j-proxy's `/dataspace/data` ([`siglet-edc1.toml`](../../jad/siglet-edc1.toml)), with a token
  that names the asset (`datasetId`), the consumer and the provider. The proxy serves the asset ids
  of its table `DATASET_ROUTES`
  ([`dataspace-token.ts`](../../services/neo4j-proxy/src/dataspace-token.ts)), the seeded ones, and
  answers 404 for any other.
- Asset ids are unique per participant context, not in the dataspace: two holders can register the
  same id, and every seeded clinic offers the same ones.

Since ADR-130 a holder links a registered asset to a dataset it publishes: a `Distribution` that
lists the asset in `assetIds` and names the holder in `linkedBy`, which the permit gate reads. The
proxy must not fetch an address a caller registered, or it becomes an open fetcher into the
container network.

## Decision

1. **A registered asset is offered once it can be delivered:** it is linked to a dataset its holder
   publishes (ADR-130) and its data source is one of the proxy's shared searches (decision 3).
   Registering it with a dataset, or linking one later (`PUT /api/assets/[id]/dataset`), then
   creates the contract definition `offer-<assetId>` in the holder's context, which selects that
   asset alone. An asset without a dataset, or with another source, is registered as before and
   not offered, and the answer says why (`notOffered`: `no-dataset` or `source-not-served`). Both
   routes admit `ASSET_ROLES` (ADR-137 decision 1).
2. **The terms.** Who may see the offer stays open: the access policy is `mvhd-open-access`, a `use`
   permission without constraints, as the seeded clinic offers have. What a contract binds is a
   standard policy for record-level data under a data permit (ADR-077), chosen on the form:
   `mvhd-ehds-permit-spe`, the default, or `mvhd-ehds-ai-training`. The hub creates the definitions
   in the holder's context when they are missing and leaves existing ones as they are. The other
   standard policies do not fit what is served: anonymised answers to a data request, device data
   under the Data Act, a bonus program's yes or no.
3. **The hub chooses the source.** The form offers the proxy's shared searches, FHIR R4 patients
   (`/fhir/Patient`) and FHIR R4 observations with their patients (`/fhir/Observation`), both read
   with GET as the hub's pull reads. The page sends the path, and the hub resolves it against the
   proxy's address (ADR-137 decision 1), checking the origin after resolving. The link records the
   path as `servedFrom` when the address is on the proxy's origin, names a shared search and
   carries no query.
4. **All or nothing.** Registering creates the asset, then the link, then the offer; when the link
   or the offer fails, the hub removes what this request made and answers 502. Linking later takes
   back a new link whose offer fails. An asset id that the seed links is not the holder's to link.
5. **A link counts for the holder that made it.** For every token, the proxy first reads the link of
   the token's asset that the token's provider made: `linkedBy` matched to the provider's DID as
   `publishedBy()` matches a connector to the catalogue. When there is one, it decides: its
   `servedFrom` must be one of the proxy's `SHARED_ROUTES`, or the answer is the 404 of an unknown
   id. Without one, `DATASET_ROUTES` decides as before. So a registered asset is served as the link
   its holder made says, and the seeded offers as they were. A graph that cannot be read answers 503.
6. **The dataset's patients, pseudonymised.** A shared search serves the patients `FROM_DATASET` the
   linked dataset, ADR-121's rule, and the observation search their observations. The dataset is a
   parameter of the query that only the server sets (`res.locals`). The answer is pseudonymised by
   the holder (ADR-128) and goes through the limits, the opt-out filter ([ADR-062](ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md)) and the hand-on of
   the seeded routes. A path after `/dataspace/data` is refused with 400: a registered asset is read
   as a search, never by id.

## Consequences

- An asset registered with a dataset on the Share Data page appears in the other participants'
  catalogues and can be negotiated; a pull returns its dataset's patients. The permit gate holds
  the transfer to a permit for that dataset (ADR-130), and the hub checks it again at every read
  (ADR-137 decision 3).
- The page offers a choice of the proxy's searches instead of a free-text URL. `POST /api/assets`
  still takes an absolute URL on an origin `ASSET_BACKEND_ORIGINS` lists; that asset is registered
  and not offered.
- Every pull, seeded or registered, reads the graph once more, so a pull of the synthetic ECG
  stops while Neo4j cannot be read.
- The proxy checks no permit itself for a registered offer, as `dataset-records.ts` does for the
  openEHR offer; the hub's checks are the gate.
- An asset registered before this change keeps no offer: it is linked already, and a link is not
  made twice. Registering it again under a new id offers it.
- A seeded route still serves every provider that offers its id. The seed decides those offers.

## Alternatives considered

- **Let the proxy fetch the registered `baseUrl`.** Lost: that is the open fetcher. ADR-137's list
  limits what the connector stores, not what a fetch reaches through redirects and names inside
  the network.
- **Serve a registered asset from the seeded table by its id.** Lost: the table does not know the
  holder, so it would serve one holder's route under another holder's offer.
- **Offer every registered asset, linked or not.** Lost: a consumer could negotiate an offer that
  no permit covers and no route serves.
- **A separate Publish step.** Lost: an asset registered and linked but not offered is the dead end
  this removes. A holder that does not want to offer data does not register it.
- **Any policy definition of the holder's in the form.** Lost: an arbitrary policy need not express
  the permit the hub enforces; the two standard policies do, and the seeds negotiate the first.
