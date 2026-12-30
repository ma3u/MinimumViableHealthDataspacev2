---
source: docs/klarbefund/run-on-mac.md
sourceHash: cd0f5de01ac794964b473b9be76e28ea82a398c4a6db82113711313f8718a420
language: nl
summary: Hoe u elk getal uit het bewijs op een Mac met Xcode reproduceert.
---

# Klarbefund: het bewijs op een Mac genereren

Het Swift-pakket richt zich op macOS 26 en iOS 26, en de scan- en
benchmarktests hebben het [Vision](https://developer.apple.com/documentation/vision/recognizing-text-in-images)-framework van Apple nodig, dus ze draaien
alleen op een Mac. Dit is de checklist om het bewijs in
[`evidence.md`](evidence.md) en [`self-assessment.md`](self-assessment.md) op
een Mac te produceren.

## Vereisten

| Wat                                                                                     | Waarom                                                                                                                             | Controle                             |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| macOS 26                                                                                | [`Package.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Package.swift) declareert `.macOS("26.0")`      | `sw_vers -productVersion`            |
| [Xcode 26](https://developer.apple.com/documentation/xcode-release-notes), geselecteerd | Swift 6-toolchain en de macOS 26-SDK met Vision                                                                                    | `xcode-select -p`, `swift --version` |
| [XcodeGen](https://github.com/yonaskolb/XcodeGen) (alleen app)                          | genereert `MeinBefund.xcodeproj` uit [`project.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/project.yml) | `brew install xcodegen`              |
| [CodeQL](https://docs.github.com/en/code-security/codeql-cli) (optioneel)               | de statische analyse die de pre-push-hook en de CI uitvoeren                                                                       | `brew install --cask codeql`         |

Eén pakket van derden: `HealthGraph` brengt [Relate](https://github.com/relatedb/relate) mee,
dat Xcode één keer voor de app downloadt. De commando's hieronder hebben geen van beide nodig.

## 1. Bouwen en testen

```bash
git switch main && git pull --ff-only     # in a checkout of ma3u/relate-hackathon-team
cd apps/ios

swift build                       # Shared, ScanReplay, LabFile, AnalyteParity
swift run AnalyteParity           # the Swift dictionary matches its TypeScript source
KLARBEFUND_BENCHMARK_OUT=$HOME/Desktop/klarbefund-accuracy-benchmark.json swift test
```

`swift test` voert de hele suite uit; de [run van 2026-10-15](evidence.md#uitvoeringsverslag) telde 319 tests in 54 suites, en sindsdien is de suite gegroeid. De scan- en
benchmarksuites renderen A4-vellen en lezen ze een voor een met Vision; op een
Mac met Apple silicon duurde de hele suite na de build ongeveer tien
seconden. Twee suites meten de nauwkeurigheid:

- [`ExtractionAccuracyTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/ExtractionAccuracyTests.swift): de nauwkeurigheidsmaat zelf, zonder Vision;
- [`AccuracyBenchmarkTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/AccuracyBenchmarkTests.swift): negen scanomstandigheden, onder elk ervan nul
  stille fouten vereist, tellingen geschreven naar het hierboven genoemde
  JSON-bestand.

Alleen die JSON is bewijs om te publiceren: synthetische vellen, tellingen en
LOINC-codes, geen waarden. Eén suite uitvoeren:
`swift test --filter AccuracyBenchmarkTests`.

## 2. Pilot met echte uitslagen (buiten de repository)

1. In de app: menu → **Export diagnostics** ([ADR-038](../ADRs/ADR-038-scan-retained-diagnostics-export.md)), stuur de zip via AirDrop naar de Mac.
2. Pak hem uit **buiten de repository**, bijvoorbeeld `~/Pilot/klarbefund-diagnostics-…`.
3. Schrijf naast elke `diagnostics.json` een `truth.json` op basis van het
   papier (formaat in [`evidence.md`](evidence.md#nauwkeurigheid-meten)).
4. Voer uit:

   ```bash
   swift run ScanReplay ~/Pilot/klarbefund-diagnostics-2026-10-20 --truth          # per row, no values
   swift run ScanReplay ~/Pilot/klarbefund-diagnostics-2026-10-20 --truth --json   # counts only
   ```

Beide tools weigeren een pad binnen [`apps/ios/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios). Vraag vóór stap 1 de
schriftelijke toestemming van elke deelnemer, en verwijder de export zodra
de tellingen zijn verzameld.

## 3. Optionele controles

```bash
Scripts/codeql-swift.sh           # CodeQL on the app, ~15 minutes, exits 1 on a new finding
Scripts/run-ui-tests.sh           # XCUITest on a simulator, demo data only
xcrun simctl launch <udid> red.mabu.meinbefund -MBSelfTest   # 35-check self-test, see apps/ios/README.md
```

De scripts zijn [`Scripts/codeql-swift.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/codeql-swift.sh) en [`Scripts/run-ui-tests.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/run-ui-tests.sh); de zelftest staat beschreven in de [ontwikkelaarsgids](developer-guide.md#de-zelftest) en in [`apps/ios/README.md`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/README.md).

## 4. De Swift-suite in de CI

[`ios.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/ios.yml) in de repository van de app voert `swift test` uit bij elke wijziging van de app, op
de GitHub-runner met [macOS 26](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-arm64-Readme.md).

## 5. Wat u moet terugbrengen

- de samenvattingsregel van `swift test`, en elke fout volledig;
- `klarbefund-accuracy-benchmark.json`;
- voor de pilot de uitvoer van `--truth --json` en het aantal deelnemers en
  vellen.
