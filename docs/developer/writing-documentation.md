# Writing the Documentation

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-29 · [All documents](../README.md) · Previous: [Development with Claude Code](../AGENTIC-DEVELOPMENT-WITH-CLAUDE-CODE.md) · Next: [API and integration tests](api-integration-tests.md)

<details open>
<summary>Contents</summary>

- [Published documents](#published-documents)
- [Hand-written pages](#hand-written-pages)
- [Diagrams in ArchiMate and UML](#diagrams-in-archimate-and-uml)
- [Screenshots](#screenshots)
- [Facts and dates](#facts-and-dates)
- [Start page, dates and contents](#start-page-dates-and-contents)
- [Translations](#translations)

</details>

<!-- docs-index:end -->

The documentation is part of the repository and the hub publishes it from there. Every page under `/docs` gets an index of its headings at the right (a disclosure at the top on a phone), and every diagram or screenshot opens full screen with zoom on click.

Choose the kind of page by its reader. A report, guide or runbook read from start to end is Markdown under `docs/`, which the hub publishes; a page that shows live facts, diagrams and links into the hub is a hand-written React page. Both get numbered headings and the index at the right without further work.

## Published documents

1. Write the Markdown under `docs/`, linking other files by relative path.
2. Add it to [DOCS in scripts/gen-docs-content.py](../../scripts/gen-docs-content.py) with a section, a slug and a one-line summary. The sections are those of the docs menu: [EHDS Regulation](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/ehds), [Operations](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/operations), [Security and Data Protection](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/security), [Klarbefund](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/klarbefund) and [Developer Guide](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/developer).
3. Run `python3 scripts/gen-docs-content.py` and stage [`ui/src/content/published-docs.json`](../../ui/src/content/published-docs.json); pre-commit runs [its --check](../../.pre-commit-config.yaml), so the copy never drifts from the source.

Example: [`docs/developer/api-integration-tests.md`](api-integration-tests.md) is the page [`/docs/developer/api-integration-tests`](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/developer/api-integration-tests). A link to another published document becomes its route, any other relative link a GitHub link; embedded images are copied, and a `mermaid` block is drawn, as in [the SDLC's lifecycle](../SDLC.md#2-the-lifecycle-at-a-glance).

## Hand-written pages

A page under `ui/src/app/docs/` is a React component, like the developer guide, [`developer/page.tsx`](../../ui/src/app/docs/developer/page.tsx). Its texts go through [`useT()`](../../ui/src/lib/i18n/translate.tsx) and the dictionaries in [`ui/src/messages/`](../../ui/src/messages), one per language; [`i18n-messages.test.ts`](../../ui/__tests__/unit/lib/i18n-messages.test.ts) fails on a text without an entry.

[`DocsToc`](../../ui/src/components/docs/DocsToc.tsx) numbers every h2 and h3 and lists it in the index at the right; a heading inside a `nav` or a `data-toc-skip` block stays out, and one that shows its own number keeps it.

## Diagrams in ArchiMate and UML

1. Write the PlantUML source in `docs/<area>/diagrams/` with the [ArchiMate library](https://github.com/plantuml-stdlib/Archimate-PlantUML) ([ArchiMate 3.2](https://pubs.opengroup.org/architecture/archimate32-doc/)) for structure, or as a [sequence diagram](https://plantuml.com/sequence-diagram) where the order of messages matters. Example: [`cicd-pipeline.puml`](../architecture/diagrams/cicd-pipeline.puml).
2. Render it with [`scripts/render-plantuml.sh`](../../scripts/render-plantuml.sh) (needs `brew install plantuml`) to [`img/cicd-pipeline.svg`](../architecture/img/cicd-pipeline.svg); translate its labels in [`cicd-pipeline.labels.json`](../architecture/diagrams/cicd-pipeline.labels.json) and run `python3` [`scripts/render-plantuml-i18n.py`](../../scripts/render-plantuml-i18n.py) for the German, French, Dutch and Spanish variants.
3. Embed it with [`DocFigure`](../../ui/src/components/docs/DocFigure.tsx) inside a [`DocFigureViewer`](../../ui/src/components/docs/DocFigureViewer.tsx), as [the architecture page](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/architecture) does; a click opens it full screen with zoom.

Two things the ArchiMate library rejects: a `;line:` colour suffix on a band, and relations that point downward across layers, which flips the band order. Use the `_Up`, `_Right` and `_Left` variants of each relation.

## Screenshots

The user guide's previews are taken from the public demo by [`capture-guide-screenshots.spec.ts`](../../ui/__tests__/e2e/capture-guide-screenshots.spec.ts) (`CAPTURE_GUIDE=1`, one WebP per page, `SCREENSHOT_LANG=de` for a language) and shown through [`LocalizedImage`](../../ui/src/components/docs/LocalizedImage.tsx); [`gen-localized-images.py`](../../scripts/gen-localized-images.py) lists the translated variants.

Klarbefund's come from a simulator through [`apps/ios/Scripts/capture-screenshots.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/capture-screenshots.sh) with the fictional dev dataset (`-MBDevData -MBShot <screen>`), at half resolution under [`docs/klarbefund/img/`](../klarbefund/img), as in [the Klarbefund guides](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/klarbefund). No real report, value or organisation may ever appear in one.

## Facts and dates

Numbers on the hand-written pages (routes, services, hooks, versions) come from [`ui/src/app/docs/docs-facts.json`](../../ui/src/app/docs/docs-facts.json), written by [`scripts/gen-docs-facts.py`](../../scripts/gen-docs-facts.py) from the repository; the same script keeps each page's last-updated date, and its check fails a commit whose page changed without it. Run `python3 scripts/gen-docs-facts.py` after editing a docs page.

## Start page, dates and contents

[`scripts/gen-docs-index.py`](../../scripts/gen-docs-index.py) keeps the [start page of `docs/`](../README.md) and writes into each document when its text last changed, the previous and next document, and its contents. Give a new document its place and one line in `SECTIONS`; without it the commit fails. Do not edit the lines between the two `docs-index` comments. Accepted decisions and texts as they were submitted get no such lines.

## Translations

Every page follows the language picker ([ADR-071](../ADRs/ADR-071-the-documentation-follows-the-language-picker.md)). A published document's translation is `docs/i18n/<lang>/<path>`, stamped with the English file's hash by [`gen-docs-content.py --stamp`](../../scripts/gen-docs-content.py), for example [the German article numbering](../i18n/de/ehds-article-numbering.md); `--report-i18n` lists what is missing or stale. A page's texts live in the dictionaries, a diagram's in its `.labels.json`, a screenshot's variant in a `<lang>/` folder next to it.
