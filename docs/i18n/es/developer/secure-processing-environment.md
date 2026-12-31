---
source: docs/developer/secure-processing-environment.md
sourceHash: 801d8bf6942254037b048c3ce2866a92bdc76ced47eb2971050b43134a39c21b
language: es
summary: "Cómo construye el hub el entorno de tratamiento seguro del art. 73 a partir de contenedores confidenciales: los dos espacios de trabajo SPE en ACI con AMD SEV-SNP, el Trustee que ejecuta el organismo de acceso, cómo obtiene un espacio de trabajo su clave, qué recorre una consulta federada, cómo ejecutarlo en un portátil y qué falta por hacer."
---

# El entorno de tratamiento seguro (SPE) y sus contenedores confidenciales

Un usuario de datos nunca recibe las filas de los pacientes. Formula una
pregunta, la pregunta se ejecuta dentro de un **entorno de tratamiento seguro**
(SPE) junto a los datos, y solo vuelven los agregados que superan los controles
de salida (Reglamento (UE) 2025/327, [art. 73](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_73)). Esta página explica cómo construye
el hub ese entorno a partir de contenedores confidenciales, de modo que la
afirmación "tampoco el operador puede leer los datos" se apoye en el hardware y
no en la confianza. Cubre qué se ejecuta dónde, cómo obtiene un espacio de
trabajo su clave, qué recorre una consulta, cómo ejecutarlo en un portátil y
qué falta por hacer.

Las decisiones son [ADR-037](../ADRs/ADR-037-secure-processing-environment-confidential-computing.md)
(el patrón), [ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md)
(el diseño), [ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)
(el despliegue en Azure) y [ADR-072](../ADRs/ADR-072-spe-workspaces-start-on-demand.md)
(arranque bajo demanda). El paso a paso del operador está en el runbook
[Atestación del SPE en Azure](../knowledge/runbooks/spe-attestation-azure.md).

