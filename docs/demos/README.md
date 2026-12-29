# Demo material

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-26 · [All documents](../README.md) · Previous: [Federation observability](../planning/future/phase-26g-deferred.md) · Next: [NeDRex, 19 January 2027](nedrex-repo4eu-2027-01-19.md)

<details open>
<summary>Contents</summary>

- [Decks](#decks)
- [Hands-on demo](#hands-on-demo)
- [Narrated web presentation](#narrated-web-presentation)
- [NODES AI 2027 talk](#nodes-ai-2027-talk)
- [Tractus-X Community Days talk](#tractus-x-community-days-talk)
- [Guides](#guides)
- [The argument behind the slides](#the-argument-behind-the-slides)
- [Before a demo](#before-a-demo)

</details>

<!-- docs-index:end -->

Everything for showing the demonstrator to a ministry or an access body. Four
decks, two guides, four generators, and one narrated web presentation.

## Decks

| File                                                             | Slides | When to use it                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------- | -----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`spain-ehds-5-slides.pptx`](spain-ehds-5-slides.pptx)           |  **5** | A short slot, or leaving something behind. **Secondary use**: the problem, what the Regulation puts in place, the demonstrated journey, the proposed operating model, the ask.                                                                                                                                                                                                                                                                                |
| [`spain-ehds-ministry-deck.pptx`](spain-ehds-ministry-deck.pptx) | **24** | The full story, primary and secondary use: personas, the federated architecture, integration, outcomes, roadmap, and five closing slides on who operates it.                                                                                                                                                                                                                                                                                                  |
| [`basque-ehds-15min.pptx`](basque-ehds-15min.pptx)               | **11** | 15 minutes for the Basque Government's Department of Health. Answers its eight questions in order: challenges, lessons, decision criteria, architecture, maturity, governance, costs, team. Simple English, timed speaker notes.                                                                                                                                                                                                                              |
| [`euskadi-ejie-2026.pptx`](euskadi-ejie-2026.pptx)               | **24** | Offline copy of the EJIE deck in English, revised 3 November 2026. Rendered from the web deck and editable: every line of text and every shape is its own object (through LibreOffice's PDF import), set in Arial, with the speaker notes. [`euskadi-ejie-2026.pdf`](euskadi-ejie-2026.pdf) is the same as a PDF; [`euskadi-ejie-2026-es.pptx`](euskadi-ejie-2026-es.pptx) and [`euskadi-ejie-2026-es.pdf`](euskadi-ejie-2026-es.pdf) are the Spanish copies. |

The five-slide deck is not a subset of the long one. It is a separate file built
by a generator, so the long deck is never edited to produce it and nothing gets
lost either way. It also has a narrower subject: **secondary use**, seventeen
regional datasets becoming one research resource. Primary use is the long deck's
ground.

Its illustrations are deliberately large. The header is compressed to about
1.4in so each image gets the remaining height, and the operating-model diagram
on slide 4 is the wide 2.3:1 rendering,
[`ehds-operating-model-wide.svg`](../diagrams/ehds-operating-model-wide.svg),
rather than the 1.3:1 original, which on a 16:9 slide can only be shown at half
width and is then unreadable from the back of a room. The 1.3:1 version stays
the right one for a document or an issue, where height is free.

| Generator                                                        | What it does                                                                                                                                                                                                                          |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`build-5-slide-deck.py`](build-5-slide-deck.py)                 | Builds the five-slide deck from scratch. Safe to re-run; it overwrites its own output.                                                                                                                                                |
| [`add-operating-model-slides.py`](add-operating-model-slides.py) | Inserted the five closing slides into the long deck. One-shot, and refuses to run twice.                                                                                                                                              |
| [`build-basque-deck.py`](build-basque-deck.py)                   | Builds the Basque deck from scratch. Takes the Basque Country photo from the long deck and the layer diagram from `../diagrams/ehds-layers-simple.png`.                                                                               |
| [`build-ejie-deck.py`](build-ejie-deck.py)                       | Builds the EJIE PowerPoint and PDF in English and Spanish from the web deck through [`export-ejie-deck.mjs`](export-ejie-deck.mjs) and LibreOffice (`soffice`), so the copies cannot drift from it and the PowerPoint stays editable. |

Both reproduce the long deck's house style, which was read back out of its
existing slides rather than invented: navy rule across the top, 30pt bold navy
title, 16pt grey standfirst, cream cards with a coloured header bar, and the
five accents `143D59` `2A9D8F` `E6A817` `C31E2E` `528B55`. The five-slide deck
also reuses the long deck's own title image, extracted at build time so there is
no second copy of it in the repository.

To preview either without opening PowerPoint:

```bash
soffice --headless --convert-to pdf --outdir /tmp docs/demos/spain-ehds-5-slides.pptx
```

## Hands-on demo

[The openEHR demo](../developer/openehr-demo.md): a hospital's openEHR records in
the hub, step by step with screenshots. It runs on a laptop, not on the live hub.

## Narrated web presentation

[`ui/public/presentations/euskadi-ejie-2026/`](../../ui/public/presentations/euskadi-ejie-2026/index.html),
served at
[ma3u.github.io/MinimumViableHealthDataspacev2/presentations/euskadi-ejie-2026/](https://ma3u.github.io/MinimumViableHealthDataspacev2/presentations/euskadi-ejie-2026/)
and [ehds.mabu.red/presentations/euskadi-ejie-2026/](https://ehds.mabu.red/presentations/euskadi-ejie-2026/).
The 25 slides of the EJIE deck in reveal.js, in English or Spanish: the deck follows the browser's language (Spanish for es, eu, ca and gl), and EN and ES switch it. The Spanish text is in `i18n/es.json`, keyed by each element's English HTML; [`check-ejie-i18n.mjs`](check-ejie-i18n.mjs) fails on a missing or stale entry. **Narration** (or the N key) plays the
narration in the deck's language in the presenter's cloned voice, reveals each
slide's builds as the sentence that names them is spoken, and moves on by
itself. In Spanish, C turns on Basque subtitles (off by default). Off, it is an
ordinary click-through deck.

ElevenLabs has no Basque voice, so Basque is the subtitle language. The text of
all three is in `narration-source.json`, one sentence per cue ("es", "en", "eu");
the Basque is a machine translation and needs a native proofread.
`scripts/narrate-euskadi-deck.py` builds the Spanish audio, and with `--lang en`
the English audio in `audio/en/`.
`python3 scripts/narrate-euskadi-deck.py [slide-id …]` regenerates the audio,
`subtitles/*.eu.vtt` and the cue times in `narration.json`.

## NODES AI 2027 talk

[`ui/public/presentations/nodes-ai-2027/`](../../ui/public/presentations/nodes-ai-2027/index.html),
served at
[ehds.mabu.red/presentations/nodes-ai-2027/](https://ehds.mabu.red/presentations/nodes-ai-2027/)
and on GitHub Pages under the same path. "When the graph says no": the five-layer
Neo4j graph, the query chain from Cypher templates to Text2Cypher, and the
guardrail on the generated Cypher, for the Neo4j community's NODES AI conference
(15 April 2027). Eleven slides, three of them interactive: a layer explorer, the
chain stepper and a guardrail playground that runs `revealsPatientIdentity()`
from `services/neo4j-proxy/src/nlq/engine.ts`, ported as it is, on whatever
Cypher you type. The cover runs the researcher's overview behind the title,
the HL7 deck's `scene.js` sized to this canvas; the close has the speaker's
photo and the EJIE deck's LinkedIn QR code.

**Narration** (N) plays English audio in the presenter's cloned voice with
captions (C) and reveals the builds as they are named. `narration-source.json`
also holds the pitch for the call for speakers, under a minute.
`python3 scripts/narrate-nodes-ai-deck.py [slide-id … | pitch]` regenerates the
audio and `narration.json`. The rendered videos are not in the repository.

## Tractus-X Community Days talk

"EDC 0.x to 1.0: what changes, and what to plan for", for the Eclipse Tractus-X
community, moved to the repository of the Tractus-X EDC 1.0 stack:
[ma3u.github.io/tractusx-edc10-stack](https://ma3u.github.io/tractusx-edc10-stack/),
source in [ma3u/tractusx-edc10-stack/presentation](https://github.com/ma3u/tractusx-edc10-stack/tree/main/presentation),
narrated with captions. The old address,
`ui/public/presentations/tractus-x-community-days/`, redirects there (slide
anchors included). The facts on the hub's migration are still the ones in
[discussion #1092](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/1092)
and #930.

## Guides

| File                                                                         | What it is                                                                                                               |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [`hdab-spain-secondary-use-journey.md`](hdab-spain-secondary-use-journey.md) | The journey step by step. One pasteable link per step, live and static, what to say at each, and the fallback table.     |
| [`hdab-spain-30min-guide.md`](hdab-spain-30min-guide.md)                     | The control-surface walkthrough: pre-flight checklist, seven timed sections, persona credentials, Q&A.                   |
| [`nedrex-repo4eu-2027-01-19.md`](nedrex-repo4eu-2027-01-19.md)               | 15 minutes for the NeDRex (REPO4EU) call: dataset, permit, query, and the rheumatoid arthritis cohort built from NeDRex. |

## The argument behind the slides

- [`../ehds-operating-company.md`](../ehds-operating-company.md): what an
  operating company for the EHDS would be allowed to do, and why Art. 62 caps
  the business model.
- [`../diagrams/ehds-operating-model.svg`](../diagrams/ehds-operating-model.svg):
  the diagram on slide 3, with its generator beside it.
- [`../spe-contrast-migration.md`](../spe-contrast-migration.md): how the secure
  processing environment moves to hardware attestation, step by step.
- [`../ehds-article-numbering.md`](../ehds-article-numbering.md): the slides use
  the adopted article numbers. Much of this repository still uses the 2022
  proposal numbers. This maps them.

## Before a demo

```bash
./scripts/azure/restore-keycloak-realm.sh --check     # is the realm still there
cd ui && PLAYWRIGHT_BASE_URL=https://ehds.mabu.red KEYCLOAK_PUBLIC_URL=https://auth.ehds.mabu.red \
  npx playwright test 18-user-login-roles.spec.ts --project=chromium    # expect 21 passed
cd ui && NEXT_PUBLIC_STATIC_EXPORT=true PLAYWRIGHT_BASE_URL=https://ma3u.github.io \
  npx playwright test 37-ehds-secondary-use-journey.spec.ts --project=chromium  # expect 22 passed
```
