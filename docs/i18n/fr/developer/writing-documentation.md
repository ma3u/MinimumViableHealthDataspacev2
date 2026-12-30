---
source: docs/developer/writing-documentation.md
sourceHash: a523a42bf6d94908efd52b50bc47c48788704ef7bcbe97667a75a52b9f34fe3a
language: fr
summary: "Comment écrire une page de documentation : Markdown publié ou page React, diagrammes, captures d’écran, faits générés et traductions."
---

# Rédiger la documentation

La documentation fait partie du dépôt, et le hub la publie à partir de celui-ci. Chaque page sous `/docs` reçoit à droite un index de ses titres (un volet dépliable en haut sur un téléphone), et chaque diagramme ou capture d’écran s’ouvre en plein écran avec zoom au clic.

Choisissez le type de page selon son lecteur. Un rapport, un guide ou un runbook lu du début à la fin est du Markdown sous `docs/`, que le hub publie ; une page qui montre des faits à jour, des diagrammes et des liens vers le hub est une page React écrite à la main. Les deux reçoivent des titres numérotés et l’index à droite sans autre travail.

## Documents publiés

1. Écrivez le Markdown sous `docs/` en liant les autres fichiers par chemin relatif.
2. Ajoutez-le à [DOCS dans scripts/gen-docs-content.py](../../scripts/gen-docs-content.py) avec une section, un slug et un résumé d’une ligne. Les sections sont celles du menu de la documentation : [Règlement EEDS](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/ehds), [Exploitation](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/operations), [Sécurité et protection des données](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/security), [Klarbefund](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/klarbefund) et [Guide du développeur](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/developer).
3. Lancez `python3 scripts/gen-docs-content.py` et indexez [`ui/src/content/published-docs.json`](../../ui/src/content/published-docs.json) ; pre-commit exécute [son --check](../../.pre-commit-config.yaml), si bien que la copie ne s’écarte jamais de la source.

