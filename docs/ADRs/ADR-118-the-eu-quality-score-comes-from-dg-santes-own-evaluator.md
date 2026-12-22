# ADR-118: The metadata quality score is the one the EU Dataset Catalogue computes, from DG SANTE's own evaluator

Date: 2026-12-22

**Status:** Accepted (2026-12-22, by the maintainer: "Accept and merge")
**Relates to:** [ADR-117](ADR-117-healthdcat-ap-release-9-and-its-official-namespace.md) (HealthDCAT-AP Release 9), [ADR-097](ADR-097-matchbox-runs-on-azure-with-its-packages-baked-in.md) (an outside validator behind the proxy)
**Tracks:** Discussion [#1480](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1480) step 2

## Context

HealthData@EU Release 9 (2026-12-14) gives every dataset in the EU Dataset Catalogue a
**metadata quality score**. DG SANTE's HealthDCAT-AP Metadata Quality Assessment methodology 1.0
defines it:

- 62 FAIR indicators: F1 to F22, A1 to A16, I1 to I8 and R1 to R16.
- Weights per access-rights profile (PUBLIC, RESTRICTED, NON_PUBLIC), and Article 51 multipliers.
- Three ratings: excellent from 66.7, good from 33.4, sufficient below.

The code is open on code.europa.eu as
[`hdeu-mqa`](https://code.europa.eu/healthdataeu/healthdataeu-eu-dataset-catalogue/hdeu-mqa)
(Java 25, Vert.x). It has two parts:

- **`hdeu-mqa-core`** serves the central catalogue and keeps state in MongoDB.
- **`hdeu-mqa-evaluator`** is stateless. You post the RDF description of one dataset
  (`POST /evaluations`) and get back:
  - its score, rating and profile;
  - whether the properties the central validator requires are present;
  - the improvements worth most points.

The evaluator's README says a national node or a data holder may call it "to see the score the
central catalogue will show". All the scoring rules live in one file,
[`methodology-1.0.yaml`](https://code.europa.eu/healthdataeu/healthdataeu-eu-dataset-catalogue/hdeu-mqa/-/blob/main/hdeu-mqa-evaluator/src/main/resources/methodology/methodology-1.0.yaml).

Three facts constrain how the hub can use it:

1. **No image is published.** The project has no container registry entries. The README builds the
   image from the repository root.
2. **No licence file** (checked 2026-12-22 at commit `1787a712`). The other HealthData@EU repositories,
   such as the starter kit, are EUPL-1.2, but this one states nothing. Without a licence, copying its
   code or redistributing an image of it is not covered.
3. **URL tests** (indicator A5 and the column property URLs) reach out to every access and download
   URL. On the compose stack those URLs point into the Docker network. The evaluator refuses private
   addresses unless `HDEU_MQA_URL_TEST_ALLOW_PRIVATE` is set, and its own Helm chart says never to
   set it outside a local stack.

## Decision

1. **The hub shows DG SANTE's score, never its own.** The proxy posts each dataset's HealthDCAT-AP
   Release 9 JSON-LD, the same document CI validates, to the evaluator's `POST /evaluations` with
   `?dataset=<IRI>`. It passes the answer on, trimmed to:

   - score, display and rating;
   - profile, groups and `isFinal`;
   - preconditions;
   - improvements;
   - methodology version and hash.

   There is no fallback scoring in the hub. Without an evaluator the routes answer
   `available: false` with the reason, and the pages say that no evaluator runs.

2. **Two proxy routes, one UI route.**

   - `GET /catalog/quality` returns every dataset with its three most valuable improvements.
   - `GET /catalog/datasets/{id}/quality` returns one dataset with all of them.
   - `GET /api/catalog/quality[?id=]` passes them through behind `requireAuth()` ([ADR-044](ADR-044-every-api-route-needs-a-session.md)).

   The proxy caches answers in memory, keyed by a hash of the evaluator URL, the dataset IRI and the
   description. A cold JVM takes about ten seconds for four datasets; a cached call takes 0.3 s.

3. **Where the score shows.**
   - The catalogue card shows a badge with the score and rating.
   - The dataset panel shows the profile, missing preconditions, the improvements and a link to the
     methodology.
   - The editor shows the badge in its list, and every improvement while an entry is being edited.
4. **Built from source at a pinned commit, on the machine that runs it.**
   `docker-compose.mqa.yml` builds `hdeu-mqa-evaluator` straight from
   `code.europa.eu/...hdeu-mqa.git#1787a712...`, the "Release 9" commit of 2026-12-11. The hub
   repository holds none of its code. Its own test fixture is one real answer of the evaluator about
   a hub dataset, which is our data. No image of it goes to a registry.
5. **Not on Azure until the licence is clear.** Running it in Azure Container Apps would mean pushing
   an image of unlicensed code to our registry. The live hub therefore answers `available: false`
   until one of these happens:

   - `hdeu-mqa` gets a licence (EUPL-1.2 like its siblings) or DG SANTE publishes an image;
   - DG SANTE publishes a public evaluator endpoint the proxy may call.

   The Azure step is then one Container App and `MQA_EVALUATOR_URL` on `mvhd-neo4j-proxy`.

6. **No URL tests.** The hub never calls `?testUrls=true` or `/url-tests`. Its scores are therefore
   not final (`isFinal: false`). The URL indicators count in neither the points earned nor the points
   available, so the score is still the score of everything that could be checked. The pages say
   "Not final: the URLs have not been tested."
7. **The static export shows a real answer.** `ui/public/mock/catalog_quality.json` is the output of
   `GET /catalog/quality` on the compose stack with the evaluator, recorded on 2026-12-22. It is
   not written by hand. Datasets the compose stack does not hold have no score there.

## Consequences

- A data holder sees, before submitting, the score and the gaps the EU catalogue will show. The
  first run gave the seeded datasets 35.6 to 39.0 ("good"). Three gaps come up on almost every
  dataset:

  - `dct:relation` (F9);
  - `dpv:hasPersonalData` (F12);
  - `adms:sample` (A3).

  Typical ages (F14, F15) and the number of individuals (F17) are missing on some. These gaps are
  follow-ups for the proxy's JSON-LD, not for this ADR.

- The score depends on a Java service the hub does not maintain. A new methodology or a new
  upstream commit is a new pin in `docker-compose.mqa.yml`.
- The live demo has no score until decision 5 is resolved. The question goes to the HealthDCAT-AP
  team, with the maintainer's approval.

## Alternatives considered

- **Reimplement the methodology in TypeScript.** It is one YAML file, but the evaluator also
  decides profiles, roles, multipliers and machine-translation filtering. A second implementation
  would drift from the one the EU catalogue runs, and showing "the same score" would then be a
  claim the hub could not keep.
- **Copy the methodology YAML and the evaluator into the repository.** Not covered without a
  licence.
- **Run `hdeu-mqa-core` as well.** It needs MongoDB and hub-repo notifications, which serve the
  central catalogue's history and DQV publication. The hub needs neither.
