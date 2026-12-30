---
source: docs/klarbefund/run-on-mac.md
sourceHash: cd0f5de01ac794964b473b9be76e28ea82a398c4a6db82113711313f8718a420
language: es
summary: Cómo reproducir cada cifra de las evidencias en un Mac con Xcode.
---

# Klarbefund: generar la evidencia en un Mac

El paquete Swift está dirigido a macOS 26 e iOS 26, y las pruebas de
escaneo y de benchmark necesitan el framework [Vision](https://developer.apple.com/documentation/vision/recognizing-text-in-images) de Apple, por lo que
solo se ejecutan en un Mac. Esta es la lista de comprobación para generar en
un Mac la evidencia de [`evidence.md`](evidence.md) y
[`self-assessment.md`](self-assessment.md).

## Requisitos previos

| Qué                                                                                     | Por qué                                                                                                                                 | Comprobación                         |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| macOS 26                                                                                | [`Package.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Package.swift) declara `.macOS("26.0")`              | `sw_vers -productVersion`            |
| [Xcode 26](https://developer.apple.com/documentation/xcode-release-notes), seleccionado | La cadena de herramientas de Swift 6 y el SDK de macOS 26 con Vision                                                                    | `xcode-select -p`, `swift --version` |
| [XcodeGen](https://github.com/yonaskolb/XcodeGen) (solo la aplicación)                  | genera `MeinBefund.xcodeproj` a partir de [`project.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/project.yml) | `brew install xcodegen`              |
| [CodeQL](https://docs.github.com/en/code-security/codeql-cli) (opcional)                | el análisis estático que ejecutan el hook de pre-push y la CI                                                                           | `brew install --cask codeql`         |

Un paquete de terceros: `HealthGraph` incorpora [Relate](https://github.com/relatedb/relate),
que Xcode descarga una vez para la aplicación. Los comandos siguientes no necesitan ninguno de los dos.

## 1. Compilar y probar

```bash
git switch main && git pull --ff-only     # in a checkout of ma3u/relate-hackathon-team
cd apps/ios

swift build                       # Shared, ScanReplay, LabFile, AnalyteParity
swift run AnalyteParity           # the Swift dictionary matches its TypeScript source
KLARBEFUND_BENCHMARK_OUT=$HOME/Desktop/klarbefund-accuracy-benchmark.json swift test
```

`swift test` ejecuta la suite completa; la [ejecución del 2026-10-15](evidence.md#registro-de-ejecución) contó 319 pruebas en 54 suites, y la suite ha crecido desde entonces. Las suites
de escaneo y de benchmark renderizan hojas A4 y las leen con Vision, una tras
otra; en un Mac con Apple silicon la suite completa tardó unos diez segundos
después de la compilación. Dos suites miden la precisión:

- [`ExtractionAccuracyTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/ExtractionAccuracyTests.swift): la propia medida de exactitud, sin necesidad de
  Vision;
- [`AccuracyBenchmarkTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/AccuracyBenchmarkTests.swift): nueve condiciones de escaneo, cero errores
  silenciosos exigidos en cada una, recuentos escritos en el archivo JSON
  indicado arriba.

Solo ese JSON es evidencia para publicar: hojas sintéticas, recuentos y
códigos LOINC, ningún valor. Para ejecutar una sola suite:
`swift test --filter AccuracyBenchmarkTests`.

## 2. Piloto con informes reales (fuera del repositorio)

1. En la aplicación: menú → **Export diagnostics** ([ADR-038](../ADRs/ADR-038-scan-retained-diagnostics-export.md)), envíe el zip al Mac por AirDrop.
2. Descomprímalo **fuera del repositorio**, por ejemplo `~/Pilot/klarbefund-diagnostics-…`.
3. Junto a cada `diagnostics.json`, escriba un `truth.json` a partir del
   papel (formato en [`evidence.md`](evidence.md#medición-de-la-exactitud)).
4. Ejecute:

   ```bash
   swift run ScanReplay ~/Pilot/klarbefund-diagnostics-2026-10-20 --truth          # per row, no values
   swift run ScanReplay ~/Pilot/klarbefund-diagnostics-2026-10-20 --truth --json   # counts only
   ```

Ambas herramientas rechazan una ruta dentro de [`apps/ios/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios). Obtenga el
consentimiento por escrito de cada participante antes del paso 1, y elimine
la exportación cuando se hayan tomado los recuentos.

## 3. Comprobaciones opcionales

```bash
Scripts/codeql-swift.sh           # CodeQL on the app, ~15 minutes, exits 1 on a new finding
Scripts/run-ui-tests.sh           # XCUITest on a simulator, demo data only
xcrun simctl launch <udid> red.mabu.meinbefund -MBSelfTest   # 35-check self-test, see apps/ios/README.md
```

Los scripts son [`Scripts/codeql-swift.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/codeql-swift.sh) y [`Scripts/run-ui-tests.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/run-ui-tests.sh); la autoprueba se describe en la [guía para desarrolladores](developer-guide.md#la-autoprueba) y en [`apps/ios/README.md`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/README.md).

## 4. La suite de Swift en la CI

[`ios.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/ios.yml), en el repositorio de la aplicación, ejecuta `swift test` en cada cambio de la aplicación, en
el runner de GitHub con [macOS 26](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-arm64-Readme.md).

## 5. Qué traer de vuelta

- la línea de resumen de `swift test`, y cualquier fallo completo;
- `klarbefund-accuracy-benchmark.json`;
- para el piloto, la salida de `--truth --json` y el número de participantes
  y de hojas.