Exemple : [`docs/developer/api-integration-tests.md`](api-integration-tests.md) est la page [`/docs/developer/api-integration-tests`](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/developer/api-integration-tests). Un lien vers un autre document publié devient sa route, tout autre lien relatif un lien GitHub ; les images intégrées sont copiées, et un bloc `mermaid` est dessiné, comme dans [le cycle de vie du SDLC](../SDLC.md#2-le-cycle-de-vie-en-un-coup-dœil).

## Pages écrites à la main

Une page sous `ui/src/app/docs/` est un composant React, comme le guide du développeur, [`developer/page.tsx`](../../ui/src/app/docs/developer/page.tsx). Ses textes passent par [`useT()`](../../ui/src/lib/i18n/translate.tsx) et les dictionnaires de [`ui/src/messages/`](../../ui/src/messages), un par langue ; [`i18n-messages.test.ts`](../../ui/__tests__/unit/lib/i18n-messages.test.ts) échoue sur un texte sans entrée.

[`DocsToc`](../../ui/src/components/docs/DocsToc.tsx) numérote chaque h2 et h3 et la reprend dans l’index à droite ; un titre dans un bloc `nav` ou `data-toc-skip` reste en dehors, et un titre qui montre son propre numéro le garde.

## Diagrammes ArchiMate et UML

1. Écrivez la source PlantUML dans `docs/<area>/diagrams/` avec la [bibliothèque ArchiMate](https://github.com/plantuml-stdlib/Archimate-PlantUML) ([ArchiMate 3.2](https://pubs.opengroup.org/architecture/archimate32-doc/)) pour la structure, ou en [diagramme de séquence](https://plantuml.com/sequence-diagram) quand l’ordre des messages compte. Exemple : [`cicd-pipeline.puml`](../architecture/diagrams/cicd-pipeline.puml).
2. Rendez-le avec [`scripts/render-plantuml.sh`](../../scripts/render-plantuml.sh) (nécessite `brew install plantuml`) vers [`img/cicd-pipeline.svg`](../architecture/img/cicd-pipeline.svg) ; traduisez ses libellés dans [`cicd-pipeline.labels.json`](../architecture/diagrams/cicd-pipeline.labels.json) et lancez `python3` [`scripts/render-plantuml-i18n.py`](../../scripts/render-plantuml-i18n.py) pour les variantes allemande, française, néerlandaise et espagnole.
3. Intégrez-le avec [`DocFigure`](../../ui/src/components/docs/DocFigure.tsx) dans un [`DocFigureViewer`](../../ui/src/components/docs/DocFigureViewer.tsx), comme le fait [la page d’architecture](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/architecture) ; un clic l’ouvre en plein écran avec zoom.

Deux choses que la bibliothèque ArchiMate refuse : un suffixe de couleur `;line:` sur une bande, et des relations qui pointent vers le bas d’une couche à l’autre, ce qui inverse l’ordre des bandes. Utilisez les variantes `_Up`, `_Right` et `_Left` de chaque relation.

## Captures d’écran

Les aperçus du guide utilisateur sont pris sur la démo publique par [`capture-guide-screenshots.spec.ts`](../../ui/__tests__/e2e/capture-guide-screenshots.spec.ts) (`CAPTURE_GUIDE=1`, un WebP par page, `SCREENSHOT_LANG=de` pour une langue) et affichés via [`LocalizedImage`](../../ui/src/components/docs/LocalizedImage.tsx) ; [`gen-localized-images.py`](../../scripts/gen-localized-images.py) liste les variantes traduites.

Celles de Klarbefund viennent d’un simulateur via [`apps/ios/Scripts/capture-screenshots.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/capture-screenshots.sh) avec le jeu de données de développement fictif (`-MBDevData -MBShot <screen>`), à demi-résolution sous [`docs/klarbefund/img/`](../klarbefund/img), comme dans [les guides de Klarbefund](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/klarbefund). Aucun vrai compte rendu, aucune vraie valeur ni organisation ne doit jamais y apparaître.

## Faits et dates

Les chiffres des pages écrites à la main (routes, services, hooks, versions) proviennent de [`ui/src/app/docs/docs-facts.json`](../../ui/src/app/docs/docs-facts.json), écrit par [`scripts/gen-docs-facts.py`](../../scripts/gen-docs-facts.py) à partir du dépôt ; le même script tient la date de dernière mise à jour de chaque page, et son contrôle fait échouer un commit dont la page a changé sans elle. Exécutez `python3 scripts/gen-docs-facts.py` après avoir modifié une page de documentation.

## Page d’accueil, dates et sommaire

[`scripts/gen-docs-index.py`](../../scripts/gen-docs-index.py) tient la [page d’accueil de `docs/`](../README.md) et inscrit dans chaque document la date de la dernière modification de son texte, le document précédent et le suivant, et son sommaire. Donnez à un nouveau document sa place et une ligne dans `SECTIONS` ; sans cela, le commit échoue. Ne modifiez pas les lignes entre les deux commentaires `docs-index`. Les décisions acceptées et les textes tels qu’ils ont été soumis ne reçoivent pas ces lignes.

## Traductions

Chaque page suit le sélecteur de langue ([ADR-071](../ADRs/ADR-071-the-documentation-follows-the-language-picker.md)). La traduction d’un document publié est `docs/i18n/<lang>/<path>`, estampillée avec l’empreinte du fichier anglais par [`gen-docs-content.py --stamp`](../../scripts/gen-docs-content.py), par exemple [la numérotation des articles en allemand](../i18n/de/ehds-article-numbering.md) ; `--report-i18n` liste ce qui manque ou est périmé. Les textes d’une page sont dans les dictionnaires, ceux d’un diagramme dans son `.labels.json`, la variante d’une capture d’écran dans un dossier `<lang>/` à côté.
