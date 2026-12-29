---
type: runbook
title: HealthData@EU starter kit, run locally next to the hub
description: How to run DG SANTE's starter kit on one machine, send the hub's HealthDCAT-AP datasets from a national contact point over eDelivery AS4 to the central catalogue, read the central validator's answer, and what the first run found.
resource: discussion #1480 (step 6), issues #713 and #714, ADR-117, scripts/healthdata-eu/
tags: [runbook, healthdata-eu, healthdcat-ap, edelivery, domibus, catalogue]
status: draft
---

# Runbook: the HealthData@EU starter kit, run locally (#1480 step 6)

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-22 · [All documents](../../README.md) · Previous: [Federated discovery](federated-discovery.md) · Next: [Connect to EHDS](klarbefund-connect.md)

<details open>
<summary>Contents</summary>

- [What runs, and what stays off](#what-runs-and-what-stays-off)
- [1. Clone, next to each other](#1-clone-next-to-each-other)
- [2. Build the images, pull Domibus](#2-build-the-images-pull-domibus)
- [3. Domibus: start both, then configure them](#3-domibus-start-both-then-configure-them)
- [4. The central subset](#4-the-central-subset)
- [5. The catalogue and its mapping](#5-the-catalogue-and-its-mapping)
- [6. The dispatchers](#6-the-dispatchers)
- [7. Send datasets](#7-send-datasets)
- [8. Read the result](#8-read-the-result)
- [What the first run found (2026-12-22)](#what-the-first-run-found-2026-12-22)
- [Ports](#ports)
- [Stop and clean up](#stop-and-clean-up)

</details>

<!-- docs-index:end -->

DG SANTE's [starter kit](https://code.europa.eu/healthdataeu/healthdataeu-eu-dataset-catalogue/hdeu-starter-kit)
(EUPL-1.2) runs the central platform of HealthData@EU and one national
contact point on one machine. This runbook starts only the catalogue path and
sends the hub's datasets through it:

```
hub neo4j-proxy (/catalog/datasets/<id>, JSON-LD)
  → Connected Entity Dispatcher (national contact point, party greece_ap)   :6100
  → Domibus AS4, connected entity                                           :28080
  → Domibus AS4, central                                                    :18080
  → Central Dispatcher                                                      :5102
  → central catalogue store hdeu-hub-repo                                   :9080
      → the Commission's Release 9 validator on the acceptance environment
```

Use it to check that a change to the hub's HealthDCAT-AP output is accepted by
the central platform, and as the starting point for the AS4 spike of #713.
It was first run on 2026-12-22; the results are in
[discussion #1480, step 6](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1480).

## What runs, and what stays off

| Runs                                                               | From                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------ |
| Domibus central and connected entity (Tomcat + MySQL each)         | `code.europa.eu:4567/edelivery/docker/domibus-*:5.1.8` |
| `hdeu-hub-repo`, `hdeu-hub-search`, `hdeu-hub-store`               | built from their repositories                          |
| OpenSearch, Virtuoso and its shadow, MongoDB primary and secondary | the kit's `local-scenario.yml`                         |
| Central Dispatcher (`health-data-dispatcher`)                      | built from `hdeu-dispatcher`                           |
| Connected Entity Dispatcher (`national-dispatcher-1`)              | built from `healthdataeu-national-infrastructure`      |

Off: the portal UI, search UI, Keycloak, Drupal, mail, statistics and the
quality services `hdeu-mqa-*`. The `hdeu-mqa` repository has no licence
([ADR-118](../../ADRs/ADR-118-the-eu-quality-score-comes-from-dg-santes-own-evaluator.md)),
so it is not built here. The subset needs about 6 to 8 GB of Docker memory.

## 1. Clone, next to each other

The kit's compose files build each image from a sibling folder.

```bash
mkdir -p ~/src/hdeu && cd ~/src/hdeu
B=https://code.europa.eu/healthdataeu
git clone --depth 1 "$B/healthdataeu-eu-dataset-catalogue/hdeu-starter-kit.git" starter-kit
for r in hdeu-hub-repo hdeu-hub-search hdeu-hub-store hdeu-dispatcher; do
  git clone --depth 1 "$B/healthdataeu-eu-dataset-catalogue/$r.git" "$r"
done
git clone --depth 1 "$B/healthdataeu-national-infrastructure.git" healthdataeu-national-infrastructure
```

## 2. Build the images, pull Domibus

```bash
cd ~/src/hdeu
for x in hdeu-hub-repo:hdeu-hub-repo:Dockerfile \
         hdeu-hub-search:hdeu-hub-search:Dockerfile \
         hdeu-hub-store:hdeu-hub-store:Dockerfile \
         hdeu-dispatcher:hdeu-dispatcher:Dockerfile \
         hdeu-national-dispatcher:healthdataeu-national-infrastructure:DockerfileConnectedEntity; do
  IFS=: read -r tag dir df <<< "$x"
  docker build -q -t "${tag}:latest" -f "$dir/$df" "$dir"
done
for i in domibus-mysql8 domibus-tomcat9; do docker pull "code.europa.eu:4567/edelivery/docker/$i:5.1.8"; done
```

Each build takes one to two minutes. In zsh, write `"${tag}:latest"` with
braces: `"$tag:latest"` applies zsh's `:l` modifier and tags the image
`hdeu-hub-repoatest`.

## 3. Domibus: start both, then configure them

```bash
cd ~/src/hdeu/starter-kit/domibus
docker compose -f docker-compose-europe.yaml up -d
docker compose -f docker-compose-connected-entity.yaml up -d
```

Wait until `http://localhost:18080/domibus/` and `http://localhost:28080/domibus/`
answer (a few minutes on first start). Then upload each PMode and create each
plugin user. The kit's `domibus/README.md` does this by hand in the console;
`configure-domibus.sh` does it through Domibus's REST API. The two passwords
are the kit's published local defaults, in that README:

```bash
export KIT=~/src/hdeu/starter-kit
export DOMIBUS_ADMIN_PASSWORD=...    # console login, kit domibus/README.md
export DOMIBUS_PLUGIN_PASSWORD=...   # plugin users, kit domibus/README.md
scripts/healthdata-eu/configure-domibus.sh 18080 pmode-current-europe.xml eur_user
scripts/healthdata-eu/configure-domibus.sh 28080 pmode-current-connected-entity.xml gre_user
```

Expect `login: 200`, a 200 for the PMode and 200 or 204 for the plugin user.

## 4. The central subset

```bash
cd ~/src/hdeu/starter-kit
docker compose -p hdeu-central -f local-scenario.yml \
  -f <hub>/scripts/healthdata-eu/central.override.yml \
  up -d --no-build hdeu-hub-repo hdeu-hub-search hdeu-hub-store opensearch \
  virtuoso shadow-virtuoso mongo-keyfile mongodb mongodb-secondary mongo-init
```

`<hub>` is this repository's checkout. The override lowers the Java heaps and
gives every network an explicit subnet in `10.231.0.0/16`: with the hub's own
stacks running, `up` otherwise fails with "all predefined address pools have
been fully subnetted". `mongo-keyfile` and `mongo-init` exit 0; the rest stay
up. `hdeu-hub-repo` takes a minute or two before it answers on `:9080`.

## 5. The catalogue and its mapping

The kit's Postman collections hold both requests and the local API keys:

- **Catalogue:** `HealthData Hdeu-Hub-Repo Starter Kit.postman_collection.json`,
  request "Create/Update Catalogue". `PUT http://localhost:9080/catalogues/e844e83e-a88f-47dd-a362-bf102d001096`,
  `Content-Type: text/turtle`, header `x-api-key`. Expect 201.
- **Mapping:** `HealthData Central-Dispatcher Starter Kit.postman_collection.json`,
  request "Create Catalog Mapping (GR)". `POST http://localhost:5102/catalogs`
  with `{"recipient":"greece_ap","catalogIds":["e844e83e-a88f-47dd-a362-bf102d001096"],"isProduction":true}`,
  header `X-API-KEY`. Expect 201. Run it after step 6, once the Central
  Dispatcher is up.

## 6. The dispatchers

```bash
cd ~/src/hdeu/starter-kit/crossborder_gateway
docker compose -p hdeu-gateway -f docker-compose.yml \
  -f <hub>/scripts/healthdata-eu/gateway.override.yml up -d --no-build
```

Both log "Domibus not reachable" if Domibus is still starting; they retry. They
are ready when `GET :6100/national-dispatcher/applications` (header
`X-API-Key`) and `GET :5102/catalogs` (header `X-API-KEY`) answer 200.

## 7. Send datasets

**Read first:** the central store sends every dataset it receives to the
Commission's HealthDCAT-AP validator on the acceptance environment
(`ITB_VALIDATOR_ENDPOINT` in `local-scenario.yml`), even with
`disableValidation=true` on the national side. Send fictional data only.

Start with the kit's own sample (Postman, Connected Entity Dispatcher
collection, "Create Dataset", `text/turtle`), so a failure later is about our
data and not the setup. Then the hub's, from a proxy that runs `main`:

```bash
export NATIONAL_API_KEY=...   # Connected Entity Dispatcher X-API-Key, kit crossborder_gateway/docker-compose.yml
scripts/healthdata-eu/push-hub-datasets.sh \
  dataset:omop-cdm-v54-analytics dataset:prostate-cancer-registry \
  dataset:synthea-fhir-r4-mvd urn:uuid:riverside:dataset:diab-001
```

It prints the dispatcher's database id per dataset. The dispatchers run on a
60-second schedule, so give it two or three minutes.

## 8. Read the result

```bash
N=http://localhost:6100/national-dispatcher; H="X-API-Key: $NATIONAL_API_KEY"
curl -s -H "$H" "$N/trackOutgoingMessage/byDbId/<database id>"   # dispatcherStatus, domibusMessageId
curl -s -H "$H" "$N/incomingVerifications"                       # the central platform's reports
curl -s http://localhost:9080/catalogues/e844e83e-a88f-47dd-a362-bf102d001096/datasets
```

A dataset goes `DISPATCHED` on the national side, then the central side reports
`DELIVERED` and `SUCCESS` with the new central id in `objectId`. On `FAILED`,
`BusinessError.errorDetails.reports.error[]` holds the validator's findings
(code `ERR_HD_0101`, "SHACL Validation", profile `non-public`), and
`hdeu-hub-repo`'s log says `DATASET_ITB_VALIDATION_ERROR_0101`. Our own check
gives the same errors without sending anything:

```bash
curl -s -H "Accept: application/ld+json" "http://localhost:9090/catalog/datasets/<id>" > /tmp/ds.jsonld
python3 scripts/healthdcat-ap/validate.py /tmp/ds.jsonld --recommended
```

## What the first run found (2026-12-22)

- **The path works.** The kit's sample and the hub's four datasets went from
  the national dispatcher over AS4 to the central catalogue store.
- **A stale hub build fails, `main` passes.** A neo4j-proxy container built
  before ADR-117 still wrote the Release 8 namespace
  (`http://healthdataportal.eu/ns/health#`). Each dataset came back `FAILED`
  with four errors: `hdab`, `hasStructuredData` and `healthCategory` "missing"
  (they are there, under the old namespace) and the custodian without
  `trustedHealthDataHolder`. The same datasets from `main` came back `SUCCESS`
  with 0 errors. `validate.py` reproduced the four errors exactly. Rebuild the
  proxy before a run.
- **Validation is central and always on.** `disableValidation=true` only skips
  the national dispatcher's own check; a national contact point cannot keep a
  dataset away from the Commission's validator.
- **Recommended properties still missing** (warnings, not errors):
  `adms:sample`, `dpv:hasPersonalData`, `dqv:hasQualityAnnotation`,
  `dct:isReferencedBy`, `dct:relation` and `dct:source` on all four;
  `healthdcatap:analytics` on two.
- **The static fixture lacked the flag.** `ui/public/mock/catalog_jsonld.json`
  had no `trustedHealthDataHolder` on the custodian; fixed in #1504.

## Ports

| Service                            | Port          |
| ---------------------------------- | ------------- |
| Domibus central / connected entity | 18080 / 28080 |
| `hdeu-hub-repo`                    | 9080          |
| Central Dispatcher                 | 5102          |
| Connected Entity Dispatcher        | 6100          |
| MongoDB primary / secondary        | 27017 / 27018 |
| OpenSearch                         | 9200          |
| Virtuoso / shadow                  | 8890 / 9890   |

## Stop and clean up

```bash
cd ~/src/hdeu/starter-kit/crossborder_gateway && docker compose -p hdeu-gateway down -v
cd ~/src/hdeu/starter-kit && docker compose -p hdeu-central -f local-scenario.yml down -v
cd ~/src/hdeu/starter-kit/domibus && docker compose -f docker-compose-connected-entity.yaml down -v \
  && docker compose -f docker-compose-europe.yaml down -v
```

`down -v` removes the Domibus MySQL volumes too, so the PModes and plugin users
of step 3 go with them. The images stay; remove them with `docker image rm` if
the space is needed.
