---
source: docs/developer/writing-documentation.md
sourceHash: a523a42bf6d94908efd52b50bc47c48788704ef7bcbe97667a75a52b9f34fe3a
language: de
summary: "Wie Sie eine Dokumentationsseite schreiben: veröffentlichtes Markdown oder React-Seite, Diagramme, Screenshots, erzeugte Fakten und Übersetzungen."
---

# Die Dokumentation schreiben

Die Dokumentation ist Teil des Repositorys, und der Hub veröffentlicht sie von dort. Jede Seite unter `/docs` erhält rechts ein Verzeichnis ihrer Überschriften (auf dem Telefon ausklappbar oben), und jedes Diagramm und jeder Screenshot öffnet sich per Klick im Vollbild mit Zoom.

Wählen Sie die Art der Seite nach ihren Lesern. Ein Bericht, ein Leitfaden oder ein Runbook, das von Anfang bis Ende gelesen wird, ist Markdown unter `docs/`, das der Hub veröffentlicht; eine Seite mit aktuellen Fakten, Diagrammen und Links in den Hub ist eine handgeschriebene React-Seite. Beide erhalten nummerierte Überschriften und das Verzeichnis rechts ohne weiteren Aufwand.

## Veröffentlichte Dokumente

1. Schreiben Sie das Markdown unter `docs/` und verlinken Sie andere Dateien über relative Pfade.
2. Tragen Sie es in [DOCS in scripts/gen-docs-content.py](../../scripts/gen-docs-content.py) ein, mit einem Bereich, einem Slug und einer einzeiligen Zusammenfassung. Die Bereiche sind die des Dokumentationsmenüs: [EHDS-Verordnung](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/ehds), [Betrieb](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/operations), [Sicherheit und Datenschutz](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/security), [Klarbefund](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/klarbefund) und [Entwicklerhandbuch](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/developer).
3. Führen Sie `python3 scripts/gen-docs-content.py` aus und stagen Sie [`ui/src/content/published-docs.json`](../../ui/src/content/published-docs.json); pre-commit führt [sein --check](../../.pre-commit-config.yaml) aus, sodass die Kopie nie von der Quelle abweicht.

