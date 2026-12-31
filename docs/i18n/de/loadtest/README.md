---
source: docs/loadtest/README.md
sourceHash: a968d30fc0a58ca605aca0f9728382d4ea3446a6b81ffeb7ffa9115b7d898d2f
language: de
summary: Jeder Last-, Stress- und Spike-Lauf gegen den Live-Hub und den Compose-Stack, mit seinem Grafana-Dashboard, was er gefunden hat, was sich dadurch geändert hat, und die noch ausstehenden Läufe.
---

# Last-, Stress- und Spike-Tests: Ergebnisse und Dashboards

Was der Live-Hub unter <https://ehds.mabu.red> unter Last leistet, gemessen mit der
[k6](https://github.com/grafana/k6/releases/tag/v2.3.0)-Suite in [`load-tests/`](../../load-tests/) und im Grafana der Plattform
aufgezeichnet. Diese Seite ist der Index: jeder Lauf, was er ergab, was sich
daraufhin änderte und die Läufe, die noch ausstehen. Die ausführlichen Berichte sind verlinkt; der
Dashboard-Link eines Laufs steht in den Tabellen hier oder in seinem Bericht. Zeiten sind in UTC.

Die Dashboards erfordern eine Anmeldung unter <https://grafana.ehds.mabu.red> und zeigen
Daten nur, während der Stack läuft (er hält außerhalb der Bürozeiten an, [ADR-053](../ADRs/ADR-053-everything-stops-off-hours.md)). Prometheus behält die
k6-Zeitreihen 90 Tage, über den Stopp hinweg, so lange funktioniert also ein Link; die Läufe vom Oktober
und November waren unter den früheren 15 Tagen bereits herausgefallen. Jeder Link
öffnet das Dashboard **Last- und Stresstest** mit der `testid` und dem Zeitraum des Laufs;
die rohen k6-Zusammenfassungen liegen auf dem Laptop, der sie ausgeführt hat
(`load-tests/results/<testid>*`), und in den Issues.

| Szenario           | Was es tut                                                      | Letzter Live-Lauf | Ergebnis                                                                                                                                                                                                                                                                                    |
| ------------------ | --------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `smoke`            | 1 Nutzer, 30 s, jeder Endpunkt einmal                           | 2026-12-21, 15:01 | besteht (EDC 1.0.0)                                                                                                                                                                                                                                                                         |
| `load`             | 50 Nutzer, 15 min, der Persona-Mix                              | 2026-12-25, 14:49 | **besteht jeden Schwellenwert**: 19.375 Anfragen, 0 fehlgeschlagen, API p95 280 ms, Seiten 105 ms, NLQ 177 ms, alle 223 Verhandlungen geeinigt ([Bericht](2026-12-edc-1-0-measurements.md#the-task-list-without-its-store))                                                                 |
| `audited`          | 1 bis 20 parallele NLQ-Abfragen durch die Audit-Kette           | 2026-10-05        | besteht nach [#534](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/534) und [#536](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/536) (Ratenbegrenzung pro Nutzer)                                                                                               |
| `contracts`        | bis zu 10 Nutzer, die über den EDC verhandeln und übertragen    | 2026-12-23, 07:44 | besteht: 560 Anfragen, 0 fehlgeschlagen, API p95 475 ms, alle 87 Verhandlungen geeinigt, p50 / p95 2,1 / 3,2 s ([Bericht](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub))                                                                                                         |
| `contracts-stress` | 5, 10, 20, 40 verhandelnde Nutzer, je 3 min                     | 2026-12-23, 07:51 | 0 fehlgeschlagen, API p95 468 ms; alle 655 Verhandlungen geeinigt, p50 / p95 5,4 / 16,9 s, gegenüber 367 mit der Control Plane bei 0,5 vCPU und einem Worker ([Bericht](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub))                                                           |
| `stress`           | 50, 100, 200, 400 Nutzer, Abbruch bei fehlgeschlagenen Anfragen | 2026-12-29, 17:29 | **400 Nutzer, 0 von 95.599 fehlgeschlagen**; 167 req/s bei 400 Nutzern und noch steigend; API p95 724 ms, Seiten 40 ms, NLQ 435 ms; Verhandlungen stauen sich ab 200 Nutzern ([Bericht](2026-12-edc-1-0-measurements.md#the-stress-run-again))                                              |
| `spike`            | ein plötzlicher Sprung auf viele Nutzer und zurück              | 2026-12-29, 15:46 | 0 von 12.511 fehlgeschlagen; API p95 1,35 s und Seiten 2,68 s, beide über ihren Zielen; Sticky Sessions aus, sodass die Last alle sechs UI-Replikate erreicht ([Bericht](2026-12-edc-1-0-measurements.md#the-spike-with-sticky-sessions-off))                                               |
| `soak`             | eine gleichmäßige Last über zwei Stunden                        | 2026-12-30, 09:23 | **besteht jeden Schwellenwert**: 50 Nutzer, 177.815 Anfragen, 0,21 % fehlgeschlagen in zwei kurzen Schüben abgebrochener Verbindungen; API p95 234 ms, Seiten 43 ms, NLQ 166 ms, keine Drift; Postgres behält seine Burst-Credits ([Bericht](2026-12-edc-1-0-measurements.md#the-soak-run)) |
| `signin`           | 5 bis 50 Anmeldungen pro Minute gegen Keycloak                  | 2026-12-30, 22:41 | **besteht jeden Schwellenwert**: alle 130 Anmeldungen gelangen, Median 212 ms, p95 448 ms, die langsamste 1,3 s ([unten](#2026-12-30-signin-130-echte-anmeldungen-und-keine-schlägt-fehl))                                                                                                  |
| `proxy`            | der Proxy allein, 5 bis 25 Nutzer                               | noch nicht live   | braucht einen Job innerhalb der Umgebung; Compose besteht                                                                                                                                                                                                                                   |

## Die Live-Läufe, neueste zuerst

### 2026-12-30: `signin`, 130 echte Anmeldungen, und keine schlägt fehl

[`20261230-2240-signin-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261230-2240-signin-aca&from=1798670160000&to=1798671300000)
meldete einen Demo-Nutzer in sieben Minuten 130-mal über Keycloak an, ansteigend
von 5 auf 50 Anmeldungen pro Minute. Alle gelangen. Eine ganze Anmeldung besteht aus sieben
Anfragen, vom Anmelde-Token des Hubs bis zur fertigen Sitzung:

|                       |    Ergebnis | Ziel |
| --------------------- | ----------: | ---: |
| Gelungene Anmeldungen | 130 von 130 | 99 % |
| Median                |      212 ms |      |
| p95                   |      448 ms |      |
| p99                   |      664 ms |      |
| Langsamste            |       1,3 s |  3 s |

77 % der Anfragezeit entfallen auf die Anmeldung selbst, das Passwort und die zwei Weiterleitungen
danach. Keycloak nutzte höchstens 4 % seines einen Kerns und die Web-App 11 %; beide
blieben bei einem Replikat. Postgres lief bei 13 % CPU und gewann Burst-Credits hinzu, von
110 auf 112.

Keycloak ist mit seinem einen Replikat also ein Single Point of Failure, bei 50 Anmeldungen
pro Minute aber kein Engpass. Seine Grenze zeigt der Lauf nicht: Bei weniger als einer Anmeldung
pro Sekunde überschnitten sie sich kaum. k6 lief innerhalb der Azure-Umgebung
und lädt keine Skripte oder Bilder, im Browser eines Menschen dauert es also länger.

### 2026-12-30: `soak`, zwei Stunden ohne Verlangsamung

[`20261230-0922-soak-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261230-0922-soak-aca&from=1798622580000&to=1798629900000)
hielt 50 Nutzer zwei Stunden lang: 177.815 Anfragen, jedes Ziel erreicht, und die letzte
Viertelstunde so schnell wie die erste. Postgres endete mit den Burst-Credits,
mit denen es begonnen hatte. 375 Anfragen (0,21 %) schlugen in zwei Schüben von 15 und 10
Sekunden fehl, als Verbindungen an der öffentlichen Adresse des Hubs zurückgesetzt wurden; die Ursache ist
nicht bekannt ([die Messungen](2026-12-edc-1-0-measurements.md#the-soak-run)).

### 2026-12-29: `stress` bis 400 Nutzer, und nichts schlägt fehl

[`20261229-1726-stress-aca-nosticky`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1726-stress-aca-nosticky&from=1798565220000&to=1798566780000)
ging die Stufen vom 2026-12-21 erneut, nach allen Korrekturen seither und mit ausgeschalteten
Sticky Sessions: 95.599 Anfragen, keine fehlgeschlagen. Der Durchsatz steigt mit jeder Stufe, auf
167 Anfragen pro Sekunde bei 400 Nutzern, wo er vorher auf 34 gefallen war. Die Ziele für API, Seiten
und NLQ halten über den ganzen Lauf. Vertragsverhandlungen sind die erste
Grenze: Alle 769 wurden geeinigt, aber im Median nach 33 s bei 200 Nutzern und 261 s
bei 400. Neo4j und die Control Plane erreichen bei 400 ihre CPU-Grenzen
([die Messungen](2026-12-edc-1-0-measurements.md#the-stress-run-again)).

### 2026-12-29: `spike` mit ausgeschalteten Sticky Sessions

`size-ui.sh` schaltete um 15:44 die Sticky Sessions der UI aus, und
[`20261229-1535-spike-aca-nosticky`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1535-spike-aca-nosticky&from=1798559100000&to=1798559640000)
wiederholte den Lauf von 13:10: 12.511 Anfragen statt 8.955, keine fehlgeschlagen, und
das API p95 fiel von 7,13 s auf 1,35 s. Das am stärksten belastete UI-Replikat bekam 29 % der
Anfragen statt 81 %. Seiten sind nur in der ersten Minute langsam, während weitere
Replikate starten. Verhandlungen stauen sich weiterhin: Alle 117 wurden geeinigt, im Median nach
50 s ([die Messungen](2026-12-edc-1-0-measurements.md#the-spike-with-sticky-sessions-off)).

### 2026-12-29: `spike` erneut, und nichts schlägt fehl

[`20261229-1307-spike-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1307-spike-aca&from=1798549680000&to=1798550220000)
lief den Sprung von 10 auf 200 Nutzer bis zum Ende: 8.955 Anfragen, keine fehlgeschlagen. Am
2026-12-21 war er nach 2 Minuten wegen Zeitüberschreitungen bei `/api/catalog` abgebrochen worden. Er verfehlt
noch immer seine Latenzziele, aus zwei Gründen: Ein UI-Replikat bekam 81 % der
Anfragen und erreichte 98 % seiner CPU, und 60 Verhandlungen, die innerhalb von 35
Sekunden gestartet wurden, wurden alle geeinigt, aber im Median erst nach 87 s
([die Messungen](2026-12-edc-1-0-measurements.md#the-spike-again)).

### 2026-12-23 bis 2026-12-25: vier Korrekturen und nach jeder ein Lauf

Die Control Plane wechselte dauerhaft auf 1 vCPU und zwei Worker
([ADR-120](../ADRs/ADR-120-the-control-plane-gets-a-whole-core-and-two-workers.md)).
Der `load`-Lauf danach zeigte, dass die Katalogabfrage Neo4j bei 100 % hielt;
auf jede Korrektur danach folgte derselbe `load`, 50 Nutzer über 15 Minuten:

| Lauf                                                                                                                                                                  | Was neu war                                                                                                                                                                        | Anfragen        | Fehlgeschlagen | API p95 | Seiten p95 | Geeinigt    | Schwellenwerte                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | -------------- | ------- | ---------- | ----------- | ------------------------------ |
| [`20261225-1448-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261225-1448-load-aca&from=1798210080000&to=1798211220000) | die Aufgabenliste wartet nicht mehr auf ihren Speicher ([#1538](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1538))                                                 | 19.375 (21,1/s) | **0,00 %**     | 280 ms  | 105 ms     | 223 von 223 | alle gehalten                  |
| [`20261224-1225-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261224-1225-load-aca&from=1798115100000&to=1798116180000) | die UI auf einem ganzen Kern pro Replikat ([ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md))                                                                         | 19.220 (21,2/s) | **0,00 %**     | 717 ms  | 86 ms      | 214 von 214 | alle gehalten                  |
| [`20261224-1004-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261224-1004-load-aca&from=1798106640000&to=1798107720000) | die Katalogabfrage liest jede Liste für sich ([#1528](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1528))                                                           | 17.819 (19,6/s) | **0,00 %**     | 984 ms  | 1,46 s     | 198 von 198 | Prüfungen verfehlt             |
| [`20261223-0804-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0804-load-aca&from=1798013040000&to=1798014120000) | ADR-120 und die Caches aus [#1506](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1506) und [#1515](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1515) | 12.502 (13,7/s) | **0,00 %**     | 21,2 s  | 379 ms     | 84 von 84   | API p95 und Prüfungen verfehlt |

Vor diesem `load`, am selben Morgen, erreichten
[`20261223-0744-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0744-contracts-aca&from=1798011840000&to=1798012200000)
und
[`20261223-0750-contracts-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0750-contracts-stress-aca&from=1798012200000&to=1798013040000)
jede Einigung, 87 und 655. Die langsamste verbleibende API-Route ist
`/api/tasks`. k6 ist eine einzige Adresse, und der Ingress hält eine Adresse auf einem
UI-Replikat, diese Läufe messen also ein Replikat. Auf einer Seite:
[EDC 1.0.0 unter Last](../developer/edc-1-0-under-load.md); vollständig:
[die Messungen](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub).

### 2026-12-22: warum die Verhandlung bei 0,71 pro Sekunde stehen blieb

`contracts-stress` lief mit eingeschaltetem Tracing und dem IdentityHub bei 0,5 vCPU, dann
sechsmal mit 1, 2 und 4 Workern auf der Control Plane.

- Die Zeit geht in das Warten zwischen den Schritten einer Verhandlung, nicht in die
  Schritte selbst: EDC bearbeitet sie standardmäßig auf einem Worker. Der IdentityHub ist keine
  Grenze ([der Trace](2026-12-edc-1-0-measurements.md#the-trace-one-worker-for-every-negotiation-step)).
- 1 vCPU mit zwei Workern erreichte 539 Einigungen, gegenüber 367 bei 0,5 vCPU
  mit einem. Vier Worker ließen den Hub bei 10 Nutzern stocken
  ([die sechs Läufe](2026-12-edc-1-0-measurements.md#more-workers-on-azure)).

### 2026-12-21: EDC 1.0.0, die ganze Suite und zwei Skalierungsänderungen

Die ersten Läufe nach dem Wechsel auf das finale EDC-Release und die ersten `load`-
und `stress`-Läufe, in denen die EDC-Seiten echte Arbeit leisten, sodass sie nicht
eins zu eins mit denen vom Oktober vergleichbar sind. Jeder Lauf, der
Vergleich und die Engpässe: [die Messungen](2026-12-edc-1-0-measurements.md); auf einer Seite: [EDC 1.0.0 unter Last](../developer/edc-1-0-under-load.md) ([#1451](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1451)).

- Die Vertragsverhandlung skaliert nicht mit den Nutzern: 0,71 Einigungen pro Sekunde
  bei den 0,5 vCPU der Control Plane, 0,96 bei 1 vCPU. Der Standard-NATS-Fetch von EDC
  machte es schlimmer, daher bleibt es beim Fetch von einer Aufgabe.
- In den gemischten Läufen ist die Control Plane ab 50 Nutzern bei 100 %, Neo4j ab etwa
  100 bei 100 % von 2 vCPU. Die UI (49 % von sechs Replikaten im `stress`)
  und Postgres (höchstens 41 %) sind keine Grenzen mehr.
- Beide Änderungen wurden am selben Abend zurückgenommen. 1 vCPU kam am 2026-12-23
  mit ADR-120 zurück.

### 2026-11-11 abends: Verträge mit Übertragungen

Das Szenario wartet jetzt auf jede Einigung und überträgt darauf. Zwei Läufe auf
Azure,
[`20261111-1847-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1847-contracts-aca&from=1794422760000&to=1794423300000)
auf einem kalten Stack und
[`20261111-1856-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1856-contracts-aca&from=1794423300000&to=1794423840000)
auf einem warmen: 0 fehlgeschlagene Anfragen, jede Verhandlung geeinigt und jede Übertragung
im Konnektor `STARTED` (115 insgesamt, 37 weitere mangels Genehmigung abgelehnt,
alle in der DSP-Audit-Kette), und beide über dem API-SLO (p95
1,37 s, 1,58 s). Der Übertragungs-POST bleibt unter 1 s; die langsamen Aufrufe sind
`GET /api/transfers`, das die neuesten 200 Übertragungsprozesse liest, und die
Kataloganfrage. Einzelheiten in
[EDC-Dimensionierung unter Last](../developer/edc-sizing-under-load.md#transfers-under-load-the-evening-runs).

### 2026-11-11: Verträge in den Größen aus ADR-089

Die ersten `contracts`-Läufe, die wirklich verhandelten, gegen die Java-EDC-Apps,
die [ADR-089](../ADRs/ADR-089-the-java-edc-apps-shrink-to-what-they-use.md) halbiert hat.
[`20261111-1232-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1232-contracts-aca&from=1794400260000&to=1794400800000)
hielt jeden Schwellenwert: 559 Anfragen, 0 fehlgeschlagen, Prüfungen 99,28 %, p95 775 ms.
Die beiden Läufe davor fanden zwei Fehler im Szenario (die Compose-DSP-Adresse,
dann ein Angebot, das ohne seine Policy gesendet wurde), und der erste davon zeigt, dass kein
`contracts`-Lauf vom Oktober auf Azure überhaupt verhandelt hat. Der Bericht mit der
CPU und dem Speicher jeder EDC-App gegenüber ihrer neuen Größe ist
[EDC-Dimensionierung unter Last](../developer/edc-sizing-under-load.md).

### 2026-10-06 abends: Last und Stress nach den Korrekturen des Tages

Stack: Neo4j mit 2 vCPU und 4 GiB ([ADR-056](../ADRs/ADR-056-neo4j-grows-to-2-vcpu-and-4-gib.md)), die Graphansichten auf die
neuesten 30 Zugriffsereignisse begrenzt ([#580](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/580)), die Wiederholungsschleife des Onboarding-Agenten behoben ([#581](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/581)),
der Aufgabenspeicher auf dem Flexible Server ([#589](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/589)).

| Lauf                                                                                                                                                                      | Nutzer             | Anfragen        | Fehlgeschlagen | p95 alle / API / Seiten / NLQ     | Bewertung                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | --------------- | -------------- | --------------------------------- | -------------------------------------------------------------- |
| [`20261006-2115-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-2115-load-aca&from=1791321300000&to=1791322320000)     | 50 über 15 min     | 19.509 (21,5/s) | **0,00 %**     | 146 ms / 155 ms / 43 ms / 217 ms  | jedes SLO gehalten, Prüfungen 99,97 %                          |
| [`20261006-2140-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-2140-stress-aca&from=1791322800000&to=1791324300000) | 50 bis 400, 20 min | 81.518 (63,6/s) | **0,00 %**     | 3,35 s / 3,53 s / 3,23 s / 4,93 s | Latenz-SLOs ab 200 Nutzern überschritten; jede Antwort korrekt |

Die Obergrenze war die UI: drei Replikate mit je einem halben Kern bei 99 % CPU ab der
Stufe mit 400 Nutzern, Neo4j bei 0,82 seiner 2 Kerne und 2,66 GB von 4 GiB, der
Proxy bei 0,06 Kernen. Die Fehler in den Logs stammten von der UI, die die EDC-Management-API
unter der falschen Adresse aufrief (etwa 8.900 404-Zeilen im Stresslauf),
die [#648](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/648) bei jedem Deploy festschreibt; die EDC-Seiten leisteten in diesen Läufen keine echte Arbeit,
der nächste `load`-Lauf danach verschiebt also die Zahlen.

Was sich daraufhin änderte: [ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md),
ein ganzer Kern pro UI-Replikat, bis zu sechs Replikate mit einer HTTP-Concurrency-Regel von
15, angewendet durch [`scripts/azure/size-ui.sh`](../../scripts/azure/size-ui.sh); ein Deploy wartet jetzt, solange ein Lauf aktiv ist
(`LOAD_TEST_RUNNING`), weil ein Merge am 2026-10-06 die UI und den
Proxy mitten in einem Lauf neu ausgerollt hatte.

### 2026-10-06 nachmittags: der erste Stresslauf bis 400 Nutzer

| Lauf                                                                                                                                                                      | Nutzer         | Anfragen      | Fehlgeschlagen | p95 API / Seiten / NLQ        | Bewertung                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------- | -------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`20261006-1728-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1728-stress-aca&from=1791307740000&to=1791309060000) | 50 bis 400     | 84.624 (66/s) | **0,00 %**     | 3,19 s / 2,8 s / 4,35 s       | alle Stufen erreicht; Neo4j startete nach [ADR-056](../ADRs/ADR-056-neo4j-grows-to-2-vcpu-and-4-gib.md) nicht neu                                                                                                    |
| [`20261006-1455-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1455-load-aca&from=1791298500000&to=1791299520000)     | 50 über 15 min | 10.000+       | 0,03 %         | Seiten und API unter den SLOs | mit [#580](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/580) und [#579](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/579) ausgerollt; beide Audit-Ketten nach dem Lauf intakt          |
| [`20261006-1152-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1152-load-aca&from=1791287580000&to=1791288600000)     | 50 über 15 min |               | 0              | 151 ms insgesamt              | mit [#576](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/576); lief neben der Wiederholungsschleife des Onboarding-Agenten ([#577](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/577)) |
| [`20261006-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-stress-aca&from=1791274440000&to=1791275580000)           | 50 bis 400     |               | 2,1 % am Ende  | `/api/graph` 64 s am Ende     | bei etwa 300 Nutzern abgebrochen: Neo4j wegen Speichermangels beendet (Exit 137)                                                                                                                                     |
| [`20261006-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-load-aca&from=1791273300000&to=1791274320000)               | 50 über 15 min |               | 0              |                               | die morgendliche Basislinie innerhalb der Umgebung                                                                                                                                                                   |

Der morgendliche Stresslauf fand die Obergrenze von Neo4j beim Speicher; der Lauf am Nachmittag,
nach [`size-neo4j.sh`](../../scripts/azure/size-neo4j.sh) (2 vCPU, 4 GiB, Heap 1,5 GiB, Page Cache 1 GiB), erreichte
400 Nutzer ohne fehlgeschlagene Anfrage und verschob die Obergrenze zur UI. Ein Lastlauf
dazwischen (`20261006-1359-load-aca`) scheiterte an der Latenz, weil der Onboarding-Agent
im Hintergrund eine festhängende Nachweisanfrage dreißigmal pro Sekunde wiederholte
([#577](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/577)); die Korrektur ([#581](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/581)) ging vor den Abendläufen hinaus.

### 2026-10-05: die Basislinie

Die ersten Läufe gegen den Live-Hub, von einem Laptop in Berlin, mit der
Seite der Plattform aus Azure Monitor: [die Azure-Basislinie](2026-10-baseline.md).
50 Nutzer über 15 Minuten bestanden ohne fehlgeschlagene Anfrage, aber mit einem API-p95 von
1,8 s, mit `/api/graph` bei 10 s; die auditierten Abfragen stießen an die Ratenbegrenzung des Proxys
(83,6 % 429 vor [#534](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/534), 23,2 % danach). Neo4j bei 97 % seiner 2 GiB war
die erste Obergrenze. Dieselbe Suite gegen [den Compose-Stack](2026-10-05-local.md)
auf einem Laptop, zum Vergleich: Der Lastlauf besteht jedes SLO bei 50 Nutzern, der Stresslauf bricht
zwischen 100 und 200 Nutzern an der CPU der UI.

![Dashboard Last- und Stresstest, 50 Nutzer gegen ehds.mabu.red am 2026-10-05](img/2026-10-05-load-azure.png)

## Wo die Plattform steht

Die [Bewertung der Produktionsreife vom Oktober 2026](2026-10-production-readiness.md)
liest diese Läufe zusammen mit der Sicherheitsarbeit und den ADRs gegen das
[Well-Architected](https://learn.microsoft.com/en-us/azure/well-architected/pillars) Framework und das [Cloud Adoption](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/) Framework, Säule für Säule: was vorhanden ist,
was offen ist und was zwischen dem Demonstrator und einer
betreibbaren Plattform steht.

## Was das Dashboard zeigt

Das Dashboard **Last- und Stresstest** ([`observability/grafana/dashboards-azure/load-stress-test.json`](../../observability/grafana/dashboards-azure/load-stress-test.json))
hat drei Zeilen, jede nach der `testid` des Laufs gefiltert:

- **Load (k6): what the test is doing**: virtuelle Nutzer, Anfragen pro Sekunde,
  fehlgeschlagene Anfragen, p95 pro Gruppe (Seiten, API, NLQ), die langsamsten Endpunkte.
- **Server side: the proxy**: Anfragen und p95 nach Route, Ablehnungen durch die Ratenbegrenzung,
  die Datensätze der Audit-Kette pro Transaktion, die Logzeilen dieses Laufs.
- **Containers**: CPU und Speicher der UI, des Proxys, von Neo4j, Keycloak und den
  Konnektoren, Replikate und die Burst-Credits des Flexible Server.

Das Dashboard **EDC-Verträge und -Übertragungen** ([`mvhd-edc-dsp`](../operations/dashboards.md#edc-verträge-und--übertragungen)) verfolgt die
Verhandlungen und Übertragungen, die ein `contracts`-Lauf durch die Konnektoren treibt.
Wie man ein Ergebnis Hypothese für Hypothese liest, steht im
[Runbook](../knowledge/runbooks/load-and-stress-test.md).

## Die Läufe, die noch ausstehen

1. Die Kosten pro 1.000 Anfragen aus [Cost Management](https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/overview-cost-management) über das Fenster
   des `soak`-Laufs vom 2026-12-30.
2. Optional: viele Anmeldungen im selben Moment, um die Grenze von Keycloak zu finden. `signin`
   endet bei 50 pro Minute.

Jeder innerhalb der Bürozeiten, angekündigt, einer nach dem anderen; ein Deploy wartet, solange ein Lauf
aktiv ist. Das Verfahren ist das [Runbook](../knowledge/runbooks/load-and-stress-test.md);
die offenen Punkte werden in [#571](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/571) verfolgt.

## Reproduzieren

```bash
scripts/azure/run-load-test.sh load            # inside Azure, as a Container Apps job
ABORT_ON=failures scripts/azure/run-load-test.sh stress
load-tests/run.sh load azure                   # from a laptop, metrics to a local Grafana
```

Die Sitzungen werden für zehn Nutzer pro Persona gefälscht und dem Job als
Secret übergeben; niemand Echtes meldet sich an. Die Suite, ihre Szenarien und ihre Schwellenwerte sind
in [`load-tests/README.md`](../../load-tests/README.md) dokumentiert.
