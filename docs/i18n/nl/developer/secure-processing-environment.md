---
source: docs/developer/secure-processing-environment.md
sourceHash: 801d8bf6942254037b048c3ce2866a92bdc76ced47eb2971050b43134a39c21b
language: nl
summary: "Hoe de hub de beveiligde verwerkingsomgeving van art. 73 bouwt uit confidential containers: de twee SPE-werkruimten op ACI met AMD SEV-SNP, de Trustee die de instantie voor toegang tot gezondheidsgegevens draait, hoe een werkruimte haar sleutel verdient, wat een gefedereerde query doorloopt, hoe u het op een laptop draait en wat nog niet klaar is."
---

# De beveiligde verwerkingsomgeving (SPE) en haar confidential containers

Een gegevensgebruiker krijgt nooit de rijen van de patiënten. Hij stelt een
vraag, die vraag draait in een **beveiligde verwerkingsomgeving** (SPE) naast
de gegevens, en alleen aggregaten die door de outputcontroles komen, gaan terug
(Verordening (EU) 2025/327, [art. 73](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_73)). Deze pagina legt uit hoe de hub die
omgeving bouwt uit confidential containers, zodat de bewering "ook de beheerder
kan de gegevens niet lezen" op hardware berust en niet op vertrouwen. Ze
behandelt wat waar draait, hoe een werkruimte haar sleutel krijgt, wat een
query doorloopt, hoe u het op een laptop draait en wat nog niet klaar is.

