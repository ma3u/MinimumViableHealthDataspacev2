---
source: docs/developer/secure-processing-environment.md
sourceHash: 801d8bf6942254037b048c3ce2866a92bdc76ced47eb2971050b43134a39c21b
language: de
summary: "Wie der Hub die sichere Verarbeitungsumgebung nach Art. 73 aus Confidential Containers aufbaut: die beiden SPE-Workspaces auf ACI mit AMD SEV-SNP, der Trustee, den die Zugangsstelle betreibt, wie ein Workspace seinen Schlüssel erhält, was eine föderierte Abfrage durchläuft, wie Sie alles auf einem Laptop ausführen und was noch fehlt."
---

# Die sichere Verarbeitungsumgebung (SPE) und ihre Confidential Containers

Ein Gesundheitsdatennutzer erhält nie die Zeilen der Patientinnen und Patienten. Er stellt eine Frage, die
Frage läuft in einer **sicheren Verarbeitungsumgebung** (SPE) direkt bei den
Daten, und zurück kommen nur Aggregate, die die Ausgabeprüfungen bestehen (Verordnung
(EU) 2025/327, [Art. 73](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_73)). Diese Seite erklärt, wie der Hub diese
Umgebung aus Confidential Containers aufbaut, sodass die Aussage „auch der Betreiber
kann die Daten nicht lesen“ auf Hardware beruht statt auf Vertrauen. Sie
behandelt, was wo läuft, wie ein Workspace seinen Schlüssel erhält, was eine Abfrage
durchläuft, wie Sie alles auf einem Laptop ausführen und was noch fehlt.

Die Entscheidungen sind [ADR-037](../ADRs/ADR-037-secure-processing-environment-confidential-computing.md)
(das Muster), [ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md)
(der Entwurf), [ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)
(das Azure-Deployment) und [ADR-072](../ADRs/ADR-072-spe-workspaces-start-on-demand.md)
(Start bei Bedarf). Die Schritt-für-Schritt-Anleitung für den Betrieb ist das Runbook
[SPE-Attestierung auf Azure](../knowledge/runbooks/spe-attestation-azure.md).