> **Nuestra posición sobre el proyecto de acto de ejecución.** El proyecto de la Comisión
> (Ares(2026)10903532) construye un SPE como una copia por permiso de datos: una instancia
> nueva, una zona de preparación, una carga por parte del organismo de acceso y una eliminación
> que demostrar, para cada permiso. Eso hace que los SPE sean caros de operar, y deja fuera
> lo que los espacios de datos ya tienen: identidades de organizaciones y de cargas de trabajo,
> eIDAS 2.0 y permisos legibles por máquina. El hub construye en su lugar confianza cero, con
> un espacio de trabajo atestado por tenedor de datos, y cada permiso como una vista gobernada,
> una clave y un ámbito de registro dentro de él ([ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md), aceptado). La sección 11 enumera los
> puntos claros que construimos primero. Nuestras observaciones a la Comisión están en
> [#1225](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1225).

## 1. La idea en un párrafo

Cada uno de los dos tenedores de datos tiene un **espacio de trabajo**: SPE-1
para AlphaKlinik Berlin, SPE-2 para Limburg Medical Centre. Un espacio de trabajo
es un grupo de contenedores confidencial: la CPU cifra su memoria ([AMD SEV-SNP](https://docs.kernel.org/arch/x86/amd-memory-encryption.html#secure-nested-paging-snp))
y firma un informe de exactamente lo que se arrancó en él. Los datos del espacio
de trabajo llegan sellados, y la clave la guarda un **Trustee** que ejecuta el
organismo de acceso a datos de salud (MedReg DE). Trustee solo entrega la clave
cuando el informe firmado demuestra que el espacio de trabajo ejecuta el código
para el que se concedió el permiso de datos. **Sin clave no hay datos**: una
imagen, un comando o una variable de entorno distintos dan otro hash de
política, y la clave se queda donde está.

## 2. El framework: CNCF Confidential Containers (CoCo)

El SPE se basa en [Confidential Containers](https://confidentialcontainers.org/) (CoCo),
[proyecto en incubación de la CNCF](https://www.cncf.io/blog/2026/07/22/confidential-containers-becomes-a-cncf-incubating-project/) desde julio de 2026. CoCo ejecuta
contenedores dentro de TEE de hardware y solo entrega secretos a las cargas
de trabajo que demuestran lo que son ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md), decisión 1). CoCo
tiene tres partes; el hub usa hoy dos de ellas:

| Parte de CoCo                                                                            | Qué es                                                                                                                                                                                                                                                                                                                                                                                                                                    | Usada aquí                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **[Trustee](https://github.com/confidential-containers/trustee)**                        | El servicio de intermediación de claves ([KBS](https://github.com/confidential-containers/trustee/tree/v0.22.0/kbs)), el servicio de atestación ([AS](https://github.com/confidential-containers/trustee/tree/v0.22.0/attestation-service)) y el servicio de valores de referencia ([RVPS](https://github.com/confidential-containers/trustee/tree/v0.22.0/rvps)): verifica la evidencia de un TEE y entrega secretos según una política. | Sí, [v0.22.0](https://github.com/confidential-containers/trustee/releases/tag/v0.22.0), gestionado por el organismo de acceso: la app de ACA `mvhd-trustee` en Azure y el servicio `trustee` de [`docker-compose.trustee.yml`](../../docker-compose.trustee.yml#L61) en local.                                                                                                                                                                                                               |
| **[Componentes invitados](https://github.com/confidential-containers/guest-components)** | Lo que se ejecuta dentro del TEE para reunir la evidencia y hablar con Trustee: los [atestadores](https://github.com/confidential-containers/guest-components/tree/v0.22.0/attestation-agent/attester) y [`kbs-client`](https://github.com/confidential-containers/trustee/tree/v0.22.0/tools/kbs-client).                                                                                                                                | Sí: el contenedor de inicio `spe-unlock` usa `kbs-client` con el atestador SEV-SNP, parcheado para pedir a ACI el informe simple ([`kbs-client.aci.Dockerfile`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/services/spe-loader/kbs-client.aci.Dockerfile)).                                                                                                                                                                                                            |
| **Entorno de ejecución [Kata Containers](https://katacontainers.io/)**                   | Arranca cada pod en su propia microVM confidencial, mediante una [`RuntimeClass`](https://kubernetes.io/docs/concepts/containers/runtime-class/) de Kubernetes o como [peer pods](https://github.com/confidential-containers/cloud-api-adaptor) en una nube.                                                                                                                                                                              | No en Azure: la política del tenant rechazó AKS y las pruebas de Azure de los peer pods están desactivadas. En su lugar, los grupos de contenedores confidenciales de ACI aportan la VM de utilidad SEV-SNP ([ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)). En un Mac, Kata es una comprobación local opcional del entorno de ejecución ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision), M2). |

Así, en Azure el aislamiento lo aporta ACI, y la decisión de confianza (qué
carga de trabajo recibe una clave) el Trustee de CoCo. Pasar más adelante a
Kata en Kubernetes cambia el entorno de ejecución y el generador de políticas
([`genpolicy`](https://github.com/kata-containers/kata-containers/tree/main/src/tools/genpolicy) en lugar de [`az confcom`](https://learn.microsoft.com/en-us/cli/azure/confcom)), no Trustee, el permiso ni su hash de
política.

## 3. Términos

| Término                                                                                                                                                            | Qué es                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Computación confidencial**                                                                                                                                       | Ejecutar código en un entorno de ejecución de confianza (TEE) cuya memoria no pueden leer ni el host, ni el hipervisor, ni el operador de la nube.                                                                                                                                                                                    |
| **[AMD SEV-SNP](https://docs.kernel.org/arch/x86/amd-memory-encryption.html#secure-nested-paging-snp)**                                                            | El TEE que usan los espacios de trabajo (EPYC 9V74, Genoa). Cifra la memoria de la VM y produce un informe de atestación firmado con una clave cuya cadena llega hasta AMD. No se usa Intel TDX.                                                                                                                                      |
| **Contenedor confidencial**                                                                                                                                        | Un grupo de contenedores que se ejecuta dentro de su propia VM de utilidad SEV-SNP. En Azure: un grupo de [Azure Container Instances](https://learn.microsoft.com/en-us/azure/container-instances/container-instances-confidential-overview) (ACI) con `sku: Confidential`.                                                           |
| **[ccePolicy](https://learn.microsoft.com/en-us/azure/container-instances/container-instances-confidential-overview#confidential-computing-enforcement-policies)** | La política de aplicación de computación confidencial de un grupo de ACI: las imágenes por digest, los comandos, el entorno y los montajes que pueden ejecutarse. Se genera con [`az confcom acipolicygen`](https://learn.microsoft.com/en-us/cli/azure/confcom#az-confcom-acipolicygen).                                             |
| **HOST_DATA**                                                                                                                                                      | Un campo del informe SEV-SNP que se fija al arrancar. ACI pone ahí el [SHA-256](https://csrc.nist.gov/pubs/fips/180-4/upd1/final) de la ccePolicy, de modo que el hardware garantiza con qué política arrancó el grupo.                                                                                                               |
| **Hash de política**                                                                                                                                               | Ese SHA-256, registrado en el permiso (`HDABApproval.policyHash`) y en la política de recursos de Trustee. Vincula un permiso a una carga de trabajo exacta.                                                                                                                                                                          |
| **Trustee**                                                                                                                                                        | El intermediario de claves de [CNCF Confidential Containers](https://confidentialcontainers.org/): KBS (servicio intermediario de claves), AS (servicio de atestación) y RVPS (valores de referencia). Versión [v0.22.0](https://github.com/confidential-containers/trustee/releases/tag/v0.22.0), lo ejecuta el organismo de acceso. |
| **Valores de referencia**                                                                                                                                          | Aquello con lo que Trustee compara el informe: la medición de arranque de la VM de utilidad de Microsoft y el TCB mínimo (versiones de firmware y microcódigo).                                                                                                                                                                       |
| **Extracto sellado**                                                                                                                                               | La mitad de los pacientes sintéticos que corresponde a un espacio de trabajo, formato `mvhd-spe-extract/1`: líneas JSON, comprimidas con gzip, cifradas con [AES-256-GCM](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf) bajo una clave nueva por permiso.                                            |

## 4. Dónde se ejecuta y qué demuestra cada lugar

El diseño es el mismo en todas partes; lo que cambia es si un hardware real
firma la evidencia. La UI dice cuál es el caso con una de tres etiquetas
([`ui/src/lib/spe.ts`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/ui/src/lib/spe.ts)),
y nunca afirma más de lo que muestra la evidencia ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision), decisión 5).

| Dónde                                | Qué es real                                                                                                                                                                                                                                      | Etiqueta                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------- |
| **Portátil, CI, demo estática**      | Trustee, el hash del permiso en su política, la entrega de la clave, el extracto sellado, Neo4j cargándolo, el registro de auditoría. La evidencia procede del atestador de ejemplo de Trustee, porque un portátil no tiene TEE.                 | "Simulated attestation"           |
| **Azure, nivel de nodo (A1)**        | Hardware SEV-SNP con arranque medido, pero sin saber qué contenedor se ejecutó. No desplegado.                                                                                                                                                   | "Attested: SEV-SNP node"          |
| **Azure, por carga de trabajo (A2)** | Contenedores confidenciales de ACI en westeurope: el hardware comprueba la política de cada carga de trabajo. Funcionó de principio a fin el 2 de noviembre de 2026 ([#774](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/774)). | "Attested: confidential workload" |

Los nodos `SPESession` sembrados en el grafo del Trust Center
([`neo4j/seed-trust-center.cypher`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/neo4j/seed-trust-center.cypher))
llevan `simulated: true`; ilustran el modelo y no son evidencia.

## 5. Las piezas en Azure

| Pieza                     | Recurso de Azure                                                                   | Qué hace                                                                                                                                           |
| ------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| SPE-1, AlphaKlinik Berlin | Grupo de ACI `mvhd-spe-1`, `sku: Confidential`, westeurope                         | el contenedor de inicialización `spe-unlock` realiza la atestación y obtiene la clave; `neo4j` guarda los datos; el sidecar `spe-ingest` los carga |
| SPE-2, Limburg MC         | Grupo de ACI `mvhd-spe-2`, misma forma                                             | lo mismo, con la otra mitad de los pacientes sintéticos                                                                                            |
| Trustee (MedReg DE)       | App de ACA `mvhd-trustee`, job `mvhd-trustee-admin`                                | verifica la evidencia SEV-SNP frente a la cadena de AMD, los valores de referencia y HOST_DATA, y después entrega `default/spe-<n>/extract-key`    |
| Estado de Trustee         | Recursos compartidos de archivos `trustee-keys`, `trustee-data`                    | clave de administración, clave de tokens, políticas, valores de referencia, claves de los extractos. Nunca el Key Vault del hub                    |
| Extractos sellados        | Recurso compartido `spe-extracts`, integrado en la imagen `mvhd-spe-loader-spe<n>` | solo texto cifrado; el digest del extracto forma parte del hash de política                                                                        |
| Federación y auditoría    | App de ACA `mvhd-neo4j-proxy`                                                      | envía las preguntas federadas a los espacios de trabajo, aplica los controles de salida y añade sus eventos `spe.*` a la cadena de auditoría       |

La plantilla del grupo es
[`scripts/azure/aci/spe-workspace.template.json`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/scripts/azure/aci/spe-workspace.template.json).
Todo lo demás del hub sigue en Azure Container Apps (ACA), que todavía no tiene
un perfil de carga de trabajo confidencial en una región de la UE. Se valoraron
[Azure Attestation](https://learn.microsoft.com/en-us/azure/attestation/overview) y la [entrega segura de claves de Key Vault](https://learn.microsoft.com/en-us/azure/confidential-computing/concept-skr-attestation), y deliberadamente
**no** están en el camino de la clave: quien decide quién recibe una clave es el
organismo de acceso, no el operador de la nube ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision), decisión 1; [ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md#alternatives-considered),
"Alternatives considered").

## 6. La cadena de confianza

```mermaid
sequenceDiagram
    participant HDAB as Organismo de acceso (MedReg DE)
    participant T as Trustee
    participant W as Espacio de trabajo (ACI, SEV-SNP)
    participant CPU as AMD SEV-SNP
    HDAB->>T: hash de política del permiso, valores de referencia, clave del extracto
    W->>CPU: arranque con la ccePolicy
    CPU-->>W: informe firmado por AMD, HOST_DATA = SHA-256(ccePolicy)
    W->>T: spe-unlock envía el informe
    T->>T: firma de AMD (VCEK), medición de arranque, TCB mínimo, HOST_DATA = hash de política
    alt se cumplen todas las comprobaciones
        T-->>W: clave del extracto
        W->>W: descifra en memoria, carga Neo4j, borra el texto en claro
    else falla alguna comprobación
        T-->>W: rechazada (código de salida 3)
        W->>W: Neo4j arranca vacío, se registra el rechazo
    end
```

1. **El permiso fija la carga de trabajo.** [`21-aci-confidential-spe.sh --policy`](../../scripts/azure/21-aci-confidential-spe.sh)
   genera la ccePolicy a partir de la plantilla. Su SHA-256 se escribe en el
   permiso (`HDABApproval`) y en la política de recursos de Trustee
   ([`trustee/policies/resource-azure.rego.tmpl`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/trustee/policies/resource-azure.rego.tmpl)).
2. **El hardware la garantiza.** ACI arranca el grupo en una VM de utilidad
   SEV-SNP y pone el hash de la política en HOST_DATA del informe firmado.
3. **Trustee comprueba cuatro cosas:** la firma hasta AMD ([VCEK](https://kdsintf.amd.com/) del servicio
   de distribución de claves de AMD), la medición de arranque de la VM de
   utilidad frente a un valor de referencia fijado, el TCB frente a un mínimo
   por componente
   ([ADR-073](../ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md),
   [`attestation-ear-cpu.rego`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/trustee/policies/attestation-ear-cpu.rego)),
   y HOST_DATA frente al hash del permiso.
4. **Solo entonces sale la clave de Trustee.** Sin un valor de referencia
   fijado, la política rechaza: no existe "desbloquear en el primer uso".

Los secretos no viajan en la política. Llegan al grupo a través de su volumen
de secretos, de modo que rotar uno no cambia el hash.

Lo que cubre el hash está fijado por una comprobación, un cambio cada vez
([ADR-105](../ADRs/ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md)
Context):

| Cambio en la plantilla                                            | HOST_DATA |
| ----------------------------------------------------------------- | --------- |
| Otro digest de imagen                                             | cambia    |
| Otro valor de entorno                                             | cambia    |
| El `client_auth` de Bolt de Neo4j, de `OPTIONAL` a `REQUIRE`      | cambia    |
| La dirección de enlace de Neo4j `127.0.0.1`, cambiada o eliminada | cambia    |
| Otro contenido del volumen de secretos                            | el mismo  |
| Otro puerto expuesto                                              | el mismo  |

[`scripts/check-confcom-measurement.sh`](../../scripts/check-confcom-measurement.sh)
ejecuta `az confcom acipolicygen` sobre una copia de la plantilla que usa imágenes
públicas. Usa las versiones de la CLI az y de confcom que fija la fase 21, se ejecuta en
el contenedor azure-cli (confcom no admite macOS) y no necesita iniciar sesión en Azure. Falla
cuando una fila mide otra cosa, incluidas las filas "el mismo", de modo que se detecta un confcom
que empiece a medir secretos o puertos. La plantilla todavía no fija
la dirección de enlace ([ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)
paso 3), así que la copia la añade.

## 7. Dentro de un espacio de trabajo

Cada grupo tiene tres contenedores, construidos a partir de
[`services/spe-loader`](https://github.com/ma3u/MinimumViableHealthDataspacev2/tree/main/services/spe-loader):

- **`spe-unlock`** (contenedor de inicialización): realiza la atestación con
  `kbs-client` compilado con la función `snp-attester`, obtiene la clave y
  descifra el extracto en el volumen `emptyDir` `work`. Con el mismo token obtiene la clave
  TLS de Bolt del espacio de trabajo, creada junto a Trustee y guardada allí, y la escribe en el
  volumen en memoria `bolt-tls` desde el que Neo4j sirve Bolt; sin él, una
  clave desechable y ningún dato ([ADR-105](../ADRs/ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md)).
  También escribe en `bolt-tls/trusted` quién puede conectarse a Bolt: la CA del SPE,
  para el certificado de cliente del coordinador, y un certificado de cliente autofirmado
  que genera en cada arranque para `spe-ingest`, cuya clave va solo al
  volumen en memoria `loader-tls` ([ADR-106](../ADRs/ADR-106-bolt-requires-the-coordinators-client-certificate.md)). La JVM de Neo4j
  rechaza un certificado cuyo extendedKeyUsage sea solo `serverAuth`, así que el
  certificado propio de un espacio de trabajo no puede hacerse pasar por un cliente.
- **`neo4j`**: [Neo4j 5.26](https://neo4j.com/release-notes/database/neo4j-5/) Community, [1,5 vCPU](../../scripts/azure/aci/spe-workspace.template.json#L166) y 4 GiB, almacén en el volumen
  `emptyDir` `neo4j-data`, Bolt con TLS obligatorio, HTTP desactivado. Neo4j **no es
  un almacén de larga duración**: guarda los datos solo en memoria y en
  almacenamiento efímero dentro del TEE. Hay un espacio de trabajo por tenedor de datos,
  y cada permiso tiene su ámbito dentro de él, sin un espacio de trabajo propio
  ([ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md), que sustituye la decisión 3 del [ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision)).
- **`spe-ingest`** (sidecar): carga el extracto, aplica
  [`neo4j/init-schema.cypher`](../../neo4j/init-schema.cypher) y el registro del SPE en HealthDCAT-AP, borra el
  texto en claro, registra la atestación y sigue en marcha como la
  **pasarela** del espacio de trabajo: `POST /federated/run` en el puerto 8443, con TLS
  mutuo sobre la clave que Trustee entregó
  ([`gateway.ts`](../../services/spe-loader/src/gateway.ts),
  [ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)
  decisión 2). Acepta un solo cliente, el coordinador, cuyo certificado firmó la
  CA del SPE; la CA es un valor de entorno del contenedor, así que está en
  la ccePolicy y en el hash de política. Un espacio de trabajo rechazado tiene una clave desechable,
  así que ningún coordinador completa un handshake con él.

**Los datos.** Cada espacio de trabajo recibe aproximadamente la mitad de los pacientes sintéticos del hub, elegidos por un hash del identificador del paciente ([ADR-125](../ADRs/ADR-125-a-shared-datasets-patients-are-shared-out-by-a-hash-of-their-id.md)): los registros FHIR ([Patient](https://hl7.org/fhir/R4/patient.html), [Condition](https://hl7.org/fhir/R4/condition.html), [Observation](https://hl7.org/fhir/R4/observation.html) y el
resto), la persona [OMOP CDM](https://ohdsi.github.io/CommonDataModel/cdm54.html#person) correspondiente con sus registros y los conceptos
con los que están codificados. Quedan fuera los pacientes de sandbox y los de
la app Klarbefund. La etiqueta `OptedOut` de un paciente viaja con los datos
([art. 71](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_71)).

**Detener es borrar.** Los almacenes viven en memoria, así que detener o
eliminar un grupo pierde todas las filas. Cada arranque vuelve a realizar la
atestación y vuelve a cargar. Una trampa: [`az container restart`](https://learn.microsoft.com/en-us/cli/azure/container#az-container-restart) no vuelve a
ejecutar el contenedor de inicialización, de modo que un grupo reiniciado nunca
vuelve a preguntar a Trustee; deténgalo y arránquelo en su lugar
([`docs/gotchas.md`](../gotchas.md), 1 de noviembre de 2026).

**Los comandos del cargador** (`spe-loader <command>`): `policy-hash`,
`trustee-configure`, `record-permit`, `export`, `encrypt`, `extract`,
`unlock`, `ingest` y `load`. El código de salida 3 significa que se rechazó la
clave; 2 significa que una base de datos o Trustee no respondió.

## 8. Qué recorre una consulta federada

1. Un usuario de datos pregunta en `/query` o en lenguaje natural. La UI llama a
   [`/api/federated`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/ui/src/app/api/federated/route.ts)
   (o a [`/api/nlq`](../../ui/src/app/api/nlq/route.ts) con `federated: true`).
2. **Arranque en frío** ([ADR-072](../ADRs/ADR-072-spe-workspaces-start-on-demand.md)).
   Los espacios de trabajo están detenidos por defecto para ahorrar costes. Una
   consulta federada de `EDC_ADMIN`, `HDAB_AUTHORITY` o `DATA_USER` los arranca, y también un inicio de sesión con uno de esos roles ([ADR-108](../ADRs/ADR-108-spe-workspaces-start-at-sign-in.md));
   hasta que están en marcha, la respuesta es **503** con `state` `starting` o
   `stopped`, `etaSeconds` (240 desde detenido) y una cabecera [`Retry-After`](https://www.rfc-editor.org/rfc/rfc9110#section-10.2.3).
   Medido: la clave llega al cabo de un minuto aproximadamente, los datos están
   cargados al cabo de unos tres, SPE-2 responde al cabo de unos cuatro. El job
   `mvhd-spe-idle-stop` se ejecuta cada 15 minutos y detiene un espacio de
   trabajo inactivo durante 30.
3. **El proxy reparte la pregunta.** [`services/neo4j-proxy`](../../services/neo4j-proxy) rechaza una lista de
   registros sobre personas antes de preguntar a ningún espacio de trabajo, da a la consulta un
   `federationQueryId` y la envía a cada espacio de trabajo
   ([`spe-dispatch.ts`](../../services/neo4j-proxy/src/spe-dispatch.ts),
   `POST /federated/query`, `GET /federated/stats`, `/nlq` con
   `federated: true`): a través de la pasarela del espacio de trabajo cuando
   `NEO4J_SPE<n>_GATEWAY_URL` está definida, con el certificado de cliente del
   coordinador (`NEO4J_SPE_CLIENT_KEY_FILE`, `NEO4J_SPE_CLIENT_CERT_FILE`);
   en caso contrario por Bolt con TLS, el camino directo, mientras `SPE_DIRECT_BOLT` no sea
   `false` (la pila de compose no tiene pasarela).
4. **En el espacio de trabajo, antes de que salga nada de él** (la pasarela, en este
   orden): el certificado del coordinador; de nuevo los rechazos del coordinador
   (Cypher de solo lectura, nada fuera del grafo, ninguna lista sobre personas, k
   nunca por debajo del 5 del espacio de trabajo); un `SpeEvent {kind: 'federated-query',
federationQueryId, cypherSha256, permitId, at}`, y ninguna respuesta si no
   puede escribirse; la consulta en una sesión de lectura sin los pacientes que
   han ejercido la autoexclusión ([art. 71](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_71)); cada recuento por debajo de k como `<k`; el resultado y el
   número de filas en el evento; y después la respuesta enmascarada. El enmascaramiento y los
   rechazos son [`packages/query-rules`](../../packages/query-rules), el
   código desde el que también se construye el proxy, así que ambos no pueden divergir.
5. **De nuevo en el coordinador, como segunda línea.** Los grupos menores que k se
   descartan y las celdas por debajo de k pasan a ser `<k`, con k = 5 ([`MIN_COHORT_SIZE`](../../services/neo4j-proxy/src/config.ts#L150),
   [`k-anonymity.ts`](../../packages/query-rules/src/k-anonymity.ts));
   se excluyen los pacientes que han ejercido la autoexclusión
   ([`opt-out.ts`](../../packages/query-rules/src/opt-out.ts)); los totales entre
   espacios de trabajo omiten cada recuento que un espacio de trabajo haya enmascarado (`combineCounts`).
6. **Solo vuelven agregados** a la UI, a través del proxy.

**El registro de auditoría.** El proxy lee los eventos de cada espacio de
trabajo cada minuto y los añade a la cadena de auditoría `spe` del hub
([ADR-045](../ADRs/ADR-045-observability-and-regulatory-audit-trail.md)): `spe.attestation`, `key_release`, `key_refused`,
`workspace_loaded`, `workspace_destroyed` y `optout_synced`. Otros dos son la observación propia del proxy
([ADR-105](../ADRs/ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md)):
Trustee entrega la clave Bolt de un espacio de trabajo solo a ese espacio de trabajo atestado,
así que uno rechazado arranca vacío con una clave desechable en la que el proxy no
confía, y no se puede leer. El proxy registra entonces `spe.unattested`, una vez por
cambio, con la clase de fallo de TLS (`certificate_not_trusted`,
`connection_refused`, `timeout`), y `spe.attested` cuando el espacio de trabajo
vuelve a presentar su certificado. Registra lo que el hub puede ver, ningún certificado
atestado, y no puede distinguir un rechazo de un fallo de red. Una consulta que pasó
por una pasarela es `spe.federated_query`, escrita por el propio espacio de trabajo,
con el `federationQueryId` de la consulta junto a la entrada propia del hub, de modo que un
regulador puede seguir una consulta desde el hub hasta cada espacio de trabajo sin fiarse
de la palabra del coordinador sobre lo que hizo un espacio de trabajo.

**Dónde verlo en la UI**, con la sesión iniciada como `edcadmin`:

- `/admin/attestation`: un semáforo por espacio de trabajo y cinco
  comprobaciones sencillas. Verde: la prueba viene del hardware, el
  HOST_DATA del informe es igual al hash de política del permiso de datos y
  la clave se entregó; ámbar: funciona, pero no está probado del todo
  (prueba de ejemplo, aún no comparado, aún sin clave); rojo: bloqueado
  (prueba fallida, clave denegada o software que el permiso no permite).
  Las comprobaciones: hardware confidencial, el software del permiso, la
  clave entregada solo después de la comprobación, dónde se guarda la clave
  (ámbar en Azure hasta que el organismo de acceso a datos de salud gestione
  Trustee en una suscripción propia, véase la sección 12) y la cadena de
  auditoría. Cada una tiene una ayuda; los valores en bruto, la cadena y los
  eventos de auditoría están en «Pruebas técnicas, para auditores»
  ([#1232](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1232),
  [#1233](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1233)).

  ![SPE-1 en Azure, 24 de noviembre de 2026: verde, demostrado por hardware AMD SEV-SNP](../images/screenshots/spe-attestation-azure-sev-snp.png)

- `/admin/components`: la topología del SPE, con un botón de encendido por espacio de trabajo.
- `/admin/audit`: la cadena `spe`.
- `/admin/policies`: qué permiso está vinculado a qué hash de política.
- `/query`: el aviso de arranque en frío mientras arrancan los espacios de trabajo.

## 9. Ejecutarlo en un portátil

Sin la capa adicional que se indica a continuación, SPE-1 es simplemente el
grafo del hub y SPE-2 un segundo Neo4j: la federación funciona, pero nada está
sellado ni atestado. Para obtener el flujo real con evidencia simulada, arranque
la capa de Trustee sobre la pila JAD
([`docker-compose.trustee.yml`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/docker-compose.trustee.yml)):

```bash
docker compose -f docker-compose.yml -f docker-compose.jad.yml \
  -f docker-compose.trustee.yml --profile federated up -d --build
```

Añade Trustee en <http://localhost:8099>, fija su política local y sus valores
de referencia, sella ambos extractos y registra sus hashes de política en el
hub, mueve los almacenes de ambos espacios de trabajo a `tmpfs` y ejecuta
`spe-loader-spe1` y `spe-loader-spe2` para atestar, desbloquear y cargar.
Compruebe el resultado con `GET http://localhost:9090/spe/status` del proxy o
en `/admin/attestation`.

Las pruebas que lo protegen, en la CI y en local: [Vitest](https://vitest.dev/) en [`services/spe-loader`](../../services/spe-loader), y [`opa test`](https://www.openpolicyagent.org/docs/policy-testing) sobre [`trustee/policies/`](../../trustee/policies) con [`scripts/test-trustee-policies.sh`](../../scripts/test-trustee-policies.sh):

```bash
cd services/spe-loader && npm test        # Vitest: extract, seal, unlock, ingest
./scripts/test-trustee-policies.sh        # opa test over trustee/policies/
./scripts/check-confcom-measurement.sh   # what HOST_DATA covers (Docker, about a minute)
```

Las tres se ejecutan en [`test.yml`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/.github/workflows/test.yml)
(SPE Loader Tests, Trustee Policy Tests y SPE Policy Measurement cuando cambian la
plantilla, la comprobación o la fase 21). Las pruebas de políticas fijan cada
caso de la política de recursos, incluido HOST_DATA en el lugar donde lo pone
[Trustee v0.22.0](https://github.com/confidential-containers/trustee/releases/tag/v0.22.0).

## 10. Desplegarlo en Azure

[`scripts/azure/21-aci-confidential-spe.sh`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/scripts/azure/21-aci-confidential-spe.sh)
lo hace por fases, en este orden: `--trustee`, `--extracts`, `--tls-keys`, `--policy`,
`--workspaces`, `--wire-proxy`, `--check`. El runbook recoge los requisitos
previos (un rol de [PIM](https://learn.microsoft.com/en-us/entra/id-governance/privileged-identity-management/pim-configure) activado antes de `az login`, la sesión de una hora) y lo
que imprime cada fase; léalo antes de la primera ejecución. Dos fases se
protegen a sí mismas: `--extracts` se niega a cambiar las claves mientras
Trustee guarde claves, salvo con `--rekey`, y `--trustee` conserva una política
de recursos que Trustee ya tenga.

## 11. Confianza cero en lugar de una copia por permiso

El [ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md) expone lo que el hub construirá a continuación y por qué se aparta de la
copia por permiso del proyecto de acto.

**Qué cambia.**

| Proyecto de acto                                                             | El hub, con ADR-101                                                                                                                      |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Una instancia y una zona de preparación nuevas por permiso (art. 2(4), 3, 4) | Un espacio de trabajo atestado por tenedor de datos; cada permiso es una vista gobernada, una clave y un ámbito de registro dentro de él |
| El organismo de acceso carga los datos en cada instancia (art. 4(3))         | El extracto del tenedor se sella una vez y solo se descifra dentro de su espacio de trabajo atestado                                     |
| Verificación mediante documentación y auditoría (art. 5)                     | Verificación en cada petición: la persona, la organización (credencial DCP) y la carga de trabajo (atestación)                           |
| Herramientas de ciencia de datos y colaboración en cada instancia (art. 6)   | Un espacio de trabajo interactivo solo cuando un permiso lo pide, que lee la vista, nunca una copia                                      |
| Eliminar la instancia en un plazo de seis meses (art. 8)                     | Al terminar el permiso, el acceso se detiene y su clave se destruye; los datos del tenedor se quedan donde están                         |
| Autenticación reforzada solo de personas (art. 10(4))                        | Las personas mediante un EUDI Wallet o el proveedor de identidad; las organizaciones y las cargas de trabajo con identidad propia        |

**Confianza cero** significa que no se confía en nada por el lugar donde se ejecuta ni por quién
lo opera ([NIST SP 800-207](https://csrc.nist.gov/pubs/sp/800/207/final)). Cada petición se comprueba frente al permiso sobre
tres identidades, y la identidad de la carga de trabajo es su atestación de hardware.
Así lee también el hub el art. 5(2): verificación durante todo el
permiso, no una sola vez al principio.

**Los puntos claros primero**, por este orden:

1. claves por permiso, revocadas y destruidas al terminar el permiso ([#833](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/833));
2. la política ODRL del permiso aplicada como una vista gobernada dentro del espacio de trabajo
   (cohorte, variables, finalidad, agregados o nivel de registro, k, la
   autoexclusión del [art. 71](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_71));
3. recuentos pequeños enmascarados dentro del espacio de trabajo (paso 4 del [ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md));
4. identidades de organizaciones y cargas de trabajo a partir de una CA de federación y de credenciales
   DCP (paso 3 del [ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md));
5. inicio de sesión con EUDI Wallet vinculado al acceso al SPE;
6. un almacén de una sola escritura para los registros relevantes para la seguridad.

**Lo que cuesta en confianza.** Dos permisos en un espacio de trabajo comparten un TEE, así que
la separación entre ellos es lógica (vistas, claves, registros), no de hardware. Un
organismo de acceso que exija separación de hardware para un permiso todavía puede arrancar un
segundo espacio de trabajo para él; el ADR-101 lo convierte en la excepción.

## 12. Qué falta por hacer

- **Bolt pide un certificado de cliente, pero todavía no lo exige.**
  Bolt se mantiene en 7687 ([ADR-106](../ADRs/ADR-106-bolt-requires-the-coordinators-client-certificate.md), que modifica la
  decisión 2 del ADR-100): la sincronización por minuto de los `SpeEvent` del proxy, las escrituras de
  autoexclusión del art. 71, las importaciones de transferencias, la bandeja de entrada de push
  ([ADR-095](../ADRs/ADR-095-a-push-data-plane-on-the-dataplane-sdk-beside-siglet.md)),
  `/spe/status` y el handshake fijado del ADR-105 lo usan todos, y un
  endpoint de pasarela para cada uno ampliaría la base informática de confianza. En su lugar,
  Neo4j solo confía en la CA del SPE y en el certificado del cargador de cada arranque para los clientes
  de Bolt. Con `client_auth` `OPTIONAL` (el valor por defecto de la plantilla), un cliente
  sin certificado todavía entra; `REQUIRE` llegará cuando el proxy
  presente el del coordinador.
- **El proxy todavía no está conmutado a las pasarelas en Azure.** Su clave de cliente
  le llega desde Key Vault como `keyvaultref` en el paso posterior al paso 4 del ADR-100;
  hasta entonces pregunta a los espacios de trabajo por Bolt como antes, sin
  certificado de cliente.
- **El organismo de acceso todavía no ejecuta su propio Trustee.** Los recursos
  compartidos de Trustee están en la suscripción del hub, así que el
  propietario de la suscripción podría leerlos. Para que la afirmación de
  soberanía se sostenga, MedReg DE ejecuta Trustee en una suscripción propia
  ([ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md#decision), decisión 3).
- **Se sigue confiando en AMD y en la VM de utilidad de Microsoft.** El
  operador compara el respaldo de Microsoft a la medición de la VM de utilidad,
  pero su firma [COSE](https://datatracker.ietf.org/doc/html/rfc9052) todavía no se verifica criptográficamente.
- **[ADR-073](../ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md) está aceptado, todavía no aplicado en Azure.** El TCB mínimo y sus pruebas están en `main`
  ([#836](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/836)).
- **AKS no es una opción hoy.** La política del tenant lo rechazó
  (`RequestDisallowedByPolicy`); se ha solicitado una exención. Además,
  Microsoft [estaba retirando](https://github.com/Azure/AKS/issues/3781) los contenedores confidenciales de AKS ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision)).
- **Sin decidir** ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#not-decided-here)): qué proveedor de la UE aloja el caso por carga de
  trabajo fuera de Azure, y Trustee en una suscripción propia.

Incidencias: [#774](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/774)
(el despliegue en Azure), [#27](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/27),
[#481](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/481),
[#716](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/716),
[#833](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/833).

## 13. Las decisiones, por orden

| ADR                                                                                               | Decisión                                                                                                     | Estado                             |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| [ADR-037](../ADRs/ADR-037-secure-processing-environment-confidential-computing.md)                | Contenedores confidenciales con atestación remota, no confianza en el operador                               | Aceptado                           |
| [ADR-052](../ADRs/ADR-052-confidential-spe-on-azure-revisited.md)                                 | AKS con Kata y Azure Attestation                                                                             | Sustituido por ADR-068             |
| [ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md) | CNCF Confidential Containers, un Trustee que ejecuta el organismo de acceso, Neo4j cargado por permiso       | Aceptado (30 de octubre de 2026)   |
| [ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)                   | Dos espacios de trabajo como contenedores confidenciales de ACI; el hash de política es HOST_DATA            | Aceptado (2 de noviembre de 2026)  |
| [ADR-072](../ADRs/ADR-072-spe-workspaces-start-on-demand.md)                                      | Detenidos por defecto, arrancados por una consulta federada, detenidos tras 30 minutos de inactividad        | Aceptado (2 de noviembre de 2026)  |
| [ADR-073](../ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md)                                 | El TCB de SEV-SNP se comprueba frente a un mínimo por componente                                             | Aceptado (24 de noviembre de 2026) |
| [ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)           | El proxy coordina una federación de espacios de trabajo atestados                                            | Aceptado (25 de noviembre de 2026) |
| [ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md)                    | Confianza cero, un espacio de trabajo por tenedor, un permiso como vista gobernada y una clave, no una copia | Aceptado (26 de noviembre de 2026) |
| [ADR-106](../ADRs/ADR-106-bolt-requires-the-coordinators-client-certificate.md)                   | Bolt se mantiene en 7687 y exige el certificado de cliente del coordinador                                   | Aceptado (29 de noviembre de 2026) |
