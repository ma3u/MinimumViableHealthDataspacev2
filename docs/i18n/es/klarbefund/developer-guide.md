---
source: docs/klarbefund/developer-guide.md
sourceHash: 47f6304a5137f1b885d71436b8f0c47345f54b5ef9d41afdb28716a5aebda67e
language: es
summary: "Compilar, ejecutar y probar la app: el proceso desde la cámara hasta el almacén sellado, el diccionario compartido, la estructura del almacén, el conjunto de datos de desarrollo, los dos conjuntos de pruebas, el diagnóstico y TestFlight."
---

# Guía para desarrolladores de Klarbefund

Cómo compilar, ejecutar, probar y modificar la aplicación de iPhone en
[`apps/ios/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios). La [guía del usuario](user-guide.md) muestra
lo que ve una persona; esta guía muestra lo que lo hace posible. La ficha breve de comandos
es [`apps/ios/README.md`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/README.md); el trabajo se sigue
en la [incidencia #186](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/186).

Cada captura de pantalla y cada número de esta guía proceden del conjunto de datos de desarrollo
ficticio de la propia aplicación. En ninguna parte del repositorio interviene un informe real,
y [las dos reglas del final](#dos-reglas-que-no-son-negociables)
explican por qué esto no es negociable.

## Lo que necesita

| Herramienta                                                              | Versión                                                                                                                                                                                                                                                             | Para qué                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS con Xcode                                                          | [Xcode 26](https://developer.apple.com/documentation/xcode-release-notes) o posterior, SDK de iOS 26 o posterior; la CI compila con Xcode 26.6 en el [runner de macOS 26](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-arm64-Readme.md) | La aplicación se dirige a iOS 26; el paquete Swift declara macOS 26 para las herramientas                                                                                                                                             |
| Swift                                                                    | 6.0, [concurrencia estricta](https://www.swift.org/documentation/concurrency/)                                                                                                                                                                                      | [`Package.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Package.swift) y [`project.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/project.yml) la fijan ambos                      |
| [XcodeGen](https://github.com/yonaskolb/XcodeGen)                        | `brew install xcodegen`                                                                                                                                                                                                                                             | El `.xcodeproj` se genera a partir de `project.yml` y nunca se hace commit de él                                                                                                                                                      |
| Node                                                                     | como para `ui/`                                                                                                                                                                                                                                                     | Solo para regenerar el diccionario a partir de [`services/epa-ingest`](../../services/epa-ingest)                                                                                                                                     |
| [PlantUML](https://www.plantuml.com/), [Graphviz](https://graphviz.org/) | `brew install plantuml`                                                                                                                                                                                                                                             | Solo para volver a renderizar los diagramas de esta guía                                                                                                                                                                              |
| Un iPhone                                                                | iOS 26 o posterior                                                                                                                                                                                                                                                  | Solo para la cámara, Face ID, [App Attest](https://developer.apple.com/documentation/devicecheck/establishing-your-app-s-integrity) y [TestFlight](https://developer.apple.com/testflight/); todo lo demás se ejecuta en el simulador |

## Cómo está construida

![Klarbefund como vista ArchiMate por capas: la capa de negocio con la persona, el médico y el equipo de investigación, y las seis cosas que hace una persona; la capa de aplicación con los cuatro servicios, la aplicación, el paquete Shared, las herramientas, el hub y el generador; la capa tecnológica con los frameworks del iPhone, el Mac y Azure Container Apps](img/klarbefund-architecture.svg)

Fuente: [`diagrams/klarbefund-architecture.puml`](diagrams/klarbefund-architecture.puml),
renderizado con [`scripts/render-plantuml.sh`](../../scripts/render-plantuml.sh) `docs/klarbefund/diagrams/*.puml`.

La vista sigue [ArchiMate 3.2](https://pubs.opengroup.org/architecture/archimate32-doc/): la capa de negocio (amarilla) recoge quién hace
qué, la capa de aplicación (azul) los servicios que presta el software y
los componentes que los realizan, la capa tecnológica (verde) aquello sobre lo que todo
se ejecuta. Una flecha de una banda inferior a una superior significa «sirve»; una flecha
punteada con punta hueca significa «realiza». Tres cosas que se desprenden de ella:

- **[`Sources/Shared`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Sources/Shared)** es un paquete Swift que compila para iOS y macOS.
  Contiene el analizador, el posprocesamiento del reconocimiento de texto, el diccionario generado de analitos
  y los rangos de referencia, el modelo de registro con su procedencia, y
  los formatos de exportación ([FHIR R4](https://hl7.org/fhir/R4/), [OMOP CDM](https://ohdsi.github.io/CommonDataModel/cdm54.html), el paquete de diagnósticos). Nada de lo que
  contiene toca la red, el llavero ni el almacenamiento, y por eso cada
  número que calcula la aplicación puede reproducirse en un Mac con `swift test`.
- **[`Sources/MeinBefund`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Sources/MeinBefund)** es la aplicación: las vistas SwiftUI, el escaneo con [VisionKit](https://developer.apple.com/documentation/visionkit/vndocumentcameraviewcontroller), el
  almacenamiento sellado, la hoja de compartir de las exportaciones, la conexión con el EEDS, el bloqueo de la aplicación,
  los proveedores de análisis, y los datos de demostración y la autoprueba que solo existen en depuración.
- **[`Tools/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools)** son cinco programas de línea de comandos:
  [`LabFile`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools/LabFile) importa un PDF o una imagen exactamente como lo haría la aplicación, [`ScanReplay`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools/ScanReplay)
  vuelve a pasar una exportación de diagnósticos por el analizador actual, [`AnalyteParity`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools/AnalyteParity)
  demuestra que el diccionario generado es igual a su fuente TypeScript, [`IconGen`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools/IconGen)
  dibuja el icono de la aplicación y [`SampleSheet`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools/SampleSheet) dibuja los informes sintéticos que importan las pruebas.

```
apps/ios/
  project.yml                    XcodeGen spec: the Shared framework and the MeinBefund app
  Package.swift                  SwiftPM: Shared, the five tools, SharedTests
  Sources/Shared/                parser, provenance model, formats; *.generated.swift are generated
  Sources/MeinBefund/            the app; en.lproj and de.lproj hold the strings
  Tools/{LabFile,ScanReplay,AnalyteParity,IconGen,SampleSheet}/
  Tests/SharedTests/             Swift Testing: what the app computes
  Tests/UITests/                 XCUITest: what it shows, and what a tap does
  Scripts/                       build, install, upload, screenshots, localisation, CodeQL
  appstore/                      App Store Connect texts and the screenshot upload
```

## Compilar y ejecutar

```bash
cd apps/ios
brew install xcodegen                          # once
swift test                                     # the Shared package, on the Mac
swift run AnalyteParity                        # the generated table agrees with its source
xcodegen generate && open MeinBefund.xcodeproj # then run the MeinBefund scheme in Xcode
```

Desde la línea de comandos hacia un simulador, tenga en cuenta la **firma ad hoc**:
sin ella, todas las llamadas al llavero fallan con [`-34018`](https://developer.apple.com/documentation/security/errsecmissingentitlement) y el almacenamiento no puede
crear su clave.

```bash
xcodebuild -project MeinBefund.xcodeproj -scheme MeinBefund \
  -sdk iphonesimulator -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  CODE_SIGN_IDENTITY="-" CODE_SIGNING_REQUIRED=YES build
```

En un iPhone conectado: [`Scripts/install-device.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/install-device.sh). El proyecto generado
no incluye ningún equipo de firma, por lo que un `xcodebuild` sin más para un dispositivo falla; el
script aporta uno a partir de `TEAM_ID` o del llavero, e instala lo que ha
compilado. TestFlight: [`Scripts/archive-and-upload.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/archive-and-upload.sh); su encabezado nombra los cuatro
elementos que deben existir antes en la cuenta de Apple Developer. La versión está
fijada en `project.yml`: `MARKETING_VERSION` coincide con el registro de [App Store Connect](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds)
y `CURRENT_PROJECT_VERSION` aumenta con cada subida, porque App
Store Connect rechaza un número de build que ya ha visto, y lo hace después de la subida.

## Datos de demostración y argumentos de arranque

<img src="img/list.png" width="300" alt="La lista de informes rellenada por el conjunto de datos de desarrollo: siete informes ficticios de un laboratorio, una consulta y un centro de estudio a lo largo de tres años"> <img src="img/detail.png" width="300" alt="Un informe ficticio del conjunto de datos de desarrollo, con valores por revisar y las listas de filas no asignadas y no leídas">

Cada uno de los argumentos de arranque siguientes existe solo en una compilación Debug. Las comprobaciones son
`#if DEBUG`, no solo un indicador: un indicador puede descubrirse, el código que no está
compilado no.

| Argumento              | Qué hace                                                                                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-MBDemoSeed`          | Dos informes ficticios, solo en memoria. Suficiente para una captura de pantalla; es con lo que arranca cada prueba de interfaz.                                                                                          |
| `-MBDevData`           | Siete informes ficticios a lo largo de tres años y cuatro fuentes, construidos en el código: una tendencia tiene forma, la lista de filas no asignadas tiene filas, cada informe tiene páginas.                           |
| `-MBShot <screen>`     | Abre una pantalla directamente una vez cargados los informes: `list detail scan trends reference history profile consent settings privacy consents connect programmes graph relate relatePaired relateUSB relateUSBDone`. |
| `-MBSelfTest`          | Hace pasar un informe sintético por todo el pipeline en el target de la aplicación y registra 35 comprobaciones (véase [La autoprueba](#la-autoprueba)).                                                                  |
| `-MBUSBSelfTest`       | Escucha al Mac por el cable USB con un token de prueba fijo y envía solo la trama final ([Relate](#relate-el-grafo-en-el-teléfono-y-en-el-mac)).                                                                          |
| `-MBExportDiagnostics` | Genera el archivo de diagnósticos en el directorio temporal de la aplicación para [`Scripts/pull-diagnostics.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/pull-diagnostics.sh).          |

El conjunto de datos de desarrollo se **construye, no se almacena**. Una fila indica la etiqueta, el valor,
la unidad y el rango que imprimió el laboratorio, y [`Analytes.lookup`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/Analytes.generated.swift#L3270) la codifica
exactamente como codifica un escaneo. Ningún código del conjunto de datos puede ser erróneo, una fila que el
diccionario no sabe codificar acaba por sí sola en la lista de filas no asignadas, y el
conjunto de datos sigue al diccionario cuando este cambia. Las páginas las
dibuja [`SyntheticSheet`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/SyntheticSheet.swift), el mismo renderizador que leen las pruebas.

Un arranque de demostración nunca se bloquea: el bloqueo de la aplicación lee el indicador de seed y permanece abierto,
de modo que las pruebas de interfaz y el script de capturas de pantalla se ejecutan donde nadie puede responder a una
solicitud de código. `-MBAppLockTest` vuelve a activar el bloqueo para
[`AppLockUITests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/UITests/AppLockUITests.swift), con Unlock en lugar de la solicitud del sistema.
En una compilación de producción no existen ni los indicadores ni las excepciones.

Las capturas de pantalla para la documentación y el App Store proceden de un único script,
que abre cada pantalla mediante un argumento en lugar de toques programados, de modo que
repetir las capturas tras un cambio de diseño no requiere nuevas coordenadas:

```bash
SEED=-MBDevData OUT=/tmp/shots SCREENS="list detail trends" Scripts/capture-screenshots.sh
Scripts/capture-screenshots.sh                 # the App Store set, size-checked, into appstore/screenshots/en
```

## De la cámara al almacenamiento

![El pipeline de escaneo como secuencia: el escáner de la aplicación entrega las páginas a LabImport, que decide la procedencia, reconoce o lee el texto, concilia las pasadas, deduce las funciones de las columnas, analiza cada fila frente al diccionario generado, lee el encabezado y entrega el resultado a la pantalla de revisión y después al almacenamiento sellado](img/klarbefund-scan-pipeline.svg)

Fuente: [`diagrams/klarbefund-scan-pipeline.puml`](diagrams/klarbefund-scan-pipeline.puml).

El orden es fijo y cada paso tiene un único responsable
([ADR-033](../ADRs/ADR-033-lab-report-extraction-pipeline.md)):

1. **Primero la procedencia.** [`LabImport`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/LabImport.swift) decide según el archivo, nunca según su
   extensión: un PDF que contiene la capa de texto propia del laboratorio es
   `lab-issued-digital` y sus Observations son `final`; todo lo que tenga que
   pasar por el reconocimiento de texto es `ocr-transcribed` y `preliminary`. Es
   estricto a propósito, porque marcar una transcripción como `final` es el fallo
   que importa.
2. **Reconocimiento.** [`VisionDocumentReader`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/VisionDocumentReader.swift) ejecuta dos pasadas de [Vision](https://developer.apple.com/documentation/vision/recognizing-text-in-images), en alemán y en
   inglés, con la corrección lingüística **desactivada**: «corregir» `Lp(a)` o una
   coma decimal es claramente perjudicial. [`DocumentReconciler`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/DocumentReconciler.swift) fusiona las pasadas
   y [`TableRoles`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/TableRoles.swift) deduce, para cada tabla, qué columna contiene la etiqueta, el valor, la unidad
   y el rango.
   Cuando la tabla muestra una celda de la que el reconocimiento de texto volvió con las manos vacías,
   el nombre junto a un resultado o la unidad de una fila, esa única celda se recorta
   de la imagen, se amplía y se vuelve a leer (`VisionDocumentReader.secondLook`,
   ADR-109 decisión 9). Un nombre encontrado allí pasa por el diccionario como
   cualquier otro, una unidad se conserva solo si el diccionario la conoce, y un resultado
   nunca se busca de esta manera.
   Un segundo lector examina la misma página: [`SheetLayout`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/SheetLayout.swift) encuentra las columnas
   a partir de los huecos entre los fragmentos de texto reconocidos, y dice qué es cada
   columna según su encabezado y según lo que hay en ella, de modo que el orden de las
   columnas y la posición de la unidad no importan. Un sistema de consulta que
   imprime nombre, rango y resultado en ese orden se lee como cualquier otra hoja.
   [`PageExtraction`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/PageExtraction.swift) conserva la lectura que explique más de la página, y la que
   indique el encabezado cuando ambas leen columnas distintas, como en un informe acumulativo con una
   columna para cada visita. Tres reglas impiden que un número caiga en el nombre equivocado: el
   rango de una fila cuya celda de resultado está vacía no es su resultado, una columna de
   resultados que la pasada de tabla juntó en una sola celda no es un resultado, y un
   paréntesis que nombra una fracción, `Bilirubin (direkt)`, forma parte del nombre
   ([ADR-109](../ADRs/ADR-109-a-lab-table-is-read-by-its-columns.md), decisión 8).
3. **Análisis.** [`LabLineParser`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/LabLineParser.swift) lee cada fila. Cuando el análisis ordinario no encuentra
   nada, entran en juego los lectores de hojas: presión arterial ambulatoria,
   ECG en reposo y de esfuerzo, Holter, prueba de esfuerzo cardiopulmonar, lactato,
   perfil de glucosa CGM, DXA y la pantalla de una báscula de composición corporal, que es
   un panel y no un informe, y de la que solo se lee el valor principal.
4. **Codificación.** [`Analytes.lookup(label, unit)`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/Analytes.generated.swift#L3270) elige el código LOINC. La unidad
   decide, nunca el nombre por sí solo. Una magnitud que LOINC no codifica (la grasa visceral
   como masa, una proporción de agua) se conserva con su unidad, sin código y con un
   motivo obligatorio; un organismo de un análisis de heces lleva su identificador de [NCBI Taxonomy](https://www.ncbi.nlm.nih.gov/taxonomy),
   porque LOINC nombra pruebas y no organismos.
5. **El encabezado.** [`ReportMetadata`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/ReportMetadata.swift) y [`PrintedFields`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/PrintedFields.swift) leen de la hoja el laboratorio,
   la fecha de laboratorio, la fecha de emisión y el número de informe; la fecha de laboratorio
   tiene preferencia sobre las fechas de recepción y de emisión, y la persona la confirma
   antes de guardar.
6. **Conservación.** Cada fila que parece una medición termina como codificada,
   no asignada o no leída. Una fila que no está en ninguna de las tres es indistinguible de
   una fila que nunca se imprimió, y así es exactamente como una vez se perdió una fila de HbA1c
   ([`docs/gotchas.md`](../gotchas.md#2026-09-19-the-measurement-that-justified-the-ocr-hybrid-was-taken-on-the-wrong-os), 2026-09-19). La autoprueba lo comprueba.
7. **Revisión y guardado.** [`ReviewViews`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/ReviewViews.swift) muestra lo que se leyó; [`ReportStore`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/ReportStore.swift)
   lo sella.

`swift run LabFile ~/Downloads/befund.pdf` ejecuta los pasos 1 a 6 en un Mac y
muestra la procedencia, el encabezado y cada fila como codificada, no asignada o
no leída; `--values` añade los números, `--rows` añade la disposición del reconocimiento de texto.
Rechaza cualquier ruta dentro de este repositorio.

## El almacenamiento y el bloqueo

Tres archivos sellados por informe en `Application Support/Reports`, cada uno
en [AES-GCM](https://developer.apple.com/documentation/cryptokit/aes/gcm) con la misma clave del llavero, [protección completa de archivos](https://developer.apple.com/documentation/foundation/nsfileprotectioncomplete), [excluidos de la
copia de seguridad](https://developer.apple.com/documentation/foundation/urlresourcevalues/isexcludedfrombackup):

```
<id>.sealed         the record (LabReport)
<id>.scan.sealed    the pages as one PDF
<id>.diag.sealed    the scan's diagnostics (ScanDiagnostics)
profile.sealed      sex, date of birth, height (Profile)
consents.sealed     the three consent decisions (ConsentLedger)
```

La clave es [`ThisDeviceOnly`](https://developer.apple.com/documentation/security/ksecattraccessiblewhenunlockedthisdeviceonly) y no está disponible mientras el teléfono está bloqueado, de modo que una
copia del contenedor solo produce texto cifrado y la instantánea que el propio sistema toma de la aplicación
falla con `EPERM`; [`SecurityPostureTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/SecurityPostureTests.swift) fija los ajustes de compilación y la
[autoevaluación](self-assessment.md) recoge la medición. Los registros
escritos antes de que existiera un campo siguen decodificándose: cada campo posterior es opcional o
tiene un valor predeterminado.

El bloqueo de la aplicación ([ADR-060](../ADRs/ADR-060-the-app-locks-with-face-id-and-answers-pinning-and-jailbreak-detection.md))
consta de dos tipos. [`AppLockPolicy`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/AppLockPolicy.swift), en Shared, decide _si_ corresponde una comprobación
y es puro, de modo que [`AppLockPolicyTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/AppLockPolicyTests.swift) se ejecuta en un Mac; [`AppLock`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/AppLock.swift), en la aplicación, pregunta
a [LocalAuthentication](https://developer.apple.com/documentation/localauthentication) _cómo_, con Face ID, Touch ID o el código, y
[`PrivacyCover`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/PrivacyCover.swift) dibuja la cubierta que ve el selector de aplicaciones. Mientras el bloqueo está activo,
la cubierta oculta las ventanas propias de la aplicación en lugar de superponerse a ellas, de modo que nada
bajo ella se dibuja ni es accesible para VoiceOver o un teclado. Un enlace `klarbefund://`
pasa por `AppLock.open`: uno que llega bajo el bloqueo espera al
desbloqueo ([`LockedLinks`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/AppLockPolicy.swift)) y se descarta si la aplicación sale del primer plano aún
bloqueada, de modo que un enlace no puede emparejar un Mac ni iniciar una conexión detrás de la cubierta. El mismo ADR explica por qué
se descartaron el anclaje de certificados y la detección de jailbreak.

## El diccionario se genera, nunca se copia

[`Sources/Shared/Analytes.generated.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/Analytes.generated.swift), [`ReferenceRanges.generated.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/ReferenceRanges.generated.swift)
y [`PromptText.generated.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/PromptText.generated.swift) se producen a partir de
[`services/epa-ingest`](../../services/epa-ingest):

```bash
cd services/epa-ingest && npm run generate:swift

# then, in the app's repository, once that is on main:
cd apps/ios && Scripts/sync_from_hub.py --update && swift run AnalyteParity
```

No los edite a mano. Añada un analito en [`analytes.ts`](../../services/epa-ingest/src/analytes.ts) o un rango en
[`reference-ranges.ts`](../../services/epa-ingest/src/reference-ranges.ts), regenere y haga commit de ambos. La CI falla cuando un archivo generado
no está al día con su fuente. La aplicación tiene su propio repositorio y copia los
archivos generados desde un commit fijado de este ([`Scripts/sync_from_hub.py`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/sync_from_hub.py)):
su CI falla si se modificó una copia, y una subida se detiene si aquí hay un
archivo más reciente. De lo contrario, un iPhone podría codificar Lp(a) de una manera
y el servicio de ingesta de otra, descubierto cuando un valor llega a un médico.

El generador de rangos de referencia rechaza un rango cuyo analito no conoce el diccionario
o cuya unidad no está definida para ese analito. Solo los analitos con
una fuente publicada citable obtienen un rango
([ADR-039](../ADRs/ADR-039-published-reference-ranges.md)); para cualquier otro
analito, la pantalla Tendencias dibuja el rango que imprimió el propio laboratorio de la persona.

## Pruebas, y para qué sirve cada una

```bash
swift test                                     # Swift Testing: what the app computes
Scripts/run-ui-tests.sh                        # XCUITest: what it shows, and what a tap does
swift test --filter AccuracyBenchmarkTests     # the accuracy benchmark; KLARBEFUND_BENCHMARK_OUT=<file> writes its JSON
swift test --filter SecurityPostureTests       # the build settings the self-assessment relies on
```

**La suite unitaria** ([`Tests/SharedTests/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tests/SharedTests), [Swift Testing](https://developer.apple.com/documentation/testing)) es la más grande y detecta lo que
puede razonarse: una unidad que elige el código equivocado, una fecha leída de la
línea equivocada, una columna de exportación en el lugar equivocado. [`FhirBundleParityTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/FhirBundleParityTests.swift) fija
el bundle al bundle de referencia que escribe `services/epa-ingest`, de modo que ambos generadores
emiten el mismo FHIR para la misma hoja.

**La suite de interfaz** ([`Tests/UITests/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tests/UITests), [XCUITest](https://developer.apple.com/documentation/xctest/xcuiapplication)) existe porque la suite unitaria no detectó ninguno
de los últimos defectos: una tarjeta recortada en el borde del gráfico, una selección
que se olvidaba de sí misma en el siguiente renderizado, `LOINC Optional("2093-3")` en la única
pantalla que una persona compara con su propio papel. Cada prueba arranca con
`-MBDemoSeed` y llega a su pantalla con `-MBShot`, de modo que falla cuando cambia lo que
comprueba y no cuando se mueve un botón. Tres cosas aprendidas por las malas
están en [`docs/gotchas.md`](../gotchas.md#2026-09-20--an-accessibilityidentifier-on-a-chart-renames-everything-inside-it): un `accessibilityIdentifier` en un contenedor renombra
todo lo que contiene; un `Button` cuya etiqueta es `Color.clear` no está en el
árbol de accesibilidad; la selección de [Swift Charts](https://developer.apple.com/documentation/charts) responde a un dedo y no a un
toque sintetizado, así que hay botones reales sobre las marcas.

### La autoprueba

Todo lo que viene después de la cámara se ejecuta en el target de la aplicación y, por tanto, no en
`swift test`: el almacenamiento sellado, el PDF de las páginas, la exportación. `-MBSelfTest`
hace pasar un informe sintético por toda la cadena y registra cada una de sus 35
comprobaciones: reconocimiento y codificación, una cita por valor, la fecha de laboratorio leída del
encabezado, las páginas como PDF, el descifrado de los tres archivos sellados, la reproducción
del registro de diagnósticos que reproduce exactamente la extracción, la generación del archivo,
y la exportación para el médico que cabe en los 25 MB de la ePA con las páginas
anexadas.

```bash
xcrun simctl launch <udid> red.mabu.meinbefund -MBSelfTest
xcrun simctl spawn <udid> log show --last 2m --predicate 'subsystem == "red.mabu.meinbefund"' --style compact
```

### La prueba comparativa de precisión

[`AccuracyBenchmarkTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/AccuracyBenchmarkTests.swift) lee con Vision hojas sintéticas de contenido conocido y, cuando
`KLARBEFUND_BENCHMARK_OUT` está definido, escribe la precisión a nivel de campo como JSON; la copia publicada es
[`docs/klarbefund/accuracy-benchmark.json`](accuracy-benchmark.json), y [`ExtractionAccuracyTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/ExtractionAccuracyTests.swift)
prueba la medida en sí. La página de [evidencias](evidence.md) la cita y [run-on-mac](run-on-mac.md)
reproduce cada número. Un informe real se mide de la misma manera, en el
propio Mac de la persona y nunca en el repositorio, con `ScanReplay --truth`
frente a un `truth.json` escrito a mano junto a la exportación: muestra qué campos
de qué filas eran erróneos, nunca los valores.

## Depurar una hoja mal leída

El almacenamiento solo produce texto cifrado, así que las pruebas salen del teléfono a través de la función
**Exportar diagnósticos** de la propia aplicación, que pide confirmación con palabras y entrega un
zip a la hoja de compartir
([ADR-038](../ADRs/ADR-038-scan-retained-diagnostics-export.md)):

```
klarbefund-diagnostics-<date>/
  about.json                 build, device, dictionary size, counts
  log.txt                    this session's log lines: counts and codes only
  <title>-<id8>/
    report.json              the stored record: values, metadata, page text
    diagnostics.json         both Vision passes, the reconciled rows, the layout
    scan.pdf                 the pages as scanned
```

Con el teléfono conectado por USB y una compilación Debug instalada,
`Scripts/pull-diagnostics.sh` realiza la exportación y la descompresión de una vez, en
`~/Downloads`. Descomprima **fuera de este repositorio** y, después:

```bash
swift run ScanReplay ~/Downloads/klarbefund-diagnostics-<date>          # every report, with the current parser
swift run ScanReplay ~/Downloads/klarbefund-diagnostics-<date> --ocr    # re-run Vision on scan.pdf
swift run ScanReplay ~/Downloads/klarbefund-diagnostics-<date> --truth  # accuracy against truth.json
```

La reproducción muestra lo que codificó el teléfono, lo que se codifica ahora, lo que se ha codificado nuevo
o se ha perdido, y cada fila con su motivo. Añada un analito en [`analytes.ts`](../../services/epa-ingest/src/analytes.ts),
regenere, reproduzca y observe cómo las filas de la hoja real pasan de no asignadas a
codificadas sin volver a escanearla. Ambas herramientas rechazan cualquier ruta dentro de
[`apps/ios/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios).

## La conexión con el hub del EEDS

La pantalla del paciente del hub inicia una concesión de dispositivo (device grant) [OAuth 2.0](https://www.rfc-editor.org/rfc/rfc8628) para el cliente
público de [Keycloak](https://www.keycloak.org/docs/latest/server_admin/#device-authorization-grant) `klarbefund-app` y la muestra como un código QR que lleva un
enlace `klarbefund://connect`; la aplicación consulta periódicamente a Keycloak para obtener el token y
se registra en el hub
([ADR-049](../ADRs/ADR-049-klarbefund-connects-by-device-grant.md)).

- [`Shared/EHDSConnect.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/EHDSConnect.swift): el enlace, rechazado salvo que su hub y su emisor figuren
  en `TrustedHub.production` (más `.development` en una compilación de depuración), y el
  sondeador con sus cuatro respuestas. [`EHDSConnectTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/EHDSConnectTests.swift) cubre cada una.
- [`EHDSConnection.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/EHDSConnection.swift): los tokens y un identificador de dispositivo en el llavero como
  `ThisDeviceOnly`, la renovación, el registro, la lectura del historial, la desconexión (que
  revoca el token de actualización en Keycloak) y los dos interruptores de sincronización.
- [`ConnectView.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/ConnectView.swift): la hoja, el escáner de datos de [VisionKit](https://developer.apple.com/documentation/visionkit/datascannerviewcontroller) limitado a códigos QR,
  un campo para pegar y «¿Es esta su cuenta?».
- **Crear una cuenta del EEDS** ([ADR-054](../ADRs/ADR-054-klarbefund-creates-a-sandbox-account-with-app-attest.md))
  llama a las dos rutas del hub que responden sin sesión; la cuenta
  solo se crea para una solicitud cuya certificación de Apple [App Attest](https://developer.apple.com/documentation/devicecheck/validating-apps-that-connect-to-your-server) se verifica,
  y por eso el simulador muestra el botón desactivado con su motivo.
- **Enviar mis informes** y **Enviar las tendencias de mis dispositivos**
  ([ADR-057](../ADRs/ADR-057-klarbefund-sends-weekly-device-means.md)) publican
  en el propio historial de la persona; el propio historial contiene informes, vacunaciones
  y el plan de medicación ([ADR-059](../ADRs/ADR-059-the-record-holds-reports-vaccinations-and-the-medication-plan.md)).
- [`ConnectUITests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/UITests/ConnectUITests.swift) y [`AccountUITests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/UITests/AccountUITests.swift) se ejecutan contra `DemoEHDSTransport` con
  `-MBDemoSeed`; [`LiveConnectUITests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/UITests/LiveConnectUITests.swift) y [`LiveAccountUITests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/UITests/LiveAccountUITests.swift) se ejecutan contra un
  hub real cuando se les proporciona un enlace nuevo
  ([`docs/knowledge/runbooks/klarbefund-connect.md`](../knowledge/runbooks/klarbefund-connect.md)).

## Exportaciones

| Acción                             | Generador                                                                                                                                                                                                                                  | Contenido                                                                                                                                                                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compartir para mi médico           | [`ReportExport`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/ReportExport.swift), [`FhirBundle`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/FhirBundle.swift) | Resumen en PDF con las páginas originales anexadas, más un bundle FHIR R4                                                                                                                                                                                                       |
| Exportar para investigación (OMOP) | [`OmopExport`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/OmopExport.swift)                                                                                                                           | OMOP CDM v5.4 [`measurement.csv`](https://ohdsi.github.io/CommonDataModel/cdm54.html#measurement), [`person.csv`](https://ohdsi.github.io/CommonDataModel/cdm54.html#person), [`observation_period.csv`](https://ohdsi.github.io/CommonDataModel/cdm54.html#observation_period) |
| Exportar todos mis datos           | [`DataExport`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/DataExport.swift)                                                                                                                       | cada informe, página, valor, campo del perfil y consentimiento, como JSON y PDF                                                                                                                                                                                                 |
| Exportar diagnósticos              | [`DiagnosticsBundle`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/DiagnosticsBundle.swift)                                                                                                             | el registro, las dos pasadas de Vision, las páginas, el registro de la sesión                                                                                                                                                                                                   |

Las tablas OMOP llevan `measurement_concept_id = 0` en todas partes, deliberadamente:
asignar LOINC a un concepto OMOP requiere el vocabulario [Athena](https://athena.ohdsi.org/), que no está en
un teléfono, e inventar un identificador pondría un identificador erróneo en una medición
real. El rango impreso se conserva literalmente en [`RawLabValue.referenceText`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/Provenance.swift#L92)
y viaja como [`referenceRange.text`](https://hl7.org/fhir/R4/observation-definitions.html#Observation.referenceRange.text); un rango sin ningún número solo sobrevive
ahí, y la regla [obs-3](https://hl7.org/fhir/R4/observation.html#invs) de FHIR lo permite: un rango de referencia debe tener al menos un límite inferior, uno superior o un texto.

## Relate: el grafo en el teléfono y en el Mac

<img src="img/graph.png" width="300" alt="Grafo de salud en este iPhone, construido a partir del conjunto de datos de desarrollo ficticio: los recuentos de informes, valores, códigos LOINC y valores sin codificar"> <img src="img/relatePaired.png" width="300" alt="Exportar a mi Mac, emparejado con el Demo-Mac ficticio que usan las capturas de pantalla">

Dos funciones introducen los valores de la persona en un grafo [Relate](https://github.com/relatedb/relate)
(una base de datos openCypher embebida): una en el teléfono y otra en el
propio Mac de la persona. Ambas pasan por la misma biblioteca, `HealthGraph`, de
[ma3u/relate-hackathon-team](https://github.com/ma3u/relate-hackathon-team),
de modo que un informe se convierte en los mismos nodos en el teléfono, en el Mac y en la
referencia en Python de ese repositorio. La parte del usuario está en la
[guía del usuario](user-guide.md#su-grafo-de-salud-en-este-iphone).

| Pieza                       | Dónde                                                                                                                                                                                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| La biblioteca               | `HealthGraph` en [`project.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/project.yml), del mismo repositorio que la aplicación; trae `RelateFFI.xcframework` de Relate (iOS 16+, macOS 13+)                                               |
| Grafo en este iPhone        | [`OnDeviceGraph`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/OnDeviceGraph.swift), [`OnDeviceGraphView`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/OnDeviceGraphView.swift)     |
| Exportar a mi Mac           | [`LocalRelateExport`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/LocalRelateExport.swift), [`LocalRelateView`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/LocalRelateView.swift) |
| El enlace de emparejamiento | [`LocalRelateLink`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/LocalRelateLink.swift): `klarbefund://relate?url=…&token=…&fp=…&name=…&store=…`                                                                                |
| El receptor en el Mac       | [`swift/mac`](https://github.com/ma3u/relate-hackathon-team/tree/main/swift/mac) y [`scripts/health_vault.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/scripts/health_vault.sh) en relate-hackathon-team                                           |

<img src="img/klarbefund-relate-claude.gif" width="640" alt="Animación de todo el recorrido: Klarbefund se empareja con el receptor, envía 34 informes ficticios, el grafo de Relate del Mac los contiene y Claude Desktop lo lee por MCP">

Las animaciones de esta sección y de la guía del usuario las crea
[`scripts/flow_gifs.py`](https://github.com/ma3u/relate-hackathon-team/blob/main/scripts/flow_gifs.py)
a partir de una grabación del simulador con `-MBDevData` y un receptor de pruebas arrancado con
`--config <scratch folder> --name Demo-Mac`, de modo que ni la bóveda ni el emparejamiento real
intervienen nunca; la docstring del script enumera los pasos.

### El grafo en el teléfono

[`OnDeviceGraph`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/OnDeviceGraph.swift) es
una proyección, nunca una fuente: se reconstruye desde cero a partir de los mismos bundles FHIR
que envía la exportación al Mac, cada vez que cambian los informes, y desactivarlo
lo elimina. El almacén está en Application Support bajo `HealthGraph`
(`HealthGraphDemo` para un arranque de demostración, de modo que los datos ficticios nunca se encuentran con un grafo
real), con `FileProtectionType.complete` y excluido de la copia de seguridad. Cada
lista de la pantalla es una consulta Cypher con nombre de la biblioteca, ejecutada sobre un
manejador de solo lectura. Relate permite un manejador por almacén y por proceso, así que el
de escritura se cierra antes de abrir el de lectura.

Cada compilación siembra además la capa de conocimiento (`seedKnowledge()`): los riesgos
para la salud, los marcadores que las guías nombran para ellos, los rangos de las guías, estudios y
guías. Es la misma para todos y va incluida en la biblioteca, así que
no se descarga nada. Sobre ella,
[`Graph3DPhoneView`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/Graph3DPhoneView.swift)
muestra el grafo en 3D: la página del Mac (`scripts/graph3d.html` de relate-hackathon-team,
construida por la misma `graph3DPage`) con un diseño para teléfono.
La página y 3d-force-graph 1.80.1 (MIT, con three.js dentro, byte a byte el
archivo `dist` del paquete npm) van en el bundle bajo `Graph3D/`, así que la vista
no carga nada de la red y no guarda nada en disco. Cuando se mueva la fijación de la biblioteca
en `project.yml`, copie `scripts/graph3d.html` de ese commit en
`Graph3D/`.
La página habla alemán cuando lo hace la aplicación: la URL base lleva `?lang=de`,
que la página lee; los valores y nombres del grafo conservan sus propias palabras.

A partir de esta versión, el grafo está activado por defecto. En el primer arranque de una versión
que lo incluye, `migrateIfNeeded(reports:)` (llamado desde `ContentView` una vez
cargados los informes) incorpora una sola vez los informes que ya están en el teléfono: un
grafo que estaba desactivado se activa y se construye, uno que estaba activado se reconstruye para obtener
la capa de conocimiento. El `ReportStore` sellado sigue siendo la fuente; el grafo sigue
siendo una proyección de él. La etiqueta `red.mabu.meinbefund.graph.migrated.2`
(`.demo` en los arranques de demostración) registra que se ha ejecutado, de modo que quien desactive el
grafo después lo mantiene desactivado. Una versión posterior que necesite otra
migración aumenta el número de la etiqueta.

### Exportar por Wi-Fi

1. El receptor del Mac (`health-graph receive`) crea una sola vez un certificado P-256 y
   un token de 256 bits, y los muestra como un código QR: el enlace de emparejamiento.
2. La aplicación acepta el enlace solo con `https`, una dirección privada, de bucle local o `.local`
   y una huella digital de 64 caracteres hexadecimales, y lo guarda en el llavero.
3. Cada petición fija el SHA-256 del certificado del receptor y envía el token como
   bearer. `GET /v1/status` responde con el número de valores; `POST /v1/record`
   recibe el bundle FHIR de un informe (con el identificador del informe en `X-Klarbefund-Report`, de modo que
   reenviarlo lo sustituye); `POST /v1/wearables` recibe las medias semanales de Apple Health.
4. Antes de un lote, una llamada de estado de 4 segundos comprueba que el Mac está accesible,
   para que un teléfono fuera de la Wi-Fi del Mac no agote un tiempo de espera por cada informe.

### Exportar por un cable USB

```
Mac: health-graph usb ──usbmuxd──▶ iPhone 127.0.0.1:8788 / ::1:8788   (Klarbefund, while waiting)
  Mac → phone   {"token": "…"}                              the pairing token, first
  phone → Mac   {"type": "record", "report": "…", "bundle": {…}}   one per report
  phone → Mac   {"type": "wearables", "bundle": {…}}              if the person sends them
  phone → Mac   {"type": "end"}
  Mac → phone   {"stored": n, "reports": n, "weekly": n, "skipped": n}
```

Cada trama es una longitud de 4 bytes en big-endian y un objeto JSON. El teléfono escucha
solo después de **Enviar por cable USB**, solo en sus direcciones de bucle local (a las que ninguna
red puede llegar; [usbmuxd](https://github.com/libimobiledevice/usbmuxd)
tuneliza el cable hasta ellas), compara el token en tiempo constante antes de
enviar nada, atiende a un solo Mac y cierra el puerto. Empieza a escuchar
antes de reunir un año de datos de Apple Health y mantiene una tarea en segundo plano,
de modo que cambiar de aplicación no interrumpe la transferencia.

### Probarlo, paso a paso

En el simulador, con datos ficticios y un grafo de pruebas:

1. En relate-hackathon-team: `swift test` (la biblioteca) y `swift test --package-path swift/mac` (el receptor).
2. Arranque un receptor sobre un almacén de pruebas, nunca la bóveda (añada `--port 8799` cuando el real esté en ejecución):
   ```bash
   swift run --package-path swift/mac health-graph receive --db /tmp/dev-graph/health.rl --config /tmp/dev-graph/identity \
     --name Demo-Mac --host 127.0.0.1 --print-link
   ```
3. Arranque la aplicación en el simulador con `-MBDevData` y pegue el enlace
   mostrado en **Exportar a mi Mac (Relate)**. Un arranque de demostración guarda
   su emparejamiento bajo su propia clave del llavero, así que nunca puede enviar a un emparejamiento real.
4. Envíe por Wi-Fi con **Enviar todo ahora** y después compruebe el grafo de pruebas:
   ```bash
   swift run --package-path swift/mac health-graph query --db /tmp/dev-graph/health.rl reports
   ```
5. Para la vía USB en el simulador (su bucle local es el del Mac): toque
   **Enviar por cable USB** y después
   `swift run --package-path swift/mac health-graph usb --simulator --config /tmp/dev-graph/identity --db /tmp/dev-graph/health.rl`.

En un iPhone real por cable, sin los valores de una persona ni un toque: una compilación
Debug arrancada con `-MBUSBSelfTest` escucha con un token de prueba fijo y envía
solo la trama final.

```bash
xcrun devicectl device process launch --device <udid> --console red.mabu.meinbefund -- -MBUSBSelfTest
swift run --package-path swift/mac health-graph usb --db /tmp/dev-graph/health.rl \
  --test-token usb-self-test-token-0000000000000000
```

### Actualizar la biblioteca

El paquete `HealthGraph` está en el repositorio propio de la aplicación ([`project.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/project.yml)
lo nombra por ruta), así que una compilación siempre contiene la biblioteca de su propio commit.
El binario de Relate es un zip de 311 MB que SwiftPM descarga una vez en su caché;
la CI lo obtiene en el paso "Resolve Swift packages" antes de que CodeQL trace la compilación.

### Capturas de pantalla de estas pantallas

`graph`, `relate`, `relatePaired`, `relateUSB` y `relateUSBDone` son
pantallas de `-MBShot`. Las emparejadas usan un Mac ficticio llamado Demo-Mac en una
dirección [TEST-NET](https://www.rfc-editor.org/rfc/rfc5737), solo en memoria:
con él no se envía nada, no se comprueba nada y nada escucha.

## Idiomas

El inglés es la base y el alemán la traducción, según el idioma del teléfono.
[`Scripts/check-localization.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/check-localization.sh) falla cuando una cadena visible para el usuario no tiene
alemán o cuando una frase en alemán se ha quedado en la base inglesa; utiliza
[`xcodebuild -exportLocalizations`](https://developer.apple.com/documentation/xcode/localization), el mismo extractor que usa el editor de Xcode, de modo
que ve los literales `Text` de SwiftUI y los valores `INFOPLIST_KEY_*` que ningún grep sobre
las fuentes encontraría. La solicitud de permiso de la cámara se llegó a distribuir en alemán a
todos los teléfonos en inglés, y por eso existe el script.

## Análisis estático y CI

```bash
Scripts/codeql-swift.sh                        # CodeQL on the app and Shared, about 15 minutes
```

En el repositorio de la aplicación, [`ios.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/ios.yml) ejecuta las pruebas unitarias, la paridad de
analitos, una compilación para el simulador y la comprobación de idiomas en cada cambio.
[CodeQL](https://docs.github.com/en/code-security/codeql-cli) necesita una compilación real para ver Swift, así que se ejecuta cada semana, a mano
y en un pull request solo cuando cambian el workflow, el script o `project.yml`
([`codeql-swift.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/codeql-swift.yml)), en un runner de macOS. Termina con 1 ante cualquier
hallazgo que no figure, con su motivo, en [`Scripts/codeql-accepted.txt`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/codeql-accepted.txt).

La postura de seguridad de la aplicación, su modelo de amenazas y lo que aportaría una prueba
independiente están en el [modelo de amenazas](../security/threat-model-klarbefund.md),
el [informe de pruebas de seguridad](../security/security-test-report-2026-10-15.md)
y la [autoevaluación](self-assessment.md).

## Dos reglas que no son negociables

1. **Ningún dato de salud en [`apps/ios/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios), nunca.** Ni informes de laboratorio, ni escaneos, ni
   archivos de HealthKit exportados, ni capturas de pantalla con valores reales, ni
   siquiera temporalmente, ni siquiera ignorados por git. Los fixtures de prueba son sintéticos, como
   ya lo es [`services/epa-ingest/__tests__/fixtures/`](../../services/epa-ingest/__tests__/fixtures/). Las herramientas rechazan una
   ruta dentro del repositorio por la misma razón.
2. **Ninguna organización real en el contenido de demostración.** [`CLAUDE.md`](../../CLAUDE.md) lo prohíbe fuera
   del indicador `NEXT_PUBLIC_DEMO_TK`. El estudio para el que se ha creado esta aplicación es real;
   el centro de demostración, el laboratorio y la consulta del conjunto de datos de desarrollo son
   ficticios.

## Dónde están las decisiones

| ADR                                                                                                  | Decide                                                                        |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [ADR-033](../ADRs/ADR-033-lab-report-extraction-pipeline.md)                                         | El pipeline de extracción y su orden                                          |
| [ADR-038](../ADRs/ADR-038-scan-retained-diagnostics-export.md)                                       | Diagnósticos conservados con el escaneo, exportados a petición                |
| [ADR-039](../ADRs/ADR-039-published-reference-ranges.md)                                             | Solo rangos publicados citables, junto a los del laboratorio                  |
| [ADR-049](../ADRs/ADR-049-klarbefund-connects-by-device-grant.md)                                    | Conexión mediante concesión de dispositivo OAuth y código QR                  |
| [ADR-050](../ADRs/ADR-050-klarbefund-beta-by-public-testflight-link.md)                              | La beta mediante enlace público de TestFlight                                 |
| [ADR-054](../ADRs/ADR-054-klarbefund-creates-a-sandbox-account-with-app-attest.md)                   | Creación de una cuenta, condicionada por App Attest                           |
| [ADR-057](../ADRs/ADR-057-klarbefund-sends-weekly-device-means.md)                                   | Envío de las medias semanales de los dispositivos, tras un interruptor propio |
| [ADR-059](../ADRs/ADR-059-the-record-holds-reports-vaccinations-and-the-medication-plan.md)          | Lo que contiene el historial                                                  |
| [ADR-060](../ADRs/ADR-060-the-app-locks-with-face-id-and-answers-pinning-and-jailbreak-detection.md) | El bloqueo de la aplicación; anclaje y detección de jailbreak descartados     |
