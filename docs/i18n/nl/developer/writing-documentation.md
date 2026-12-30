---
source: docs/developer/writing-documentation.md
sourceHash: a523a42bf6d94908efd52b50bc47c48788704ef7bcbe97667a75a52b9f34fe3a
language: nl
summary: "Hoe u een documentatiepagina schrijft: gepubliceerde Markdown of een React-pagina, diagrammen, schermafbeeldingen, gegenereerde feiten en vertalingen."
---

# De documentatie schrijven

De documentatie maakt deel uit van de repository en de hub publiceert haar van daaruit. Elke pagina onder `/docs` krijgt rechts een index van haar koppen (op een telefoon uitklapbaar bovenaan), en elk diagram of elke screenshot opent met een klik schermvullend met zoom.

Kies het soort pagina naar de lezer. Een rapport, handleiding of runbook dat van begin tot eind wordt gelezen, is Markdown onder `docs/`, dat de hub publiceert; een pagina met actuele feiten, diagrammen en links naar de hub is een met de hand geschreven React-pagina. Beide krijgen genummerde koppen en de index rechts zonder verder werk.

## Gepubliceerde documenten

1. Schrijf de Markdown onder `docs/` en link naar andere bestanden met een relatief pad.
2. Voeg het toe aan [DOCS in scripts/gen-docs-content.py](../../scripts/gen-docs-content.py) met een sectie, een slug en een samenvatting van één regel. De secties zijn die van het documentatiemenu: [EHDS-verordening](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/ehds), [Bedrijfsvoering](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/operations), [Beveiliging en gegevensbescherming](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/security), [Klarbefund](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/klarbefund) en [Handleiding voor ontwikkelaars](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/developer).
3. Voer `python3 scripts/gen-docs-content.py` uit en stage [`ui/src/content/published-docs.json`](../../ui/src/content/published-docs.json); pre-commit voert [de --check](../../.pre-commit-config.yaml) uit, zodat de kopie nooit afwijkt van de bron.

