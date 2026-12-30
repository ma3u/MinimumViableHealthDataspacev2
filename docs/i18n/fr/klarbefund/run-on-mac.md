---
source: docs/klarbefund/run-on-mac.md
sourceHash: cd0f5de01ac794964b473b9be76e28ea82a398c4a6db82113711313f8718a420
language: fr
summary: Comment reproduire chaque chiffre des preuves sur un Mac avec Xcode.
---

# Klarbefund : produire les preuves sur un Mac

Le paquet Swift cible macOS 26 et iOS 26, et les tests de numérisation et de
benchmark nécessitent le framework [Vision](https://developer.apple.com/documentation/vision/recognizing-text-in-images) d’Apple ; ils ne s’exécutent donc
que sur un Mac. Voici la liste de contrôle pour produire sur un Mac les
preuves de [`evidence.md`](evidence.md) et de
[`self-assessment.md`](self-assessment.md).

## Prérequis

| Quoi                                                                                   | Pourquoi                                                                                                                                | Vérification                         |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| macOS 26                                                                               | [`Package.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Package.swift) déclare `.macOS("26.0")`              | `sw_vers -productVersion`            |
| [Xcode 26](https://developer.apple.com/documentation/xcode-release-notes), sélectionné | La chaîne d’outils Swift 6 et le SDK macOS 26 avec Vision                                                                               | `xcode-select -p`, `swift --version` |
| [XcodeGen](https://github.com/yonaskolb/XcodeGen) (application uniquement)             | génère `MeinBefund.xcodeproj` à partir de [`project.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/project.yml) | `brew install xcodegen`              |
| [CodeQL](https://docs.github.com/en/code-security/codeql-cli) (facultatif)             | l’analyse statique qu’exécutent le hook de pre-push et la CI                                                                            | `brew install --cask codeql`         |

Un paquet tiers : `HealthGraph` apporte [Relate](https://github.com/relatedb/relate),
que Xcode télécharge une fois pour l’application. Les commandes ci-dessous n’ont besoin d’aucun des deux.

## 1. Compiler et tester

```bash
git switch main && git pull --ff-only     # in a checkout of ma3u/relate-hackathon-team
cd apps/ios

swift build                       # Shared, ScanReplay, LabFile, AnalyteParity
swift run AnalyteParity           # the Swift dictionary matches its TypeScript source
KLARBEFUND_BENCHMARK_OUT=$HOME/Desktop/klarbefund-accuracy-benchmark.json swift test
```

`swift test` exécute toute la suite ; l’[exécution du 2026-10-15](evidence.md#procès-verbal-dexécution) comptait 319 tests répartis en 54 suites, et la suite a grandi depuis. Les
suites de numérisation et de benchmark génèrent des feuilles A4 et les lisent
avec Vision, l’une après l’autre ; sur un Mac à puce Apple, toute la suite a
pris une dizaine de secondes après la compilation. Deux suites mesurent
la précision :

- [`ExtractionAccuracyTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/ExtractionAccuracyTests.swift) : la mesure de précision elle-même, sans Vision ;
- [`AccuracyBenchmarkTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/AccuracyBenchmarkTests.swift) : neuf conditions de numérisation, zéro erreur
  silencieuse exigée pour chacune, comptages écrits dans le fichier JSON
  indiqué ci-dessus.

Seul ce JSON constitue une preuve à publier : des feuilles synthétiques, des
comptages et des codes LOINC, aucune valeur. Pour exécuter une seule suite :
`swift test --filter AccuracyBenchmarkTests`.

## 2. Pilote sur de vrais comptes rendus (en dehors du dépôt)

1. Dans l’application : menu → **Export diagnostics** ([ADR-038](../ADRs/ADR-038-scan-retained-diagnostics-export.md)), envoyez le zip au Mac par AirDrop.
2. Décompressez-le **en dehors du dépôt**, par exemple `~/Pilot/klarbefund-diagnostics-…`.
3. À côté de chaque `diagnostics.json`, rédigez un `truth.json` d’après le
   papier (format dans [`evidence.md`](evidence.md#mesurer-lexactitude)).
4. Exécutez :

   ```bash
   swift run ScanReplay ~/Pilot/klarbefund-diagnostics-2026-10-20 --truth          # per row, no values
   swift run ScanReplay ~/Pilot/klarbefund-diagnostics-2026-10-20 --truth --json   # counts only
   ```

Les deux outils refusent un chemin situé dans [`apps/ios/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios). Obtenez le
consentement écrit de chaque participant avant l’étape 1, et supprimez
l’export une fois les comptages relevés.

## 3. Contrôles facultatifs

```bash
Scripts/codeql-swift.sh           # CodeQL on the app, ~15 minutes, exits 1 on a new finding
Scripts/run-ui-tests.sh           # XCUITest on a simulator, demo data only
xcrun simctl launch <udid> red.mabu.meinbefund -MBSelfTest   # 35-check self-test, see apps/ios/README.md
```

Les scripts sont [`Scripts/codeql-swift.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/codeql-swift.sh) et [`Scripts/run-ui-tests.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/run-ui-tests.sh) ; l’autotest est décrit dans le [guide du développeur](developer-guide.md#lautotest) et dans [`apps/ios/README.md`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/README.md).

## 4. La suite Swift dans la CI

[`ios.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/ios.yml), dans le dépôt de l’application, exécute `swift test` à chaque modification de l’application, sur
le runner GitHub sous [macOS 26](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-arm64-Readme.md).

## 5. Ce qu’il faut rapporter

- la ligne de synthèse de `swift test`, et tout échec en intégralité ;
- `klarbefund-accuracy-benchmark.json` ;
- pour le pilote, la sortie de `--truth --json` ainsi que le nombre de
  participants et de feuilles.