> **Ons standpunt over de ontwerp-uitvoeringshandeling.** Het ontwerp van de Commissie
> (Ares(2026)10903532) bouwt een SPE als een kopie per gegevensvergunning: een nieuwe
> instantie, een klaarzetgebied, een upload door de instantie voor toegang en een verwijdering
> die moet worden aangetoond, voor elke vergunning. Dat maakt SPE's duur om te draaien, en het
> laat weg wat dataspaces al hebben: identiteiten van organisaties en workloads,
> eIDAS 2.0 en machineleesbare vergunningen. De hub bouwt in plaats daarvan zero trust, met
> één geattesteerde werkruimte per gegevenshouder, en elke vergunning als een beheerde weergave,
> een sleutel en een logbereik daarbinnen ([ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md), geaccepteerd). Sectie 11 noemt de
> duidelijke punten die we eerst bouwen. Onze feedback aan de Commissie staat in
> [#1225](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1225).

De beslissingen zijn [ADR-037](../ADRs/ADR-037-secure-processing-environment-confidential-computing.md)
(het patroon), [ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md)
(het ontwerp), [ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)
(de deployment op Azure) en [ADR-072](../ADRs/ADR-072-spe-workspaces-start-on-demand.md)
(starten op aanvraag). Het stappenplan voor de beheerder is het runbook
[SPE-attestatie op Azure](../knowledge/runbooks/spe-attestation-azure.md).

## 1. Het idee in één alinea

Elk van de twee gegevenshouders heeft een **werkruimte**: SPE-1 voor
AlphaKlinik Berlin, SPE-2 voor Limburg Medical Centre. Een werkruimte is een
confidential containergroep: haar geheugen wordt door de CPU versleuteld ([AMD
SEV-SNP](https://docs.kernel.org/arch/x86/amd-memory-encryption.html#secure-nested-paging-snp)), en de CPU ondertekent een rapport van precies wat erin is gestart. De
gegevens van de werkruimte komen verzegeld aan, en de sleutel ligt bij een
**Trustee** die de instantie voor toegang tot gezondheidsgegevens (MedReg DE)
draait. Trustee geeft de sleutel alleen vrij als het ondertekende rapport
bewijst dat de werkruimte de code draait waarvoor de gegevensvergunning is
afgegeven. **Geen sleutel, geen gegevens**: een gewijzigde image, opdracht of
omgevingsvariabele geeft een andere beleidshash, en de sleutel blijft waar hij
is.

## 2. Het framework: CNCF Confidential Containers (CoCo)

De SPE is gebouwd op [Confidential Containers](https://confidentialcontainers.org/) (CoCo), sinds juli
2026 een [CNCF-incubatieproject](https://www.cncf.io/blog/2026/07/22/confidential-containers-becomes-a-cncf-incubating-project/). CoCo draait containers in
hardware-TEE's en geeft geheimen alleen vrij aan workloads die aantonen wat
ze zijn ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md), besluit 1). CoCo heeft drie onderdelen; de hub
gebruikt er vandaag twee:

| CoCo-onderdeel                                                                      | Wat het is                                                                                                                                                                                                                                                                                                                                                                                                          | Hier gebruikt                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **[Trustee](https://github.com/confidential-containers/trustee)**                   | De key broker service ([KBS](https://github.com/confidential-containers/trustee/tree/v0.22.0/kbs)), de attestatiedienst ([AS](https://github.com/confidential-containers/trustee/tree/v0.22.0/attestation-service)) en de referentiewaardendienst ([RVPS](https://github.com/confidential-containers/trustee/tree/v0.22.0/rvps)): hij controleert het bewijs van een TEE en geeft geheimen vrij volgens een beleid. | Ja, [v0.22.0](https://github.com/confidential-containers/trustee/releases/tag/v0.22.0), beheerd door de toegangsinstantie: ACA-app `mvhd-trustee` op Azure, lokaal de dienst `trustee` in [`docker-compose.trustee.yml`](../../docker-compose.trustee.yml#L61).                                                                                                                                                                                     |
| **[Guest components](https://github.com/confidential-containers/guest-components)** | Wat in de TEE draait om het bewijs te verzamelen en met Trustee te praten: de [attesters](https://github.com/confidential-containers/guest-components/tree/v0.22.0/attestation-agent/attester) en [`kbs-client`](https://github.com/confidential-containers/trustee/tree/v0.22.0/tools/kbs-client).                                                                                                                 | Ja: de init-container `spe-unlock` gebruikt `kbs-client` met de SEV-SNP-attester, gepatcht zodat hij ACI om het gewone rapport vraagt ([`kbs-client.aci.Dockerfile`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/services/spe-loader/kbs-client.aci.Dockerfile)).                                                                                                                                                              |
| **[Kata Containers](https://katacontainers.io/) als runtime**                       | Start elke pod in een eigen vertrouwelijke micro-VM, via een Kubernetes-[`RuntimeClass`](https://kubernetes.io/docs/concepts/containers/runtime-class/) of als [peer pods](https://github.com/confidential-containers/cloud-api-adaptor) in een cloud.                                                                                                                                                              | Niet op Azure: het tenantbeleid weigerde AKS, en de Azure-tests van de peer pods staan uit. In plaats daarvan leveren de vertrouwelijke containergroepen van ACI de SEV-SNP-utility-VM ([ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)). Op een Mac is Kata een optionele lokale runtimecontrole ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision), M2). |

Op Azure komt de isolatie dus van ACI, en de vertrouwensbeslissing (welke
workload een sleutel krijgt) van de Trustee van CoCo. Later overstappen op
Kata op Kubernetes verandert de runtime en de beleidsgenerator ([`genpolicy`](https://github.com/kata-containers/kata-containers/tree/main/src/tools/genpolicy)
in plaats van [`az confcom`](https://learn.microsoft.com/en-us/cli/azure/confcom)), niet Trustee, de vergunning of haar beleidshash.

## 3. Begrippen

| Begrip                                                                                                                                                             | Wat het is                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Confidential computing**                                                                                                                                         | Code draaien in een trusted execution environment (TEE) waarvan de host, de hypervisor en de cloudbeheerder het geheugen niet kunnen lezen.                                                                                                                                                           |
| **[AMD SEV-SNP](https://docs.kernel.org/arch/x86/amd-memory-encryption.html#secure-nested-paging-snp)**                                                            | De TEE die de werkruimten gebruiken (EPYC 9V74, Genoa). Hij versleutelt het geheugen van de VM en levert een attestatierapport, ondertekend met een sleutel die terug te voeren is op AMD. Intel TDX wordt niet gebruikt.                                                                             |
| **Confidential container**                                                                                                                                         | Een containergroep die in een eigen SEV-SNP-utility-VM draait. Op Azure: een groep in [Azure Container Instances](https://learn.microsoft.com/en-us/azure/container-instances/container-instances-confidential-overview) (ACI) met `sku: Confidential`.                                               |
| **[ccePolicy](https://learn.microsoft.com/en-us/azure/container-instances/container-instances-confidential-overview#confidential-computing-enforcement-policies)** | Het beleid voor de handhaving van confidential computing van een ACI-groep: de images per digest, de opdrachten, de omgeving en de mounts die mogen draaien. Gegenereerd met [`az confcom acipolicygen`](https://learn.microsoft.com/en-us/cli/azure/confcom#az-confcom-acipolicygen).                |
| **HOST_DATA**                                                                                                                                                      | Een veld van het SEV-SNP-rapport dat bij de start wordt gezet. ACI zet daar de [SHA-256](https://csrc.nist.gov/pubs/fips/180-4/upd1/final) van de ccePolicy in, zodat de hardware instaat voor het beleid waarmee de groep is gestart.                                                                |
| **Beleidshash**                                                                                                                                                    | Die SHA-256, vastgelegd op de vergunning (`HDABApproval.policyHash`) en in het resourcebeleid van Trustee. Hij koppelt een vergunning aan precies één workload.                                                                                                                                       |
| **Trustee**                                                                                                                                                        | De key broker van [CNCF Confidential Containers](https://confidentialcontainers.org/): KBS (key broker service), AS (attestation service) en RVPS (referentiewaarden). Versie [v0.22.0](https://github.com/confidential-containers/trustee/releases/tag/v0.22.0), gedraaid door de toegangsinstantie. |
| **Referentiewaarden**                                                                                                                                              | Waarmee Trustee het rapport vergelijkt: de startmeting van de utility-VM van Microsoft en de minimale TCB (versies van firmware en microcode).                                                                                                                                                        |
| **Verzegeld extract**                                                                                                                                              | De helft van de synthetische patiënten voor één werkruimte, formaat `mvhd-spe-extract/1`: JSON-regels, met gzip gecomprimeerd, versleuteld met [AES-256-GCM](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf) onder een nieuwe sleutel per vergunning.                  |

## 4. Waar het draait, en wat elke plek bewijst

Het ontwerp is overal hetzelfde; het verschil is of echte hardware het bewijs
ondertekent. De UI zegt welk van beide, met een van drie labels
([`ui/src/lib/spe.ts`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/ui/src/lib/spe.ts)),
en claimt nooit meer dan het bewijs toont ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision), beslissing 5).

| Waar                           | Wat echt is                                                                                                                                                                                                                        | Label                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| **Laptop, CI, statische demo** | Trustee, de hash van de vergunning in zijn beleid, het vrijgeven van de sleutel, het verzegelde extract, Neo4j dat het laadt, het audittrail. Het bewijs komt van de sample attester van Trustee, omdat een laptop geen TEE heeft. | "Simulated attestation"           |
| **Azure, op nodeniveau (A1)**  | SEV-SNP-hardware met een gemeten boot, maar niet welke container draaide. Niet gedeployd.                                                                                                                                          | "Attested: SEV-SNP node"          |
| **Azure, per workload (A2)**   | ACI confidential containers in westeurope: het beleid per workload wordt door de hardware gecontroleerd. Liep op 2026-11-02 van begin tot eind ([#774](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/774)).        | "Attested: confidential workload" |

De geseede `SPESession`-knooppunten in de Trust Center-graaf
([`neo4j/seed-trust-center.cypher`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/neo4j/seed-trust-center.cypher))
dragen `simulated: true`; ze illustreren het model en zijn geen bewijs.

## 5. De onderdelen op Azure

| Onderdeel                 | Azure-resource                                                     | Wat het doet                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| SPE-1, AlphaKlinik Berlin | ACI-groep `mvhd-spe-1`, `sku: Confidential`, westeurope            | init-container `spe-unlock` attesteert en haalt de sleutel; `neo4j` bevat de gegevens; sidecar `spe-ingest` laadt ze                      |
| SPE-2, Limburg MC         | ACI-groep `mvhd-spe-2`, dezelfde opbouw                            | hetzelfde, met de andere helft van de synthetische patiënten                                                                              |
| Trustee (MedReg DE)       | ACA-app `mvhd-trustee`, job `mvhd-trustee-admin`                   | controleert het SEV-SNP-bewijs tegen de keten van AMD, de referentiewaarden en HOST_DATA, en geeft dan `default/spe-<n>/extract-key` vrij |
| De toestand van Trustee   | file shares `trustee-keys`, `trustee-data`                         | beheersleutel, tokensleutel, beleid, referentiewaarden, extractsleutels. Nooit de Key Vault van de hub                                    |
| Verzegelde extracten      | share `spe-extracts`, ingebakken in image `mvhd-spe-loader-spe<n>` | alleen ciphertext; de digest van het extract maakt deel uit van de beleidshash                                                            |
| Federatie en audit        | ACA-app `mvhd-neo4j-proxy`                                         | stuurt de gefedereerde vragen naar de werkruimten, past de outputcontroles toe, voegt hun `spe.*`-events toe aan de auditketen            |

Het groepssjabloon is
[`scripts/azure/aci/spe-workspace.template.json`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/scripts/azure/aci/spe-workspace.template.json).
Al het andere in de hub blijft op Azure Container Apps (ACA), dat in een
EU-regio nog geen confidential workloadprofiel heeft. [Azure Attestation](https://learn.microsoft.com/en-us/azure/attestation/overview) en
[secure key release van Key Vault](https://learn.microsoft.com/en-us/azure/confidential-computing/concept-skr-attestation) zijn overwogen en zitten bewust **niet** in
het sleutelpad: de toegangsinstantie beslist wie een sleutel krijgt, niet de
cloudbeheerder ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision) beslissing 1, [ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md#alternatives-considered) "Alternatives considered").

## 6. De vertrouwensketen

```mermaid
sequenceDiagram
    participant HDAB as Toegangsinstantie (MedReg DE)
    participant T as Trustee
    participant W as Werkruimte (ACI, SEV-SNP)
    participant CPU as AMD SEV-SNP
    HDAB->>T: beleidshash van de vergunning, referentiewaarden, extractsleutel
    W->>CPU: start met ccePolicy
    CPU-->>W: rapport ondertekend door AMD, HOST_DATA = SHA-256(ccePolicy)
    W->>T: spe-unlock stuurt het rapport
    T->>T: AMD-handtekening (VCEK), startmeting, TCB-minimum, HOST_DATA = beleidshash
    alt elke controle klopt
        T-->>W: extractsleutel
        W->>W: ontsleutelen in het geheugen, Neo4j laden, platte tekst wissen
    else een controle faalt
        T-->>W: geweigerd (exitcode 3)
        W->>W: Neo4j start leeg, de weigering wordt vastgelegd
    end
```

1. **De vergunning legt de workload vast.** [`21-aci-confidential-spe.sh --policy`](../../scripts/azure/21-aci-confidential-spe.sh)
   genereert de ccePolicy uit het sjabloon. De SHA-256 ervan wordt op de
   vergunning (`HDABApproval`) geschreven en in het resourcebeleid van Trustee
   ([`trustee/policies/resource-azure.rego.tmpl`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/trustee/policies/resource-azure.rego.tmpl)).
2. **De hardware staat ervoor in.** ACI start de groep in een SEV-SNP-utility-VM
   en zet de hash van het beleid in HOST_DATA van het ondertekende rapport.
3. **Trustee controleert vier dingen:** de handtekening terug tot AMD ([VCEK](https://kdsintf.amd.com/) uit
   de sleuteldistributiedienst van AMD), de startmeting van de utility-VM tegen
   een vastgepinde referentiewaarde, de TCB tegen een minimum per component
   ([ADR-073](../ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md),
   [`attestation-ear-cpu.rego`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/trustee/policies/attestation-ear-cpu.rego)),
   en HOST_DATA tegen de hash van de vergunning.
4. **Pas dan verlaat de sleutel Trustee.** Zonder vastgepinde referentiewaarde
   weigert het beleid: er is geen "ontgrendelen bij eerste gebruik".

Geheimen reizen niet mee in het beleid. Ze bereiken de groep via haar secret
volume, zodat het roteren van een geheim de hash niet verandert.

Wat de hash omvat, wordt door een controle vastgepind, één wijziging per keer
(context van [ADR-105](../ADRs/ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md)):

| Wijziging in het sjabloon                                     | HOST_DATA     |
| ------------------------------------------------------------- | ------------- |
| Een andere image-digest                                       | verandert     |
| Een andere omgevingswaarde                                    | verandert     |
| Bolt-`client_auth` van Neo4j, van `OPTIONAL` naar `REQUIRE`   | verandert     |
| Het bind-adres `127.0.0.1` van Neo4j, gewijzigd of verwijderd | verandert     |
| Andere inhoud van het secret volume                           | blijft gelijk |
| Nog een blootgestelde poort                                   | blijft gelijk |

[`scripts/check-confcom-measurement.sh`](../../scripts/check-confcom-measurement.sh)
draait `az confcom acipolicygen` op een kopie van het sjabloon die openbare
images gebruikt. Het gebruikt de versies van de az CLI en confcom die fase 21 vastpint, draait in
de azure-cli-container (confcom weigert macOS) en heeft geen Azure-aanmelding nodig. Het
faalt wanneer een rij anders meet, ook de rijen "blijft gelijk", zodat een confcom
die secrets of poorten begint te meten, wordt opgemerkt. Het sjabloon stelt het
bind-adres nog niet in (stap 3 van [ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)), dus de kopie voegt het toe.

## 7. Binnen een werkruimte

Elke groep heeft drie containers, gebouwd uit
[`services/spe-loader`](https://github.com/ma3u/MinimumViableHealthDataspacev2/tree/main/services/spe-loader):

- **`spe-unlock`** (init-container): attesteert met `kbs-client`, gebouwd met
  de feature `snp-attester`, haalt de sleutel en ontsleutelt het extract naar
  het `emptyDir`-volume `work`. Met hetzelfde token haalt hij de Bolt-TLS-sleutel
  van de werkruimte op, die naast Trustee wordt gemaakt en daar wordt bewaard, en schrijft die in het
  in-memory volume `bolt-tls` van waaruit Neo4j Bolt aanbiedt; zonder die sleutel is er een
  wegwerpsleutel en geen gegevens ([ADR-105](../ADRs/ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md)).
  Hij schrijft ook in `bolt-tls/trusted` wie met Bolt mag verbinden: de SPE-CA,
  voor het clientcertificaat van de coördinator, en een zelfondertekend clientcertificaat
  dat hij bij elke start maakt voor `spe-ingest`, waarvan de sleutel alleen naar het
  in-memory volume `loader-tls` gaat ([ADR-106](../ADRs/ADR-106-bolt-requires-the-coordinators-client-certificate.md)). De JVM van Neo4j
  weigert een certificaat waarvan de extendedKeyUsage alleen `serverAuth` is, dus het eigen
  certificaat van een werkruimte kan niet als client doorgaan.
- **`neo4j`**: [Neo4j 5.26](https://neo4j.com/release-notes/database/neo4j-5/) Community, [1,5 vCPU](../../scripts/azure/aci/spe-workspace.template.json#L166) en 4 GiB, opslag in het
  `emptyDir`-volume `neo4j-data`, Bolt met verplichte TLS, HTTP uit. Neo4j is
  **geen langlevende opslag**: het bevat de gegevens alleen in het geheugen en op
  tijdelijke opslag binnen de TEE. Er is één werkruimte per gegevenshouder,
  en elke vergunning is daarbinnen afgebakend, zonder een eigen werkruimte te krijgen
  ([ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md), dat besluit 3 van [ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision) vervangt).
- **`spe-ingest`** (sidecar): laadt het extract, past
  [`neo4j/init-schema.cypher`](../../neo4j/init-schema.cypher) en de HealthDCAT-AP-registratie van de SPE toe,
  wist de platte tekst, legt de attestatie vast en blijft draaien als de
  **gateway** van de werkruimte: `POST /federated/run` op poort 8443, met wederzijdse
  TLS op de sleutel die Trustee heeft vrijgegeven
  ([`gateway.ts`](../../services/spe-loader/src/gateway.ts),
  [ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)
  besluit 2). Hij accepteert één client, de coördinator, wiens certificaat door de
  SPE-CA is ondertekend; de CA is een omgevingswaarde van de container, dus ze zit in
  de ccePolicy en de beleidshash. Een geweigerde werkruimte heeft een wegwerpsleutel,
  dus geen coördinator voltooit er een handshake mee.

**De gegevens.** Elke werkruimte krijgt ongeveer de helft van de synthetische patiënten van de hub, gekozen via een hash van de patiënt-id ([ADR-125](../ADRs/ADR-125-a-shared-datasets-patients-are-shared-out-by-a-hash-of-their-id.md)): de FHIR-records ([Patient](https://hl7.org/fhir/R4/patient.html), [Condition](https://hl7.org/fhir/R4/condition.html), [Observation](https://hl7.org/fhir/R4/observation.html) en de rest), de
bijbehorende [OMOP CDM-persoon](https://ohdsi.github.io/CommonDataModel/cdm54.html#person) met zijn records, en de concepten waarmee ze zijn
gecodeerd. Sandboxpatiënten en de patiënten van de Klarbefund-app blijven
buiten. Het label `OptedOut` van een patiënt reist mee met de gegevens
([art. 71](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_71)).

**Stoppen is wissen.** De opslag staat in het geheugen, dus wie een groep
stopt of verwijdert, verliest elke rij. Elke start attesteert opnieuw en laadt
opnieuw. Eén valkuil: [`az container restart`](https://learn.microsoft.com/en-us/cli/azure/container#az-container-restart) voert de init-container niet
opnieuw uit, dus een herstarte groep vraagt Trustee nooit meer iets; stop en
start haar in plaats daarvan ([`docs/gotchas.md`](../gotchas.md), 2026-11-01).

**De opdrachten van de loader** (`spe-loader <command>`): `policy-hash`,
`trustee-configure`, `record-permit`, `export`, `encrypt`, `extract`,
`unlock`, `ingest` en `load`. Exitcode 3 betekent dat de sleutel is geweigerd;
2 betekent dat een database of Trustee niet antwoordde.

## 8. Wat een gefedereerde query doorloopt

1. Een gegevensgebruiker vraagt op `/query` of in natuurlijke taal. De UI roept
   [`/api/federated`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/ui/src/app/api/federated/route.ts)
   aan (of [`/api/nlq`](../../ui/src/app/api/nlq/route.ts) met `federated: true`).
2. **Koude start** ([ADR-072](../ADRs/ADR-072-spe-workspaces-start-on-demand.md)).
   De werkruimten staan standaard uit om kosten te sparen. Een gefedereerde
   query door `EDC_ADMIN`, `HDAB_AUTHORITY` of `DATA_USER` start ze, en een aanmelding met een van die rollen ook ([ADR-108](../ADRs/ADR-108-spe-workspaces-start-at-sign-in.md)); tot ze
   draaien is het antwoord **503** met `state` `starting` of `stopped`,
   `etaSeconds` (240 vanuit gestopt) en een [`Retry-After`](https://www.rfc-editor.org/rfc/rfc9110#section-10.2.3)-header. Gemeten: de
   sleutel komt na ongeveer een minuut, de gegevens zijn na ongeveer drie
   minuten geladen, SPE-2 antwoordt na ongeveer vier. De job
   `mvhd-spe-idle-stop` draait elke 15 minuten en stopt een werkruimte die 30
   minuten niets heeft gedaan.
3. **De proxy verdeelt de vraag.** [`services/neo4j-proxy`](../../services/neo4j-proxy) weigert een lijst
   met records over personen voordat er een werkruimte wordt gevraagd, geeft de query één
   `federationQueryId` en stuurt die naar elke werkruimte
   ([`spe-dispatch.ts`](../../services/neo4j-proxy/src/spe-dispatch.ts),
   `POST /federated/query`, `GET /federated/stats`, `/nlq` met
   `federated: true`): via de gateway van de werkruimte wanneer
   `NEO4J_SPE<n>_GATEWAY_URL` is gezet, met het clientcertificaat van de coördinator
   (`NEO4J_SPE_CLIENT_KEY_FILE`, `NEO4J_SPE_CLIENT_CERT_FILE`);
   anders via Bolt met TLS, de directe weg, zolang `SPE_DIRECT_BOLT` niet
   `false` is (de compose-stack heeft geen gateway).
4. **In de werkruimte, voordat er iets uit vertrekt** (de gateway, in deze
   volgorde): het certificaat van de coördinator; de weigeringen van de coördinator nog eens
   (alleen-lezen Cypher, niets buiten de graaf, geen lijst over personen, k
   nooit onder de 5 van de werkruimte); een `SpeEvent {kind: 'federated-query',
federationQueryId, cypherSha256, permitId, at}`, en geen antwoord als dat
   niet kan worden geschreven; de query in een leessessie zonder de patiënten die hun
   opt-out-recht hebben uitgeoefend ([art. 71](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_71)); elke telling onder k als `<k`; de uitkomst en het
   aantal rijen op het event; daarna het gemaskeerde antwoord. Het maskeren en de
   weigeringen staan in [`packages/query-rules`](../../packages/query-rules), de
   code waaruit ook de proxy wordt gebouwd, zodat de twee niet uit elkaar kunnen lopen.
5. **Nog eens in de coördinator, als tweede lijn.** Groepen kleiner dan k vallen
   weg en cellen onder k worden `<k`, met k = 5 ([`MIN_COHORT_SIZE`](../../services/neo4j-proxy/src/config.ts#L150),
   [`k-anonymity.ts`](../../packages/query-rules/src/k-anonymity.ts));
   patiënten die hun opt-out-recht hebben uitgeoefend, worden uitgesloten
   ([`opt-out.ts`](../../packages/query-rules/src/opt-out.ts)); totalen over
   werkruimten laten elke telling weg die een werkruimte heeft gemaskeerd (`combineCounts`).
6. **Alleen aggregaten gaan terug** naar de UI, via de proxy.

**Het audittrail.** De proxy leest elke minuut de events van elke werkruimte en
voegt ze toe aan de auditketen `spe` van de hub ([ADR-045](../ADRs/ADR-045-observability-and-regulatory-audit-trail.md)): `spe.attestation`,
`key_release`, `key_refused`, `workspace_loaded`, `workspace_destroyed` en
`optout_synced`. Twee andere zijn de eigen waarneming van de proxy
([ADR-105](../ADRs/ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md)):
de Bolt-sleutel van een werkruimte wordt door Trustee alleen aan die geattesteerde werkruimte
vrijgegeven, dus een geweigerde start leeg met een wegwerpsleutel die de proxy niet
vertrouwt, en kan niet worden gelezen. De proxy legt dan `spe.unattested` vast, één keer per
wijziging, met de klasse van de TLS-fout (`certificate_not_trusted`,
`connection_refused`, `timeout`), en `spe.attested` wanneer de werkruimte
haar certificaat weer toont. Ze legt vast wat de hub kan zien, geen geattesteerd
certificaat, en kan een weigering niet van een netwerkstoring onderscheiden. Een query die via
een gateway ging, is `spe.federated_query`, geschreven door de werkruimte zelf,
met de `federationQueryId` van de query naast de eigen vermelding van de hub, zodat een
toezichthouder één query van de hub naar elke werkruimte kan volgen zonder de
coördinator op zijn woord te geloven over wat een werkruimte heeft gedaan.

**Waar u het in de UI ziet**, aangemeld als `edcadmin`:

- `/admin/attestation`: een verkeerslicht per werkruimte en vijf eenvoudige
  controles. Groen: het bewijs komt van de hardware, HOST_DATA in het
  rapport is gelijk aan de beleidshash van de gegevensvergunning en de
  sleutel is vrijgegeven; oranje: het werkt, maar is niet volledig bewezen
  (voorbeeldbewijs, nog niet vergeleken, nog geen sleutel); rood:
  geblokkeerd (bewijs mislukt, sleutel geweigerd of software die de
  vergunning niet toestaat). De controles: vertrouwelijke hardware, de
  software van de vergunning, de sleutel pas na de controle, waar de
  sleutel ligt (oranje op Azure totdat de instantie voor toegang tot
  gezondheidsgegevens Trustee in een eigen abonnement draait, zie sectie 12)
  en de auditketen. Elke controle heeft een infotip; de ruwe waarden, de
  keten en de auditgebeurtenissen staan onder „Technisch bewijs, voor
  auditors”
  ([#1232](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1232),
  [#1233](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1233)).

  ![SPE-1 on Azure, 24 November 2026: green, proven by AMD SEV-SNP hardware](../images/screenshots/spe-attestation-azure-sev-snp.png)

- `/admin/components`: de SPE-topologie, met een aan/uit-knop per werkruimte.
- `/admin/audit`: de keten `spe`.
- `/admin/policies`: welke vergunning aan welke beleidshash is gekoppeld.
- `/query`: de melding over de koude start terwijl de werkruimten opstarten.

## 9. Het draaien op een laptop

Zonder de overlay hieronder is SPE-1 gewoon de graaf van de hub en SPE-2 een
tweede Neo4j: federatie werkt, maar niets is verzegeld of geattesteerd. Voor de
echte flow met gesimuleerd bewijs start u de Trustee-overlay boven op de
JAD-stack ([`docker-compose.trustee.yml`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/docker-compose.trustee.yml)):

```bash
docker compose -f docker-compose.yml -f docker-compose.jad.yml \
  -f docker-compose.trustee.yml --profile federated up -d --build
```

Die voegt Trustee toe op <http://localhost:8099>, zet zijn lokale beleid en
referentiewaarden, verzegelt beide extracten en legt hun beleidshashes vast op
de hub, verplaatst de opslag van beide werkruimten naar `tmpfs`, en draait
`spe-loader-spe1` en `spe-loader-spe2` om te attesteren, te ontgrendelen en te
laden. Controleer het resultaat met `GET http://localhost:9090/spe/status` van
de proxy of op `/admin/attestation`.

De tests die het bewaken, in CI en lokaal: [Vitest](https://vitest.dev/) in [`services/spe-loader`](../../services/spe-loader), en [`opa test`](https://www.openpolicyagent.org/docs/policy-testing) over [`trustee/policies/`](../../trustee/policies) met [`scripts/test-trustee-policies.sh`](../../scripts/test-trustee-policies.sh):

```bash
cd services/spe-loader && npm test        # Vitest: extract, seal, unlock, ingest
./scripts/test-trustee-policies.sh        # opa test over trustee/policies/
./scripts/check-confcom-measurement.sh    # what HOST_DATA covers (Docker, about a minute)
```

Alle drie draaien in [`test.yml`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/.github/workflows/test.yml)
(SPE Loader Tests, Trustee Policy Tests, en SPE Policy Measurement wanneer het
sjabloon, de controle of fase 21 verandert). De beleidstests pinnen elk geval van
het resourcebeleid vast, ook HOST_DATA op de plek waar [Trustee v0.22.0](https://github.com/confidential-containers/trustee/releases/tag/v0.22.0) het
neerzet.

## 10. Het deployen op Azure

[`scripts/azure/21-aci-confidential-spe.sh`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/scripts/azure/21-aci-confidential-spe.sh)
doet het in fasen, in deze volgorde: `--trustee`, `--extracts`, `--tls-keys`, `--policy`,
`--workspaces`, `--wire-proxy`, `--check`. Het runbook bevat de vereisten (een
[PIM](https://learn.microsoft.com/en-us/entra/id-governance/privileged-identity-management/pim-configure)-rol die vóór `az login` is geactiveerd, de sessie van een uur) en wat elke
fase afdrukt; lees het voor de eerste run. Twee fasen beschermen zichzelf:
`--extracts` weigert nieuwe sleutels te maken zolang Trustee sleutels heeft,
tenzij met `--rekey`, en `--trustee` behoudt een resourcebeleid dat Trustee al
heeft.

## 11. Zero trust in plaats van een kopie per vergunning

[ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md) legt vast wat de hub hierna bouwt, en waarom die afwijkt van de
kopie per vergunning uit de ontwerphandeling.

**Wat er verandert.**

| Ontwerphandeling                                                                       | De hub, met ADR-101                                                                                                                |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Een nieuwe instantie en een klaarzetgebied per vergunning (art. 2, lid 4, art. 3 en 4) | Eén geattesteerde werkruimte per gegevenshouder; elke vergunning is daarbinnen een beheerde weergave, een sleutel en een logbereik |
| De instantie voor toegang uploadt de gegevens naar elke instantie (art. 4, lid 3)      | Het extract van de houder wordt één keer verzegeld en alleen binnen zijn geattesteerde werkruimte ontsleuteld                      |
| Verificatie door documentatie en audit (art. 5)                                        | Verificatie bij elk verzoek: de persoon, de organisatie (DCP-bewijsstuk) en de workload (attestatie)                               |
| Tools voor data science en samenwerking in elke instantie (art. 6)                     | Een interactieve werkruimte alleen waar de vergunning daarom vraagt, die de weergave leest, nooit een kopie                        |
| De instantie binnen zes maanden verwijderen (art. 8)                                   | Aan het einde van de vergunning stopt de toegang en wordt haar sleutel vernietigd; de gegevens van de houder blijven waar ze zijn  |
| Alleen sterke authenticatie van personen (art. 10, lid 4)                              | Personen via een EUDI Wallet of de identiteitsprovider; organisaties en workloads met een eigen identiteit                         |

**Zero trust** betekent dat niets wordt vertrouwd vanwege waar het draait of wie
het beheert ([NIST SP 800-207](https://csrc.nist.gov/pubs/sp/800/207/final)). Elk verzoek wordt aan de vergunning getoetst op
drie identiteiten, en de identiteit van de workload is haar hardware-attestatie.
Zo leest de hub ook art. 5, lid 2: verificatie gedurende de hele
vergunning, niet één keer aan het begin.

**Eerst de duidelijke punten**, in deze volgorde:

1. sleutels per vergunning, ingetrokken en vernietigd aan het einde van de vergunning ([#833](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/833));
2. het ODRL-beleid van de vergunning afgedwongen als een beheerde weergave binnen de werkruimte
   (cohort, variabelen, doel, aggregaten of recordniveau, k, de
   opt-out van [art. 71](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_71));
3. kleine aantallen gemaskeerd binnen de werkruimte (stap 4 van [ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md));
4. identiteiten van organisaties en workloads uit een federatie-CA en DCP-bewijsstukken
   (stap 3 van [ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md));
5. aanmelding met de EUDI Wallet, gekoppeld aan de toegang tot de SPE;
6. een write-once-opslag voor de beveiligingsrelevante logs.

**Wat het kost aan vertrouwen.** Twee vergunningen in één werkruimte delen een TEE, dus
de scheiding ertussen is logisch (weergaven, sleutels, logs), niet in hardware. Een
instantie voor toegang die voor een vergunning hardwarescheiding eist, kan er nog
altijd een tweede werkruimte voor starten; ADR-101 maakt dat de uitzondering.

## 12. Wat nog niet klaar is

- **Bolt vraagt om een clientcertificaat, maar eist het nog niet.**
  Bolt blijft op 7687 ([ADR-106](../ADRs/ADR-106-bolt-requires-the-coordinators-client-certificate.md), dat besluit 2 van ADR-100
  wijzigt): de synchronisatie van de `SpeEvent`s die de proxy elke minuut doet, de
  opt-out-schrijfacties van art. 71, de importen van overdrachten, de push-inbox
  ([ADR-095](../ADRs/ADR-095-a-push-data-plane-on-the-dataplane-sdk-beside-siglet.md)),
  `/spe/status` en de vastgepinde handshake van ADR-105 gebruiken het allemaal, en een
  gateway-endpoint voor elk daarvan zou de trusted computing base laten groeien. In plaats daarvan
  vertrouwt Neo4j voor Bolt-clients alleen de SPE-CA en het loadercertificaat van elke start.
  Met `client_auth` op `OPTIONAL` (de standaard van het sjabloon) komt een client
  zonder certificaat er nog steeds in; `REQUIRE` volgt zodra de proxy dat van de
  coördinator toont.
- **De proxy is op Azure nog niet omgezet naar de gateways.** Zijn clientsleutel
  bereikt hem uit Key Vault als een `keyvaultref` in de stap na stap 4 van ADR-100;
  tot dan bevraagt hij de werkruimten via Bolt zoals voorheen, zonder
  clientcertificaat.

- **De toegangsinstantie draait nog geen eigen Trustee.** De shares van Trustee
  staan in het abonnement van de hub, dus de eigenaar van het abonnement zou ze
  kunnen lezen. Om de soevereiniteitsclaim waar te maken, draait MedReg DE
  Trustee in een eigen abonnement ([ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md#decision) beslissing 3).
- **Het vertrouwen blijft liggen bij AMD en bij de utility-VM van Microsoft.**
  De bevestiging door Microsoft van de meting van de utility-VM wordt door de
  beheerder vergeleken, maar haar [COSE](https://datatracker.ietf.org/doc/html/rfc9052)-handtekening wordt nog niet
  cryptografisch geverifieerd.
- **[ADR-073](../ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md) is geaccepteerd, maar op Azure nog niet toegepast.** Het TCB-minimum en de tests ervan staan op `main`
  ([#836](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/836)).
- **AKS is vandaag geen optie.** Het tenantbeleid weigerde het
  (`RequestDisallowedByPolicy`); er is een uitzondering aangevraagd. Microsoft
  was bovendien bezig AKS confidential containers [uit te faseren](https://github.com/Azure/AKS/issues/3781) ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision)).
- **Nog niet besloten** ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#not-decided-here)): welke EU-provider het geval per workload
  buiten Azure host, en Trustee in een eigen abonnement.

Issues: [#774](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/774)
(de deployment op Azure), [#27](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/27),
[#481](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/481),
[#716](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/716),
[#833](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/833).

## 13. De beslissingen, op volgorde

| ADR                                                                                               | Beslissing                                                                                              | Status                                         |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| [ADR-037](../ADRs/ADR-037-secure-processing-environment-confidential-computing.md)                | Confidential containers met remote attestation, geen vertrouwen in de beheerder                         | Geaccepteerd                                   |
| [ADR-052](../ADRs/ADR-052-confidential-spe-on-azure-revisited.md)                                 | AKS met Kata en Azure Attestation                                                                       | Vervangen door ADR-068                         |
| [ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md) | CNCF Confidential Containers, een Trustee die de toegangsinstantie draait, Neo4j geladen per vergunning | Geaccepteerd; besluit 3 vervangen door ADR-101 |
| [ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)                   | Twee werkruimten als ACI confidential containers; de beleidshash is HOST_DATA                           | Geaccepteerd (2026-11-02)                      |
| [ADR-072](../ADRs/ADR-072-spe-workspaces-start-on-demand.md)                                      | Standaard gestopt, gestart door een gefedereerde query, gestopt na 30 inactieve minuten                 | Geaccepteerd (2026-11-02)                      |
| [ADR-073](../ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md)                                 | De SEV-SNP-TCB wordt gecontroleerd tegen een minimum per component                                      | Geaccepteerd (2026-11-24)                      |
| [ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)           | De proxy coördineert een federatie van geattesteerde werkruimten                                        | Geaccepteerd (2026-11-25)                      |
| [ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md)                    | Zero trust, één werkruimte per houder, een vergunning als beheerde weergave en sleutel, geen kopie      | Geaccepteerd (2026-11-26)                      |
| [ADR-106](../ADRs/ADR-106-bolt-requires-the-coordinators-client-certificate.md)                   | Bolt blijft op 7687 en eist het clientcertificaat van de coördinator                                    | Geaccepteerd (2026-11-29)                      |
