---
source: docs/klarbefund/developer-guide.md
sourceHash: 47f6304a5137f1b885d71436b8f0c47345f54b5ef9d41afdb28716a5aebda67e
language: fr
summary: "Construire, lancer et tester l’app : le pipeline de la caméra au stockage scellé, le dictionnaire partagé, l’organisation du stockage, le jeu de données de développement, les deux suites de tests, le diagnostic et TestFlight."
---

# Guide du développeur de Klarbefund

Comment compiler, exécuter, tester et modifier l’application iPhone dans
[`apps/ios/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios). Le [guide d’utilisation](user-guide.md) montre
ce que voit une personne ; ce guide montre ce qui le rend possible. La fiche de commandes
abrégée est [`apps/ios/README.md`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/README.md) ; le travail est suivi
dans le [ticket #186](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/186).

Chaque capture d’écran et chaque nombre de ce guide proviennent du jeu de données de développement
fictif de l’application. Aucun compte rendu réel n’intervient nulle part dans le
dépôt, et [les deux règles de la fin](#deux-règles-non-négociables)
expliquent pourquoi ce point n’est pas négociable.

## Ce dont vous avez besoin

| Outil                                                                    | Version                                                                                                                                                                                                                                                            | Pourquoi                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS avec Xcode                                                         | [Xcode 26](https://developer.apple.com/documentation/xcode-release-notes) ou ultérieur, SDK iOS 26 ou ultérieur ; la CI compile avec Xcode 26.6 sur le [runner macOS 26](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-arm64-Readme.md) | L’application cible iOS 26 ; le paquet Swift déclare macOS 26 pour les outils                                                                                                                                                                           |
| Swift                                                                    | 6.0, [concurrence stricte](https://www.swift.org/documentation/concurrency/)                                                                                                                                                                                       | [`Package.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Package.swift) et [`project.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/project.yml) la fixent tous deux                                  |
| [XcodeGen](https://github.com/yonaskolb/XcodeGen)                        | `brew install xcodegen`                                                                                                                                                                                                                                            | Le `.xcodeproj` est généré à partir de `project.yml` et n’est jamais commité                                                                                                                                                                            |
| Node                                                                     | comme pour `ui/`                                                                                                                                                                                                                                                   | Uniquement pour régénérer le dictionnaire à partir de [`services/epa-ingest`](../../services/epa-ingest)                                                                                                                                                |
| [PlantUML](https://www.plantuml.com/), [Graphviz](https://graphviz.org/) | `brew install plantuml`                                                                                                                                                                                                                                            | Uniquement pour refaire le rendu des diagrammes de ce guide                                                                                                                                                                                             |
| Un iPhone                                                                | iOS 26 ou ultérieur                                                                                                                                                                                                                                                | Uniquement pour l’appareil photo, Face ID, [App Attest](https://developer.apple.com/documentation/devicecheck/establishing-your-app-s-integrity) et [TestFlight](https://developer.apple.com/testflight/) ; tout le reste fonctionne dans le simulateur |

## Comment l’ensemble est construit

![Klarbefund sous forme de vue ArchiMate en couches : la couche métier avec la personne, le médecin et l’équipe de recherche, et les six actions d’une personne ; la couche applicative avec les quatre services, l’application, le paquet Shared, les outils, le hub et le générateur ; la couche technologique avec les frameworks de l’iPhone, le Mac et Azure Container Apps](img/klarbefund-architecture.svg)

Source : [`diagrams/klarbefund-architecture.puml`](diagrams/klarbefund-architecture.puml),
rendu avec [`scripts/render-plantuml.sh`](../../scripts/render-plantuml.sh) `docs/klarbefund/diagrams/*.puml`.

La vue suit [ArchiMate 3.2](https://pubs.opengroup.org/architecture/archimate32-doc/) : la couche métier (jaune) indique qui fait
quoi, la couche applicative (bleue) les services que fournit le logiciel et
les composants qui les réalisent, la couche technologique (verte) ce sur quoi tout
fonctionne. Une flèche allant d’une bande inférieure vers une bande supérieure signifie « sert » ; une flèche
en pointillés à tête creuse signifie « réalise ». Trois choses à en retenir :

- **[`Sources/Shared`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Sources/Shared)** est un paquet Swift qui se compile pour iOS et macOS. Il
  contient le parseur, le post-traitement de la reconnaissance de texte, le dictionnaire généré des analytes
  et les plages de référence, le modèle d’enregistrement avec sa provenance, et
  les formats d’export ([FHIR R4](https://hl7.org/fhir/R4/), [OMOP CDM](https://ohdsi.github.io/CommonDataModel/cdm54.html), le paquet de diagnostics). Rien de ce qu’il
  contient ne touche au réseau, au trousseau ou au stockage, c’est pourquoi chaque
  nombre que calcule l’application peut être reproduit sur un Mac avec `swift test`.
- **[`Sources/MeinBefund`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Sources/MeinBefund)** est l’application : les vues SwiftUI, la numérisation [VisionKit](https://developer.apple.com/documentation/visionkit/vndocumentcameraviewcontroller), le
  stockage scellé, la feuille de partage des exports, la connexion à l’EEDS, le verrouillage de l’application,
  les fournisseurs d’analyse, ainsi que les données de démonstration et l’autotest réservés au mode debug.
- **[`Tools/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools)** sont cinq programmes en ligne de commande :
  [`LabFile`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools/LabFile) importe un PDF ou une image exactement comme le ferait l’application, [`ScanReplay`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools/ScanReplay)
  fait repasser un export de diagnostics par le parseur actuel, [`AnalyteParity`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools/AnalyteParity)
  prouve que le dictionnaire généré est identique à sa source TypeScript, [`IconGen`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools/IconGen)
  dessine l’icône de l’application, et [`SampleSheet`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tools/SampleSheet) dessine les comptes rendus synthétiques que les tests importent.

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

## Compiler et exécuter

```bash
cd apps/ios
brew install xcodegen                          # once
swift test                                     # the Shared package, on the Mac
swift run AnalyteParity                        # the generated table agrees with its source
xcodegen generate && open MeinBefund.xcodeproj # then run the MeinBefund scheme in Xcode
```

Depuis la ligne de commande vers un simulateur, notez la **signature ad hoc** :
sans elle, chaque appel au trousseau échoue avec [`-34018`](https://developer.apple.com/documentation/security/errsecmissingentitlement) et le stockage ne peut pas
créer sa clé.

```bash
xcodebuild -project MeinBefund.xcodeproj -scheme MeinBefund \
  -sdk iphonesimulator -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  CODE_SIGN_IDENTITY="-" CODE_SIGNING_REQUIRED=YES build
```

Sur un iPhone connecté : [`Scripts/install-device.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/install-device.sh). Le projet généré
ne comporte aucune équipe de signature, si bien qu’un simple `xcodebuild` pour un appareil échoue ; le
script en fournit une à partir de `TEAM_ID` ou du trousseau, et installe ce qu’il a
compilé. TestFlight : [`Scripts/archive-and-upload.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/archive-and-upload.sh) ; son en-tête nomme les quatre
éléments qui doivent d’abord exister dans le compte Apple Developer. La version est
fixée dans `project.yml` : `MARKETING_VERSION` correspond à la fiche [App Store Connect](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds)
et `CURRENT_PROJECT_VERSION` augmente à chaque téléversement, car App
Store Connect refuse un numéro de build qu’il a déjà vu, et ce après le téléversement.

## Données de démonstration et arguments de lancement

<img src="img/list.png" width="300" alt="La liste des comptes rendus remplie par le jeu de données de développement : sept comptes rendus fictifs provenant d’un laboratoire, d’un cabinet et d’un centre d’étude sur trois ans"> <img src="img/detail.png" width="300" alt="Un compte rendu fictif du jeu de données de développement, avec des valeurs à vérifier et les listes des lignes non associées et non lues">

Chacun des arguments de lancement ci-dessous n’existe que dans un build Debug. Les contrôles reposent sur
`#if DEBUG`, et pas seulement sur un indicateur : un indicateur peut être découvert, du code qui n’est pas
compilé ne le peut pas.

| Argument               | Ce qu’il fait                                                                                                                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-MBDemoSeed`          | Deux comptes rendus fictifs, en mémoire uniquement. Suffisant pour une capture d’écran ; c’est avec lui que se lance chaque test d’interface.                                                                                |
| `-MBDevData`           | Sept comptes rendus fictifs sur trois ans et quatre sources, construits dans le code : une tendance a une forme, la liste des lignes non associées contient des lignes, chaque compte rendu a des pages.                     |
| `-MBShot <screen>`     | Ouvre directement un écran une fois les comptes rendus chargés : `list detail scan trends reference history profile consent settings privacy consents connect programmes graph relate relatePaired relateUSB relateUSBDone`. |
| `-MBSelfTest`          | Fait passer un compte rendu synthétique par l’ensemble du pipeline dans la cible de l’application et journalise 35 contrôles (voir [L’autotest](#lautotest)).                                                                |
| `-MBUSBSelfTest`       | Attend le Mac sur le câble USB avec un jeton de test fixe et n’envoie que la trame de fin ([Relate](#relate-le-graphe-sur-le-téléphone-et-sur-le-mac)).                                                                      |
| `-MBExportDiagnostics` | Construit l’archive de diagnostics dans le répertoire temporaire de l’application pour [`Scripts/pull-diagnostics.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/pull-diagnostics.sh).        |

Le jeu de données de développement est **construit, pas stocké**. Une ligne indique le libellé, la valeur,
l’unité et la plage imprimée par le laboratoire, et [`Analytes.lookup`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/Analytes.generated.swift#L3270) la code
exactement comme il code une numérisation. Aucun code du jeu de données ne peut être faux, une ligne que le
dictionnaire ne sait pas coder atterrit d’elle-même dans la liste des lignes non associées, et le
jeu de données suit le dictionnaire lorsque celui-ci change. Les pages sont
dessinées par [`SyntheticSheet`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/SyntheticSheet.swift), le même moteur de rendu que lisent les tests.

Un lancement de démonstration ne se verrouille jamais : le verrouillage de l’application lit l’indicateur de seed et reste ouvert,
de sorte que les tests d’interface et le script de captures d’écran s’exécutent là où personne ne peut répondre à une
demande de code. `-MBAppLockTest` réactive le verrouillage pour
[`AppLockUITests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/UITests/AppLockUITests.swift), avec Unlock à la place de la demande du système.
Dans un build de production, ni les indicateurs ni les exceptions n’existent.

Les captures d’écran pour la documentation et l’App Store proviennent d’un seul script,
qui lance chaque écran par argument plutôt que par des touchers scriptés, de sorte qu’une
nouvelle prise de vue après un changement de mise en page ne nécessite pas de nouvelles coordonnées :

```bash
SEED=-MBDevData OUT=/tmp/shots SCREENS="list detail trends" Scripts/capture-screenshots.sh
Scripts/capture-screenshots.sh                 # the App Store set, size-checked, into appstore/screenshots/en
```

## De l’appareil photo au stockage

![Le pipeline de numérisation sous forme de séquence : le scanner de l’application transmet les pages à LabImport, qui détermine la provenance, reconnaît ou lit le texte, réconcilie les passes, déduit les rôles des colonnes, analyse chaque ligne par rapport au dictionnaire généré, lit l’en-tête et transmet le résultat à l’écran de vérification puis au stockage scellé](img/klarbefund-scan-pipeline.svg)

Source : [`diagrams/klarbefund-scan-pipeline.puml`](diagrams/klarbefund-scan-pipeline.puml).

L’ordre est fixe et chaque étape a un seul responsable
([ADR-033](../ADRs/ADR-033-lab-report-extraction-pipeline.md)) :

1. **La provenance d’abord.** [`LabImport`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/LabImport.swift) décide d’après le fichier, jamais d’après son
   extension : un PDF contenant la couche de texte propre du laboratoire est
   `lab-issued-digital` et ses Observations sont `final` ; tout ce qui doit
   passer par la reconnaissance de texte est `ocr-transcribed` et `preliminary`. C’est
   strict à dessein, car marquer une transcription comme `final` est la défaillance
   qui compte.
2. **Reconnaissance.** [`VisionDocumentReader`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/VisionDocumentReader.swift) exécute deux passes [Vision](https://developer.apple.com/documentation/vision/recognizing-text-in-images), en allemand et en
   anglais, avec la correction linguistique **désactivée** : « corriger » `Lp(a)` ou une
   virgule décimale est franchement nuisible. [`DocumentReconciler`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/DocumentReconciler.swift) fusionne les passes
   et [`TableRoles`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/TableRoles.swift) déduit, pour chaque tableau, quelle colonne contient le libellé, la valeur, l’unité
   et la plage.
   Là où le tableau montre une cellule dont la reconnaissance est revenue bredouille,
   le nom à côté d’un résultat ou l’unité d’une ligne, cette seule cellule est découpée
   dans l’image, agrandie et relue (`VisionDocumentReader.secondLook`,
   ADR-109 décision 9). Un nom trouvé ainsi passe par le dictionnaire comme
   n’importe quel autre, une unité n’est conservée que si le dictionnaire la connaît, et un résultat
   n’est jamais recherché de cette manière.
   Un second lecteur regarde la même page : [`SheetLayout`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/SheetLayout.swift) trouve les colonnes
   à partir des gouttières entre les morceaux de texte reconnus, et dit ce qu’est chaque
   colonne d’après son en-tête et ce qu’elle contient, si bien que l’ordre des
   colonnes et la place de l’unité n’ont pas d’importance. Un logiciel de cabinet qui
   imprime nom, plage, résultat dans cet ordre se lit comme n’importe quelle autre feuille.
   [`PageExtraction`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/PageExtraction.swift) garde la lecture qui explique la plus grande partie de la page, et celle que désigne
   l’en-tête quand les deux lisent des colonnes différentes, comme sur un compte rendu cumulatif avec une
   colonne pour chaque visite. Trois règles évitent qu’un nombre soit attribué au mauvais nom : la
   plage d’une ligne dont la cellule de résultat est vide n’est pas son résultat, une colonne de
   résultats que la passe tableau a fondue en une seule cellule n’est pas un résultat, et une
   parenthèse qui nomme une fraction, `Bilirubin (direkt)`, fait partie du nom
   ([ADR-109](../ADRs/ADR-109-a-lab-table-is-read-by-its-columns.md), décision 8).
3. **Analyse syntaxique.** [`LabLineParser`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/LabLineParser.swift) lit chaque ligne. Lorsque l’analyse ordinaire ne trouve
   rien, les lecteurs de feuilles prennent le relais : mesure ambulatoire de la pression artérielle,
   ECG de repos et d’effort, Holter, épreuve d’effort cardio-respiratoire, lactate,
   profil glycémique CGM, DXA, et l’écran d’une balance à impédancemétrie, qui est
   un tableau de bord et non un compte rendu, et dont seule la valeur principale est lue.
4. **Codage.** [`Analytes.lookup(label, unit)`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/Analytes.generated.swift#L3270) choisit le code LOINC. L’unité
   décide, jamais le nom seul. Une grandeur que LOINC ne code pas (la graisse viscérale
   en tant que masse, un ratio d’eau) est conservée avec son unité, sans code et avec une
   justification obligatoire ; un organisme issu d’une analyse de selles porte son identifiant [NCBI Taxonomy](https://www.ncbi.nlm.nih.gov/taxonomy),
   car LOINC nomme des tests et non des organismes.
5. **L’en-tête.** [`ReportMetadata`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/ReportMetadata.swift) et [`PrintedFields`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/PrintedFields.swift) lisent sur la feuille le laboratoire,
   la date de laboratoire, la date d’émission et le numéro du compte rendu ; la date de laboratoire
   est préférée aux dates de réception et d’émission, et la personne la confirme
   avant l’enregistrement.
6. **Conservation.** Chaque ligne qui ressemble à une mesure finit codée,
   non associée ou non lue. Une ligne qui ne figure dans aucune des trois catégories est impossible à distinguer
   d’une ligne qui n’a jamais été imprimée, et c’est exactement ainsi qu’une ligne d’HbA1c a un jour
   disparu ([`docs/gotchas.md`](../gotchas.md#2026-09-19-the-measurement-that-justified-the-ocr-hybrid-was-taken-on-the-wrong-os), 2026-09-19). L’autotest le vérifie.
7. **Vérification et enregistrement.** [`ReviewViews`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/ReviewViews.swift) montre ce qui a été lu ; [`ReportStore`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/ReportStore.swift)
   le scelle.

`swift run LabFile ~/Downloads/befund.pdf` exécute les étapes 1 à 6 sur un Mac et
affiche la provenance, l’en-tête et chaque ligne comme codée, non associée ou
non lue ; `--values` ajoute les nombres, `--rows` ajoute la mise en page de la reconnaissance de texte.
Il refuse tout chemin situé à l’intérieur de ce dépôt.

## Le stockage et le verrouillage

Trois fichiers scellés par compte rendu sous `Application Support/Reports`, chacun
en [AES-GCM](https://developer.apple.com/documentation/cryptokit/aes/gcm) sous la même clé du trousseau, avec [protection complète des fichiers](https://developer.apple.com/documentation/foundation/nsfileprotectioncomplete), [exclus de la
sauvegarde](https://developer.apple.com/documentation/foundation/urlresourcevalues/isexcludedfrombackup) :

```
<id>.sealed         the record (LabReport)
<id>.scan.sealed    the pages as one PDF
<id>.diag.sealed    the scan's diagnostics (ScanDiagnostics)
profile.sealed      sex, date of birth, height (Profile)
consents.sealed     the three consent decisions (ConsentLedger)
```

La clé est [`ThisDeviceOnly`](https://developer.apple.com/documentation/security/ksecattraccessiblewhenunlockedthisdeviceonly) et indisponible tant que le téléphone est verrouillé, de sorte qu’une
copie du conteneur ne donne que du texte chiffré et que l’instantané que le système prend de l’application
échoue avec `EPERM` ; [`SecurityPostureTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/SecurityPostureTests.swift) fige les réglages de build et
l’[auto-évaluation](self-assessment.md) consigne la mesure. Les enregistrements
écrits avant l’existence d’un champ se décodent toujours : chaque champ ultérieur est facultatif ou
a une valeur par défaut.

Le verrouillage de l’application ([ADR-060](../ADRs/ADR-060-the-app-locks-with-face-id-and-answers-pinning-and-jailbreak-detection.md))
se compose de deux types. [`AppLockPolicy`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/AppLockPolicy.swift), dans Shared, décide _si_ une vérification est due
et est pur, de sorte que [`AppLockPolicyTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/AppLockPolicyTests.swift) s’exécute sur un Mac ; [`AppLock`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/AppLock.swift), dans l’application, demande
à [LocalAuthentication](https://developer.apple.com/documentation/localauthentication) _comment_, par Face ID, Touch ID ou le code, et
[`PrivacyCover`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/PrivacyCover.swift) dessine le cache que voit le sélecteur d’applications. Tant que le verrouillage est en place,
le cache masque les fenêtres de l’application au lieu de les recouvrir, si bien que rien
en dessous n’est dessiné ni accessible par VoiceOver ou un clavier. Un lien
`klarbefund://` passe par `AppLock.open` : celui qui arrive pendant le verrouillage attend le
déverrouillage ([`LockedLinks`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/AppLockPolicy.swift)) et est abandonné si l’application quitte le premier plan toujours
verrouillée, de sorte qu’un lien ne peut ni appairer un Mac ni lancer une connexion derrière le cache. Le même ADR explique pourquoi
l’épinglage de certificats et la détection du jailbreak ont été écartés.

## Le dictionnaire est généré, jamais copié

[`Sources/Shared/Analytes.generated.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/Analytes.generated.swift), [`ReferenceRanges.generated.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/ReferenceRanges.generated.swift)
et [`PromptText.generated.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/PromptText.generated.swift) sont produits à partir de
[`services/epa-ingest`](../../services/epa-ingest) :

```bash
cd services/epa-ingest && npm run generate:swift

# then, in the app's repository, once that is on main:
cd apps/ios && Scripts/sync_from_hub.py --update && swift run AnalyteParity
```

Ne les modifiez pas à la main. Ajoutez un analyte dans [`analytes.ts`](../../services/epa-ingest/src/analytes.ts) ou une plage dans
[`reference-ranges.ts`](../../services/epa-ingest/src/reference-ranges.ts), régénérez, commitez les deux. La CI échoue lorsqu’un fichier généré
n’est plus à jour par rapport à sa source. L’application a son propre dépôt et copie les
fichiers générés depuis un commit figé de celui-ci ([`Scripts/sync_from_hub.py`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/sync_from_hub.py)) :
sa CI échoue si une copie a été modifiée, et un envoi s’arrête si un fichier plus
récent existe ici. Sinon, un iPhone pourrait coder Lp(a) d’une manière
et le service d’ingestion d’une autre, constaté au moment où une valeur parvient à un médecin.

Le générateur de plages de référence refuse une plage dont le dictionnaire ne
connaît pas l’analyte ou dont l’unité n’est pas définie pour cet analyte. Seuls les analytes disposant
d’une source publiée citable reçoivent une plage
([ADR-039](../ADRs/ADR-039-published-reference-ranges.md)) ; pour tout autre
analyte, l’écran Tendances trace la plage imprimée par le propre laboratoire de la personne.

## Les tests, et à quoi sert chacun

```bash
swift test                                     # Swift Testing: what the app computes
Scripts/run-ui-tests.sh                        # XCUITest: what it shows, and what a tap does
swift test --filter AccuracyBenchmarkTests     # the accuracy benchmark; KLARBEFUND_BENCHMARK_OUT=<file> writes its JSON
swift test --filter SecurityPostureTests       # the build settings the self-assessment relies on
```

**La suite unitaire** ([`Tests/SharedTests/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tests/SharedTests), [Swift Testing](https://developer.apple.com/documentation/testing)) est la plus grande et détecte ce qui
peut se raisonner : une unité qui choisit le mauvais code, une date lue sur la
mauvaise ligne, une colonne d’export au mauvais endroit. [`FhirBundleParityTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/FhirBundleParityTests.swift) aligne
le bundle sur le bundle de référence qu’écrit `services/epa-ingest`, de sorte que les deux producteurs
émettent le même FHIR pour la même feuille.

**La suite d’interface** ([`Tests/UITests/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios/Tests/UITests), [XCUITest](https://developer.apple.com/documentation/xctest/xcuiapplication)) existe parce que la suite unitaire n’a détecté aucun
des derniers défauts : une fiche rognée au bord du graphique, une sélection
qui s’oubliait au rendu suivant, `LOINC Optional("2093-3")` sur le seul
écran qu’une personne compare avec son propre papier. Chaque test se lance avec
`-MBDemoSeed` et atteint son écran avec `-MBShot`, de sorte qu’il échoue lorsque ce qu’il
vérifie change, et non lorsqu’un bouton se déplace. Trois leçons apprises à la dure
figurent dans [`docs/gotchas.md`](../gotchas.md#2026-09-20--an-accessibilityidentifier-on-a-chart-renames-everything-inside-it) : un `accessibilityIdentifier` sur un conteneur renomme
tout ce qu’il contient ; un `Button` dont le libellé est `Color.clear` n’est pas dans
l’arbre d’accessibilité ; la sélection de [Swift Charts](https://developer.apple.com/documentation/charts) répond à un doigt et non à un
toucher synthétisé, si bien que de vrais boutons sont posés sur les marques.

### L’autotest

Tout ce qui suit l’appareil photo s’exécute dans la cible de l’application, et donc pas dans
`swift test` : le stockage scellé, le PDF des pages, l’export. `-MBSelfTest`
fait passer un compte rendu synthétique par toute la chaîne et journalise chacun de ses 35
contrôles : reconnaissance et codage, une citation par valeur, la date de laboratoire lue dans
l’en-tête, les pages en PDF, le déchiffrement des trois fichiers scellés, la relecture
de l’enregistrement de diagnostics qui reproduit exactement l’extraction, la construction de l’archive,
et l’export pour le médecin qui tient dans les 25 Mo de l’ePA avec les pages
jointes.

```bash
xcrun simctl launch <udid> red.mabu.meinbefund -MBSelfTest
xcrun simctl spawn <udid> log show --last 2m --predicate 'subsystem == "red.mabu.meinbefund"' --style compact
```

### Le banc d’essai de précision

[`AccuracyBenchmarkTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/AccuracyBenchmarkTests.swift) lit avec Vision des feuilles synthétiques au contenu connu et, lorsque
`KLARBEFUND_BENCHMARK_OUT` est défini, écrit la précision au niveau des champs en JSON ; la copie publiée est
[`docs/klarbefund/accuracy-benchmark.json`](accuracy-benchmark.json), et [`ExtractionAccuracyTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/ExtractionAccuracyTests.swift)
teste la mesure elle-même. La page des [preuves](evidence.md) la cite et [run-on-mac](run-on-mac.md)
reproduit chaque nombre. Un compte rendu réel se mesure de la même manière, sur le
propre Mac de la personne et jamais dans le dépôt, avec `ScanReplay --truth`
par rapport à un `truth.json` écrit à la main à côté de l’export : il affiche quels champs
de quelles lignes étaient erronés, jamais les valeurs.

## Déboguer une feuille mal lue

Le stockage ne livre que du texte chiffré ; les éléments de preuve quittent donc le téléphone par la fonction
**Exporter les diagnostics** de l’application elle-même, qui demande une confirmation en toutes lettres et remet une
archive zip à la feuille de partage
([ADR-038](../ADRs/ADR-038-scan-retained-diagnostics-export.md)) :

```
klarbefund-diagnostics-<date>/
  about.json                 build, device, dictionary size, counts
  log.txt                    this session's log lines: counts and codes only
  <title>-<id8>/
    report.json              the stored record: values, metadata, page text
    diagnostics.json         both Vision passes, the reconciled rows, the layout
    scan.pdf                 the pages as scanned
```

Avec le téléphone branché en USB et un build Debug installé,
`Scripts/pull-diagnostics.sh` effectue l’export et la décompression en une seule fois, dans
`~/Downloads`. Décompressez **en dehors de ce dépôt**, puis :

```bash
swift run ScanReplay ~/Downloads/klarbefund-diagnostics-<date>          # every report, with the current parser
swift run ScanReplay ~/Downloads/klarbefund-diagnostics-<date> --ocr    # re-run Vision on scan.pdf
swift run ScanReplay ~/Downloads/klarbefund-diagnostics-<date> --truth  # accuracy against truth.json
```

La relecture affiche ce que le téléphone a codé, ce qui se code maintenant, ce qui est nouvellement codé
ou perdu, et chaque ligne avec sa raison. Ajoutez un analyte dans [`analytes.ts`](../../services/epa-ingest/src/analytes.ts),
régénérez, relancez la relecture, et regardez les lignes de la vraie feuille passer de non associées à
codées sans la numériser à nouveau. Les deux outils refusent tout chemin situé à l’intérieur de
[`apps/ios/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios).

## La connexion au hub EEDS

L’écran patient du hub lance un octroi d’appareil (device grant) [OAuth 2.0](https://www.rfc-editor.org/rfc/rfc8628) pour le client
[Keycloak](https://www.keycloak.org/docs/latest/server_admin/#device-authorization-grant) public `klarbefund-app` et l’affiche sous forme de code QR portant un
lien `klarbefund://connect` ; l’application interroge Keycloak pour obtenir le jeton et
s’enregistre auprès du hub
([ADR-049](../ADRs/ADR-049-klarbefund-connects-by-device-grant.md)).

- [`Shared/EHDSConnect.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/EHDSConnect.swift) : le lien, refusé à moins que son hub et son émetteur ne figurent
  dans `TrustedHub.production` (plus `.development` dans un build debug), et le
  mécanisme d’interrogation avec ses quatre réponses. [`EHDSConnectTests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/SharedTests/EHDSConnectTests.swift) couvre chacune d’elles.
- [`EHDSConnection.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/EHDSConnection.swift) : les jetons et un identifiant d’appareil dans le trousseau en
  `ThisDeviceOnly`, le rafraîchissement, l’enregistrement, la lecture du dossier, la déconnexion (qui
  révoque le jeton de rafraîchissement auprès de Keycloak), et les deux interrupteurs de synchronisation.
- [`ConnectView.swift`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/ConnectView.swift) : la feuille, le scanner de données de [VisionKit](https://developer.apple.com/documentation/visionkit/datascannerviewcontroller) limité aux codes QR,
  un champ de collage et « Est-ce votre compte ? ».
- **Créer un compte EEDS** ([ADR-054](../ADRs/ADR-054-klarbefund-creates-a-sandbox-account-with-app-attest.md))
  appelle les deux routes du hub qui répondent sans session ; le compte
  n’est créé que pour une demande dont l’attestation Apple [App Attest](https://developer.apple.com/documentation/devicecheck/validating-apps-that-connect-to-your-server) est vérifiée,
  c’est pourquoi le simulateur affiche le bouton désactivé avec sa raison.
- **Envoyer mes comptes rendus** et **Envoyer les tendances de mes appareils**
  ([ADR-057](../ADRs/ADR-057-klarbefund-sends-weekly-device-means.md)) publient
  vers le propre dossier de la personne ; le dossier lui-même contient les comptes rendus, les vaccinations
  et le plan de médication ([ADR-059](../ADRs/ADR-059-the-record-holds-reports-vaccinations-and-the-medication-plan.md)).
- [`ConnectUITests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/UITests/ConnectUITests.swift) et [`AccountUITests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/UITests/AccountUITests.swift) s’exécutent contre `DemoEHDSTransport` sous
  `-MBDemoSeed` ; [`LiveConnectUITests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/UITests/LiveConnectUITests.swift) et [`LiveAccountUITests`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Tests/UITests/LiveAccountUITests.swift) s’exécutent contre un
  vrai hub lorsqu’on leur fournit un lien récent
  ([`docs/knowledge/runbooks/klarbefund-connect.md`](../knowledge/runbooks/klarbefund-connect.md)).

## Exports

| Action                            | Producteur                                                                                                                                                                                                                                 | Contenu                                                                                                                                                                                                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Partager pour mon médecin         | [`ReportExport`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/ReportExport.swift), [`FhirBundle`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/FhirBundle.swift) | Résumé PDF avec les pages originales en annexe, plus un bundle FHIR R4                                                                                                                                                                                                          |
| Exporter pour la recherche (OMOP) | [`OmopExport`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/OmopExport.swift)                                                                                                                           | OMOP CDM v5.4 [`measurement.csv`](https://ohdsi.github.io/CommonDataModel/cdm54.html#measurement), [`person.csv`](https://ohdsi.github.io/CommonDataModel/cdm54.html#person), [`observation_period.csv`](https://ohdsi.github.io/CommonDataModel/cdm54.html#observation_period) |
| Exporter toutes mes données       | [`DataExport`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/DataExport.swift)                                                                                                                       | chaque compte rendu, page, valeur, champ du profil et consentement, en JSON et en PDF                                                                                                                                                                                           |
| Exporter les diagnostics          | [`DiagnosticsBundle`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/DiagnosticsBundle.swift)                                                                                                             | l’enregistrement, les deux passes Vision, les pages, le journal de session                                                                                                                                                                                                      |

Les tables OMOP portent partout `measurement_concept_id = 0`, délibérément :
associer LOINC à un concept OMOP nécessite le vocabulaire [Athena](https://athena.ohdsi.org/), qui n’est pas sur
un téléphone, et inventer un identifiant placerait un identifiant erroné sur une vraie
mesure. La plage imprimée est conservée telle quelle dans [`RawLabValue.referenceText`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/Provenance.swift#L92)
et voyage sous la forme [`referenceRange.text`](https://hl7.org/fhir/R4/observation-definitions.html#Observation.referenceRange.text) ; une plage ne contenant aucun nombre ne survit
que là, et la règle [obs-3](https://hl7.org/fhir/R4/observation.html#invs) de FHIR le permet : une plage de référence doit avoir au moins une borne basse, une borne haute ou un texte.

## Relate : le graphe sur le téléphone et sur le Mac

<img src="img/graph.png" width="300" alt="Graphe de santé sur cet iPhone, construit à partir du jeu de données de développement fictif : les nombres de comptes rendus, de valeurs, de codes LOINC et de valeurs sans code"> <img src="img/relatePaired.png" width="300" alt="Exporter vers mon Mac, appairé avec le Demo-Mac fictif qu’utilisent les captures d’écran">

Deux fonctions placent les valeurs de la personne dans un graphe [Relate](https://github.com/relatedb/relate)
(une base de données openCypher embarquée) : une sur le téléphone, une sur le
propre Mac de la personne. Les deux passent par la même bibliothèque, `HealthGraph`, de
[ma3u/relate-hackathon-team](https://github.com/ma3u/relate-hackathon-team),
si bien qu’un compte rendu devient les mêmes nœuds sur le téléphone, sur le Mac et dans la
référence Python de ce dépôt. Le côté utilisateur est décrit dans le
[guide d’utilisation](user-guide.md#votre-graphe-de-santé-sur-cet-iphone).

| Élément                 | Où                                                                                                                                                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| La bibliothèque         | `HealthGraph` dans [`project.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/project.yml), du même dépôt que l’application ; elle apporte le `RelateFFI.xcframework` de Relate (iOS 16+, macOS 13+)                                         |
| Graphe sur cet iPhone   | [`OnDeviceGraph`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/OnDeviceGraph.swift), [`OnDeviceGraphView`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/OnDeviceGraphView.swift)     |
| Exporter vers mon Mac   | [`LocalRelateExport`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/LocalRelateExport.swift), [`LocalRelateView`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/LocalRelateView.swift) |
| Le lien d’appairage     | [`LocalRelateLink`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/Shared/LocalRelateLink.swift) : `klarbefund://relate?url=…&token=…&fp=…&name=…&store=…`                                                                               |
| Le récepteur sur le Mac | [`swift/mac`](https://github.com/ma3u/relate-hackathon-team/tree/main/swift/mac) et [`scripts/health_vault.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/scripts/health_vault.sh) dans relate-hackathon-team                                        |

<img src="img/klarbefund-relate-claude.gif" width="640" alt="Animation de tout le parcours : Klarbefund s’appaire avec le récepteur, envoie 34 comptes rendus fictifs, le graphe Relate du Mac les contient et Claude Desktop le lit par MCP">

Les animations de cette section et du guide d’utilisation sont réalisées par
[`scripts/flow_gifs.py`](https://github.com/ma3u/relate-hackathon-team/blob/main/scripts/flow_gifs.py)
à partir d’un enregistrement du simulateur avec `-MBDevData` et d’un récepteur provisoire démarré avec
`--config <scratch folder> --name Demo-Mac`, si bien que ni le coffre ni le véritable
appairage n’interviennent ; la docstring du script liste les étapes.

### Le graphe sur le téléphone

[`OnDeviceGraph`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/OnDeviceGraph.swift) est
une projection, jamais une source : il est reconstruit de zéro à partir des mêmes bundles
FHIR que ceux qu’envoie l’export vers le Mac, à chaque changement des comptes rendus, et le désactiver
le supprime. Le stockage se trouve dans Application Support sous `HealthGraph`
(`HealthGraphDemo` pour un lancement de démonstration, de sorte que les données fictives ne rencontrent jamais un vrai
graphe), avec `FileProtectionType.complete` et exclu de la sauvegarde. Chaque
liste à l’écran est une requête Cypher nommée de la bibliothèque, exécutée sur un
descripteur en lecture seule. Relate n’autorise qu’un descripteur par stockage et par processus, l’écrivain
est donc fermé avant l’ouverture du lecteur.

Chaque construction amorce aussi la couche de connaissances (`seedKnowledge()`) : les risques
pour la santé, les marqueurs que les recommandations citent pour eux, les plages des recommandations, les études et
les recommandations. Elle est la même pour tous et livrée dans la bibliothèque, si bien que
rien n’est téléchargé. Sur cette couche,
[`Graph3DPhoneView`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Sources/MeinBefund/Graph3DPhoneView.swift)
affiche le graphe en 3D : la page du Mac (relate-hackathon-team
`scripts/graph3d.html`, construite par le même `graph3DPage`) avec une mise en page pour téléphone.
La page et 3d-force-graph 1.80.1 (MIT, three.js inclus, octet pour octet le fichier `dist`
du paquet npm) se trouvent dans le bundle sous `Graph3D/`, si bien que la vue
ne charge rien depuis le réseau et ne conserve rien sur le disque. Quand la version figée de la bibliothèque
dans `project.yml` change, copiez `scripts/graph3d.html` à ce commit dans
`Graph3D/`.
La page parle allemand quand l’application le fait : l’URL de base porte `?lang=de`,
que la page lit ; les valeurs et les noms issus du graphe gardent leurs propres mots.

À partir de cette version, le graphe est activé par défaut. Au premier lancement d’une version
qui l’apporte, `migrateIfNeeded(reports:)` (appelé depuis `ContentView` après le
chargement des comptes rendus) y introduit une fois les comptes rendus déjà présents sur le téléphone : un
graphe désactivé est activé et construit, un graphe activé est reconstruit pour recevoir
la couche de connaissances. Le `ReportStore` scellé reste la source ; le graphe reste
une projection de celui-ci. L’étiquette `red.mabu.meinbefund.graph.migrated.2`
(`.demo` pour les lancements de démonstration) consigne que la migration a eu lieu, si bien qu’une personne qui désactive le
graphe ensuite le garde désactivé. Une version ultérieure qui nécessite une autre
migration augmente le nombre dans l’étiquette.

### Export par Wi-Fi

1. Le récepteur du Mac (`health-graph receive`) fabrique une fois un certificat P-256 et
   un jeton de 256 bits et les affiche sous forme de code QR : le lien d’appairage.
2. L’application n’accepte le lien qu’avec `https`, une adresse privée, de bouclage ou `.local`
   et une empreinte de 64 caractères hexadécimaux, et le conserve dans le trousseau.
3. Chaque requête épingle le SHA-256 du certificat du récepteur et envoie le jeton en
   bearer. `GET /v1/status` répond avec le nombre de valeurs ; `POST /v1/record`
   reçoit le bundle FHIR d’un compte rendu (l’id du compte rendu dans `X-Klarbefund-Report`, si bien que
   le renvoyer le remplace) ; `POST /v1/wearables` reçoit les moyennes hebdomadaires d’Apple Santé.
4. Avant un lot, un appel de statut de 4 secondes vérifie que le Mac est joignable,
   de sorte qu’un téléphone hors du Wi-Fi du Mac n’attend pas l’expiration d’un délai par compte rendu.

### Export par câble USB

```
Mac: health-graph usb ──usbmuxd──▶ iPhone 127.0.0.1:8788 / ::1:8788 (Klarbefund, while waiting)
  Mac   → phone   {"token": "…"}                          the pairing token, first
  phone → Mac     {"type": "record", "report": "…", "bundle": {…}}   one per report
  phone → Mac     {"type": "wearables", "bundle": {…}}    if the person sends them
  phone → Mac     {"type": "end"}
  Mac   → phone   {"stored": n, "reports": n, "weekly": n, "skipped": n}
```

Chaque trame est une longueur de 4 octets en big-endian suivie d’un objet JSON. Le téléphone n’écoute
qu’après **Envoyer par câble USB**, uniquement sur ses adresses de bouclage (qu’aucun
réseau ne peut atteindre ; [usbmuxd](https://github.com/libimobiledevice/usbmuxd)
y fait passer le câble), compare le jeton en temps constant avant d’envoyer
quoi que ce soit, sert un seul Mac et ferme le port. Il commence à écouter
avant de rassembler une année de données Apple Santé, et il détient une tâche en arrière-plan,
si bien que changer d’application n’interrompt pas le transfert.

### Essayer, pas à pas

Dans le simulateur, avec des données fictives et un graphe provisoire :

1. Dans relate-hackathon-team : `swift test` (la bibliothèque) et `swift test --package-path swift/mac` (le récepteur).
2. Démarrez un récepteur sur un stockage provisoire, jamais sur le coffre (ajoutez `--port 8799` quand le vrai est en cours d’exécution) :
   ```bash
   swift run --package-path swift/mac health-graph receive --db /tmp/dev-graph/health.rl --config /tmp/dev-graph/identity \
     --name Demo-Mac --host 127.0.0.1 --print-link
   ```
3. Lancez l’application dans le simulateur avec `-MBDevData` et collez le
   lien affiché dans **Exporter vers mon Mac (Relate)**. Un lancement de démonstration garde
   son appairage sous sa propre clé du trousseau, il ne peut donc jamais envoyer vers un véritable appairage.
4. Envoyez par Wi-Fi avec **Tout envoyer maintenant**, puis vérifiez le graphe provisoire :
   ```bash
   swift run --package-path swift/mac health-graph query --db /tmp/dev-graph/health.rl reports
   ```
5. Pour le chemin USB dans le simulateur (son bouclage est celui du Mac) : touchez
   **Envoyer par câble USB**, puis
   `swift run --package-path swift/mac health-graph usb --simulator --config /tmp/dev-graph/identity --db /tmp/dev-graph/health.rl`.

Sur un vrai iPhone par le câble, sans les valeurs d’une personne ni le moindre toucher : un build
Debug lancé avec `-MBUSBSelfTest` écoute avec un jeton de test fixe et n’envoie
que la trame de fin.

```bash
xcrun devicectl device process launch --device <udid> --console red.mabu.meinbefund -- -MBUSBSelfTest
swift run --package-path swift/mac health-graph usb --db /tmp/dev-graph/health.rl \
  --test-token usb-self-test-token-0000000000000000
```

### Mettre à jour la bibliothèque

Le paquet `HealthGraph` se trouve dans le propre dépôt de l’application ([`project.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/project.yml)
le désigne par son chemin), si bien qu’un build contient toujours la bibliothèque de son propre commit.
Le binaire Relate est un zip de 311 Mo que SwiftPM télécharge une fois dans son cache ;
la CI le récupère à l’étape « Resolve Swift packages », avant que CodeQL ne trace le build.

### Captures de ces écrans

`graph`, `relate`, `relatePaired`, `relateUSB` et `relateUSBDone` sont des écrans
`-MBShot`. Ceux qui sont appairés utilisent un Mac fictif appelé Demo-Mac à une adresse
[TEST-NET](https://www.rfc-editor.org/rfc/rfc5737), en mémoire uniquement :
avec lui, rien n’est envoyé, rien n’est vérifié, rien n’écoute.

## Langues

L’anglais est la base, l’allemand la traduction, selon la langue du téléphone.
[`Scripts/check-localization.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/check-localization.sh) échoue lorsqu’une chaîne visible par l’utilisateur n’a pas
d’allemand ou lorsqu’une phrase allemande a été laissée dans la base anglaise ; il utilise
[`xcodebuild -exportLocalizations`](https://developer.apple.com/documentation/xcode/localization), le même extracteur que celui de l’éditeur de Xcode, de sorte
qu’il voit les littéraux `Text` de SwiftUI et les valeurs `INFOPLIST_KEY_*` qu’aucun grep sur
les sources ne trouverait. La demande d’autorisation de l’appareil photo a un jour été livrée en allemand à
tous les téléphones en anglais, et c’est pourquoi le script existe.

## Analyse statique et CI

```bash
Scripts/codeql-swift.sh                        # CodeQL on the app and Shared, about 15 minutes
```

Dans le dépôt de l’application, [`ios.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/ios.yml) exécute les tests unitaires, la parité des
analytes, un build pour le simulateur et la vérification des langues à chaque modification.
[CodeQL](https://docs.github.com/en/code-security/codeql-cli) a besoin d’un vrai build pour voir Swift ; il s’exécute donc chaque semaine, à la main
et sur une pull request seulement quand le workflow, le script ou `project.yml` change
([`codeql-swift.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/codeql-swift.yml)), sur un runner macOS. Il se termine avec 1 pour tout
résultat qui ne figure pas, avec sa raison, dans [`Scripts/codeql-accepted.txt`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/codeql-accepted.txt).

La posture de sécurité de l’application, son modèle de menaces et ce qu’un test indépendant
apporterait figurent dans le [modèle de menaces](../security/threat-model-klarbefund.md),
le [rapport de test de sécurité](../security/security-test-report-2026-10-15.md)
et l’[auto-évaluation](self-assessment.md).

## Deux règles non négociables

1. **Aucune donnée de santé dans [`apps/ios/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios), jamais.** Pas de comptes rendus de laboratoire, pas de numérisations, pas
   d’archives HealthKit exportées, pas de captures d’écran contenant des valeurs réelles, pas
   même temporairement, pas même ignorées par git. Les fixtures de test sont synthétiques, comme
   l’est déjà [`services/epa-ingest/__tests__/fixtures/`](../../services/epa-ingest/__tests__/fixtures/). Les outils refusent un
   chemin situé à l’intérieur du dépôt pour la même raison.
2. **Aucune organisation réelle dans le contenu de démonstration.** [`CLAUDE.md`](../../CLAUDE.md) l’interdit en dehors
   de l’indicateur `NEXT_PUBLIC_DEMO_TK`. L’étude pour laquelle cette application est conçue est réelle ;
   le centre de démonstration, le laboratoire et le cabinet du jeu de données de développement sont
   fictifs.

## Où se trouvent les décisions

| ADR                                                                                                  | Décide                                                                           |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [ADR-033](../ADRs/ADR-033-lab-report-extraction-pipeline.md)                                         | Le pipeline d’extraction et son ordre                                            |
| [ADR-038](../ADRs/ADR-038-scan-retained-diagnostics-export.md)                                       | Diagnostics conservés avec la numérisation, exportés sur demande                 |
| [ADR-039](../ADRs/ADR-039-published-reference-ranges.md)                                             | Uniquement des plages publiées citables, à côté de celles du laboratoire         |
| [ADR-049](../ADRs/ADR-049-klarbefund-connects-by-device-grant.md)                                    | La connexion par octroi d’appareil OAuth et code QR                              |
| [ADR-050](../ADRs/ADR-050-klarbefund-beta-by-public-testflight-link.md)                              | La bêta par lien TestFlight public                                               |
| [ADR-054](../ADRs/ADR-054-klarbefund-creates-a-sandbox-account-with-app-attest.md)                   | La création d’un compte, conditionnée par App Attest                             |
| [ADR-057](../ADRs/ADR-057-klarbefund-sends-weekly-device-means.md)                                   | L’envoi des moyennes hebdomadaires des appareils, derrière un interrupteur dédié |
| [ADR-059](../ADRs/ADR-059-the-record-holds-reports-vaccinations-and-the-medication-plan.md)          | Ce que contient le dossier                                                       |
| [ADR-060](../ADRs/ADR-060-the-app-locks-with-face-id-and-answers-pinning-and-jailbreak-detection.md) | Le verrouillage de l’application ; épinglage et détection du jailbreak écartés   |
