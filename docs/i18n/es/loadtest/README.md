---
source: docs/loadtest/README.md
sourceHash: a968d30fc0a58ca605aca0f9728382d4ea3446a6b81ffeb7ffa9115b7d898d2f
language: es
summary: Cada prueba de carga, estrés y picos contra el hub en producción y la pila de Compose, con su panel de Grafana, lo que encontró, lo que cambió por ello y las pruebas que faltan.
---

# Pruebas de carga, estrés y picos: resultados y cuadros de mando

Lo que hace bajo carga el hub en producción en <https://ehds.mabu.red>, medido
con la batería de [k6](https://github.com/grafana/k6/releases/tag/v2.3.0) de [`load-tests/`](../../load-tests/) y registrado en el
Grafana de la plataforma. Esta página es el índice: cada ejecución, lo que
encontró, lo que cambió a raíz de ella y las ejecuciones que quedan por
hacer. Los informes detallados están enlazados; el enlace al cuadro de mando de
una ejecución está en las tablas de esta página o en su informe. Las horas son UTC.

Los cuadros de mando requieren iniciar sesión en <https://grafana.ehds.mabu.red>
y solo muestran datos mientras la pila está en marcha (se detiene fuera del
horario de oficina, [ADR-053](../ADRs/ADR-053-everything-stops-off-hours.md)). Prometheus conserva las
series de k6 durante 90 días, también con la parada, así que un enlace funciona ese tiempo; las ejecuciones de octubre
y noviembre ya habían caducado con los 15 días anteriores. Cada enlace abre el cuadro de mando **Prueba de
carga y estrés** con el `testid` y el intervalo de tiempo de la ejecución; los
resúmenes en bruto de k6 están en el portátil que las ejecutó
(`load-tests/results/<testid>*`) y en las incidencias.

| Escenario          | Qué hace                                                            | Última ejecución en producción | Resultado                                                                                                                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `smoke`            | 1 usuario, 30 s, cada endpoint una vez                              | 2026-12-21, 15:01              | supera la prueba (EDC 1.0.0)                                                                                                                                                                                                                                                                  |
| `load`             | 50 usuarios, 15 min, la combinación de personas                     | 2026-12-25, 14:49              | **cumple todos los umbrales**: 19.375 peticiones, 0 fallidas, p95 de la API 280 ms, páginas 105 ms, NLQ 177 ms, las 223 negociaciones acordadas ([informe](2026-12-edc-1-0-measurements.md#the-task-list-without-its-store))                                                                  |
| `audited`          | 1 a 20 consultas NLQ en paralelo a través de la cadena de auditoría | 2026-10-05                     | supera la prueba tras [#534](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/534) y [#536](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/536) (límite de tasa por usuario)                                                                                          |
| `contracts`        | hasta 10 usuarios negociando y transfiriendo a través del EDC       | 2026-12-23, 07:44              | supera la prueba: 560 peticiones, 0 fallidas, p95 de la API 475 ms, las 87 negociaciones acordadas, p50 / p95 2,1 / 3,2 s ([informe](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub))                                                                                                |
| `contracts-stress` | 5, 10, 20, 40 usuarios negociando, 3 min cada etapa                 | 2026-12-23, 07:51              | 0 fallidas, p95 de la API 468 ms; las 655 negociaciones acordadas, p50 / p95 5,4 / 16,9 s, frente a 367 con el plano de control a 0,5 vCPU y un worker ([informe](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub))                                                                   |
| `stress`           | 50, 100, 200, 400 usuarios, interrupción ante peticiones fallidas   | 2026-12-29, 17:29              | **400 usuarios, 0 de 95.599 fallidas**; 167 peticiones/s con 400 usuarios y todavía en aumento; p95 de la API 724 ms, páginas 40 ms, NLQ 435 ms; las negociaciones hacen cola a partir de 200 usuarios ([informe](2026-12-edc-1-0-measurements.md#the-stress-run-again))                      |
| `spike`            | un salto repentino a muchos usuarios y vuelta atrás                 | 2026-12-29, 15:46              | 0 de 12.511 fallidas; p95 de la API 1,35 s y páginas 2,68 s, ambos por encima de sus objetivos; sesiones persistentes desactivadas, así que la carga llega a las seis réplicas de la UI ([informe](2026-12-edc-1-0-measurements.md#the-spike-with-sticky-sessions-off))                       |
| `soak`             | una carga constante durante dos horas                               | 2026-12-30, 09:23              | **cumple todos los umbrales**: 50 usuarios, 177.815 peticiones, 0,21 % fallidas en dos ráfagas breves de conexiones cortadas; p95 de la API 234 ms, páginas 43 ms, NLQ 166 ms, sin deriva; Postgres conserva sus créditos de ráfaga ([informe](2026-12-edc-1-0-measurements.md#the-soak-run)) |
| `signin`           | 5 a 50 inicios de sesión por minuto contra Keycloak                 | 2026-12-30, 22:41              | **cumple todos los umbrales**: los 130 inicios de sesión funcionaron, mediana 212 ms, p95 448 ms, el más lento 1,3 s ([más abajo](#2026-12-30-signin-130-inicios-de-sesión-reales-y-no-falla-ninguno))                                                                                        |
| `proxy`            | solo el proxy, 5 a 25 usuarios                                      | todavía no en producción       | necesita una tarea dentro del entorno; compose supera la prueba                                                                                                                                                                                                                               |

## Las ejecuciones en producción, de la más reciente a la más antigua

### 2026-12-30: `signin`, 130 inicios de sesión reales, y no falla ninguno

[`20261230-2240-signin-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261230-2240-signin-aca&from=1798670160000&to=1798671300000)
inició la sesión de un usuario de demostración a través de Keycloak 130 veces en siete minutos, subiendo
de 5 a 50 veces por minuto. Todos los inicios funcionaron. Un inicio de sesión completo son siete
peticiones, desde el token de inicio de sesión del hub hasta la sesión terminada:

|                                 |  Resultado | Objetivo |
| ------------------------------- | ---------: | -------: |
| Inicios de sesión que funcionan | 130 de 130 |     99 % |
| Mediana                         |     212 ms |          |
| p95                             |     448 ms |          |
| p99                             |     664 ms |          |
| El más lento                    |      1,3 s |      3 s |

El 77 % del tiempo de las peticiones es el propio inicio de sesión, la contraseña y las dos redirecciones
posteriores. Keycloak usó como máximo el 4 % de su único núcleo y la aplicación web el 11 %; ambos
se quedaron en una réplica. Postgres funcionó al 13 % de CPU y ganó créditos de ráfaga, de
110 a 112.

Así que Keycloak, con su única réplica, es un punto único de fallo, pero no un cuello de botella
con 50 inicios de sesión por minuto. La ejecución no muestra su límite: con menos de un inicio de
sesión por segundo, apenas se solaparon. k6 se ejecutó dentro del entorno de Azure
y no carga scripts ni imágenes, así que en el navegador de una persona tarda más.

### 2026-12-30: `soak`, dos horas sin perder velocidad

[`20261230-0922-soak-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261230-0922-soak-aca&from=1798622580000&to=1798629900000)
mantuvo 50 usuarios durante dos horas: 177.815 peticiones, todos los objetivos cumplidos y el último
cuarto de hora tan rápido como el primero. Postgres terminó con los créditos de ráfaga
con los que empezó. Fallaron 375 peticiones (0,21 %) en dos ráfagas de 15 y 10
segundos, cuando se restablecieron conexiones en la dirección pública del hub; la causa no se
conoce ([las mediciones](2026-12-edc-1-0-measurements.md#the-soak-run)).

### 2026-12-29: `stress` hasta 400 usuarios, y no falla nada

[`20261229-1726-stress-aca-nosticky`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1726-stress-aca-nosticky&from=1798565220000&to=1798566780000)
repitió las etapas del 2026-12-21, después de todas las correcciones desde entonces y con las sesiones
persistentes desactivadas: 95.599 peticiones, ninguna fallida. El rendimiento sube con cada etapa, hasta
167 peticiones por segundo con 400 usuarios, donde antes caía a 34. Los objetivos de la API, las páginas
y NLQ se cumplen en toda la ejecución. Las negociaciones de contratos son el primer
límite: las 769 se acordaron, pero con una mediana de 33 s con 200 usuarios y de 261 s
con 400. Neo4j y el plano de control alcanzan sus límites de CPU con 400
([las mediciones](2026-12-edc-1-0-measurements.md#the-stress-run-again)).

### 2026-12-29: `spike` con las sesiones persistentes desactivadas

`size-ui.sh` desactivó las sesiones persistentes de la UI a las 15:44, y
[`20261229-1535-spike-aca-nosticky`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1535-spike-aca-nosticky&from=1798559100000&to=1798559640000)
repitió la ejecución de las 13:10: 12.511 peticiones en lugar de 8.955, ninguna fallida, y
el p95 de la API bajó de 7,13 s a 1,35 s. La réplica de la UI más ocupada atendió el 29 % de las
peticiones en lugar del 81 %. Las páginas son lentas solo en el primer minuto, mientras arrancan más
réplicas. Las negociaciones siguen haciendo cola: las 117 se acordaron, con una mediana de
50 s ([las mediciones](2026-12-edc-1-0-measurements.md#the-spike-with-sticky-sessions-off)).

### 2026-12-29: `spike` de nuevo, y no falla nada

[`20261229-1307-spike-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261229-1307-spike-aca&from=1798549680000&to=1798550220000)
completó el salto de 10 a 200 usuarios: 8.955 peticiones, ninguna fallida. El
2026-12-21 se interrumpió a los 2 minutos por tiempos de espera agotados en `/api/catalog`. Todavía
no cumple sus objetivos de latencia, por dos razones: una réplica de la UI atendió el 81 % de las
peticiones y llegó al 98 % de su CPU, y 60 negociaciones iniciadas en 35
segundos se acordaron todas, pero tras una mediana de 87 s
([las mediciones](2026-12-edc-1-0-measurements.md#the-spike-again)).

### 2026-12-23 a 2026-12-25: cuatro correcciones, y una ejecución tras cada una

El plano de control pasó definitivamente a 1 vCPU y dos workers
([ADR-120](../ADRs/ADR-120-the-control-plane-gets-a-whole-core-and-two-workers.md)).
La ejecución `load` posterior mostró la consulta del catálogo manteniendo Neo4j al 100 %;
después de cada corrección siguió la misma `load`, 50 usuarios durante 15 minutos:

| Ejecución                                                                                                                                                             | Qué había de nuevo                                                                                                                                                             | Peticiones      | Fallidas   | p95 API | p95 páginas | Acordadas  | Umbrales                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- | ---------- | ------- | ----------- | ---------- | ------------------------------------------- |
| [`20261225-1448-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261225-1448-load-aca&from=1798210080000&to=1798211220000) | la lista de tareas ya no espera a su almacén ([#1538](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1538))                                                       | 19.375 (21,1/s) | **0,00 %** | 280 ms  | 105 ms      | 223 de 223 | todos cumplidos                             |
| [`20261224-1225-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261224-1225-load-aca&from=1798115100000&to=1798116180000) | la UI con un núcleo completo por réplica ([ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md))                                                                      | 19.220 (21,2/s) | **0,00 %** | 717 ms  | 86 ms       | 214 de 214 | todos cumplidos                             |
| [`20261224-1004-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261224-1004-load-aca&from=1798106640000&to=1798107720000) | la consulta del catálogo lee cada lista por separado ([#1528](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1528))                                               | 17.819 (19,6/s) | **0,00 %** | 984 ms  | 1,46 s      | 198 de 198 | comprobaciones no superadas                 |
| [`20261223-0804-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0804-load-aca&from=1798013040000&to=1798014120000) | ADR-120, y las cachés de [#1506](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1506) y [#1515](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1515) | 12.502 (13,7/s) | **0,00 %** | 21,2 s  | 379 ms      | 84 de 84   | p95 de la API y comprobaciones no superados |

Antes de esa `load`, la misma mañana,
[`20261223-0744-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0744-contracts-aca&from=1798011840000&to=1798012200000)
y
[`20261223-0750-contracts-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261223-0750-contracts-stress-aca&from=1798012200000&to=1798013040000)
acordaron todas las negociaciones, 87 y 655. La ruta de API más lenta que queda es
`/api/tasks`. k6 es una sola dirección y el ingress mantiene cada dirección en una réplica de la
UI, así que estas ejecuciones miden una sola réplica. En una página:
[EDC 1.0.0 bajo carga](../developer/edc-1-0-under-load.md); en detalle:
[las mediciones](2026-12-edc-1-0-measurements.md#adr-120-on-the-live-hub).

### 2026-12-22: por qué la negociación se detenía en 0,71 por segundo

`contracts-stress` se ejecutó con el trazado activado y el IdentityHub a 0,5 vCPU, y después
seis veces con 1, 2 y 4 workers en el plano de control.

- El tiempo se va esperando entre los pasos de una negociación, no en los
  pasos: EDC los procesa con un solo worker por defecto. El IdentityHub no es un
  límite ([la traza](2026-12-edc-1-0-measurements.md#the-trace-one-worker-for-every-negotiation-step)).
- 1 vCPU con dos workers acordó 539 negociaciones, frente a 367 con 0,5 vCPU
  y uno. Cuatro workers atascaron el hub con 10 usuarios
  ([las seis ejecuciones](2026-12-edc-1-0-measurements.md#more-workers-on-azure)).

### 2026-12-21: EDC 1.0.0, toda la batería y dos cambios de escalabilidad

Las primeras ejecuciones tras pasar a la versión final de EDC, y las primeras ejecuciones `load`
y `stress` en las que las páginas EDC hacen trabajo real, así que no son
comparables una a una con las de octubre. Cada ejecución, la
comparación y los cuellos de botella: [las mediciones](2026-12-edc-1-0-measurements.md); en una página: [EDC 1.0.0 bajo carga](../developer/edc-1-0-under-load.md) ([#1451](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1451)).

- La negociación de contratos no escala con los usuarios: 0,71 acuerdos por segundo
  con 0,5 vCPU en el plano de control, 0,96 con 1 vCPU. El fetch de NATS por defecto de EDC
  lo empeoraba, así que se mantiene el fetch de una tarea.
- En las ejecuciones mixtas, el plano de control está al 100 % a partir de 50 usuarios y Neo4j al
  100 % de 2 vCPU a partir de unos 100. La UI (49 % de seis réplicas en `stress`)
  y Postgres (41 % como máximo) ya no son límites.
- Ambos cambios se revirtieron la misma tarde-noche. 1 vCPU volvió el 2026-12-23,
  con el ADR-120.

### 2026-11-11 por la tarde-noche: contratos con transferencias

El escenario ahora espera cada acuerdo y transfiere con él. Dos ejecuciones en
Azure,
[`20261111-1847-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1847-contracts-aca&from=1794422760000&to=1794423300000)
con la pila en frío y
[`20261111-1856-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1856-contracts-aca&from=1794423300000&to=1794423840000)
con la pila en caliente: 0 peticiones fallidas, todas las negociaciones acordadas y todas las transferencias
en `STARTED` en el conector (115 en total, otras 37 rechazadas por falta de permiso,
todas en la cadena de auditoría de DSP), y ambas por encima del SLO de la API (p95
1,37 s, 1,58 s). El POST de transferencia se mantiene por debajo de 1 s; las llamadas lentas son
`GET /api/transfers`, que lee los 200 procesos de transferencia más recientes, y la
petición del catálogo. Detalles en
[dimensionamiento de EDC bajo carga](../developer/edc-sizing-under-load.md#transfers-under-load-the-evening-runs).

### 2026-11-11: contratos con los tamaños del ADR-089

Las primeras ejecuciones `contracts` que negociaron de verdad, contra las aplicaciones EDC en Java
reducidas a la mitad por el [ADR-089](../ADRs/ADR-089-the-java-edc-apps-shrink-to-what-they-use.md).
[`20261111-1232-contracts-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261111-1232-contracts-aca&from=1794400260000&to=1794400800000)
cumplió todos los umbrales: 559 peticiones, 0 fallidas, comprobaciones 99,28 %, p95 775 ms.
Las dos ejecuciones anteriores encontraron dos errores en el escenario (la dirección DSP de compose
y, después, una oferta enviada sin su política), y la primera de ellas demuestra que ninguna
ejecución `contracts` de octubre en Azure negoció nada. El informe, con la CPU y la memoria de cada
aplicación EDC frente a su nuevo tamaño, es
[dimensionamiento de EDC bajo carga](../developer/edc-sizing-under-load.md).

### 2026-10-06 por la tarde-noche: carga y estrés tras las correcciones del día

Pila: Neo4j con 2 vCPU y 4 GiB ([ADR-056](../ADRs/ADR-056-neo4j-grows-to-2-vcpu-and-4-gib.md)), las vistas del grafo limitadas a los
30 eventos de acceso más recientes ([#580](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/580)), el bucle de reintentos del agente
de incorporación corregido ([#581](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/581)), el almacén de tareas en el Flexible Server
([#589](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/589)).

| Ejecución                                                                                                                                                                 | Usuarios          | Peticiones      | Fallidas   | p95 todo / API / páginas / NLQ    | Veredicto                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | --------------- | ---------- | --------------------------------- | ---------------------------------------------------------------------------------- |
| [`20261006-2115-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-2115-load-aca&from=1791321300000&to=1791322320000)     | 50 durante 15 min | 19.509 (21,5/s) | **0,00 %** | 146 ms / 155 ms / 43 ms / 217 ms  | se cumplieron todos los SLO, comprobaciones 99,97 %                                |
| [`20261006-2140-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-2140-stress-aca&from=1791322800000&to=1791324300000) | 50 a 400, 20 min  | 81.518 (63,6/s) | **0,00 %** | 3,35 s / 3,53 s / 3,23 s / 4,93 s | SLO de latencia superados a partir de 200 usuarios; todas las respuestas correctas |

El techo fue la UI: tres réplicas de medio núcleo al 99 % de CPU a partir de
la etapa de 400 usuarios, Neo4j con 0,82 de sus 2 núcleos y 2,66 GB de 4 GiB,
el proxy con 0,06 núcleos. Los errores de los registros eran la UI llamando a
la API de gestión del EDC en la dirección equivocada (unas 8.900 líneas 404 en
la ejecución de estrés), que [#648](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/648) fija en cada despliegue; las páginas EDC no
hicieron trabajo real en estas ejecuciones, por lo que la siguiente `load`
posterior a esa corrección cambiará las cifras.

Lo que cambió a raíz de ello: el [ADR-061](../ADRs/ADR-061-the-ui-scales-out-on-whole-cores.md),
un núcleo completo por réplica de la UI, hasta seis réplicas con una regla de
concurrencia HTTP de 15, aplicado por [`scripts/azure/size-ui.sh`](../../scripts/azure/size-ui.sh); ahora un
despliegue espera mientras hay una ejecución en curso (`LOAD_TEST_RUNNING`),
porque una fusión del 2026-10-06 volvió a desplegar la UI y el proxy en mitad
de una ejecución.

### 2026-10-06 por la tarde: la primera ejecución de estrés hasta 400 usuarios

| Ejecución                                                                                                                                                                 | Usuarios          | Peticiones    | Fallidas       | p95 API / páginas / NLQ             | Veredicto                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------- | -------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`20261006-1728-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1728-stress-aca&from=1791307740000&to=1791309060000) | 50 a 400          | 84.624 (66/s) | **0,00 %**     | 3,19 s / 2,8 s / 4,35 s             | se alcanzaron todas las etapas; Neo4j no se reinició tras el [ADR-056](../ADRs/ADR-056-neo4j-grows-to-2-vcpu-and-4-gib.md)                                                                                                   |
| [`20261006-1455-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1455-load-aca&from=1791298500000&to=1791299520000)     | 50 durante 15 min | más de 10.000 | 0,03 %         | páginas y API por debajo de los SLO | con [#580](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/580) y [#579](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/579) desplegados; ambas cadenas de auditoría intactas tras la ejecución     |
| [`20261006-1152-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-1152-load-aca&from=1791287580000&to=1791288600000)     | 50 durante 15 min |               | 0              | 151 ms en total                     | con [#576](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/576); se ejecutó junto al bucle de reintentos del agente de incorporación ([#577](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/577)) |
| [`20261006-stress-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-stress-aca&from=1791274440000&to=1791275580000)           | 50 a 400          |               | 2,1 % al final | `/api/graph` 64 s al final          | interrumpida en torno a 300 usuarios: Neo4j terminado por falta de memoria (código de salida 137)                                                                                                                            |
| [`20261006-load-aca`](https://grafana.ehds.mabu.red/d/mvhd-load-test/load-and-stress-test?var-testid=20261006-load-aca&from=1791273300000&to=1791274320000)               | 50 durante 15 min |               | 0              |                                     | la referencia de la mañana dentro del entorno                                                                                                                                                                                |

La ejecución de estrés de la mañana encontró el techo de Neo4j por la memoria;
la ejecución de la tarde, después de [`size-neo4j.sh`](../../scripts/azure/size-neo4j.sh) (2 vCPU, 4 GiB, heap de
1,5 GiB, caché de páginas de 1 GiB), alcanzó 400 usuarios sin ninguna petición
fallida y desplazó el techo a la UI. Una ejecución de carga intermedia
(`20261006-1359-load-aca`) falló por latencia porque el agente de
incorporación estaba reintentando en segundo plano una petición de credencial
bloqueada treinta veces por segundo ([#577](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/577)); la corrección ([#581](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/581)) se publicó
antes de las ejecuciones de la tarde-noche.

### 2026-10-05: la referencia

Las primeras ejecuciones contra el hub en producción, desde un portátil en
Berlín, con la vista de la plataforma desde Azure Monitor: [la referencia en Azure](2026-10-baseline.md).
50 usuarios durante 15 minutos superaron la prueba sin ninguna petición
fallida, pero con un p95 de la API de 1,8 s, con `/api/graph` en 10 s; las
consultas auditadas chocaron con el límite de tasa del proxy (83,6 % de 429
antes de [#534](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/534), 23,2 % después). Neo4j al 97 % de sus 2 GiB fue el primer
techo. La misma batería contra [la pila de compose](2026-10-05-local.md) en
un portátil, a modo de comparación: la carga cumple todos los SLO con 50
usuarios y el estrés se rompe entre 100 y 200 usuarios por la CPU de la UI.

![Cuadro de mando de prueba de carga y estrés, 50 usuarios contra ehds.mabu.red el 2026-10-05](img/2026-10-05-load-azure.png)

## Dónde se encuentra la plataforma

La [evaluación de preparación para producción de octubre de 2026](2026-10-production-readiness.md)
lee estas ejecuciones junto con el trabajo de seguridad y los ADR conforme al
[Well-Architected](https://learn.microsoft.com/en-us/azure/well-architected/pillars) Framework y al [Cloud Adoption](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/) Framework, pilar por pilar: lo
que está implantado, lo que está abierto y lo que separa al demostrador de una
plataforma operable.

## Lo que muestra el cuadro de mando

El cuadro de mando **Prueba de carga y estrés** ([`observability/grafana/dashboards-azure/load-stress-test.json`](../../observability/grafana/dashboards-azure/load-stress-test.json))
tiene tres filas, cada una filtrada por el `testid` de la ejecución:

- **Load (k6): what the test is doing**: usuarios virtuales, peticiones por
  segundo, peticiones fallidas, p95 por grupo (páginas, API, NLQ), los
  endpoints más lentos.
- **Server side: the proxy**: peticiones y p95 por ruta, rechazos por límite
  de tasa, los registros por transacción de la cadena de auditoría, las líneas
  de registro de esta ejecución.
- **Containers**: CPU y memoria de la UI, el proxy, Neo4j, Keycloak y los
  conectores, réplicas y los créditos de ráfaga del Flexible Server.

El cuadro de mando **Contratos y transferencias EDC** ([`mvhd-edc-dsp`](../operations/dashboards.md#contratos-y-transferencias-edc)) sigue
las negociaciones y transferencias que una ejecución `contracts` impulsa a
través de los conectores. Cómo leer un resultado, hipótesis por hipótesis, se
explica en el [runbook](../knowledge/runbooks/load-and-stress-test.md).

## Las ejecuciones que quedan por hacer

1. El coste por 1.000 peticiones, según [Cost Management](https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/overview-cost-management) durante la ventana de
   la ejecución `soak` del 2026-12-30.
2. Opcional: muchos inicios de sesión en el mismo momento, para encontrar el límite de Keycloak. `signin`
   se detiene en 50 por minuto.

Cada ejecución dentro del horario de oficina, anunciada, una a una; un despliegue espera mientras hay una
ejecución en curso. El procedimiento es el [runbook](../knowledge/runbooks/load-and-stress-test.md);
los puntos abiertos se siguen en [#571](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/571).

## Reproducir

```bash
scripts/azure/run-load-test.sh load            # inside Azure, as a Container Apps job
ABORT_ON=failures scripts/azure/run-load-test.sh stress
load-tests/run.sh load azure                   # from a laptop, metrics to a local Grafana
```

Las sesiones se generan para diez usuarios por persona y se entregan a la
tarea como un secreto; no inicia sesión nada real. La batería, sus escenarios
y sus umbrales están documentados en [`load-tests/README.md`](../../load-tests/README.md).
