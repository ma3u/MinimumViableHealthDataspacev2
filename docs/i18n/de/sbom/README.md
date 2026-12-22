---
source: docs/sbom/README.md
sourceHash: 038012419db297023782d9d1d5397c0414748e5c844e8b51dc05c572876b06ba
language: de
summary: Eine CycloneDX-Stückliste je auslieferbarem Teil, bytegenau stabil; --check schlägt fehl, wenn eine Stückliste nicht mehr zu ihrer Lock-Datei passt.
---

# Software-Stücklisten

Eine CycloneDX-Datei je auslieferbarem Teil ([1.7](https://cyclonedx.org/docs/1.7/json/) für den Hub und die
drei Dienste, wie es die `specVersion` jeder
Datei angibt), erzeugt von
[`scripts/security/generate-sbom.sh`](../../scripts/security/generate-sbom.sh) ([syft](https://github.com/anchore/syft/releases/tag/v1.51.1) über die Lockfiles, ohne
`node_modules`) und eingecheckt, damit ein Prüfer die Stückliste neben dem Code
liest, den sie beschreibt. `--check` schlägt fehl, wenn eine eingecheckte
Stückliste nicht mehr zu den Lockfiles passt; so fällt eine geänderte
Abhängigkeit auf, deren Stückliste vergessen wurde.

| Datei                                                      | Was                                                                                            | Maßgebliche Quelle                                                                                   |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [`ui.cdx.json`](ui.cdx.json)                               | der Next.js-Hub, [`ui/`](../../ui)                                                             | [`ui/package-lock.json`](../../ui/package-lock.json)                                                 |
| [`neo4j-proxy.cdx.json`](neo4j-proxy.cdx.json)             | die Brücke für FHIR, OMOP und NLQ                                                              | [`services/neo4j-proxy/package-lock.json`](../../services/neo4j-proxy/package-lock.json)             |
| [`epa-ingest.cdx.json`](epa-ingest.cdx.json)               | die ePA-Ingest-CLI und das Analyt-Wörterbuch                                                   | [`services/epa-ingest/package-lock.json`](../../services/epa-ingest/package-lock.json)               |
| [`claude-federation.cdx.json`](claude-federation.cdx.json) | der gehostete Erklärdienst ([ADR-034](../ADRs/ADR-034-claude-workload-identity-federation.md)) | [`services/claude-federation/package-lock.json`](../../services/claude-federation/package-lock.json) |

Die Stückliste der iPhone-App liegt im Repository der App, [`klarbefund-ios.cdx.json`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/sbom/klarbefund-ios.cdx.json), geschrieben von [`Scripts/generate_sbom.py`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/generate_sbom.py): Relate, 3d-force-graph und die
Apple-Frameworks, die sie linkt. Das ist die prüfbare Form der Aussage in
[`docs/klarbefund/self-assessment.md`](../klarbefund/self-assessment.md)
(BSI [TR-03161](https://www.bsi.bund.de/SharedDocs/Downloads/EN/BSI/Publications/TechGuidelines/TR03161/TR-03161-1.pdf?__blob=publicationFile&v=2) O.TrdP).

Schwachstellen gegen diese Stücklisten: [`scripts/security/scan-repo.sh`](../../scripts/security/scan-repo.sh) lässt
[grype](https://github.com/anchore/grype/releases/tag/v0.118.0) lokal darüber laufen; [`.github/workflows/security-scan.yml`](../../.github/workflows/security-scan.yml) tut dasselbe
in der CI für den Hub und lädt das Ergebnis in den [Security-Tab](https://docs.github.com/en/code-security/code-scanning/introduction-to-code-scanning/about-code-scanning) hoch.
Container-Images werden getrennt davon mit [trivy](https://github.com/aquasecurity/trivy/releases/tag/v0.74.0) geprüft, im selben Workflow.