Voorbeeld: [`docs/developer/api-integration-tests.md`](api-integration-tests.md) is de pagina [`/docs/developer/api-integration-tests`](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/developer/api-integration-tests). Een link naar een ander gepubliceerd document wordt de route ervan, elke andere relatieve link een GitHub-link; ingesloten afbeeldingen worden gekopieerd, en een `mermaid`-blok wordt getekend, zoals in [de levenscyclus van de SDLC](../SDLC.md#2-de-levenscyclus-in-één-oogopslag).

## Met de hand geschreven pagina’s

Een pagina onder `ui/src/app/docs/` is een React-component, zoals de handleiding voor ontwikkelaars, [`developer/page.tsx`](../../ui/src/app/docs/developer/page.tsx). De teksten gaan via [`useT()`](../../ui/src/lib/i18n/translate.tsx) en de woordenboeken in [`ui/src/messages/`](../../ui/src/messages), één per taal; [`i18n-messages.test.ts`](../../ui/__tests__/unit/lib/i18n-messages.test.ts) faalt op een tekst zonder vermelding.

[`DocsToc`](../../ui/src/components/docs/DocsToc.tsx) nummert elke h2 en h3 en zet ze in de index rechts; een kop in een `nav`- of `data-toc-skip`-blok blijft erbuiten, en een kop die zijn eigen nummer toont, houdt dat.

## Diagrammen in ArchiMate en UML

1. Schrijf de PlantUML-bron in `docs/<area>/diagrams/` met de [ArchiMate-bibliotheek](https://github.com/plantuml-stdlib/Archimate-PlantUML) ([ArchiMate 3.2](https://pubs.opengroup.org/architecture/archimate32-doc/)) voor de structuur, of als [sequentiediagram](https://plantuml.com/sequence-diagram) waar de volgorde van berichten telt. Voorbeeld: [`cicd-pipeline.puml`](../architecture/diagrams/cicd-pipeline.puml).
2. Render het met [`scripts/render-plantuml.sh`](../../scripts/render-plantuml.sh) (vereist `brew install plantuml`) naar [`img/cicd-pipeline.svg`](../architecture/img/cicd-pipeline.svg); vertaal de labels in [`cicd-pipeline.labels.json`](../architecture/diagrams/cicd-pipeline.labels.json) en voer `python3` [`scripts/render-plantuml-i18n.py`](../../scripts/render-plantuml-i18n.py) uit voor de Duitse, Franse, Nederlandse en Spaanse variant.
3. Sluit het in met [`DocFigure`](../../ui/src/components/docs/DocFigure.tsx) binnen een [`DocFigureViewer`](../../ui/src/components/docs/DocFigureViewer.tsx), zoals [de architectuurpagina](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/architecture) doet; een klik opent het schermvullend met zoom.

Twee dingen die de ArchiMate-bibliotheek weigert: een kleursuffix `;line:` op een band, en relaties die over lagen heen naar beneden wijzen, wat de volgorde van de banden omdraait. Gebruik de varianten `_Up`, `_Right` en `_Left` van elke relatie.

## Screenshots

De voorbeelden in de gebruikershandleiding worden van de openbare demo gemaakt door [`capture-guide-screenshots.spec.ts`](../../ui/__tests__/e2e/capture-guide-screenshots.spec.ts) (`CAPTURE_GUIDE=1`, één WebP per pagina, `SCREENSHOT_LANG=de` voor een taal) en getoond via [`LocalizedImage`](../../ui/src/components/docs/LocalizedImage.tsx); [`gen-localized-images.py`](../../scripts/gen-localized-images.py) toont de vertaalde varianten.

Die van Klarbefund komen uit een simulator via [`apps/ios/Scripts/capture-screenshots.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/capture-screenshots.sh) met de fictieve ontwikkeldataset (`-MBDevData -MBShot <screen>`), op halve resolutie onder [`docs/klarbefund/img/`](../klarbefund/img), zoals in [de handleidingen van Klarbefund](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/klarbefund). Er mag nooit een echt verslag, een echte waarde of een echte organisatie in staan.

## Feiten en datums

Getallen op de met de hand geschreven pagina’s (routes, services, hooks, versies) komen uit [`ui/src/app/docs/docs-facts.json`](../../ui/src/app/docs/docs-facts.json), dat [`scripts/gen-docs-facts.py`](../../scripts/gen-docs-facts.py) uit de repository schrijft; hetzelfde script houdt de datum van de laatste wijziging van elke pagina bij, en de controle ervan laat een commit falen waarvan de pagina zonder die datum is gewijzigd. Voer `python3 scripts/gen-docs-facts.py` uit na het bewerken van een documentatiepagina.

## Startpagina, datums en inhoud

[`scripts/gen-docs-index.py`](../../scripts/gen-docs-index.py) houdt de [startpagina van `docs/`](../README.md) bij en schrijft in elk document wanneer de tekst voor het laatst is gewijzigd, het vorige en het volgende document en de inhoud. Geef een nieuw document zijn plaats en één regel in `SECTIONS`; zonder die regel faalt de commit. Bewerk de regels tussen de twee `docs-index`-opmerkingen niet. Aanvaarde besluiten en ingediende teksten krijgen deze regels niet.

## Vertalingen

Elke pagina volgt de taalkeuze ([ADR-071](../ADRs/ADR-071-the-documentation-follows-the-language-picker.md)). De vertaling van een gepubliceerd document is `docs/i18n/<lang>/<path>`, gestempeld met de hash van het Engelse bestand door [`gen-docs-content.py --stamp`](../../scripts/gen-docs-content.py), bijvoorbeeld [de Duitse artikelnummering](../i18n/de/ehds-article-numbering.md); `--report-i18n` toont wat ontbreekt of verouderd is. De teksten van een pagina staan in de woordenboeken, die van een diagram in zijn `.labels.json`, de variant van een schermafbeelding in een map `<lang>/` ernaast.