> **Unsere Haltung zum Entwurf des Durchführungsrechtsakts.** Der Entwurf der Kommission
> (Ares(2026)10903532) baut eine SPE als Kopie je Datengenehmigung: eine neue
> Instanz, ein Staging-Bereich, ein Hochladen durch die Zugangsstelle und eine
> nachzuweisende Löschung, für jede Datengenehmigung. Das macht SPEs teuer im Betrieb
> und lässt aus, was Datenräume bereits haben: Identitäten für Organisationen und Workloads,
> eIDAS 2.0 und maschinenlesbare Datengenehmigungen. Der Hub baut stattdessen Zero Trust, mit
> einem attestierten Workspace je Gesundheitsdateninhaber, und jede Datengenehmigung darin als
> gesteuerte Sicht, Schlüssel und Protokollbereich ([ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md), angenommen). Abschnitt 11 nennt die
> klaren Punkte, die wir zuerst bauen. Unsere Stellungnahme an die Kommission steht in
> [#1225](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1225).

## 1. Die Idee in einem Absatz

Jeder der beiden Gesundheitsdateninhaber hat einen **Workspace**: SPE-1 für AlphaKlinik
Berlin, SPE-2 für Limburg Medical Centre. Ein Workspace ist eine vertrauliche
Containergruppe: Ihr Arbeitsspeicher wird von der CPU verschlüsselt ([AMD SEV-SNP](https://docs.kernel.org/arch/x86/amd-memory-encryption.html#secure-nested-paging-snp)), und die
CPU signiert einen Bericht darüber, was genau darin gestartet wurde. Die Daten des Workspaces
kommen versiegelt an, und den Schlüssel hält ein **Trustee**, den die Zugangsstelle für
Gesundheitsdaten (MedReg DE) betreibt. Der Trustee gibt den Schlüssel nur frei, wenn der signierte
Bericht belegt, dass der Workspace genau den Code ausführt, für den die Datengenehmigung erteilt
wurde. **Kein Schlüssel, keine Daten**: Ein geändertes Image, ein geänderter Befehl oder eine geänderte Umgebungsvariable
ergibt einen anderen Policy-Hash, und der Schlüssel bleibt, wo er ist.

## 2. Das Framework: CNCF Confidential Containers (CoCo)

Die SPE baut auf [Confidential Containers](https://confidentialcontainers.org/) (CoCo) auf, seit Juli 2026
ein [CNCF-Incubating-Projekt](https://www.cncf.io/blog/2026/07/22/confidential-containers-becomes-a-cncf-incubating-project/). CoCo betreibt Container in
Hardware-TEEs und gibt Geheimnisse nur an Workloads heraus, die nachweisen,
was sie sind ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md), Entscheidung 1). CoCo hat drei Teile; der
Hub nutzt heute zwei davon:

| CoCo-Teil                                                                           | Was er ist                                                                                                                                                                                                                                                                                                                                                                                                            | Hier genutzt                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **[Trustee](https://github.com/confidential-containers/trustee)**                   | Der Key Broker Service ([KBS](https://github.com/confidential-containers/trustee/tree/v0.22.0/kbs)), der Attestierungsdienst ([AS](https://github.com/confidential-containers/trustee/tree/v0.22.0/attestation-service)) und der Referenzwertdienst ([RVPS](https://github.com/confidential-containers/trustee/tree/v0.22.0/rvps)): Er prüft die Nachweise eines TEE und gibt Geheimnisse nach einer Richtlinie frei. | Ja, [v0.22.0](https://github.com/confidential-containers/trustee/releases/tag/v0.22.0), betrieben von der Zugangsstelle: ACA-App `mvhd-trustee` auf Azure, lokal der Dienst `trustee` in [`docker-compose.trustee.yml`](../../docker-compose.trustee.yml#L61).                                                                                                                                                                                                       |
| **[Guest Components](https://github.com/confidential-containers/guest-components)** | Was im TEE läuft, um die Nachweise zu sammeln und mit dem Trustee zu sprechen: die [Attester](https://github.com/confidential-containers/guest-components/tree/v0.22.0/attestation-agent/attester) und [`kbs-client`](https://github.com/confidential-containers/trustee/tree/v0.22.0/tools/kbs-client).                                                                                                              | Ja: Der Init-Container `spe-unlock` nutzt `kbs-client` mit dem SEV-SNP-Attester, gepatcht, damit er ACI nach dem einfachen Bericht fragt ([`kbs-client.aci.Dockerfile`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/services/spe-loader/kbs-client.aci.Dockerfile)).                                                                                                                                                                            |
| **[Kata Containers](https://katacontainers.io/) als Laufzeit**                      | Startet jeden Pod in einer eigenen vertraulichen Micro-VM, über eine Kubernetes-[`RuntimeClass`](https://kubernetes.io/docs/concepts/containers/runtime-class/) oder als [Peer Pods](https://github.com/confidential-containers/cloud-api-adaptor) in einer Cloud.                                                                                                                                                    | Nicht auf Azure: Die Tenant-Richtlinie hat AKS abgelehnt, und die Azure-Tests der Peer Pods sind abgeschaltet. Stattdessen stellen die vertraulichen Containergruppen von ACI die SEV-SNP-Utility-VM ([ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)). Auf dem Mac ist Kata eine optionale lokale Laufzeitprüfung ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision), M2). |

Auf Azure kommt die Isolation also von ACI, und die Vertrauensentscheidung
(welche Workload einen Schlüssel bekommt) vom Trustee aus CoCo. Ein späterer
Wechsel zu Kata auf Kubernetes ändert die Laufzeit und den Richtliniengenerator
([`genpolicy`](https://github.com/kata-containers/kata-containers/tree/main/src/tools/genpolicy) statt [`az confcom`](https://learn.microsoft.com/en-us/cli/azure/confcom)), nicht den Trustee, die Genehmigung oder
ihren Policy-Hash.

## 3. Begriffe

| Begriff                                                                                                                                                            | Was es ist                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Confidential Computing**                                                                                                                                         | Code in einer vertrauenswürdigen Ausführungsumgebung (TEE) ausführen, deren Arbeitsspeicher weder Host noch Hypervisor noch Cloud-Betreiber lesen können.                                                                                                                                                     |
| **[AMD SEV-SNP](https://docs.kernel.org/arch/x86/amd-memory-encryption.html#secure-nested-paging-snp)**                                                            | Die TEE, die die Workspaces nutzen (EPYC 9V74, Genoa). Sie verschlüsselt den Arbeitsspeicher der VM und erzeugt einen Attestierungsbericht, signiert mit einem Schlüssel, dessen Kette bis zu AMD reicht. Intel TDX wird nicht genutzt.                                                                       |
| **Confidential Container**                                                                                                                                         | Eine Containergruppe, die in ihrer eigenen SEV-SNP-Utility-VM läuft. Auf Azure: eine Gruppe in [Azure Container Instances](https://learn.microsoft.com/en-us/azure/container-instances/container-instances-confidential-overview) (ACI) mit `sku: Confidential`.                                              |
| **[ccePolicy](https://learn.microsoft.com/en-us/azure/container-instances/container-instances-confidential-overview#confidential-computing-enforcement-policies)** | Die Confidential Computing Enforcement Policy einer ACI-Gruppe: die Images per Digest, die Befehle, die Umgebung und die Mounts, die laufen dürfen. Erzeugt mit [`az confcom acipolicygen`](https://learn.microsoft.com/en-us/cli/azure/confcom#az-confcom-acipolicygen).                                     |
| **HOST_DATA**                                                                                                                                                      | Ein Feld des SEV-SNP-Berichts, das beim Start gesetzt wird. ACI legt dort den [SHA-256](https://csrc.nist.gov/pubs/fips/180-4/upd1/final) der ccePolicy ab, sodass die Hardware dafür bürgt, mit welcher Policy die Gruppe gestartet ist.                                                                     |
| **Policy-Hash**                                                                                                                                                    | Dieser SHA-256, festgehalten in der Datengenehmigung (`HDABApproval.policyHash`) und in der Ressourcen-Policy des Trustee. Er bindet eine Datengenehmigung an genau eine Workload.                                                                                                                            |
| **Trustee**                                                                                                                                                        | Der Key Broker von [CNCF Confidential Containers](https://confidentialcontainers.org/): KBS (Key Broker Service), AS (Attestation Service) und RVPS (Referenzwerte). Version [v0.22.0](https://github.com/confidential-containers/trustee/releases/tag/v0.22.0), betrieben von der Zugangsstelle.             |
| **Referenzwerte**                                                                                                                                                  | Womit der Trustee den Bericht vergleicht: die Startmessung der Utility-VM von Microsoft und die Mindest-TCB (Firmware- und Microcode-Versionen).                                                                                                                                                              |
| **Versiegelter Extrakt**                                                                                                                                           | Die Hälfte der synthetischen Patientinnen und Patienten, die ein Workspace erhält, Format `mvhd-spe-extract/1`: JSON Lines, gzip-komprimiert, mit [AES-256-GCM](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf) verschlüsselt unter einem neuen Schlüssel je Datengenehmigung. |

## 4. Wo es läuft und was jeder Ort belegt

Der Entwurf ist überall derselbe; der Unterschied liegt darin, ob echte Hardware
die Nachweise signiert. Die UI sagt, welcher Fall vorliegt, mit einem von drei Labels
([`ui/src/lib/spe.ts`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/ui/src/lib/spe.ts)),
und behauptet nie mehr, als die Nachweise zeigen ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision), Entscheidung 5).

| Wo                             | Was echt ist                                                                                                                                                                                                                          | Label                             |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| **Laptop, CI, statische Demo** | Trustee, der Hash der Datengenehmigung in seiner Policy, die Schlüsselfreigabe, der versiegelte Extrakt, Neo4j, das ihn lädt, der Audit-Trail. Die Nachweise kommen vom Beispiel-Attester des Trustee, weil ein Laptop keine TEE hat. | "Simulated attestation"           |
| **Azure, Knotenebene (A1)**    | SEV-SNP-Hardware mit gemessenem Boot, aber nicht, welcher Container lief. Nicht bereitgestellt.                                                                                                                                       | "Attested: SEV-SNP node"          |
| **Azure, je Workload (A2)**    | ACI Confidential Containers in westeurope: Die Policy je Workload wird von der Hardware geprüft. Lief am 2026-11-02 durchgängig ([#774](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/774)).                          | "Attested: confidential workload" |

Die geseedeten `SPESession`-Knoten im Trust-Center-Graphen
([`neo4j/seed-trust-center.cypher`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/neo4j/seed-trust-center.cypher))
tragen `simulated: true`; sie veranschaulichen das Modell und sind keine Nachweise.

## 5. Die Teile auf Azure

| Teil                      | Azure-Ressource                                                       | Was es tut                                                                                                                            |
| ------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| SPE-1, AlphaKlinik Berlin | ACI-Gruppe `mvhd-spe-1`, `sku: Confidential`, westeurope              | Init-Container `spe-unlock` attestiert und holt den Schlüssel; `neo4j` hält die Daten; Sidecar `spe-ingest` lädt sie                  |
| SPE-2, Limburg MC         | ACI-Gruppe `mvhd-spe-2`, gleicher Aufbau                              | dasselbe, mit der anderen Hälfte der synthetischen Patientinnen und Patienten                                                         |
| Trustee (MedReg DE)       | ACA-App `mvhd-trustee`, Job `mvhd-trustee-admin`                      | prüft die SEV-SNP-Nachweise gegen die Kette von AMD, die Referenzwerte und HOST_DATA und gibt dann `default/spe-<n>/extract-key` frei |
| Zustand des Trustee       | Dateifreigaben `trustee-keys`, `trustee-data`                         | Admin-Schlüssel, Token-Schlüssel, Policies, Referenzwerte, Extrakt-Schlüssel. Nie der Key Vault des Hubs                              |
| Versiegelte Extrakte      | Freigabe `spe-extracts`, eingebaut ins Image `mvhd-spe-loader-spe<n>` | nur Chiffretext; der Digest des Extrakts ist Teil des Policy-Hashs                                                                    |
| Föderation und Audit      | ACA-App `mvhd-neo4j-proxy`                                            | schickt die föderierten Fragen an die Workspaces, wendet die Ausgabeprüfungen an, hängt ihre `spe.*`-Ereignisse an die Audit-Kette an |

Die Gruppenvorlage ist
[`scripts/azure/aci/spe-workspace.template.json`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/scripts/azure/aci/spe-workspace.template.json).
Alles andere im Hub bleibt auf Azure Container Apps (ACA), das in einer EU-Region
noch kein vertrauliches Workload-Profil hat. [Azure Attestation](https://learn.microsoft.com/en-us/azure/attestation/overview) und [Secure Key Release
aus Key Vault](https://learn.microsoft.com/en-us/azure/confidential-computing/concept-skr-attestation) wurden erwogen und sind bewusst **nicht** im Schlüsselpfad:
Die Zugangsstelle entscheidet, wer einen Schlüssel erhält, nicht der Cloud-Betreiber
([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision), Entscheidung 1, [ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md#alternatives-considered) „Alternatives considered“).

## 6. Die Vertrauenskette

```mermaid
sequenceDiagram
    participant HDAB as Zugangsstelle (MedReg DE)
    participant T as Trustee
    participant W as Workspace (ACI, SEV-SNP)
    participant CPU as AMD SEV-SNP
    HDAB->>T: Policy-Hash der Datengenehmigung, Referenzwerte, Extrakt-Schlüssel
    W->>CPU: Start mit ccePolicy
    CPU-->>W: Bericht, von AMD signiert, HOST_DATA = SHA-256(ccePolicy)
    W->>T: spe-unlock sendet den Bericht
    T->>T: AMD-Signatur (VCEK), Startmessung, TCB-Minimum, HOST_DATA = Policy-Hash
    alt jede Prüfung besteht
        T-->>W: Extrakt-Schlüssel
        W->>W: in den Arbeitsspeicher entschlüsseln, Neo4j laden, Klartext löschen
    else eine Prüfung schlägt fehl
        T-->>W: abgelehnt (Exit-Code 3)
        W->>W: Neo4j startet leer, die Ablehnung wird protokolliert
    end
```

1. **Die Datengenehmigung legt die Workload fest.** [`21-aci-confidential-spe.sh --policy`](../../scripts/azure/21-aci-confidential-spe.sh)
   erzeugt die ccePolicy aus der Vorlage. Ihr SHA-256 wird in die
   Datengenehmigung (`HDABApproval`) und in die Ressourcen-Policy des Trustee geschrieben
   ([`trustee/policies/resource-azure.rego.tmpl`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/trustee/policies/resource-azure.rego.tmpl)).
2. **Die Hardware bürgt dafür.** ACI startet die Gruppe in einer SEV-SNP-Utility-VM
   und legt den Hash der Policy in HOST_DATA des signierten Berichts ab.
3. **Der Trustee prüft vier Dinge:** die Signatur zurück bis zu AMD ([VCEK](https://kdsintf.amd.com/) aus dem
   Key Distribution Service von AMD), die Startmessung der Utility-VM
   gegen einen fixierten Referenzwert, die TCB gegen ein Minimum je Komponente
   ([ADR-073](../ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md),
   [`attestation-ear-cpu.rego`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/trustee/policies/attestation-ear-cpu.rego))
   und HOST_DATA gegen den Hash der Datengenehmigung.
4. **Erst dann verlässt der Schlüssel den Trustee.** Ist kein Referenzwert fixiert,
   lehnt die Policy ab: Ein „Entsperren bei erster Nutzung“ gibt es nicht.

Secrets reisen nicht in der Policy. Sie erreichen die Gruppe über deren Secret-Volume,
sodass das Rotieren eines Secrets den Hash nicht ändert.

Was der Hash abdeckt, legt eine Prüfung fest, eine Änderung nach der anderen
([ADR-105](../ADRs/ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md),
Context):

| Änderung an der Vorlage                                    | HOST_DATA     |
| ---------------------------------------------------------- | ------------- |
| Ein anderer Image-Digest                                   | ändert sich   |
| Ein anderer Umgebungswert                                  | ändert sich   |
| Neo4js Bolt-`client_auth`, `OPTIONAL` zu `REQUIRE`         | ändert sich   |
| Die Neo4j-Bind-Adresse `127.0.0.1`, geändert oder entfernt | ändert sich   |
| Anderer Inhalt des Secret-Volumes                          | bleibt gleich |
| Ein anderer freigegebener Port                             | bleibt gleich |

[`scripts/check-confcom-measurement.sh`](../../scripts/check-confcom-measurement.sh)
führt `az confcom acipolicygen` auf einer Kopie der Vorlage aus, die öffentliche
Images verwendet. Das Skript nutzt die Versionen von az CLI und confcom, die Phase 21 festlegt, läuft
im azure-cli-Container (confcom verweigert macOS) und braucht keine Azure-Anmeldung. Es
schlägt fehl, wenn eine Zeile etwas anderes misst, die Zeilen „bleibt gleich“ eingeschlossen, sodass ein confcom,
das anfängt, Secrets oder Ports zu messen, auffällt. Die Vorlage setzt
die Bind-Adresse noch nicht ([ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)
Schritt 3), daher fügt die Kopie sie hinzu.

## 7. Im Inneren eines Workspaces

Jede Gruppe hat drei Container, gebaut aus
[`services/spe-loader`](https://github.com/ma3u/MinimumViableHealthDataspacev2/tree/main/services/spe-loader):

- **`spe-unlock`** (Init-Container): attestiert mit `kbs-client`, gebaut mit dem
  Feature `snp-attester`, holt den Schlüssel und entschlüsselt den Extrakt in das
  `emptyDir`-Volume `work`. Mit demselben Token erhält er den Bolt-TLS-Schlüssel
  des Workspaces, neben dem Trustee erzeugt und dort verwahrt, und schreibt ihn in das
  In-Memory-Volume `bolt-tls`, aus dem Neo4j Bolt bedient; ohne ihn gibt es einen
  Wegwerfschlüssel und keine Daten ([ADR-105](../ADRs/ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md)).
  Außerdem schreibt er in `bolt-tls/trusted`, wer sich mit Bolt verbinden darf: die
  SPE-CA für das Client-Zertifikat des Koordinators und ein selbstsigniertes
  Client-Zertifikat, das er bei jedem Start für `spe-ingest` erzeugt; dessen Schlüssel geht nur in
  das In-Memory-Volume `loader-tls` ([ADR-106](../ADRs/ADR-106-bolt-requires-the-coordinators-client-certificate.md)). Die JVM von Neo4j
  lehnt ein Zertifikat ab, dessen extendedKeyUsage nur `serverAuth` ist, sodass das
  eigene Zertifikat eines Workspaces nicht als Client durchgeht.
- **`neo4j`**: [Neo4j 5.26](https://neo4j.com/release-notes/database/neo4j-5/) Community, [1,5 vCPU](../../scripts/azure/aci/spe-workspace.template.json#L166) und 4 GiB, Speicher im
  `emptyDir`-Volume `neo4j-data`, Bolt mit verpflichtendem TLS, HTTP aus. Neo4j ist
  **kein langlebiger Speicher**: Es hält die Daten nur im Arbeitsspeicher und auf
  flüchtigem Speicher innerhalb der TEE. Es gibt einen Workspace je Gesundheitsdateninhaber,
  und jede Datengenehmigung wird darin abgegrenzt, statt einen eigenen Workspace zu bekommen
  ([ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md), das [ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision), Entscheidung 3, ablöst).
- **`spe-ingest`** (Sidecar): lädt den Extrakt, wendet
  [`neo4j/init-schema.cypher`](../../neo4j/init-schema.cypher) und die HealthDCAT-AP-Registrierung der SPE an,
  löscht den Klartext, protokolliert die Attestierung und läuft als
  **Gateway** des Workspaces weiter: `POST /federated/run` auf Port 8443, mit gegenseitigem
  TLS auf dem Schlüssel, den der Trustee freigegeben hat
  ([`gateway.ts`](../../services/spe-loader/src/gateway.ts),
  [ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)
  Entscheidung 2). Es akzeptiert genau einen Client, den Koordinator, dessen Zertifikat die
  SPE-CA signiert hat; die CA ist ein Umgebungswert des Containers und steht daher in
  der ccePolicy und im Policy-Hash. Ein abgelehnter Workspace hat einen Wegwerfschlüssel,
  sodass kein Koordinator einen Handshake mit ihm abschließt.

**Die Daten.** Jeder Workspace erhält etwa die Hälfte der synthetischen Patientinnen und Patienten des Hubs, ausgewählt durch einen Hash der Patienten-ID ([ADR-125](../ADRs/ADR-125-a-shared-datasets-patients-are-shared-out-by-a-hash-of-their-id.md)): die
FHIR-Datensätze ([Patient](https://hl7.org/fhir/R4/patient.html), [Condition](https://hl7.org/fhir/R4/condition.html), [Observation](https://hl7.org/fhir/R4/observation.html) und der Rest), die passende
[OMOP-CDM-Person](https://ohdsi.github.io/CommonDataModel/cdm54.html#person) mit ihren Datensätzen und die Konzepte, mit denen sie kodiert sind. Sandbox-Patientinnen
und -Patienten sowie die der Klarbefund-App bleiben außen vor. Das Label
`OptedOut` einer Person reist mit den Daten ([Art. 71](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_71)).

**Stoppen heißt Löschen.** Die Speicher liegen im Arbeitsspeicher, daher verliert eine
gestoppte oder gelöschte Gruppe jede Zeile. Jeder Start attestiert erneut und lädt erneut. Eine Falle:
[`az container restart`](https://learn.microsoft.com/en-us/cli/azure/container#az-container-restart) führt den Init-Container nicht erneut aus, daher fragt eine neu gestartete
Gruppe den Trustee nie wieder; stoppen und starten Sie sie stattdessen
([`docs/gotchas.md`](../gotchas.md), 2026-11-01).

**Die Befehle des Loaders** (`spe-loader <command>`): `policy-hash`,
`trustee-configure`, `record-permit`, `export`, `encrypt`, `extract`,
`unlock`, `ingest` und `load`. Exit-Code 3 bedeutet, dass der Schlüssel abgelehnt wurde; 2 bedeutet,
dass eine Datenbank oder der Trustee nicht geantwortet hat.

## 8. Was eine föderierte Abfrage durchläuft

1. Ein Gesundheitsdatennutzer fragt auf `/query` oder in natürlicher Sprache. Die UI ruft
   [`/api/federated`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/ui/src/app/api/federated/route.ts)
   auf (oder [`/api/nlq`](../../ui/src/app/api/nlq/route.ts) mit `federated: true`).
2. **Kaltstart** ([ADR-072](../ADRs/ADR-072-spe-workspaces-start-on-demand.md)).
   Die Workspaces sind standardmäßig gestoppt, um Kosten zu sparen. Eine föderierte Abfrage durch
   `EDC_ADMIN`, `HDAB_AUTHORITY` oder `DATA_USER` startet sie, ebenso eine Anmeldung mit einer dieser Rollen ([ADR-108](../ADRs/ADR-108-spe-workspaces-start-at-sign-in.md)); bis sie laufen,
   lautet die Antwort **503** mit `state` `starting` oder `stopped`,
   `etaSeconds` (240 aus dem gestoppten Zustand) und einem [`Retry-After`](https://www.rfc-editor.org/rfc/rfc9110#section-10.2.3)-Header. Gemessen: Der
   Schlüssel kommt nach etwa einer Minute, die Daten sind nach etwa drei geladen,
   SPE-2 antwortet nach etwa vier. Der Job `mvhd-spe-idle-stop` läuft alle
   15 Minuten und stoppt einen Workspace, der 30 Minuten untätig war.
3. **Der Proxy verteilt die Frage.** [`services/neo4j-proxy`](../../services/neo4j-proxy) lehnt eine Liste von
   Datensätzen über Personen ab, bevor ein Workspace gefragt wird, gibt der Abfrage eine
   `federationQueryId` und schickt sie an jeden Workspace
   ([`spe-dispatch.ts`](../../services/neo4j-proxy/src/spe-dispatch.ts),
   `POST /federated/query`, `GET /federated/stats`, `/nlq` mit
   `federated: true`): über das Gateway des Workspaces, wenn
   `NEO4J_SPE<n>_GATEWAY_URL` gesetzt ist, mit dem Client-Zertifikat
   des Koordinators (`NEO4J_SPE_CLIENT_KEY_FILE`, `NEO4J_SPE_CLIENT_CERT_FILE`);
   sonst über Bolt mit TLS, den direkten Weg, solange `SPE_DIRECT_BOLT` nicht
   `false` ist (der Compose-Stack hat kein Gateway).
4. **Im Workspace, bevor etwas hinausgeht** (das Gateway, in dieser
   Reihenfolge): das Zertifikat des Koordinators; die Ablehnungen des Koordinators noch einmal
   (nur lesendes Cypher, nichts außerhalb des Graphen, keine Liste über Personen, k
   nie unter den 5 des Workspaces); ein `SpeEvent {kind: 'federated-query',
federationQueryId, cypherSha256, permitId, at}`, und keine Antwort, wenn es nicht
   geschrieben werden kann; die Abfrage in einer Lesesitzung ohne die Patientinnen und Patienten mit
   Widerspruch ([Art. 71](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_71)); jede Anzahl unter k als `<k`; das Ergebnis und die
   Zeilenzahl im Ereignis; dann die maskierte Antwort. Die Maskierung und die
   Ablehnungen stehen in [`packages/query-rules`](../../packages/query-rules), dem
   Code, aus dem auch der Proxy gebaut wird, sodass die beiden nicht auseinanderlaufen können.
5. **Noch einmal im Koordinator, als zweite Linie.** Gruppen kleiner als k werden
   verworfen, und Zellen unter k werden zu `<k`, mit k = 5 ([`MIN_COHORT_SIZE`](../../services/neo4j-proxy/src/config.ts#L150),
   [`k-anonymity.ts`](../../packages/query-rules/src/k-anonymity.ts));
   Personen mit Widerspruch werden ausgeschlossen
   ([`opt-out.ts`](../../packages/query-rules/src/opt-out.ts)); Summen über
   die Workspaces lassen jede Anzahl weg, die ein Workspace maskiert hat (`combineCounts`).
6. **Nur Aggregate kommen zurück** zur UI, über den Proxy.

**Der Audit-Trail.** Der Proxy liest jede Minute die Ereignisse jedes Workspaces und
hängt sie an die Audit-Kette `spe` des Hubs an ([ADR-045](../ADRs/ADR-045-observability-and-regulatory-audit-trail.md)): `spe.attestation`,
`key_release`, `key_refused`, `workspace_loaded`, `workspace_destroyed` und
`optout_synced`. Zwei weitere sind die eigene Beobachtung des Proxys
([ADR-105](../ADRs/ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md)):
Den Bolt-Schlüssel eines Workspaces gibt der Trustee nur an diesen attestierten Workspace frei,
sodass ein abgelehnter leer mit einem Wegwerfschlüssel startet, dem der Proxy nicht
vertraut, und nicht gelesen werden kann. Der Proxy protokolliert dann `spe.unattested`, einmal je
Änderung, mit der Klasse des TLS-Fehlers (`certificate_not_trusted`,
`connection_refused`, `timeout`), und `spe.attested`, wenn der Workspace
sein Zertifikat wieder vorlegt. Er hält fest, was der Hub sehen kann, nämlich kein attestiertes
Zertifikat, und kann eine Ablehnung nicht von einer Netzstörung unterscheiden. Eine Abfrage, die
durch ein Gateway lief, ist `spe.federated_query`, vom Workspace selbst geschrieben,
mit der `federationQueryId` der Abfrage neben dem eigenen Eintrag des Hubs, sodass eine
Aufsichtsbehörde eine Abfrage vom Hub bis zu jedem Workspace verfolgen kann, ohne dem
Koordinator glauben zu müssen, was ein Workspace getan hat.

**Wo Sie es in der UI sehen**, angemeldet als `edcadmin`:

- `/admin/attestation`: eine Ampel pro Workspace und fünf einfache Prüfungen.
  Grün heißt: Der Nachweis kommt aus der Hardware, HOST_DATA im Bericht
  entspricht dem Richtlinien-Hash der Datengenehmigung, und der Schlüssel
  wurde herausgegeben; Gelb heißt: Es funktioniert, ist aber nicht ganz
  nachgewiesen (Beispielnachweis, noch nicht verglichen, noch kein
  Schlüssel); Rot heißt: gesperrt (Nachweis fehlgeschlagen, Schlüssel
  verweigert oder Software, die die Datengenehmigung nicht erlaubt). Die
  Prüfungen: vertrauliche Hardware, die Software der Datengenehmigung, der
  Schlüssel erst nach der Prüfung, wo der Schlüssel liegt (auf Azure gelb,
  bis die Zugangsstelle für Gesundheitsdaten Trustee in einem eigenen
  Abonnement betreibt, siehe Abschnitt 12) und die Audit-Kette. Jede hat
  einen Infotext; die Rohwerte, die Kette und die Audit-Ereignisse liegen
  unter „Technische Nachweise, für Prüfer“
  ([#1232](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1232),
  [#1233](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/1233)).

  ![SPE-1 on Azure, 24 November 2026](../images/screenshots/spe-attestation-azure-sev-snp.png)

- `/admin/components`: die SPE-Topologie, mit einem Ein-/Aus-Schalter je Workspace.
- `/admin/audit`: die Kette `spe`.
- `/admin/policies`: welche Datengenehmigung an welchen Policy-Hash gebunden ist.
- `/query`: der Kaltstart-Hinweis, während die Workspaces starten.

## 9. Auf einem Laptop ausführen

Ohne das unten genannte Overlay ist SPE-1 einfach der Graph des Hubs und SPE-2 ein zweites
Neo4j: Die Föderation funktioniert, aber nichts ist versiegelt oder attestiert. Für den echten
Ablauf mit simulierten Nachweisen starten Sie das Trustee-Overlay auf dem JAD-Stack
([`docker-compose.trustee.yml`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/docker-compose.trustee.yml)):

```bash
docker compose -f docker-compose.yml -f docker-compose.jad.yml \
  -f docker-compose.trustee.yml --profile federated up -d --build
```

Es fügt den Trustee unter <http://localhost:8099> hinzu, setzt dessen lokale Policy und
Referenzwerte, versiegelt beide Extrakte und hält ihre Policy-Hashes im
Hub fest, verlegt die Speicher beider Workspaces auf `tmpfs` und führt `spe-loader-spe1` und
`spe-loader-spe2` aus, um zu attestieren, zu entsperren und zu laden. Prüfen Sie das Ergebnis mit
`GET http://localhost:9090/spe/status` des Proxys oder auf `/admin/attestation`.

Die Tests, die es absichern, in der CI und lokal: [Vitest](https://vitest.dev/) in [`services/spe-loader`](../../services/spe-loader) und [`opa test`](https://www.openpolicyagent.org/docs/policy-testing) über [`trustee/policies/`](../../trustee/policies) mit [`scripts/test-trustee-policies.sh`](../../scripts/test-trustee-policies.sh):

```bash
cd services/spe-loader && npm test        # Vitest: extract, seal, unlock, ingest
./scripts/test-trustee-policies.sh        # opa test over trustee/policies/
./scripts/check-confcom-measurement.sh    # what HOST_DATA covers (Docker, about a minute)
```

Alle drei laufen in [`test.yml`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/.github/workflows/test.yml)
(SPE Loader Tests, Trustee Policy Tests und SPE Policy Measurement, wenn sich die
Vorlage, die Prüfung oder Phase 21 ändert). Die Policy-Tests fixieren jeden Fall
der Ressourcen-Policy, einschließlich HOST_DATA an der Stelle, an der [Trustee v0.22.0](https://github.com/confidential-containers/trustee/releases/tag/v0.22.0)
es ablegt.

## 10. Auf Azure bereitstellen

[`scripts/azure/21-aci-confidential-spe.sh`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/scripts/azure/21-aci-confidential-spe.sh)
erledigt das in Phasen, in dieser Reihenfolge: `--trustee`, `--extracts`, `--tls-keys`, `--policy`,
`--workspaces`, `--wire-proxy`, `--check`. Das Runbook nennt die
Voraussetzungen (eine [PIM](https://learn.microsoft.com/en-us/entra/id-governance/privileged-identity-management/pim-configure)-Rolle, aktiviert vor `az login`, die einstündige Sitzung)
und was jede Phase ausgibt; lesen Sie es vor dem ersten Lauf. Zwei Phasen schützen
sich selbst: `--extracts` verweigert ein Neuverschlüsseln, solange der Trustee Schlüssel hält, außer mit
`--rekey`, und `--trustee` behält eine Ressourcen-Policy, die der Trustee bereits hält.

## 11. Zero Trust statt einer Kopie je Datengenehmigung

[ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md) legt dar, was der Hub als Nächstes baut und warum er von der
Kopie je Datengenehmigung im Entwurf des Rechtsakts abweicht.

**Was sich ändert.**

| Entwurf des Rechtsakts                                                          | Der Hub, mit ADR-101                                                                                                                                 |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Eine neue Instanz und ein Staging-Bereich je Datengenehmigung (Art. 2(4), 3, 4) | Ein attestierter Workspace je Gesundheitsdateninhaber; jede Datengenehmigung ist darin eine gesteuerte Sicht, ein Schlüssel und ein Protokollbereich |
| Die Zugangsstelle lädt die Daten in jede Instanz (Art. 4(3))                    | Der Extrakt des Inhabers wird einmal versiegelt und nur in seinem attestierten Workspace entschlüsselt                                               |
| Überprüfung durch Dokumentation und Audit (Art. 5)                              | Überprüfung bei jeder Anfrage: die Person, die Organisation (DCP-Nachweis) und die Workload (Attestierung)                                           |
| Data-Science- und Kollaborationswerkzeuge in jeder Instanz (Art. 6)             | Ein interaktiver Workspace nur, wo die Datengenehmigung einen verlangt, der die Sicht liest, nie eine Kopie                                          |
| Löschen der Instanz innerhalb von sechs Monaten (Art. 8)                        | Mit Ablauf der Datengenehmigung endet der Zugang, und ihr Schlüssel wird vernichtet; die Daten des Inhabers bleiben, wo sie sind                     |
| Starke Authentifizierung nur von Personen (Art. 10(4))                          | Personen über eine EUDI-Wallet oder den Identitätsanbieter; Organisationen und Workloads mit eigener Identität                                       |

**Zero Trust** bedeutet, dass nichts allein deshalb vertraut wird, weil es an einem bestimmten Ort läuft oder
von jemandem betrieben wird ([NIST SP 800-207](https://csrc.nist.gov/pubs/sp/800/207/final)). Jede Anfrage wird anhand von
drei Identitäten gegen die Datengenehmigung geprüft, und die Identität der Workload ist ihre Hardware-Attestierung.
So liest der Hub auch Art. 5(2): Überprüfung während der gesamten
Datengenehmigung, nicht einmal zu Beginn.

**Die klaren Punkte zuerst**, in dieser Reihenfolge:

1. Schlüssel je Datengenehmigung, bei deren Ablauf widerrufen und vernichtet ([#833](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/833));
2. die ODRL-Policy der Datengenehmigung als gesteuerte Sicht im Workspace durchgesetzt
   (Kohorte, Variablen, Zweck, Aggregate oder Einzeldatensätze, k, der
   Widerspruch nach [Art. 71](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_71));
3. kleine Anzahlen im Workspace maskiert ([ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md) Schritt 4);
4. Identitäten für Organisationen und Workloads aus einer Föderations-CA und DCP-Nachweisen
   ([ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md) Schritt 3);
5. Anmeldung mit der EUDI-Wallet, gebunden an den SPE-Zugang;
6. ein einmal beschreibbarer Speicher für die sicherheitsrelevanten Protokolle.

**Was es an Vertrauen kostet.** Zwei Datengenehmigungen in einem Workspace teilen sich eine TEE, sodass
die Trennung zwischen ihnen logisch ist (Sichten, Schlüssel, Protokolle), nicht durch Hardware. Eine
Zugangsstelle, die für eine Datengenehmigung eine Hardwaretrennung verlangt, kann dafür weiterhin einen
zweiten Workspace starten; ADR-101 macht das zur Ausnahme.

## 12. Was noch fehlt

- **Bolt fragt nach einem Client-Zertifikat, verlangt es aber noch nicht.**
  Bolt bleibt auf 7687 ([ADR-106](../ADRs/ADR-106-bolt-requires-the-coordinators-client-certificate.md), das ADR-100
  Entscheidung 2 ändert): Der minütliche Abgleich der `SpeEvent`s durch den Proxy, die Schreibvorgänge für
  den Widerspruch nach Art. 71, die Importe aus Übertragungen, die Push-Inbox
  ([ADR-095](../ADRs/ADR-095-a-push-data-plane-on-the-dataplane-sdk-beside-siglet.md)),
  `/spe/status` und der fixierte Handshake aus ADR-105 nutzen es alle, und ein
  Gateway-Endpunkt für jeden davon würde die Trusted Computing Base vergrößern. Stattdessen
  vertraut Neo4j für Bolt-Clients nur der SPE-CA und dem Loader-Zertifikat jedes Starts.
  Mit `client_auth` `OPTIONAL` (der Standard der Vorlage) kommt ein Client
  ohne Zertifikat noch hinein; `REQUIRE` folgt, sobald der Proxy
  das des Koordinators vorlegt.
- **Der Proxy ist auf Azure noch nicht auf die Gateways umgestellt.** Sein Client-Schlüssel
  erreicht ihn im Schritt nach ADR-100 Schritt 4 als `keyvaultref` aus Key Vault;
  bis dahin fragt er die Workspaces wie bisher über Bolt, ohne
  Client-Zertifikat.
- **Die Zugangsstelle betreibt noch keinen eigenen Trustee.** Die Freigaben des Trustee liegen
  im Abonnement des Hubs, sodass der Inhaber des Abonnements sie lesen könnte. Damit
  die Aussage zur Souveränität trägt, betreibt MedReg DE den Trustee in einem eigenen
  Abonnement ([ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md#decision), Entscheidung 3).
- **Das Vertrauen in AMD und in die Utility-VM von Microsoft bleibt.** Die Bestätigung
  der Messung der Utility-VM durch Microsoft wird vom Betreiber verglichen,
  ihre [COSE](https://datatracker.ietf.org/doc/html/rfc9052)-Signatur wird aber noch nicht kryptografisch geprüft.
- **[ADR-073](../ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md) ist angenommen, auf Azure aber noch nicht angewandt.** Das TCB-Minimum und seine Tests sind auf `main`
  ([#836](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/836)).
- **AKS ist heute keine Option.** Die Tenant-Policy hat es abgelehnt
  (`RequestDisallowedByPolicy`); eine Ausnahme ist beantragt. AKS Confidential
  Containers wurden zudem [von Microsoft eingestellt](https://github.com/Azure/AKS/issues/3781) ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#decision)).
- **Nicht entschieden** ([ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md#not-decided-here)): welcher EU-Anbieter den Fall je Workload
  außerhalb von Azure betreibt, und der Trustee in einem eigenen Abonnement.

Issues: [#774](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/774)
(das Azure-Deployment), [#27](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/27),
[#481](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/481),
[#716](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/716),
[#833](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/833).

## 13. Die Entscheidungen, der Reihe nach

| ADR                                                                                               | Entscheidung                                                                                                                | Status                                            |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| [ADR-037](../ADRs/ADR-037-secure-processing-environment-confidential-computing.md)                | Confidential Containers mit Remote-Attestierung statt Vertrauen in den Betreiber                                            | Angenommen                                        |
| [ADR-052](../ADRs/ADR-052-confidential-spe-on-azure-revisited.md)                                 | AKS mit Kata und Azure Attestation                                                                                          | Ersetzt durch ADR-068                             |
| [ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md) | CNCF Confidential Containers, ein Trustee, den die Zugangsstelle betreibt, Neo4j je Datengenehmigung geladen                | Angenommen; Entscheidung 3 durch ADR-101 abgelöst |
| [ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)                   | Zwei Workspaces als ACI Confidential Containers; der Policy-Hash ist HOST_DATA                                              | Angenommen (2026-11-02)                           |
| [ADR-072](../ADRs/ADR-072-spe-workspaces-start-on-demand.md)                                      | Standardmäßig gestoppt, von einer föderierten Abfrage gestartet, nach 30 untätigen Minuten gestoppt                         | Angenommen (2026-11-02)                           |
| [ADR-073](../ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md)                                 | Die SEV-SNP-TCB wird gegen ein Minimum je Komponente geprüft                                                                | Angenommen (2026-11-24)                           |
| [ADR-100](../ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)           | Der Proxy koordiniert eine Föderation attestierter Workspaces                                                               | Angenommen (2026-11-25)                           |
| [ADR-101](../ADRs/ADR-101-zero-trust-access-in-place-not-a-copy-per-permit.md)                    | Zero Trust, ein Workspace je Gesundheitsdateninhaber, eine Datengenehmigung als gesteuerte Sicht und Schlüssel, keine Kopie | Angenommen (2026-11-26)                           |
| [ADR-106](../ADRs/ADR-106-bolt-requires-the-coordinators-client-certificate.md)                   | Bolt bleibt auf 7687 und verlangt das Client-Zertifikat des Koordinators                                                    | Angenommen (2026-11-29)                           |
