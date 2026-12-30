---
source: docs/klarbefund/evidence.md
sourceHash: 037a85c44f5e4d9c858709fce20c0519a936c8719c4490f32dac8ef546479b8e
language: nl
summary: De nauwkeurigheidsbenchmark, de pariteitscontrole van het woordenboek, het runverslag en wat nog ontbreekt.
---

# Klarbefund: bewijs

Wat een beoordelaar buiten dit project kan controleren aan Klarbefund, de iPhone-scanner
voor laboratoriumuitslagen ([#186](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/186)),
en wat nog ontbreekt. Geschreven voor de eerste vraag van een zorgverzekeraar, een ziekenhuis of een
auditor: _is de extractie juist, zijn de gegevens veilig, en is dit een
medisch hulpmiddel?_ Gegevensbescherming, [BSI TR-03161](https://www.bsi.bund.de/SharedDocs/Downloads/EN/BSI/Publications/TechGuidelines/TR03161/TR-03161-1.pdf?__blob=publicationFile&v=2) en regelgeving worden
beoordeeld in [`self-assessment.md`](self-assessment.md); hoe u dit alles
op een Mac uitvoert, staat in [`run-on-mac.md`](run-on-mac.md). De beschrijving voor de persoon zelf staat in
[`user-guide.md`](user-guide.md), de kant van de ontwikkelaar in
[`apps/ios/README.md`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/README.md).

Klarbefund is open source onder de [Apache License 2.0](../../LICENSE). Het
project is geen leverancier: er staat geen bedrijf achter, er is geen ondersteuningscontract en
geen garantie. Wie de app, of een fork ervan, in gebruik neemt, exploiteert deze en draagt
de verplichtingen op het gebied van gegevensbescherming en beveiliging die daarbij horen.

## Status

- Bij de inzending voor de [HL7 AI Challenge 2026](https://blog.hl7.org/how-the-2026-hl7-ai-challenge-is-helping-shape-the-future-of-responsible-ai-in-healthcare) (deadline 2026-06-30) was Klarbefund
  een prototype. De prijs ("Open Solution") ging naar het EHDS-platform in
  deze repository.
- In de presentatie van de winnaar werd de app als livedemo getoond.
- De app staat in TestFlight, goedgekeurd door de bètabeoordeling van Apple voor externe testers
  ([ADR-050](../ADRs/ADR-050-klarbefund-beta-by-public-testflight-link.md)).
- De app leest Apple Health ([HealthKit](https://developer.apple.com/documentation/healthkit), alleen-lezen) en maakt verbinding met de demohub,
  waarvan het secundair gebruik plaatsvindt in de beveiligde verwerkingsomgeving van de hub
  ([ADR-037](../ADRs/ADR-037-secure-processing-environment-confidential-computing.md), [ADR-068](../ADRs/ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md), [ADR-069](../ADRs/ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)).

## Wat al is aangetoond

| Bewering                                                                 | Bewijs                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Een verslechterde scan verliest rijen, maar verzint nooit waarden        | [`Tests/SharedTests/ScanningTests.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/ScanningTests.swift): synthetische vellen onder scheefstand, schittering, weinig licht, onscherpte en lage resolutie, gelezen met Vision; elke gecodeerde waarde die niet op het vel staat, laat de test falen                                                                                                                   |
| Duitse getalnotatie (decimale komma, `1.240` = 1240, `0.300`)            | [`Tests/SharedTests/LabLineParserTests.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/LabLineParserTests.swift)                                                                                                                                                                                                                                                                                                   |
| De eenheid bepaalt de LOINC-code; urine is nooit serum                   | [`LabLineParserTests.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/LabLineParserTests.swift), [`RealScanLessonsTests.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/RealScanLessonsTests.swift) (lay-outs van 19 echte scans, elke waarde verzonnen)                                                                                                                 |
| Niets wordt stilzwijgend weggelaten                                      | Zelftest ([`-MBSelfTest`](developer-guide.md#de-zelftest), 35 controles): elke afgedrukte rij eindigt als gecodeerd, niet toegewezen of niet gelezen                                                                                                                                                                                                                                                                                                          |
| OCR-waarden blijven voorlopig                                            | Herkomstmodel ([`Sources/Shared/Provenance.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/Provenance.swift)): alleen de eigen PDF-tekstlaag van een laboratorium levert [FHIR `final`](https://hl7.org/fhir/R4/valueset-observation-status.html) op                                                                                                                                                                  |
| Een echte scan kan worden afgespeeld zonder de telefoon of de afbeelding | [`swift run ScanReplay`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools/ScanReplay), [`swift run LabFile`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools/LabFile); beide weigeren paden binnen deze repository                                                                                                                                                                                               |
| Exports volgen standaarden                                               | [FHIR R4](https://hl7.org/fhir/R4/bundle.html)-bundle met LOINC en [UCUM](https://ucum.org/ucum) ([`FhirBundleParityTests.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/FhirBundleParityTests.swift)), [OMOP CDM v5.4](https://ohdsi.github.io/CommonDataModel/cdm54.html) ([`OmopExportTests.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/OmopExportTests.swift)) |
| Gegevens blijven standaard op het apparaat                               | OCR en analyse op het apparaat, versleuteling per item, geen iCloud-back-up, afzonderlijke toestemmingen, export en verwijdering ([`user-guide.md`](user-guide.md#privacy-en-veiligheid))                                                                                                                                                                                                                                                                     |

## Nauwkeurigheid meten

`ExtractionAccuracy` ([`apps/ios/Sources/Shared/ExtractionAccuracy.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/ExtractionAccuracy.swift))
vergelijkt een extractie veld voor veld met een handmatig gecontroleerde referentie: waarde met
de vergelijkingsoperator, eenheid, LOINC-code (of de verwachte weigering), afgedrukt
referentie-interval en laboratoriumdatum. De kerncijfers:

- **exact**: rijen die in elk gecontroleerd veld juist zijn;
- **stille fouten**: rijen die zijn gecodeerd, dus als waarde worden getoond, en die onjuist zijn in
  waarde, eenheid of code. Dit is het getal dat klinisch telt; het doel
  is nul;
- **onecht**: gecodeerde waarden zonder een rij op het vel erachter;
- **gemist** en **niet gelezen**: verloren rijen, en regels die aan de beoordelaar worden voorgelegd.

Er zijn twee manieren om het uit te voeren:

1. **Synthetische benchmark, in CI.** [`AccuracyBenchmarkTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/AccuracyBenchmarkTests.swift) rendert het
   synthetische panel onder negen scanomstandigheden, leest het met Vision en controleert
   dat er onder elke omstandigheid nul stille fouten zijn. Lokaal: `cd apps/ios && swift test`; als
   `KLARBEFUND_BENCHMARK_OUT=<file>` is ingesteld, worden de aantallen daar als JSON weggeschreven.
   [`ios.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/ios.yml) in de repository van de app voert de volledige Swift-suite bij elke wijziging uit op
   `macos-26`. Er zijn geen echte gegevens bij betrokken, dus de JSON kan worden gepubliceerd zoals
   hij is.
2. **Pilot op echte uitslagen, nooit in de repository.** Een deelnemer exporteert
   diagnostiek uit de app ([ADR-038](../ADRs/ADR-038-scan-retained-diagnostics-export.md)), en naast elk `diagnostics.json` wordt
   op basis van het papier een `truth.json` geschreven:

   ```json
   {
     "schema": 1,
     "labDate": "2026-09-12",
     "rows": [
       {
         "label": "LDL-Cholesterin",
         "value": 141,
         "unit": "mg/dl",
         "loinc": "2089-1",
         "referenceText": "< 116"
       },
       {
         "label": "Ferritin",
         "value": 10,
         "comparator": "<",
         "unit": "ug/l",
         "loinc": "2276-4"
       },
       {
         "label": "Natrium [U]",
         "value": 80,
         "unit": "mmol/l",
         "loinc": null,
         "refused": true
       }
     ]
   }
   ```

   ```bash
   cd apps/ios
   swift run ScanReplay ~/Pilot/export --truth          # per row: which fields were wrong, no values
   swift run ScanReplay ~/Pilot/export --truth --json   # counts only, the part to publish
   ```

   Alleen de aantallen verlaten de map van de deelnemer. Voordat een uitslag wordt gebruikt:
   schriftelijke toestemming van de deelnemer (doel, bewaartermijn, intrekking, en
   of waarden naar een toelichtingsdienst gaan), en een controle dat de studie waaruit de
   uitslag afkomstig is het delen van de resultaten niet beperkt.

Streefwaarden per veld worden vastgelegd voordat een pilot wordt gemeten, en de
steekproefomvang van de pilot wordt naast elk getal vermeld.

## Uitvoeringsverslag

De checklist in [`run-on-mac.md`](run-on-mac.md) is voor het laatst uitgevoerd op 2026-10-15 bij
commit [`1474295d`](https://github.com/ma3u/MinimumViableHealthDataspacev2/commit/1474295d) van de branch `feat/186-klarbefund-accuracy-evidence`, op macOS 26.7.1 met Xcode 26 (Swift 6.4).
Alles hieronder is de synthetische benchmark; er was geen echte uitslag bij betrokken, dus de
aantallen worden gepubliceerd zoals ze zijn in
[`accuracy-benchmark.json`](accuracy-benchmark.json), het bestand dat de uitvoering heeft geschreven.
Dit is het project dat zichzelf controleert: een beoordelaar reproduceert het met dezelfde
drie opdrachten, en een pilot op echte uitslagen staat nog open.

| Stap                      | Resultaat                                                |
| ------------------------- | -------------------------------------------------------- |
| `swift build`             | Shared, AnalyteParity, ScanReplay en LabFile gebouwd     |
| `swift run AnalyteParity` | pariteit ok: 1589 coderingen, 71 eenheden                |
| `swift test`              | 319 tests in 54 suites geslaagd, 0 fouten, ongeveer 10 s |

Eén synthetisch panel van 8 rijen, gelezen met Vision onder negen omstandigheden, in totaal 72
referentierijen. `AccuracyBenchmarkTests` controleert dat er onder elke
omstandigheid nul stille fouten zijn; de overige kolommen worden gerapporteerd, niet gecontroleerd.

| Omstandigheid              | Gevonden | Exact | Stille fouten | Onecht | Niet gelezen regels | Referentie juist |
| -------------------------- | -------: | ----: | ------------: | -----: | ------------------: | ---------------: |
| schone scan van 150 dpi    |        8 |     8 |             0 |      0 |                   0 |            8 / 8 |
| 1 graad scheef             |        8 |     8 |             0 |      0 |                   0 |            8 / 8 |
| 2 graden scheef            |        7 |     5 |             0 |      0 |                   0 |            5 / 7 |
| 5 graden scheef            |        5 |     0 |             0 |      0 |                   2 |            0 / 5 |
| schemerige ruimte          |        8 |     8 |             0 |      0 |                   0 |            8 / 8 |
| schittering door flitser   |        8 |     8 |             0 |      0 |                   0 |            8 / 8 |
| lichte bewegingsonscherpte |        7 |     7 |             0 |      0 |                   1 |            7 / 7 |
| sterke onscherpte          |        0 |     0 |             0 |      0 |                   0 |            0 / 0 |
| lage resolutie             |        7 |     6 |             0 |      0 |                   1 |            7 / 7 |
| **alle negen**             |       58 |    50 |         **0** |  **0** |                   4 |          51 / 58 |

Wat de getallen zeggen: een schoon, schemerig, schitterend of licht scheef vel wordt
volledig en exact gelezen. Naarmate het vel slechter wordt, verliest de app rijen, eerst in de
kolom met het referentie-interval, daarna hele rijen, totdat sterke onscherpte helemaal niets
meer oplevert. Op geen enkel moment toont de app een waarde, eenheid of code die onjuist is, en dat is
de eigenschap die de suite afdwingt.

Eén bevinding uit de uitvoering zelf: het testdoel compileerde niet met
Swift 6.4, omdat `Comparator` dubbelzinnig was geworden tussen `Shared` en de
platform-SDK. De test noemt nu `Shared.Comparator`, zoals `OmopExportTests`
al deed.

## Open

| Onderwerp                                    | Wat ontbreekt                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Beoogd doel (MDR)                            | Een schriftelijke kwalificatie volgens [MDCG 2019-11 Rev.1](https://health.ec.europa.eu/document/download/b45335c5-1679-4c71-a91c-fc7a4d37f12b_en). Het grensgeval is het trendscherm, dat waarden kleurt tegen gepubliceerde bandbreedtes ([ADR-039](../ADRs/ADR-039-published-reference-ranges.md)); het standpunt van het project is dat een vergelijking met een geciteerd getal geen bevinding is. Een extern advies.                                                                                                                                                                                                                                                                                                                                                                                                 |
| Exploitant van de gehoste toelichtingsdienst | Toelichtingen worden standaard op het apparaat uitgevoerd. De persoon kan overschakelen naar de gehoste dienst (standaard [Azure OpenAI](https://learn.microsoft.com/en-us/azure/ai-foundry/openai/how-to/deployment-types#data-zone-standard), EU-datazone; Anthropic als opt-in, Verenigde Staten) of naar een eigen Azure OpenAI- of Anthropic-account. Wie de gehoste dienst exploiteert, verwerkt gezondheidsgegevens en moet die rol documenteren (register van verwerkingsactiviteiten, verwerkersovereenkomsten).                                                                                                                                                                                                                                                                                                  |
| Gegevensbescherming                          | Gegevensstroomdiagram en een sjabloon voor een [gegevensbeschermingseffectbeoordeling](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng#art_35) voor een exploitant.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Beveiliging                                  | Dreigingsmodel, SBOM en een zelf uitgevoerde beveiligingstest bestaan sinds 2026-10-15 ([`docs/security/threat-model-klarbefund.md`](../security/threat-model-klarbefund.md), [`docs/sbom/`](../sbom/README.md), [`docs/security/security-test-report-2026-10-15.md`](../security/security-test-report-2026-10-15.md)). De app wordt sinds 2026-10-15 vergrendeld met Face ID of de toegangscode ([ADR-060](../ADRs/ADR-060-the-app-locks-with-face-id-and-answers-pinning-and-jailbreak-detection.md)). Open: een onafhankelijke penetratietest en de leemtelijst op eisniveau tegen BSI TR-03161 deel 1. CodeQL draait bij elke push die de app wijzigt, in de pre-push-hook, en wekelijks op GitHub ([`codeql-swift.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/codeql-swift.yml)). |
| Nauwkeurigheid in de pilot                   | Referentiebestanden en geaggregeerde aantallen uit echte uitslagen, zoals hierboven.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
