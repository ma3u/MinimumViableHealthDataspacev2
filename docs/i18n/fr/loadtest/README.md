---
source: docs/loadtest/README.md
sourceHash: a968d30fc0a58ca605aca0f9728382d4ea3446a6b81ffeb7ffa9115b7d898d2f
language: fr
summary: Chaque test de charge, de stress et de pic contre le hub en ligne et la pile Compose, avec son tableau de bord Grafana, ce qu’il a trouvé, ce qui a changé en conséquence et les tests encore à faire.
---

# Tests de charge, de stress et de pic : résultats et tableaux de bord

Ce que fait sous charge le hub en production à l’adresse <https://ehds.mabu.red>, mesuré avec la
suite [k6](https://github.com/grafana/k6/releases/tag/v2.3.0) de [`load-tests/`](../../load-tests/) et enregistré sur le
Grafana de la plateforme. Cette page en est l’index : chaque exécution, ce qu’elle a révélé, ce qui a changé
en conséquence, et les exécutions qui restent à faire. Les rapports détaillés sont liés ; le
lien vers le tableau de bord d’une exécution figure dans les tableaux ci-dessous ou dans son rapport. Les heures sont en UTC.

Les tableaux de bord nécessitent une connexion sur <https://grafana.ehds.mabu.red> et n’affichent
des données que lorsque la pile est en marche (elle s’arrête hors des heures de bureau, [ADR-053](../ADRs/ADR-053-everything-stops-off-hours.md)). Prometheus conserve les
séries k6 pendant 90 jours, arrêts compris, si bien qu’un lien fonctionne aussi longtemps ; les exécutions
d’octobre et de novembre avaient déjà expiré avec l’ancienne durée de 15 jours. Chaque lien
ouvre le tableau de bord **Test de charge et de stress** sur le `testid` et la plage temporelle de l’exécution ;
les synthèses k6 brutes se trouvent sur l’ordinateur portable qui les a exécutées
(`load-tests/results/<testid>*`) et dans les tickets.

| Scénario           | Ce qu’il fait                                                       | Dernière exécution en production | Résultat                                                                                                                                                                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `smoke`            | 1 utilisateur, 30 s, chaque point de terminaison une fois           | 2026-12-21, 15:01                | réussit (EDC 1.0.0)                                                                                                                                                                                                                                                                      |
| `load`             | 50 utilisateurs, 15 min, le mélange de personas                     | 2026-12-25, 14:49                | **respecte chaque seuil** : 19 375 requêtes, 0 échec, p95 API 280 ms, pages 105 ms, NLQ 177 ms, les 223 négociations toutes acceptées ([rapport](2026-12-edc-1-0-measurements.md#the-task-list-without-its-store))                                                                       |
| `audited`          | 1 à 20 requêtes NLQ parallèles à travers la chaîne d’audit          | 2026-10-05                       | réussit après [#534](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/534) et [#536](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/536) (limite de débit par utilisateur)                                                                                       |
| `contracts`        | jusqu’à 10 utilisateurs qui négocient et transfèrent via l’EDC      | 2026-12-23, 07:44                | réussit : 560 requêtes, 0 échec, p95 API 475 ms, les 87 négociations toutes acceptées, p50 / p95 2,1 / 3,2 s ([rapport](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub))                                                                                                        |
| `contracts-stress` | 5, 10, 20, 40 utilisateurs qui négocient, 3 min chacun              | 2026-12-23, 07:51                | 0 échec, p95 API 468 ms ; les 655 négociations toutes acceptées, p50 / p95 5,4 / 16,9 s, contre 367 avec le plan de contrôle à 0,5 vCPU et un seul worker ([rapport](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub))                                                           |
| `stress`           | 50, 100, 200, 400 utilisateurs, abandon en cas de requêtes échouées | 2026-12-29, 17:29                | **400 utilisateurs, 0 échec sur 95 599** ; 167 req/s à 400 utilisateurs et toujours en hausse ; p95 API 724 ms, pages 40 ms, NLQ 435 ms ; les négociations font la queue à partir de 200 utilisateurs ([rapport](2026-12-edc-1-0-measurements.md#the-stress-run-again))                  |
| `spike`            | un saut soudain vers de nombreux utilisateurs, puis retour          | 2026-12-29, 15:46                | 0 échec sur 12 511 ; p95 API 1,35 s et pages 2,68 s, les deux au-delà de leurs objectifs ; sessions persistantes désactivées, si bien que la charge atteint les six réplicas de l’UI ([rapport](2026-12-edc-1-0-measurements.md#the-spike-with-sticky-sessions-off))                     |
| `soak`             | une charge constante pendant deux heures                            | 2026-12-30, 09:23                | **respecte chaque seuil** : 50 utilisateurs, 177 815 requêtes, 0,21 % d’échecs en deux brèves rafales de connexions coupées ; p95 API 234 ms, pages 43 ms, NLQ 166 ms, aucune dérive ; Postgres conserve ses crédits de rafale ([rapport](2026-12-edc-1-0-measurements.md#the-soak-run)) |
| `signin`           | 5 à 50 connexions par minute contre Keycloak                        | 2026-12-30, 22:41                | **respecte chaque seuil** : les 130 connexions ont toutes réussi, médiane 212 ms, p95 448 ms, la plus lente 1,3 s ([ci-dessous](#2026-12-30-signin-130-connexions-réelles-et-aucune-néchoue))                                                                                            |
| `proxy`            | le proxy seul, 5 à 25 utilisateurs                                  | pas encore en production         | nécessite une tâche à l’intérieur de l’environnement ; compose réussit                                                                                                                                                                                                                   |

## Les exécutions en production, de la plus récente à la plus ancienne

### 2026-12-30 : `signin`, 130 connexions réelles, et aucune n’échoue

[`20261230-2240-signin-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261230-2240-signin-aca&from=1798670160000&to=1798671300000)
a connecté un utilisateur de démonstration par Keycloak 130 fois en sept minutes, en passant
de 5 à 50 fois par minute. Toutes les connexions ont réussi. Une connexion complète compte sept
requêtes, du jeton de connexion du hub à la session établie :

|                     |    Résultat | Objectif |
| ------------------- | ----------: | -------: |
| Connexions réussies | 130 sur 130 |     99 % |
| Médiane             |      212 ms |          |
| p95                 |      448 ms |          |
| p99                 |      664 ms |          |
| La plus lente       |       1,3 s |      3 s |

77 % du temps des requêtes revient à la connexion elle-même, le mot de passe et les deux redirections
qui suivent. Keycloak a utilisé au plus 4 % de son unique cœur et l’application web 11 % ; les deux
sont restés à un réplica. Postgres a tourné à 13 % de CPU et a gagné des crédits de rafale, de
110 à 112.

Keycloak, avec son unique réplica, est donc un point de défaillance unique, mais pas un goulot
d’étranglement à 50 connexions par minute. L’exécution ne montre pas sa limite : à moins d’une
connexion par seconde, elles ne se sont presque jamais chevauchées. k6 a tourné à l’intérieur de
l’environnement Azure et ne charge ni scripts ni images ; dans le navigateur d’une personne, c’est donc plus long.

### 2026-12-30 : `soak`, deux heures sans ralentir

[`20261230-0922-soak-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261230-0922-soak-aca&from=1798622580000&to=1798629900000)
a maintenu 50 utilisateurs pendant deux heures : 177 815 requêtes, chaque objectif atteint, et le dernier
quart d’heure aussi rapide que le premier. Postgres a terminé avec les crédits de rafale
qu’il avait au départ. 375 requêtes (0,21 %) ont échoué en deux rafales de 15 et 10
secondes, quand des connexions ont été réinitialisées à l’adresse publique du hub ; la cause n’est
pas connue ([les mesures](2026-12-edc-1-0-measurements.md#the-soak-run)).

### 2026-12-29 : `stress` jusqu’à 400 utilisateurs, et rien n’échoue

[`20261229-1726-stress-aca-nosticky`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1726-stress-aca-nosticky&from=1798565220000&to=1798566780000)
a repris les paliers du 2026-12-21, après toutes les corrections faites depuis et avec les sessions
persistantes désactivées : 95 599 requêtes, aucune en échec. Le débit augmente à chaque palier, jusqu’à
167 requêtes par seconde à 400 utilisateurs, là où il tombait à 34 auparavant. Les objectifs de l’API, des pages
et de NLQ tiennent sur toute l’exécution. Les négociations de contrat sont la première
limite : les 769 ont toutes été acceptées, mais avec une médiane de 33 s à 200 utilisateurs et de 261 s
à 400. Neo4j et le plan de contrôle atteignent leurs limites de CPU à 400
([les mesures](2026-12-edc-1-0-measurements.md#the-stress-run-again)).

### 2026-12-29 : `spike` avec les sessions persistantes désactivées

`size-ui.sh` a désactivé les sessions persistantes de l’UI à 15:44, et
[`20261229-1535-spike-aca-nosticky`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1535-spike-aca-nosticky&from=1798559100000&to=1798559640000)
a répété l’exécution de 13:10 : 12 511 requêtes au lieu de 8 955, aucune en échec, et
le p95 de l’API est passé de 7,13 s à 1,35 s. Le réplica le plus chargé de l’UI a reçu 29 % des
requêtes au lieu de 81 %. Les pages ne sont lentes que pendant la première minute, le temps que d’autres
réplicas démarrent. Les négociations font encore la queue : les 117 ont toutes été acceptées, avec une médiane de
50 s ([les mesures](2026-12-edc-1-0-measurements.md#the-spike-with-sticky-sessions-off)).

### 2026-12-29 : `spike` à nouveau, et rien n’échoue

[`20261229-1307-spike-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1307-spike-aca&from=1798549680000&to=1798550220000)
a mené le saut de 10 à 200 utilisateurs jusqu’au bout : 8 955 requêtes, aucune en échec. Le
2026-12-21, elle avait été abandonnée après 2 minutes à cause de délais dépassés sur `/api/catalog`. Elle
manque encore ses objectifs de latence, pour deux raisons : un réplica de l’UI a reçu 81 % des
requêtes et atteint 98 % de son CPU, et 60 négociations lancées en 35
secondes ont toutes été acceptées, mais après une médiane de 87 s
([les mesures](2026-12-edc-1-0-measurements.md#the-spike-again)).

### Du 2026-12-23 au 2026-12-25 : quatre corrections, et une exécution après chacune

Le plan de contrôle est passé à 1 vCPU et deux workers pour de bon
([ADR-120](../ADRs/ADR-120-the-control-plane-gets-a-whole-core-and-two-workers.md)).
L’exécution `load` qui a suivi a montré que la requête du catalogue tenait Neo4j à 100 % ;
chaque correction ensuite a été suivie du même `load`, 50 utilisateurs pendant 15 minutes :

| Exécution                                                                                                                                                             | Ce qui était nouveau                                                                                                                                                             | Requêtes        | Échecs     | p95 API | p95 pages | Acceptées   | Seuils                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ---------- | ------- | --------- | ----------- | ---------------------------- |
| [`20261225-1448-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261225-1448-load-aca&from=1798210080000&to=1798211220000) | la liste des tâches n’attend plus son magasin ([#1538](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1538))                                                        | 19 375 (21,1/s) | **0,00 %** | 280 ms  | 105 ms    | 223 sur 223 | tous respectés               |
| [`20261224-1225-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261224-1225-load-aca&from=1798115100000&to=1798116180000) | l’UI avec un cœur entier par réplica ([ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md))                                                                            | 19 220 (21,2/s) | **0,00 %** | 717 ms  | 86 ms     | 214 sur 214 | tous respectés               |
| [`20261224-1004-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261224-1004-load-aca&from=1798106640000&to=1798107720000) | la requête du catalogue lit chaque liste séparément ([#1528](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1528))                                                  | 17 819 (19,6/s) | **0,00 %** | 984 ms  | 1,46 s    | 198 sur 198 | contrôles manqués            |
| [`20261223-0804-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0804-load-aca&from=1798013040000&to=1798014120000) | ADR-120, et les caches de [#1506](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1506) et [#1515](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1515) | 12 502 (13,7/s) | **0,00 %** | 21,2 s  | 379 ms    | 84 sur 84   | p95 API et contrôles manqués |

Avant ce `load`, le même matin,
[`20261223-0744-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0744-contracts-aca&from=1798011840000&to=1798012200000)
et
[`20261223-0750-contracts-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0750-contracts-stress-aca&from=1798012200000&to=1798013040000)
ont fait accepter chaque négociation, 87 et 655. La route d’API la plus lente qui reste est
`/api/tasks`. k6 est une seule adresse et l’ingress garde une adresse sur un seul réplica
de l’UI, si bien que ces exécutions mesurent un seul réplica. En une page :
[EDC 1.0.0 sous charge](../developer/edc-1-0-under-load.md) ; en entier :
[les mesures](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub).

### 2026-12-22 : pourquoi la négociation s’arrêtait à 0,71 par seconde

`contracts-stress` a été exécuté avec le traçage activé et l’IdentityHub à 0,5 vCPU, puis
six fois avec 1, 2 et 4 workers sur le plan de contrôle.

- Le temps passe à attendre entre les étapes d’une négociation, pas à exécuter les
  étapes : par défaut, l’EDC les traite avec un seul worker. L’IdentityHub n’est pas une
  limite ([la trace](2026-12-edc-1-0-measurements.md#the-trace-one-worker-for-every-negotiation-step)).
- 1 vCPU avec deux workers a fait accepter 539 négociations, contre 367 à 0,5 vCPU
  avec un seul. Quatre workers ont bloqué le hub à 10 utilisateurs
  ([les six exécutions](2026-12-edc-1-0-measurements.md#more-workers-on-azure)).

### 2026-12-21 : EDC 1.0.0, toute la suite et deux changements de mise à l’échelle

Les premières exécutions après le passage à la version finale d’EDC, et les premières exécutions `load`
et `stress` dans lesquelles les pages EDC effectuent un travail réel ; elles ne sont donc pas
comparables une à une avec celles d’octobre. Chaque exécution, la
comparaison et les goulets d’étranglement : [les mesures](2026-12-edc-1-0-measurements.md) ; en une page : [EDC 1.0.0 sous charge](../developer/edc-1-0-under-load.md) ([#1451](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1451)).

- La négociation de contrat ne monte pas en charge avec les utilisateurs : 0,71 accord par seconde
  avec le plan de contrôle à 0,5 vCPU, 0,96 à 1 vCPU. Le fetch NATS par défaut de l’EDC
  l’aggravait, le fetch d’une tâche à la fois reste donc.
- Dans les exécutions mixtes, le plan de contrôle est à 100 % à partir de 50 utilisateurs, Neo4j à
  100 % de 2 vCPU à partir d’environ 100. L’UI (49 % de six réplicas dans `stress`)
  et Postgres (41 % au plus) ne sont plus des limites.
- Les deux changements ont été annulés le soir même. 1 vCPU est revenu le 2026-12-23,
  avec l’ADR-120.

### 2026-11-11 au soir : des contrats avec transferts

Le scénario attend désormais chaque accord et transfère sur celui-ci. Deux exécutions sur
Azure,
[`20261111-1847-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1847-contracts-aca&from=1794422760000&to=1794423300000)
sur une pile froide et
[`20261111-1856-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1856-contracts-aca&from=1794423300000&to=1794423840000)
sur une pile chaude : 0 requête échouée, chaque négociation acceptée et chaque transfert
`STARTED` dans le connecteur (115 au total, 37 autres refusés faute d’autorisation de traitement de données,
tous sur la chaîne d’audit DSP), et les deux au-delà du SLO d’API (p95
1,37 s, 1,58 s). Le POST de transfert reste sous 1 s ; les appels lents sont
`GET /api/transfers`, qui lit les 200 processus de transfert les plus récents, et la
requête du catalogue. Détails dans
[dimensionnement de l’EDC sous charge](../developer/edc-sizing-under-load.md#transfers-under-load-the-evening-runs).

### 2026-11-11 : des contrats aux tailles de l’ADR-089

Les premières exécutions `contracts` qui ont réellement négocié, contre les applications Java de l’EDC
réduites de moitié par l’[ADR-089](../ADRs/ADR-089-the-java-edc-apps-shrink-to-what-they-use.md).
[`20261111-1232-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1232-contracts-aca&from=1794400260000&to=1794400800000)
a respecté chaque seuil : 559 requêtes, 0 échec, contrôles à 99,28 %, p95 775 ms.
Les deux exécutions précédentes avaient trouvé deux bogues dans le scénario (l’adresse DSP de compose,
puis une offre envoyée sans sa politique), et la première montre qu’aucune
exécution `contracts` d’octobre sur Azure n’avait négocié quoi que ce soit. Le rapport, avec le CPU et la mémoire
de chaque application EDC rapportés à sa nouvelle taille, est
[dimensionnement de l’EDC sous charge](../developer/edc-sizing-under-load.md).

### 2026-10-06 au soir : charge et stress après les corrections de la journée

Pile : Neo4j à 2 vCPU et 4 GiB ([ADR-056](../ADRs/ADR-056-neo4j-grows-to-2-vcpu-and-4-gib.md)), les vues du graphe limitées aux
30 événements d’accès les plus récents ([#580](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/580)), la boucle de nouvelles tentatives de l’agent d’intégration corrigée ([#581](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/581)),
le magasin de tâches sur le Flexible Server ([#589](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/589)).

| Exécution                                                                                                                                                                 | Utilisateurs      | Requêtes        | Échecs     | p95 global / API / pages / NLQ    | Verdict                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | --------------- | ---------- | --------------------------------- | ------------------------------------------------------------------------------ |
| [`20261006-2115-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-2115-load-aca&from=1791321300000&to=1791322320000)     | 50 pendant 15 min | 19 509 (21,5/s) | **0,00 %** | 146 ms / 155 ms / 43 ms / 217 ms  | chaque SLO respecté, contrôles à 99,97 %                                       |
| [`20261006-2140-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-2140-stress-aca&from=1791322800000&to=1791324300000) | 50 à 400, 20 min  | 81 518 (63,6/s) | **0,00 %** | 3,35 s / 3,53 s / 3,23 s / 4,93 s | SLO de latence dépassés à partir de 200 utilisateurs ; chaque réponse correcte |

Le plafond était l’UI : trois réplicas d’un demi-cœur à 99 % de CPU à partir de l’étape
à 400 utilisateurs, Neo4j à 0,82 de ses 2 cœurs et 2,66 GB sur 4 GiB, le
proxy à 0,06 cœur. Les erreurs dans les journaux venaient de l’UI qui appelait l’API de
gestion de l’EDC à une mauvaise adresse (environ 8 900 lignes 404 pendant l’exécution de stress),
adresse que [#648](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/648) fixe à chaque déploiement ; les pages EDC n’ont effectué aucun travail réel lors de ces exécutions,
si bien que le prochain `load` après cette correction fera bouger les chiffres.

Ce qui a changé en conséquence : l’[ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md),
un cœur entier par réplica de l’UI, jusqu’à six réplicas selon une règle de concurrence HTTP de
15, appliqué par [`scripts/azure/size-ui.sh`](../../scripts/azure/size-ui.sh) ; un déploiement attend désormais tant qu’une exécution est en cours
(`LOAD_TEST_RUNNING`), parce qu’une fusion le 2026-10-06 a redéployé l’UI et le
proxy au milieu d’une exécution.

### 2026-10-06 après-midi : la première exécution de stress jusqu’à 400 utilisateurs

| Exécution                                                                                                                                                                 | Utilisateurs      | Requêtes      | Échecs         | p95 API / pages / NLQ      | Verdict                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------- | -------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`20261006-1728-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1728-stress-aca&from=1791307740000&to=1791309060000) | 50 à 400          | 84 624 (66/s) | **0,00 %**     | 3,19 s / 2,8 s / 4,35 s    | toutes les étapes atteintes ; Neo4j n’a pas redémarré après l’[ADR-056](../ADRs/ADR-056-neo4j-grows-to-2-vcpu-and-4-gib.md)                                                                                                              |
| [`20261006-1455-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1455-load-aca&from=1791298500000&to=1791299520000)     | 50 pendant 15 min | 10 000+       | 0,03 %         | pages et API sous les SLO  | avec [#580](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/580) et [#579](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/579) déployés ; les deux chaînes d’audit intactes après l’exécution                   |
| [`20261006-1152-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1152-load-aca&from=1791287580000&to=1791288600000)     | 50 pendant 15 min |               | 0              | 151 ms au global           | avec [#576](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/576) ; exécutée à côté de la boucle de nouvelles tentatives de l’agent d’intégration ([#577](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/577)) |
| [`20261006-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-stress-aca&from=1791274440000&to=1791275580000)           | 50 à 400          |               | 2,1 % à la fin | `/api/graph` 64 s à la fin | abandonnée à environ 300 utilisateurs : Neo4j arrêté pour manque de mémoire (code de sortie 137)                                                                                                                                         |
| [`20261006-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-load-aca&from=1791273300000&to=1791274320000)               | 50 pendant 15 min |               | 0              |                            | la référence du matin à l’intérieur de l’environnement                                                                                                                                                                                   |

L’exécution de stress du matin a trouvé le plafond de Neo4j par la mémoire ; l’exécution de l’après-midi,
après [`size-neo4j.sh`](../../scripts/azure/size-neo4j.sh) (2 vCPU, 4 GiB, tas de 1,5 GiB, cache de pages de 1 GiB), a atteint
400 utilisateurs sans aucune requête échouée et a déplacé le plafond vers l’UI. Une exécution de charge
intermédiaire (`20261006-1359-load-aca`) a échoué sur la latence parce que l’agent
d’intégration relançait en arrière-plan une demande de justificatif bloquée trente fois par seconde
([#577](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/577)) ; la correction ([#581](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/581)) a été déployée avant les exécutions du soir.

### 2026-10-05 : la référence

Les premières exécutions contre le hub en production, depuis un ordinateur portable à Berlin, avec le
côté plateforme issu d’Azure Monitor : [la référence Azure](2026-10-baseline.md).
50 utilisateurs pendant 15 minutes ont réussi sans aucune requête échouée, mais avec un p95 de l’API de
1,8 s, avec `/api/graph` à 10 s ; les requêtes auditées ont atteint la limite de débit
du proxy (83,6 % de 429 avant [#534](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/534), 23,2 % après). Neo4j à 97 % de ses 2 GiB était
le premier plafond. La même suite contre [la pile compose](2026-10-05-local.md)
sur un ordinateur portable, à titre de comparaison : la charge respecte chaque SLO à 50 utilisateurs, le stress cède
entre 100 et 200 utilisateurs sur le CPU de l’UI.

![Tableau de bord Test de charge et de stress, 50 utilisateurs contre ehds.mabu.red le 2026-10-05](img/2026-10-05-load-azure.png)

## Où en est la plateforme

L’[évaluation de la préparation à la production d’octobre 2026](2026-10-production-readiness.md)
lit ces exécutions conjointement avec les travaux de sécurité et les ADR au regard des cadres
[Well-Architected](https://learn.microsoft.com/en-us/azure/well-architected/pillars) et [Cloud Adoption](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/), pilier par pilier : ce qui est en place,
ce qui reste ouvert, et ce qui sépare le démonstrateur d’une plateforme
exploitable.

## Ce que montre le tableau de bord

Le tableau de bord **Test de charge et de stress** ([`observability/grafana/dashboards-azure/load-stress-test.json`](../../observability/grafana/dashboards-azure/load-stress-test.json))
comporte trois lignes, chacune filtrée par le `testid` de l’exécution :

- **Load (k6): what the test is doing** : utilisateurs virtuels, requêtes par seconde,
  requêtes échouées, p95 par groupe (pages, API, NLQ), les points de terminaison les plus lents.
- **Server side: the proxy** : requêtes et p95 par route, refus dus à la limite de débit,
  les enregistrements de la chaîne d’audit par transaction, les lignes de journal de cette exécution.
- **Containers** : CPU et mémoire de l’UI, du proxy, de Neo4j, de Keycloak et des
  connecteurs, réplicas et crédits de rafale du Flexible Server.

Le tableau de bord **Contrats et transferts EDC** ([`mvhd-edc-dsp`](../operations/dashboards.md#contrats-et-transferts-edc)) suit les
négociations et les transferts qu’une exécution `contracts` fait passer par les connecteurs.
La manière de lire un résultat, hypothèse par hypothèse, est décrite dans le
[runbook](../knowledge/runbooks/load-and-stress-test.md).

## Les exécutions qui restent à faire

1. Le coût pour 1 000 requêtes, issu de [Cost Management](https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/overview-cost-management) sur la fenêtre
   de l’exécution `soak` du 2026-12-30.
2. Facultatif : de nombreuses connexions au même moment, pour trouver la limite de Keycloak. `signin`
   s’arrête à 50 par minute.

Chaque exécution pendant les heures de bureau, annoncée, l’une après l’autre ; un déploiement attend tant qu’une
exécution est en cours. La procédure est le [runbook](../knowledge/runbooks/load-and-stress-test.md) ;
les points ouverts sont suivis dans [#571](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/571).

## Reproduire

```bash
scripts/azure/run-load-test.sh load            # inside Azure, as a Container Apps job
ABORT_ON=failures scripts/azure/run-load-test.sh stress
load-tests/run.sh load azure                   # from a laptop, metrics to a local Grafana
```

Les sessions sont forgées pour dix utilisateurs par persona et transmises à la tâche sous forme de
secret ; rien de réel ne se connecte. La suite, ses scénarios et ses seuils sont
documentés dans [`load-tests/README.md`](../../load-tests/README.md).
