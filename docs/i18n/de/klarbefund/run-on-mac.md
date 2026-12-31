---
source: docs/klarbefund/run-on-mac.md
sourceHash: cd0f5de01ac794964b473b9be76e28ea82a398c4a6db82113711313f8718a420
language: de
summary: Wie man jede Zahl aus den Belegen auf einem Mac mit Xcode nachvollzieht.
---

# Klarbefund: die Nachweise auf einem Mac erzeugen

Das Swift-Paket zielt auf macOS 26 und iOS 26, und die Scan- und
Benchmark-Tests brauchen Apples [Vision](https://developer.apple.com/documentation/vision/recognizing-text-in-images)-Framework; sie laufen daher nur auf
einem Mac. Dies ist die Checkliste, um die Nachweise in
[`evidence.md`](evidence.md) und [`self-assessment.md`](self-assessment.md)
auf einem Mac zu erzeugen.

## Voraussetzungen

| Was                                                                                   | Warum                                                                                                                            | Prüfung                              |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| macOS 26                                                                              | [`Package.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Package.swift) deklariert `.macOS("26.0")`    | `sw_vers -productVersion`            |
| [Xcode 26](https://developer.apple.com/documentation/xcode-release-notes), ausgewählt | Swift-6-Toolchain und das macOS-26-SDK mit Vision                                                                                | `xcode-select -p`, `swift --version` |
| [XcodeGen](https://github.com/yonaskolb/XcodeGen) (nur für die App)                   | erzeugt `MeinBefund.xcodeproj` aus [`project.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/project.yml) | `brew install xcodegen`              |
| [CodeQL](https://docs.github.com/en/code-security/codeql-cli) (optional)              | die statische Analyse, die der Pre-Push-Hook und die CI ausführen                                                                | `brew install --cask codeql`         |

Ein Paket Dritter: `HealthGraph` bringt [Relate](https://github.com/relatedb/relate) mit,
das Xcode einmal für die App lädt. Die Befehle unten brauchen beides nicht.

## 1. Bauen und testen

```bash
git switch main && git pull --ff-only     # in a checkout of ma3u/relate-hackathon-team
cd apps/ios

swift build                       # Shared, ScanReplay, LabFile, AnalyteParity
swift run AnalyteParity           # the Swift dictionary matches its TypeScript source
KLARBEFUND_BENCHMARK_OUT=$HOME/Desktop/klarbefund-accuracy-benchmark.json swift test
```

`swift test` führt die gesamte Suite aus; der [Lauf vom 2026-10-15](evidence.md#laufprotokoll) zählte 319 Tests in 54 Suiten, seitdem ist die Suite gewachsen. Die Scan-
und Benchmark-Suiten rendern A4-Blätter und lesen sie nacheinander mit
Vision; auf einem Mac mit Apple Silicon dauerte die gesamte Suite nach dem
Build etwa zehn Sekunden. Zwei Suiten messen die Genauigkeit:

- [`ExtractionAccuracyTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/ExtractionAccuracyTests.swift): das Genauigkeitsmaß selbst, ohne Vision;
- [`AccuracyBenchmarkTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/AccuracyBenchmarkTests.swift): neun Scanbedingungen, unter jeder sind null
  stille Fehler gefordert, die Zählwerte werden in die oben genannte
  JSON-Datei geschrieben.

Nur dieses JSON ist ein Nachweis zur Veröffentlichung: synthetische Blätter,
Zählwerte und LOINC-Codes, keine Werte. Eine einzelne Suite ausführen:
`swift test --filter AccuracyBenchmarkTests`.

## 2. Pilot mit echten Befunden (außerhalb des Repositorys)

1. In der App: Menü → **Diagnosedaten exportieren** ([ADR-038](../ADRs/ADR-038-scan-retained-diagnostics-export.md)), die ZIP-Datei per AirDrop an den Mac senden.
2. Entpacken Sie sie **außerhalb des Repositorys**, zum Beispiel `~/Pilot/klarbefund-diagnostics-…`.
3. Schreiben Sie neben jede `diagnostics.json` eine `truth.json` nach dem
   Papierbefund (Format in [`evidence.md`](evidence.md#genauigkeit-messen)).
4. Führen Sie aus:

   ```bash
   swift run ScanReplay ~/Pilot/klarbefund-diagnostics-2026-10-20 --truth          # per row, no values
   swift run ScanReplay ~/Pilot/klarbefund-diagnostics-2026-10-20 --truth --json   # counts only
   ```

Beide Werkzeuge verweigern einen Pfad innerhalb von [`apps/ios/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios). Holen Sie
vor Schritt 1 die schriftliche Einwilligung jeder teilnehmenden Person ein,
und löschen Sie den Export, sobald die Zählwerte erhoben sind.

## 3. Optionale Prüfungen

```bash
Scripts/codeql-swift.sh           # CodeQL on the app, ~15 minutes, exits 1 on a new finding
Scripts/run-ui-tests.sh           # XCUITest on a simulator, demo data only
xcrun simctl launch <udid> red.mabu.meinbefund -MBSelfTest   # 35-check self-test, see apps/ios/README.md
```

Die Skripte sind [`Scripts/codeql-swift.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/codeql-swift.sh) und [`Scripts/run-ui-tests.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/run-ui-tests.sh); der Selbsttest ist im [Entwicklerhandbuch](developer-guide.md#der-selbsttest) und in [`apps/ios/README.md`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/README.md) beschrieben.

## 4. Die Swift-Suite in der CI

[`ios.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/ios.yml) im Repository der App führt `swift test` bei jeder Änderung an der App aus, auf
dem GitHub-Runner mit [macOS 26](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-arm64-Readme.md).

## 5. Was Sie zurückbringen sollten

- die Zusammenfassungszeile von `swift test` und jeden Fehlschlag vollständig;
- `klarbefund-accuracy-benchmark.json`;
- für den Pilot die Ausgabe von `--truth --json` sowie die Anzahl der
  Teilnehmenden und der Blätter.