Beispiel: [`docs/developer/api-integration-tests.md`](api-integration-tests.md) ist die Seite [`/docs/developer/api-integration-tests`](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/developer/api-integration-tests). Ein Link auf ein anderes veröffentlichtes Dokument wird zu dessen Route, jeder andere relative Link zu einem GitHub-Link; eingebettete Bilder werden kopiert, und ein `mermaid`-Block wird gezeichnet, wie im [Lebenszyklus des SDLC](../SDLC.md#2-der-lebenszyklus-im-überblick).

## Handgeschriebene Seiten

Eine Seite unter `ui/src/app/docs/` ist eine React-Komponente, wie das Entwicklerhandbuch, [`developer/page.tsx`](../../ui/src/app/docs/developer/page.tsx). Ihre Texte laufen über [`useT()`](../../ui/src/lib/i18n/translate.tsx) und die Wörterbücher in [`ui/src/messages/`](../../ui/src/messages), eines je Sprache; [`i18n-messages.test.ts`](../../ui/__tests__/unit/lib/i18n-messages.test.ts) schlägt bei einem Text ohne Eintrag fehl.

[`DocsToc`](../../ui/src/components/docs/DocsToc.tsx) nummeriert jede h2 und h3 und führt sie im Verzeichnis rechts auf; eine Überschrift in einem `nav`- oder `data-toc-skip`-Block bleibt draußen, und eine, die ihre eigene Nummer zeigt, behält sie.

## Diagramme in ArchiMate und UML

1. Schreiben Sie die PlantUML-Quelle in `docs/<area>/diagrams/` mit der [ArchiMate-Bibliothek](https://github.com/plantuml-stdlib/Archimate-PlantUML) ([ArchiMate 3.2](https://pubs.opengroup.org/architecture/archimate32-doc/)) für die Struktur, oder als [Sequenzdiagramm](https://plantuml.com/sequence-diagram), wo die Reihenfolge der Nachrichten zählt. Beispiel: [`cicd-pipeline.puml`](../architecture/diagrams/cicd-pipeline.puml).
2. Rendern Sie es mit [`scripts/render-plantuml.sh`](../../scripts/render-plantuml.sh) (braucht `brew install plantuml`) nach [`img/cicd-pipeline.svg`](../architecture/img/cicd-pipeline.svg); übersetzen Sie die Beschriftungen in [`cicd-pipeline.labels.json`](../architecture/diagrams/cicd-pipeline.labels.json) und führen Sie `python3` [`scripts/render-plantuml-i18n.py`](../../scripts/render-plantuml-i18n.py) für die deutsche, französische, niederländische und spanische Variante aus.
3. Binden Sie es mit [`DocFigure`](../../ui/src/components/docs/DocFigure.tsx) in einem [`DocFigureViewer`](../../ui/src/components/docs/DocFigureViewer.tsx) ein, wie es [die Architekturseite](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/architecture) tut; ein Klick öffnet es im Vollbild mit Zoom.

Zwei Dinge lehnt die ArchiMate-Bibliothek ab: ein Farbsuffix `;line:` an einem Band und Beziehungen, die über Schichten hinweg nach unten zeigen, was die Reihenfolge der Bänder umkehrt. Verwenden Sie die Varianten `_Up`, `_Right` und `_Left` jeder Beziehung.

## Screenshots

Die Vorschauen des Benutzerhandbuchs werden von der öffentlichen Demo aufgenommen durch [`capture-guide-screenshots.spec.ts`](../../ui/__tests__/e2e/capture-guide-screenshots.spec.ts) (`CAPTURE_GUIDE=1`, ein WebP je Seite, `SCREENSHOT_LANG=de` für eine Sprache) und über [`LocalizedImage`](../../ui/src/components/docs/LocalizedImage.tsx) gezeigt; [`gen-localized-images.py`](../../scripts/gen-localized-images.py) listet die übersetzten Varianten.

Die von Klarbefund kommen aus einem Simulator über [`apps/ios/Scripts/capture-screenshots.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/capture-screenshots.sh) mit dem fiktiven Entwicklungsdatensatz (`-MBDevData -MBShot <screen>`), in halber Auflösung unter [`docs/klarbefund/img/`](../klarbefund/img), wie in [den Klarbefund-Leitfäden](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/klarbefund). Kein echter Befund, Wert oder keine echte Organisation darf je darin erscheinen.

## Fakten und Daten

Zahlen auf den handgeschriebenen Seiten (Routen, Services, Hooks, Versionen) stammen aus [`ui/src/app/docs/docs-facts.json`](../../ui/src/app/docs/docs-facts.json), das [`scripts/gen-docs-facts.py`](../../scripts/gen-docs-facts.py) aus dem Repository schreibt; dasselbe Skript führt das Datum der letzten Aktualisierung jeder Seite, und seine Prüfung lässt einen Commit scheitern, dessen Seite sich ohne dieses Datum geändert hat. Führen Sie `python3 scripts/gen-docs-facts.py` nach dem Bearbeiten einer Dokumentationsseite aus.

## Startseite, Datum und Inhalt

[`scripts/gen-docs-index.py`](../../scripts/gen-docs-index.py) führt die [Startseite von `docs/`](../README.md) und schreibt in jedes Dokument, wann sich sein Text zuletzt geändert hat, das vorherige und das nächste Dokument und den Inhalt. Geben Sie einem neuen Dokument seinen Platz und eine Zeile in `SECTIONS`; ohne sie scheitert der Commit. Bearbeiten Sie die Zeilen zwischen den beiden `docs-index`-Kommentaren nicht. Angenommene Entscheidungen und eingereichte Texte erhalten solche Zeilen nicht.

## Übersetzungen

Jede Seite folgt der Sprachauswahl ([ADR-071](../ADRs/ADR-071-the-documentation-follows-the-language-picker.md)). Die Übersetzung eines veröffentlichten Dokuments ist `docs/i18n/<lang>/<path>`, mit dem Hash der englischen Datei gestempelt durch [`gen-docs-content.py --stamp`](../../scripts/gen-docs-content.py), zum Beispiel [die deutsche Artikelnummerierung](../i18n/de/ehds-article-numbering.md); `--report-i18n` listet, was fehlt oder veraltet ist. Die Texte einer Seite stehen in den Wörterbüchern, die eines Diagramms in seiner `.labels.json`, die Variante eines Screenshots in einem Ordner `<lang>/` daneben.
