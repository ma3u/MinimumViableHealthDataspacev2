---
source: docs/loadtest/README.md
sourceHash: a968d30fc0a58ca605aca0f9728382d4ea3446a6b81ffeb7ffa9115b7d898d2f
language: nl
summary: Elke belasting-, stress- en piektest tegen de live hub en de Compose-stack, met het Grafana-dashboard ervan, wat die vond, wat daardoor veranderde en de tests die nog moeten.
---

# Belasting-, stress- en piektests: resultaten en dashboards

Wat de live hub op <https://ehds.mabu.red> onder belasting doet, gemeten met de
[k6](https://github.com/grafana/k6/releases/tag/v2.3.0)-suite in [`load-tests/`](../../load-tests/) en vastgelegd in de Grafana van
het platform. Deze pagina is de index: elke run, wat hij heeft opgeleverd, wat
er daardoor is veranderd, en de runs die nog moeten worden uitgevoerd. De
gedetailleerde verslagen zijn gelinkt; de dashboardlink van een run staat in de
tabellen hier of in zijn verslag. Tijden zijn in UTC.

De dashboards vereisen een aanmelding op <https://grafana.ehds.mabu.red> en
tonen alleen gegevens zolang de stack draait (hij stopt buiten kantoortijden,
[ADR-053](../ADRs/ADR-053-everything-stops-off-hours.md)). Prometheus bewaart de
k6-reeksen 90 dagen, ook over de stop heen, dus zo lang werkt een link; de runs
van oktober en november waren onder de eerdere 15 dagen al verlopen. Elke link opent het dashboard **Belasting- en stresstest** op de
`testid` en het tijdsbereik van de run; de ruwe k6-samenvattingen staan op de
laptop die ze heeft uitgevoerd (`load-tests/results/<testid>*`) en in de issues.

| Scenario           | Wat het doet                                                  | Laatste live run  | Resultaat                                                                                                                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `smoke`            | 1 gebruiker, 30 s, elk endpoint één keer                      | 2026-12-21, 15:01 | geslaagd (EDC 1.0.0)                                                                                                                                                                                                                                                            |
| `load`             | 50 gebruikers, 15 min, de personamix                          | 2026-12-25, 14:49 | **haalt elke drempel**: 19.375 verzoeken, 0 mislukt, API-p95 280 ms, pagina's 105 ms, NLQ 177 ms, alle 223 onderhandelingen akkoord ([verslag](2026-12-edc-1-0-measurements.md#the-task-list-without-its-store))                                                                |
| `audited`          | 1 tot 20 parallelle NLQ-query's via de auditketen             | 2026-10-05        | geslaagd na [#534](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/534) en [#536](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/536) (rate limit per gebruiker)                                                                                       |
| `contracts`        | tot 10 gebruikers die via de EDC onderhandelen en overdragen  | 2026-12-23, 07:44 | geslaagd: 560 verzoeken, 0 mislukt, API-p95 475 ms, alle 87 onderhandelingen akkoord, p50 / p95 2,1 / 3,2 s ([verslag](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub))                                                                                                |
| `contracts-stress` | 5, 10, 20, 40 gebruikers die onderhandelen, elk 3 min         | 2026-12-23, 07:51 | 0 mislukt, API-p95 468 ms; alle 655 onderhandelingen akkoord, p50 / p95 5,4 / 16,9 s, tegenover 367 met het controlevlak op 0,5 vCPU en één worker ([verslag](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub))                                                         |
| `stress`           | 50, 100, 200, 400 gebruikers, afbreken bij mislukte verzoeken | 2026-12-29, 17:29 | **400 gebruikers, 0 van 95.599 mislukt**; 167 req/s bij 400 gebruikers en nog steeds stijgend; API-p95 724 ms, pagina's 40 ms, NLQ 435 ms; onderhandelingen staan in de wachtrij vanaf 200 gebruikers ([verslag](2026-12-edc-1-0-measurements.md#the-stress-run-again))         |
| `spike`            | een plotselinge sprong naar veel gebruikers en terug          | 2026-12-29, 15:46 | 0 van 12.511 mislukt; API-p95 1,35 s en pagina's 2,68 s, beide boven hun doel; sticky sessions uit, dus de belasting bereikt alle zes UI-replica's ([verslag](2026-12-edc-1-0-measurements.md#the-spike-with-sticky-sessions-off))                                              |
| `soak`             | een constante belasting gedurende twee uur                    | 2026-12-30, 09:23 | **haalt elke drempel**: 50 gebruikers, 177.815 verzoeken, 0,21 % mislukt in twee korte pieken van verbroken verbindingen; API-p95 234 ms, pagina's 43 ms, NLQ 166 ms, geen verloop; Postgres houdt zijn burst credits ([verslag](2026-12-edc-1-0-measurements.md#the-soak-run)) |
| `signin`           | 5 tot 50 aanmeldingen per minuut tegen Keycloak               | 2026-12-30, 22:41 | **haalt elke drempel**: alle 130 aanmeldingen lukten, mediaan 212 ms, p95 448 ms, de traagste 1,3 s ([hieronder](#2026-12-30-signin-130-echte-aanmeldingen-en-geen-enkele-mislukt))                                                                                             |
| `proxy`            | de proxy alleen, 5 tot 25 gebruikers                          | nog niet live     | vereist een job binnen de omgeving; compose geslaagd                                                                                                                                                                                                                            |

## De live runs, nieuwste eerst

### 2026-12-30: `signin`, 130 echte aanmeldingen, en geen enkele mislukt

[`20261230-2240-signin-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261230-2240-signin-aca&from=1798670160000&to=1798671300000)
meldde in zeven minuten 130 keer een demogebruiker aan via Keycloak, oplopend
van 5 tot 50 keer per minuut. Ze lukten allemaal. Een hele aanmelding bestaat
uit zeven verzoeken, van het aanmeldtoken van de hub tot de voltooide sessie:

|                        |   Resultaat | Doel |
| ---------------------- | ----------: | ---: |
| Geslaagde aanmeldingen | 130 van 130 | 99 % |
| Mediaan                |      212 ms |      |
| p95                    |      448 ms |      |
| p99                    |      664 ms |      |
| Traagste               |       1,3 s |  3 s |

77 % van de verzoektijd is de aanmelding zelf, het wachtwoord en de twee
omleidingen erna. Keycloak gebruikte hoogstens 4 % van zijn ene kern en de
webapp 11 %; beide bleven op één replica. Postgres draaide op 13 % CPU en won
burst credits, van 110 naar 112.

Keycloak is met zijn ene replica dus een single point of failure, maar bij 50
aanmeldingen per minuut geen knelpunt. De run toont zijn grens niet: bij minder
dan één aanmelding per seconde overlapten ze elkaar nauwelijks. k6 draaide
binnen de Azure-omgeving en laadt geen scripts of afbeeldingen, dus in de
browser van een mens duurt het langer.

### 2026-12-30: `soak`, twee uur zonder te vertragen

[`20261230-0922-soak-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261230-0922-soak-aca&from=1798622580000&to=1798629900000)
hield 50 gebruikers twee uur vast: 177.815 verzoeken, elk doel gehaald, en het
laatste kwartier even snel als het eerste. Postgres eindigde met de burst
credits waarmee het begon. 375 verzoeken (0,21 %) mislukten in twee pieken van
15 en 10 seconden, toen verbindingen op het publieke adres van de hub werden
gereset; de oorzaak is niet bekend
([de metingen](2026-12-edc-1-0-measurements.md#the-soak-run)).

### 2026-12-29: `stress` tot 400 gebruikers, en niets mislukt

[`20261229-1726-stress-aca-nosticky`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1726-stress-aca-nosticky&from=1798565220000&to=1798566780000)
nam de stappen van 2026-12-21 opnieuw, na elke fix sindsdien en met sticky
sessions uit: 95.599 verzoeken, geen enkel mislukt. De doorvoer stijgt met elke
stap, tot 167 verzoeken per seconde bij 400 gebruikers, waar ze eerder naar 34
zakte. De doelen voor API, pagina's en NLQ houden over de hele run.
Contractonderhandelingen zijn de eerste grens: alle 769 werden akkoord, maar
met een mediaan van 33 s bij 200 gebruikers en 261 s bij 400. Neo4j en het
controlevlak bereiken bij 400 hun CPU-limiet
([de metingen](2026-12-edc-1-0-measurements.md#the-stress-run-again)).

### 2026-12-29: `spike` met sticky sessions uit

`size-ui.sh` zette om 15:44 de sticky sessions van de UI uit, en
[`20261229-1535-spike-aca-nosticky`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1535-spike-aca-nosticky&from=1798559100000&to=1798559640000)
herhaalde de run van 13:10: 12.511 verzoeken in plaats van 8.955, geen enkel
mislukt, en de API-p95 daalde van 7,13 s naar 1,35 s. De drukste UI-replica nam
29 % van de verzoeken in plaats van 81 %. Pagina's zijn alleen in de eerste
minuut traag, terwijl er meer replica's starten. Onderhandelingen staan nog
steeds in de wachtrij: alle 117 werden akkoord, met een mediaan van 50 s
([de metingen](2026-12-edc-1-0-measurements.md#the-spike-with-sticky-sessions-off)).

### 2026-12-29: opnieuw `spike`, en niets mislukt

[`20261229-1307-spike-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1307-spike-aca&from=1798549680000&to=1798550220000)
voerde de sprong van 10 naar 200 gebruikers tot het einde uit: 8.955 verzoeken,
geen enkel mislukt. Op 2026-12-21 werd de run na 2 minuten afgebroken op
time-outs van `/api/catalog`. Hij mist zijn latentiedoelen nog steeds, om twee
redenen: één UI-replica nam 81 % van de verzoeken en bereikte 98 % van zijn
CPU, en 60 onderhandelingen die binnen 35 seconden startten, werden allemaal
akkoord, maar na een mediaan van 87 s
([de metingen](2026-12-edc-1-0-measurements.md#the-spike-again)).

### 2026-12-23 tot 2026-12-25: vier fixes, en na elk een run

Het controlevlak ging definitief naar 1 vCPU en twee workers
([ADR-120](../ADRs/ADR-120-the-control-plane-gets-a-whole-core-and-two-workers.md)).
De `load`-run daarna liet zien dat de catalogusquery Neo4j op 100 % hield;
na elke fix daarna volgde dezelfde `load`, 50 gebruikers gedurende 15 minuten:

| Run                                                                                                                                                                   | Wat was nieuw                                                                                                                                                                    | Verzoeken       | Mislukt    | API-p95 | Pagina-p95 | Akkoord     | Drempels                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ---------- | ------- | ---------- | ----------- | ------------------------------ |
| [`20261225-1448-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261225-1448-load-aca&from=1798210080000&to=1798211220000) | de takenlijst wacht niet meer op zijn opslag ([#1538](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1538))                                                         | 19.375 (21,1/s) | **0,00 %** | 280 ms  | 105 ms     | 223 van 223 | alle gehaald                   |
| [`20261224-1225-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261224-1225-load-aca&from=1798115100000&to=1798116180000) | de UI op een hele core per replica ([ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md))                                                                              | 19.220 (21,2/s) | **0,00 %** | 717 ms  | 86 ms      | 214 van 214 | alle gehaald                   |
| [`20261224-1004-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261224-1004-load-aca&from=1798106640000&to=1798107720000) | de catalogusquery leest elke lijst apart ([#1528](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1528))                                                             | 17.819 (19,6/s) | **0,00 %** | 984 ms  | 1,46 s     | 198 van 198 | checks niet gehaald            |
| [`20261223-0804-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0804-load-aca&from=1798013040000&to=1798014120000) | ADR-120, en de caches van [#1506](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1506) en [#1515](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1515) | 12.502 (13,7/s) | **0,00 %** | 21,2 s  | 379 ms     | 84 van 84   | API-p95 en checks niet gehaald |

Vóór die `load`, op dezelfde ochtend, kregen
[`20261223-0744-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0744-contracts-aca&from=1798011840000&to=1798012200000)
en
[`20261223-0750-contracts-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0750-contracts-stress-aca&from=1798012200000&to=1798013040000)
elke onderhandeling akkoord, 87 en 655. De traagste API-route die overblijft is
`/api/tasks`. k6 is één adres en de ingress houdt een adres op één UI-replica,
dus deze runs meten één replica. Op één pagina:
[EDC 1.0.0 onder belasting](../developer/edc-1-0-under-load.md); volledig:
[de metingen](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub).

### 2026-12-22: waarom onderhandelen bleef steken op 0,71 per seconde

`contracts-stress` draaide met tracing aan en de IdentityHub op 0,5 vCPU, en
daarna zes keer met 1, 2 en 4 workers op het controlevlak.

- De tijd gaat naar het wachten tussen de stappen van een onderhandeling, niet
  naar de stappen zelf: EDC verwerkt ze standaard met één worker. De IdentityHub
  is geen grens
  ([de trace](2026-12-edc-1-0-measurements.md#the-trace-one-worker-for-every-negotiation-step)).
- 1 vCPU met twee workers kreeg 539 onderhandelingen akkoord, tegenover 367 op
  0,5 vCPU met één. Vier workers legden de hub stil bij 10 gebruikers
  ([de zes runs](2026-12-edc-1-0-measurements.md#more-workers-on-azure)).

### 2026-12-21: EDC 1.0.0, de hele suite en twee schaalwijzigingen

De eerste runs na de overstap naar de definitieve EDC-release, en de eerste
`load`- en `stress`-runs waarin de EDC-pagina's echt werk doen, dus ze zijn niet
één op één te vergelijken met die van oktober. Elke run, de vergelijking en de
knelpunten: [de metingen](2026-12-edc-1-0-measurements.md); op één pagina: [EDC 1.0.0 onder belasting](../developer/edc-1-0-under-load.md) ([#1451](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1451)).

- Contractonderhandeling schaalt niet mee met het aantal gebruikers: 0,71
  overeenkomsten per seconde op de 0,5 vCPU van het controlevlak, 0,96 op
  1 vCPU. De standaard NATS-fetch van EDC maakte het erger, dus de fetch van één
  taak blijft.
- In de gemengde runs zit het controlevlak vanaf 50 gebruikers op 100 %, Neo4j
  vanaf ongeveer 100 op 100 % van 2 vCPU. De UI (49 % van zes replica's in
  `stress`) en Postgres (hooguit 41 %) zijn geen grenzen meer.
- Beide wijzigingen zijn dezelfde avond teruggedraaid. 1 vCPU kwam terug op
  2026-12-23, met ADR-120.

### 2026-11-11 's avonds: contracten met overdrachten

Het scenario wacht nu op elke overeenkomst en draagt daarop over. Twee runs op
Azure,
[`20261111-1847-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1847-contracts-aca&from=1794422760000&to=1794423300000)
op een koude stack en
[`20261111-1856-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1856-contracts-aca&from=1794423300000&to=1794423840000)
op een warme: 0 mislukte verzoeken, elke onderhandeling akkoord en elke
overdracht `STARTED` in de connector (115 in totaal, nog 37 geweigerd wegens het
ontbreken van een vergunning, alle op de DSP-auditketen), en beide boven de
API-SLO (p95 1,37 s, 1,58 s). De transfer-POST blijft onder 1 s; de trage
aanroepen zijn `GET /api/transfers`, dat de nieuwste 200 overdrachtsprocessen
leest, en het catalogusverzoek. Details in
[EDC-dimensionering onder belasting](../developer/edc-sizing-under-load.md#transfers-under-load-the-evening-runs).

### 2026-11-11: contracten op de groottes van ADR-089

De eerste `contracts`-runs die echt onderhandelden, tegen de Java-EDC-apps die
door [ADR-089](../ADRs/ADR-089-the-java-edc-apps-shrink-to-what-they-use.md)
waren gehalveerd.
[`20261111-1232-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1232-contracts-aca&from=1794400260000&to=1794400800000)
haalde elke drempel: 559 verzoeken, 0 mislukt, checks 99,28 %, p95 775 ms.
De twee runs ervoor vonden twee fouten in het scenario (het DSP-adres van
compose, daarna een aanbod dat zonder zijn beleid werd verstuurd), en de eerste
daarvan laat zien dat geen enkele `contracts`-run van oktober op Azure ook maar
iets onderhandelde. Het verslag, met CPU en geheugen van elke EDC-app
afgezet tegen zijn nieuwe grootte, is
[EDC-dimensionering onder belasting](../developer/edc-sizing-under-load.md).

### 2026-10-06 's avonds: belasting en stress na de fixes van de dag

Stack: Neo4j op 2 vCPU en 4 GiB ([ADR-056](../ADRs/ADR-056-neo4j-grows-to-2-vcpu-and-4-gib.md)), de graafweergaven begrensd tot de
nieuwste 30 toegangsgebeurtenissen ([#580](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/580)), de retry-lus van de onboardingagent
gerepareerd ([#581](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/581)), de takenopslag op de Flexible Server ([#589](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/589)).

| Run                                                                                                                                                                       | Gebruikers          | Verzoeken       | Mislukt    | p95 alles / API / pagina's / NLQ  | Oordeel                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | --------------- | ---------- | --------------------------------- | ---------------------------------------------------------------------- |
| [`20261006-2115-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-2115-load-aca&from=1791321300000&to=1791322320000)     | 50 gedurende 15 min | 19.509 (21,5/s) | **0,00 %** | 146 ms / 155 ms / 43 ms / 217 ms  | elke SLO gehaald, checks 99,97 %                                       |
| [`20261006-2140-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-2140-stress-aca&from=1791322800000&to=1791324300000) | 50 tot 400, 20 min  | 81.518 (63,6/s) | **0,00 %** | 3,35 s / 3,53 s / 3,23 s / 4,93 s | latentie-SLO's overschreden vanaf 200 gebruikers; elk antwoord correct |

Het plafond was de UI: drie replica's van een halve core op 99 % CPU vanaf de
fase met 400 gebruikers, Neo4j op 0,82 van zijn 2 cores en 2,66 GB van 4 GiB, de
proxy op 0,06 cores. De fouten in de logs waren de UI die de EDC-management-API
op het verkeerde adres aanriep (ongeveer 8.900 regels met 404 in de stressrun),
wat [#648](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/648) bij elke uitrol vastpint; de EDC-pagina's deden in deze runs geen echt
werk, dus de volgende `load` daarna verschuift de cijfers.

Wat er daardoor is veranderd: [ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md),
een hele core per UI-replica, tot zes replica's met een HTTP-concurrencyregel
van 15, toegepast door [`scripts/azure/size-ui.sh`](../../scripts/azure/size-ui.sh); een uitrol wacht nu zolang
een run loopt (`LOAD_TEST_RUNNING`), omdat een merge op 2026-10-06 de UI en de
proxy midden in een run opnieuw uitrolde.

### 2026-10-06 's middags: de eerste stressrun tot 400 gebruikers

| Run                                                                                                                                                                       | Gebruikers          | Verzoeken     | Mislukt            | p95 API / pagina's / NLQ       | Oordeel                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ------------- | ------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`20261006-1728-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1728-stress-aca&from=1791307740000&to=1791309060000) | 50 tot 400          | 84.624 (66/s) | **0,00 %**         | 3,19 s / 2,8 s / 4,35 s        | alle fasen bereikt; Neo4j is na [ADR-056](../ADRs/ADR-056-neo4j-grows-to-2-vcpu-and-4-gib.md) niet herstart                                                                                             |
| [`20261006-1455-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1455-load-aca&from=1791298500000&to=1791299520000)     | 50 gedurende 15 min | 10.000+       | 0,03 %             | pagina's en API onder de SLO's | met [#580](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/580) en [#579](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/579) uitgerold; beide auditketens intact na de run    |
| [`20261006-1152-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1152-load-aca&from=1791287580000&to=1791288600000)     | 50 gedurende 15 min |               | 0                  | 151 ms totaal                  | met [#576](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/576); liep naast de retry-lus van de onboardingagent ([#577](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/577)) |
| [`20261006-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-stress-aca&from=1791274440000&to=1791275580000)           | 50 tot 400          |               | 2,1 % aan het eind | `/api/graph` 64 s aan het eind | afgebroken bij ongeveer 300 gebruikers: Neo4j wegens geheugen beëindigd (exit 137)                                                                                                                      |
| [`20261006-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-load-aca&from=1791273300000&to=1791274320000)               | 50 gedurende 15 min |               | 0                  |                                | de ochtendbaseline binnen de omgeving                                                                                                                                                                   |

De stressrun van de ochtend vond het plafond van Neo4j in het geheugen; de run
van de middag, na [`size-neo4j.sh`](../../scripts/azure/size-neo4j.sh) (2 vCPU, 4 GiB, heap 1,5 GiB, page cache
1 GiB), bereikte 400 gebruikers zonder mislukt verzoek en verplaatste het
plafond naar de UI. Een belastingrun daartussen (`20261006-1359-load-aca`)
faalde op latentie omdat de onboardingagent op de achtergrond een vastgelopen
credentialverzoek dertig keer per seconde opnieuw probeerde ([#577](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/577)); de fix
([#581](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/581)) ging live vóór de runs van de avond.

### 2026-10-05: de baseline

De eerste runs tegen de live hub, vanaf een laptop in Berlijn, met de kant van
het platform uit Azure Monitor: [de Azure-baseline](2026-10-baseline.md).
50 gebruikers gedurende 15 minuten slaagden zonder mislukt verzoek, maar met een
API-p95 van 1,8 s, met `/api/graph` op 10 s; de geaudite query's liepen tegen
de rate limit van de proxy aan (83,6 % 429 vóór [#534](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/534), 23,2 % daarna). Neo4j op
97 % van zijn 2 GiB was het eerste plafond. Dezelfde suite tegen
[de compose-stack](2026-10-05-local.md) op een laptop, ter vergelijking: load
haalt elke SLO bij 50 gebruikers, stress breekt tussen 100 en 200 gebruikers op
de CPU van de UI.

![Dashboard Belasting- en stresstest, 50 gebruikers tegen ehds.mabu.red op 2026-10-05](img/2026-10-05-load-azure.png)

## Waar het platform staat

De [beoordeling van de productiegereedheid van oktober 2026](2026-10-production-readiness.md)
leest deze runs samen met het beveiligingswerk en de ADR's tegen het
[Well-Architected](https://learn.microsoft.com/en-us/azure/well-architected/pillars) Framework en het [Cloud Adoption](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/) Framework, pijler voor pijler:
wat er is, wat openstaat, en wat er tussen de demonstrator en een exploiteerbaar
platform staat.

## Wat het dashboard toont

Het dashboard **Belasting- en stresstest** ([`observability/grafana/dashboards-azure/load-stress-test.json`](../../observability/grafana/dashboards-azure/load-stress-test.json))
heeft drie rijen, elk gefilterd op de `testid` van de run:

- **Load (k6): what the test is doing**: virtuele gebruikers, verzoeken per
  seconde, mislukte verzoeken, p95 per groep (pagina's, API, NLQ), de traagste
  endpoints.
- **Server side: the proxy**: verzoeken en p95 per route, weigeringen door de
  rate limit, de records van de auditketen per transactie, de logregels van deze
  run.
- **Containers**: CPU en geheugen van de UI, de proxy, Neo4j, Keycloak en de
  connectoren, replica's, en de burst credits van de Flexible Server.

Het dashboard **EDC-contracten en -overdrachten** ([`mvhd-edc-dsp`](../operations/dashboards.md#edc-contracten-en--overdrachten)) volgt de
onderhandelingen en overdrachten die een `contracts`-run via de connectoren
uitvoert. Hoe u een resultaat leest, hypothese voor hypothese, staat in het
[runbook](../knowledge/runbooks/load-and-stress-test.md).

## De runs die nog moeten gebeuren

1. De kosten per 1.000 verzoeken, uit [Cost Management](https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/overview-cost-management) over het venster van
   de `soak`-run van 2026-12-30.
2. Optioneel: veel aanmeldingen op hetzelfde moment, om de grens van Keycloak te vinden. `signin`
   stopt bij 50 per minuut.

Elke run binnen kantoortijden, aangekondigd, één tegelijk; een uitrol wacht
zolang een run loopt. De procedure is het [runbook](../knowledge/runbooks/load-and-stress-test.md);
de openstaande punten worden gevolgd in [#571](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/571).

## Reproduceren

```bash
scripts/azure/run-load-test.sh load            # inside Azure, as a Container Apps job
ABORT_ON=failures scripts/azure/run-load-test.sh stress
load-tests/run.sh load azure                   # from a laptop, metrics to a local Grafana
```

De sessies worden voor tien gebruikers per persona vervalst en als geheim aan de
job meegegeven; niets echts meldt zich aan. De suite, de scenario's en de
drempels zijn gedocumenteerd in [`load-tests/README.md`](../../load-tests/README.md).
