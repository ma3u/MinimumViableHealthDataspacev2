---
source: docs/SDLC.md
sourceHash: 546e4ce41fb817307967a1e03f3ddcef9695b0e52cf5a5fa191d66ec41b39613
language: de
summary: "Wie eine Änderung den Live-Hub erreicht: Discussions und Issues, Branches und Pull Requests, jeder pre-commit- und pre-push-Hook mit seiner Behebung, das PR Gate und die übrigen Workflows, die Deployments nach Azure und auf GitHub Pages, Releases, wie Sie von außen beitragen und wie Sie einen SDLC für ein DevSecOps- und KI-Projekt festlegen, mit den Werkzeugen für jede Phase."
---

# Software Development Life Cycle (SDLC)

- **Projekt:** Minimum Viable Health Dataspace v2 (EHDS-Referenzimplementierung)
- **Zielgruppe:** Mitwirkende, Reviewer und alle, die wissen möchten, wie ein
  KI-gestütztes Ein-Personen-Projekt eine Codebasis in einem regulierten Bereich auslieferbar hält.
- **Maintainer:** Matthias ([`@ma3u`](https://github.com/ma3u))

Wie eine Änderung von der Idee zum Live-Hub gelangt: Issues und Discussions,
Branches und Pull Requests, die Hooks auf Ihrem Rechner, die Prüfungen auf GitHub,
die Deployments, die Releases und wie Sie von außen beitragen. Die
allgemeinverständliche Fassung ist [Wie wir diese Software bauen](./SDLC-explained.md);
wie der KI-Autor hineinpasst, beschreibt [Deterministische agentische KI-Entwicklung mit Claude
Code](./AGENTIC-DEVELOPMENT-WITH-CLAUDE-CODE.md). Zwei Begleitseiten gehen
tiefer: [Integrationstests über die APIs](developer/api-integration-tests.md)
und [Der Stack und die Entwicklungsumgebung](developer/stack-and-environment.md).
Abschnitt 12 ist das Rezept hinter all dem: wie Sie einen SDLC für ein
DevSecOps- und KI-Projekt festlegen, Phase für Phase, mit den Werkzeugen.

<details>
<summary><b>In diesem Dokument verwendete Abkürzungen</b></summary>

| Abkürzung                                                                                                                                                                         | Bedeutung                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **CI/CD**                                                                                                                                                                         | Continuous Integration / Continuous Delivery: das automatisierte Bauen, Testen und Ausliefern |
| **PR**                                                                                                                                                                            | Pull Request: eine vorgeschlagene Änderung, geprüft und begutachtet, bevor sie gemergt wird   |
| **ADR**                                                                                                                                                                           | Architecture Decision Record: eine kurze Notiz zu einer Entscheidung und ihren Gründen        |
| **[OIDC](https://openid.net/specs/openid-connect-core-1_0.html)**                                                                                                                 | OpenID Connect; hier die föderierte Anmeldung von GitHub Actions bei Azure                    |
| **[SBOM](https://cyclonedx.org/)**                                                                                                                                                | Software Bill of Materials: die Liste aller Komponenten von Drittanbietern                    |
| **[CVE](https://www.cve.org/)**                                                                                                                                                   | Common Vulnerabilities and Exposures: der öffentliche Katalog bekannter Schwachstellen        |
| **[SARIF](https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html)**                                                                                                     | Static Analysis Results Interchange Format: wie Scanner an GitHub berichten                   |
| **[DSP](https://eclipse-dataspace-protocol-base.github.io/DataspaceProtocol/2025-1/) / [DCP](https://eclipse-dataspace-dcp.github.io/decentralized-claims-protocol/v1.0/) / TCK** | Dataspace Protocol / Decentralised Claims Protocol / Technology Compatibility Kit             |
| **[ACA](https://learn.microsoft.com/en-us/azure/container-apps/)**                                                                                                                | Azure Container Apps, wo der Live-Hub läuft                                                   |

</details>

---

## 1. Philosophie: deterministische Werkzeuge um einen nicht deterministischen Autor

> **Der Autor schlägt vor; deterministische Werkzeuge entscheiden.**

Eine erfahrene Entwicklerin, ein Neuling und ein KI-Agent sind alle nicht deterministisch: Stellen Sie
dieselbe Frage zweimal, erhalten Sie womöglich zwei Antworten. Das Ergebnis wird
vertrauenswürdig, wenn der Autor von Gates umgeben ist, die jedes Mal und für alle
gleich laufen: Formatierer, Linter, Typprüfungen, Tests, Sicherheitsscanner
und eine CI/CD-Pipeline.

Das Projekt ist ein Team aus einer Person plus einem KI-Pair-Programmer. Es behält daher jedes
deterministische Gate, das ein großes Team hätte, und streicht die Koordinationsrituale
(verpflichtendes menschliches Review, Sprint-Rituale, Release-Gremien), die sich erst
mit mehr Personen lohnen. Abschnitt 11 sagt, was gestrichen ist und warum.

Hier ist das wichtiger als in den meisten Projekten. Es ist eine Referenzimplementierung
des Europäischen Gesundheitsdatenraums, eines regulierten Bereichs mit
Gesundheitsdaten, Patientenrechten und Prüfpflichten. Die Gates schaffen Vertrauen (ganze
Fehlerklassen werden abgefangen, bevor sie ausgeliefert werden), Nachvollziehbarkeit (jede Änderung
wird mit Autor, Zeitpunkt und Grund protokolliert), Wiederholbarkeit, günstige Fehler (ein
lokaler Hook kostet Sekunden, ein Produktionsvorfall Stunden) und sichere KI-Unterstützung.

---

## 2. Der Lebenszyklus im Überblick

```mermaid
flowchart TD
    A["Idee"] --> Q{"Frage oder<br/>offener Entwurf?"}
    Q -- yes --> DI["GitHub Discussion"]
    DI --> I
    Q -- no --> I["GitHub Issue<br/>offene Aufgaben + Testschritte"]
    I --> B{"Architektur-<br/>entscheidung?"}
    B -- yes --> C["ADR<br/>docs/ADRs/ADR-NNN"]
    B -- no --> D["Kurzlebiger Branch"]
    C --> D
    D --> E["Änderung<br/>Mensch + Claude Code"]
    E --> F["pre-commit-Hooks<br/>(33, auf Ihrem Rechner)"]
    F --> P["pre-push-Hooks<br/>(2: Vitest, npm audit)"]
    P --> G["Pull Request"]
    G --> H["PR Gate + E2E + Unit Tests (erforderlich)<br/>+ beratende Workflows"]
    H -- "red: fix and push again" --> E
    H -- "green" --> M["Squash-Merge nach main"]
    M --> K["Deploy: Azure Container Apps<br/>+ GitHub Pages"]
    M --> R["Release, wenn sich die Version in<br/>ui/package.json ändert"]
    M --> S["Smoke- und Compliance-Läufe auf main"]
```

1. **Idee.** Eine offene Frage oder ein zu erkundender Entwurf beginnt als Discussion;
   ein Arbeitspaket beginnt als Issue (Abschnitt 3).
2. **ADR**, wenn die Entscheidung teuer rückgängig zu machen ist oder übergreifend wirkt.
3. **Branch** von `main`, kurzlebig.
4. **Änderung**, durch einen Menschen, Claude Code oder beide.
5. **Hooks** auf Ihrem Rechner: 33 beim Commit, 2 beim Push (Abschnitt 5).
6. **Pull Request.** Das **PR Gate**, **E2E** und **Unit Tests** sind die erforderlichen Prüfungen; die
   übrigen Workflows sind beratend (Abschnitt 6).
7. **Squash-Merge**, sobald das PR Gate, E2E und Unit Tests grün sind und jeder Review-Thread
   aufgelöst ist.
8. **Auf `main`:** Der Live-Hub und die statische Demo werden neu ausgerollt, die Smoke- und
   Compliance-Läufe starten, und ein Release wird erstellt, wenn sich die Version geändert hat
   (Abschnitte 7 und 8).

---

## 3. Discussions, Issues und der Planungsordner

### Discussion oder Issue?

[Discussions](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions)
sind aktiviert, mit den Kategorien Announcements, General, Ideas, Polls, Q&A und
Show and tell.

| Eröffnen Sie eine **Discussion**, wenn                                                                                                                                                                                                                                                                                                                                                  | Eröffnen Sie ein **Issue**, wenn                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Sie eine Frage haben ("wie bildet der Hub X ab?"), Optionen vergleichen oder eine Richtung vorschlagen möchten, die noch keine Aufgabe ist (Ideas; jüngste Beispiele sind [#776](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/776) zu FHIR- und OMOP-Werkzeugen und [#701](https://github.com/ma3u/MinimumViableHealthDataspacev2/discussions/701) zu Simpl-Open) | etwas zu tun ist: ein Fehler, ein Feature mit klarem Ergebnis, eine Lücke mit einem Akzeptanzkriterium |
| die Antwort "nein" oder "nicht jetzt" lauten kann                                                                                                                                                                                                                                                                                                                                       | jemand es mit einem Commit oder einem PR schließen wird                                                |
| mehrere Personen sich äußern sollten, bevor etwas entschieden wird                                                                                                                                                                                                                                                                                                                      | die Entscheidung gefallen ist oder ein ADR sie treffen wird                                            |

Eine Discussion, die zu einer Entscheidung führt, wird zu einem Issue (und zu einem ADR, wenn die
Entscheidung architektonisch ist), in beide Richtungen verlinkt.

### Was ein Issue enthält

Verwenden Sie die Vorlagen in [`.github/ISSUE_TEMPLATE/`](https://github.com/ma3u/MinimumViableHealthDataspacev2/tree/main/.github/ISSUE_TEMPLATE)
(Fehlerbericht, Feature-Wunsch). Jedes Issue, an dem gearbeitet wird, enthält:

- **Die offenen Aufgaben** als Checkliste, aktuell gehalten. Wenn ein PR Arbeit
  offen lässt, sagt das Issue, was übrig ist; nichts Offenes existiert nur in einem Chat oder einer
  Commit-Nachricht.
- **Manuelle Testschritte** mit Links (zu den statischen Docs, einer Seite des Hubs, einem
  Workflow-Lauf), damit jede Person das Ergebnis ohne Nachfrage prüfen kann.
- **Die Entscheidungen**, jede mit ihrem ADR verlinkt.

Verwendete [Labels](https://github.com/ma3u/MinimumViableHealthDataspacev2/labels): `bug`, `enhancement`, `documentation`, `question`, `security`,
`infrastructure`, `azure`, `dependencies`, die Prioritäten `P1` bis `P3` und die
Bereichslabels `EHDS-compliance`, `dataspace-discovery`, `simpl`, `NLP`,
`Agentic AI`, `production`, `load test`, `stress test`, `pentest`, `trivy`,
`Cost`. Neue Mitwirkende suchen nach `good first issue` und `help wanted`.

### Der Planungsordner

[`docs/planning/index.md`](./planning/index.md) listet Arbeitspakete als Dateien, die
von `future/ → current/ → done/` wandern und nie gelöscht werden. Eine Datei in `current/`
ist die Langfassung eines Issues (ihre Phasen, Messungen, Links); das Issue
bleibt der Ort für die Checkliste. Details zur Roadmap stehen in
`docs/planning/roadmap-phases-*.md`, die Issue- und ADR-Tabellen in
[`docs/planning-health-dataspace-v2.md`](./planning-health-dataspace-v2.md).
[`/plan`](../.claude/commands/plan.md) in Claude Code pflegt den Ordner.

Halten Sie jedes regelmäßig geladene Dokument unter etwa 15K Tokens
([ADR-026](./ADRs/ADR-026-token-efficient-planning-structure.md)): Der Index
bleibt klein, und die Details wandern in Archive.

### ADRs

[`docs/ADRs/`](ADRs) enthält die ADRs ab ADR-001 (051 ist reserviert). Neue folgen der
[Nygard](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions)-Vorlage in [`docs/adr/0000-template.md`](adr/0000-template.md); ein angenommenes ADR wird nie
bearbeitet, nur abgelöst. Schreiben Sie eines, wenn eine Entscheidung teuer rückgängig zu machen ist oder
übergreifend wirkt: die Aufteilung der Datenbanken ([ADR-001](./ADRs/ADR-001-postgresql-neo4j-split.md)),
die Teststrategie ([ADR-008](./ADRs/ADR-008-testing-strategy.md)), Prüfungen,
die fehlschlagen können müssen ([ADR-031](./ADRs/ADR-031-checks-must-assert.md)),
die Sitzungspflicht für jede API-Route ([ADR-044](./ADRs/ADR-044-every-api-route-needs-a-session.md)).

---

## 4. Branches, Commits und Pull Requests

- **Trunk-basiert.** `main` ist immer auslieferbar. Gearbeitet wird auf kurzlebigen
  Branches mit dem Namen `type/short-slug` (`feat/…`, `fix/…`, `docs/…`, `chore/…`,
  `ci/…`), oft mit der Issue-Nummer: `fix/708-ui-sticky-sessions`.
- **[Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/)** mit einem
  Scope: `feat(spe): workspaces start on demand (ADR-072)`. Alle der letzten 40
  Commits auf `main` folgen dem; noch erzwingt es kein Hook.
- **Commits tragen den Namen des Autors.** Kein KI-Co-Autor-Trailer wird ergänzt. Seit
  dem 2026-12-18 endet ein Commit mit KI-Unterstützung mit
  `Assisted-by: Anthropic Claude (<model id>)`, nach den Richtlinien der Eclipse Foundation
  für generative KI ([`NOTICE.md`](../NOTICE.md)); wie die KI in diesem Projekt arbeitet,
  ist im Begleitdokument beschrieben.
- **Ein PR verlinkt sein Issue und seine ADRs** und sagt, wie getestet wurde; die
  [PR-Vorlage](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/.github/pull_request_template.md)
  fragt beides ab. [`CODEOWNERS`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/.github/CODEOWNERS)
  nennt den Maintainer, sodass ein PR von anderen eine Review-Anfrage erhält.
- **Squash-Merge.** Der PR-Titel wird zum Commit auf `main` und folgt daher
  ebenfalls der Commit-Konvention.

### 4.1 Branch-Schutz auf `main`

Ein Repository-Ruleset auf dem Standard-Branch:

| Regel                                         | Wirkung                                                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Pull Request erforderlich**                 | Keine direkten Pushes auf `main`. Null Freigaben erforderlich (siehe unten).                                 |
| **Auflösung der Konversationen erforderlich** | Jeder Review-Thread ist vor dem Merge aufgelöst, sodass Review-Befunde beantwortet statt überscrollt werden. |
| **Statusprüfungen erforderlich**              | **PR Gate**, **E2E** und **Unit Tests** müssen grün sein.                                                    |
| **Lineare Historie erforderlich**             | Nur Squash oder Rebase; Merge-Commits sind abgeschaltet.                                                     |
| **Force-Pushes und Löschungen blockiert**     | `main` kann weder umgeschrieben noch gelöscht werden.                                                        |

**Null erforderliche Freigaben sind Absicht.** Mit einem Maintainer bedeutet eine erforderliche
Freigabe ein zweites Konto und einen Gummistempel. Das Review übernehmen die KI-Reviewer
und die Gates; die mechanischen Schutzmaßnahmen (kein direkter Push, kein Force-Push,
kein Merge bei Rot) sind der Teil, den ein einzelner Maintainer nicht durch
Disziplin sicherstellen kann, daher werden sie erzwungen. Kommt eine zweite regelmäßig mitwirkende Person hinzu,
steigt dies auf eine Freigabe.

**Admins können nur in einem Pull Request umgehen.** Eine hängende Prüfung lässt sich
in einem PR übergehen, was besser ist, als einen Hotfix für eine Live-Demo nicht einspielen zu können; ein
direkter Push auf `main` wird für alle abgelehnt.

### 4.2 Warum die erforderlichen Prüfungen keinen Pfadfilter haben

Jeder andere Workflow ist pfadgefiltert, was für die Kosten richtig und für den
Branch-Schutz falsch ist: Eine erforderliche Prüfung, die nie startet, bleibt ausstehend, und der
PR kann nie gemergt werden ([#303](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/303) sammelte 28 Prüfungen, [#305](https://github.com/ma3u/MinimumViableHealthDataspacev2/pull/305) keine). Deshalb
hat [`pr-gate.yml`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/.github/workflows/pr-gate.yml)
keinen Pfadfilter und ist eine erforderliche Prüfung. Abschnitt 6.1 listet, was es
ausführt. [`e2e.yml`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/.github/workflows/e2e.yml)
hat ebenfalls keinen: Sein Job `E2E` meldet sich bei jedem Pull Request und ist die
zweite erforderliche Prüfung ([ADR-079](./ADRs/ADR-079-e2e-runs-on-pull-requests-and-fails-visibly.md)).
Die dritte ist `Unit Tests` in [`test.yml`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/.github/workflows/test.yml):
Dort laufen alle Unit-Tests der betroffenen Komponenten. Der Hook vor einem Push führt nur
die Tests aus, die eine geänderte Datei importieren.

---

## 5. Die Hooks auf Ihrem Rechner

[`.pre-commit-config.yaml`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/.pre-commit-config.yaml),
ausgeführt vom [pre-commit-Framework](https://pre-commit.com/). Installieren Sie beide
Stufen einmal pro Klon (seit [#847](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/847) tut ein einfaches `pre-commit install` dasselbe,
über [`default_install_hook_types`](../.pre-commit-config.yaml#L7)):

```bash
pip install pre-commit
pre-commit install --hook-type pre-commit --hook-type pre-push
pre-commit run --all-files     # optional: everything, once
```

Die meisten Hooks sind per Dateimuster eingegrenzt, sodass ein reiner Docs-Commit die
TypeScript-Hooks überspringt. Hooks, die ein nicht installiertes Werkzeug brauchen ([gitleaks](https://github.com/gitleaks/gitleaks/releases/tag/v8.29.0),
[Semgrep](https://semgrep.dev/docs/), [lychee](https://github.com/lycheeverse/lychee), [actionlint](https://github.com/rhysd/actionlint)), geben eine Warnung aus und bestehen; das PR Gate installiert
alle vier und führt sie trotzdem aus. Überspringen Sie einen Hook einmalig mit
`SKIP=<id> git commit`, nie den ganzen Satz mit `--no-verify`: Das PR Gate
führt dieselben Hooks auf dem Diff des PR aus, eine Umgehung verschiebt den Fehlschlag also nur.

**Hooks, die Dateien umschreiben** ([Prettier](https://prettier.io/), die Whitespace-Korrekturen, [`docs-facts`](../.pre-commit-config.yaml#L186)),
lassen den Commit nach der Änderung der Datei fehlschlagen. Stagen Sie die Datei erneut, committen Sie
erneut und prüfen Sie dann, dass sich `HEAD` bewegt hat: Ein fehlgeschlagener Commit lässt ihn, wo er war.

### 5.1 Beim Commit: 33 Hooks

| Hook (id)                                                                                                                                     | Was er tut                                                                                                                                                                                                                                    | Wenn er fehlschlägt                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`trailing-whitespace`](../.pre-commit-config.yaml#L13), [`end-of-file-fixer`](../.pre-commit-config.yaml#L18)                                | entfernt Leerzeichen am Zeilenende, beendet jede Datei mit einem Zeilenumbruch (ausgenommen Patches und die eingebundenen HealthDCAT-AP-Shapes)                                                                                               | er hat die Datei korrigiert: erneut stagen                                                                                                                                                                                             |
| [`check-yaml`](../.pre-commit-config.yaml#L20), [`check-json`](../.pre-commit-config.yaml#L23)                                                | die Dateien lassen sich parsen (YAML mit mehreren Dokumenten erlaubt)                                                                                                                                                                         | den genannten Syntaxfehler beheben                                                                                                                                                                                                     |
| [`check-added-large-files`](../.pre-commit-config.yaml#L24)                                                                                   | lehnt eine Datei über 5,000 KB ab                                                                                                                                                                                                             | aus git heraushalten oder verkleinern                                                                                                                                                                                                  |
| [`check-merge-conflict`](../.pre-commit-config.yaml#L26)                                                                                      | lehnt übrig gebliebene `<<<<<<<`-Markierungen ab                                                                                                                                                                                              | den Merge abschließen                                                                                                                                                                                                                  |
| [`detect-private-key`](../.pre-commit-config.yaml#L27)                                                                                        | lehnt einen privaten Schlüssel ab                                                                                                                                                                                                             | entfernen; falls er echt war, rotieren                                                                                                                                                                                                 |
| [`check-case-conflict`](../.pre-commit-config.yaml#L28), [`check-symlinks`](../.pre-commit-config.yaml#L29)                                   | Namen, die auf einem Datenträger ohne Unterscheidung der Groß- und Kleinschreibung kollidieren, Symlinks, die ins Leere zeigen                                                                                                                | umbenennen oder den Link korrigieren                                                                                                                                                                                                   |
| [`check-executables-have-shebangs`](../.pre-commit-config.yaml#L30), [`check-shebang-scripts-are-executable`](../.pre-commit-config.yaml#L31) | eine ausführbare Datei hat eine `#!`-Zeile, eine `#!`-Datei ist ausführbar                                                                                                                                                                    | `chmod +x` (oder `-x`) und diesen Pfad ausdrücklich stagen: Ein verirrtes Ausführungsbit auf einer `.gitkeep` scheitert hier                                                                                                           |
| [`shellcheck`](../.pre-commit-config.yaml#L37)                                                                                                | Bash auf Fehlerschwere                                                                                                                                                                                                                        | `shellcheck --severity=error <file>` und beheben, was es meldet                                                                                                                                                                        |
| [`hadolint-docker`](../.pre-commit-config.yaml#L45)                                                                                           | Best Practices für Dockerfiles                                                                                                                                                                                                                | `hadolint <Dockerfile>`                                                                                                                                                                                                                |
| [`prettier`](../.pre-commit-config.yaml#L57)                                                                                                  | formatiert JS, TS, JSON, YAML und Markdown                                                                                                                                                                                                    | er hat die Datei umgeschrieben: erneut stagen. Kämpfen Sie nicht gegen seine Ausgabe an                                                                                                                                                |
| [`tsc-ui`](../.pre-commit-config.yaml#L67)                                                                                                    | [`tsc --noEmit -p tsconfig.build.json`](../ui/tsconfig.build.json) in `ui/` (strikt, ohne Tests)                                                                                                                                              | diesen Befehl in `ui/` ausführen, den Typfehler beheben                                                                                                                                                                                |
| [`oxlint-ui`](../.pre-commit-config.yaml#L77)                                                                                                 | [`oxlint src --max-warnings 55`](https://oxc.rs/docs/guide/usage/linter/cli.html) in `ui/`                                                                                                                                                    | ein Fehler oder eine neue Warnung über dem Budget von 55: `cd ui && npm run lint`                                                                                                                                                      |
| [`gitleaks`](../.pre-commit-config.yaml#L103)                                                                                                 | Secrets im gestagten Diff                                                                                                                                                                                                                     | das Secret entfernen und rotieren; ein nachgewiesener Fehlalarm kommt in [`.gitleaksignore`](../.gitleaksignore)                                                                                                                       |
| [`semgrep`](../.pre-commit-config.yaml#L118)                                                                                                  | [Semgrep CE](https://github.com/semgrep/semgrep) auf gestagtem Code: die TypeScript-, Next.js-, React- und Secrets-Regeln der Registry sowie [`.semgrep/cypher.yml`](../.semgrep/cypher.yml) (Anfrageeingaben erreichen Cypher als Parameter) | beheben oder `// nosemgrep: <rule-id> -- <reason>` über die Zeile setzen. Hinter einem TLS-inspizierenden Proxy schlägt der Download aus der Registry fehl und der Hook endet mit 2: Das ist kein Befund                               |
| [`semgrep-rule-tests`](../.pre-commit-config.yaml#L124)                                                                                       | die eigenen Semgrep-Regeln des Projekts gegen [`.semgrep/cypher.ts`](../.semgrep/cypher.ts)                                                                                                                                                   | die Regel und ihr Test widersprechen sich                                                                                                                                                                                              |
| [`check-broken-links-md`](../.pre-commit-config.yaml#L137)                                                                                    | relative Links in Markdown lösen sich auf ([lychee](https://github.com/lycheeverse/lychee) offline oder [markdown-link-check](https://github.com/tcort/markdown-link-check)); Übersetzungen unter `docs/i18n/` ausgenommen                    | den Pfad korrigieren                                                                                                                                                                                                                   |
| [`check-no-screenshot-imports`](../.pre-commit-config.yaml#L147)                                                                              | Docs-Seiten unter `ui/src/app/docs/` verweisen nicht auf `images/screenshots`                                                                                                                                                                 | stattdessen ein Diagramm oder ein Anleitungsbild verwenden                                                                                                                                                                             |
| [`api-spec-drift`](../.pre-commit-config.yaml#L160)                                                                                           | jede Route unter `ui/src/app/api/` steht in [`ui/public/openapi.yaml`](../ui/public/openapi.yaml) und umgekehrt; `x-required-roles` ist die Liste, die der Handler zulässt; jede Operation hat eine eindeutige `operationId`                  | die Operation in der Spezifikation dokumentieren und ihre Zeile aus [`docs/api-spec-drift-allowlist.txt`](api-spec-drift-allowlist.txt) löschen; eine Zeile hinzuzufügen ist die Entscheidung, eine undokumentierte Route auszuliefern |
| [`api-spec-shapes`](../.pre-commit-config.yaml#L171)                                                                                          | die Spezifikation beschreibt die Struktur, mit der der Hub antwortet (geprüft gegen die Fixtures in [`ui/public/mock/`](../ui/public/mock))                                                                                                   | das Schema oder das Fixture korrigieren                                                                                                                                                                                                |
| [`docs-facts`](../.pre-commit-config.yaml#L186)                                                                                               | erzeugt [`ui/src/app/docs/docs-facts.json`](../ui/src/app/docs/docs-facts.json) neu (Routen, Hooks, Dienste, ADRs, das Aktualisierungsdatum jeder Docs-Seite)                                                                                 | er hat die Datei umgeschrieben: stagen und erneut committen                                                                                                                                                                            |
| [`docs-content`](../.pre-commit-config.yaml#L195)                                                                                             | die veröffentlichten Kopien von `docs/` stimmen mit ihren Quellen überein ([`gen-docs-content.py --check`](../scripts/gen-docs-content.py))                                                                                                   | `python3 scripts/gen-docs-content.py`, `ui/src/content/` und `ui/public/published-docs/` stagen                                                                                                                                        |
| [`localized-images`](../.pre-commit-config.yaml#L205)                                                                                         | das Manifest der übersetzten Screenshots und Diagramme stimmt mit `ui/public` überein                                                                                                                                                         | [`python3 scripts/gen-localized-images.py`](../scripts/gen-localized-images.py), das Manifest stagen                                                                                                                                   |
| [`bruno-coverage`](../.pre-commit-config.yaml#L218)                                                                                           | jede API-Route hat eine Anfrage in [`bruno/MVHDv2/`](../bruno/MVHDv2), jede Anfrage kann fehlschlagen, keine Anmeldeinformation in einer `.bru`-Datei                                                                                         | die Anfrage im Ordner der Persona ergänzen; diejenige löschen, deren Route entfallen ist (siehe [die API-Tests](developer/api-integration-tests.md))                                                                                   |
| [`bruno-strength`](../.pre-commit-config.yaml#L229)                                                                                           | eine 2xx-Anfrage prüft mehr als einen Containertyp                                                                                                                                                                                            | den Wert einer Eigenschaft prüfen                                                                                                                                                                                                      |
| [`workflow-paths`](../.pre-commit-config.yaml#L242)                                                                                           | der `paths`-Filter eines Workflows deckt jedes Skript ab, das er ausführt                                                                                                                                                                     | den Pfad zum Filter des Workflows hinzufügen                                                                                                                                                                                           |
| [`actionlint`](../.pre-commit-config.yaml#L273)                                                                                               | GitHub-Actions-Workflows                                                                                                                                                                                                                      | den genannten Workflow korrigieren                                                                                                                                                                                                     |
| [`image-scan-coverage`](../.pre-commit-config.yaml#L284)                                                                                      | der CVE-Scan in [`security-scan.yml`](../.github/workflows/security-scan.yml) deckt jedes Image in den Compose-Dateien ab                                                                                                                     | das Image zur Scan-Matrix hinzufügen                                                                                                                                                                                                   |
| [`compose-arch-tags`](../.pre-commit-config.yaml#L294)                                                                                        | Kein Compose-Image ist auf ein Tag für nur eine Architektur festgelegt, das Dependabot als neuere Version liest (#976)                                                                                                                        | das Tag mit mehreren Architekturen verwenden                                                                                                                                                                                           |
| [`docs-index`](../.pre-commit-config.yaml#L307)                                                                                               | die Startseite sowie Datum, Reihenfolge und Inhalt jedes Dokuments ([`gen-docs-index.py`](../scripts/gen-docs-index.py)): ein Dokument, das in der Liste fehlt, lässt den Commit scheitern                                                    | ausführen, die Dateien stagen und erneut committen                                                                                                                                                                                     |

### 5.2 Beim Push: 2 Hooks

| Hook (id)                                         | Was er tut                                                                                                                                                                                           | Wenn er fehlschlägt                                                                                                                                                                |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`vitest-ui`](../.pre-commit-config.yaml#L87)     | die UI-Tests, die eine im Branch geänderte Datei importieren, [`vitest run --changed origin/main --bail 1`](https://vitest.dev/guide/cli#changed), wenn der Push `ui/src` oder `ui/__tests__` ändert | `cd ui && npx vitest run <file>` für die fehlschlagende Datei. Ein Hook, der einen Mock zurücksetzt, verwendet geschweifte Klammern: `beforeEach(() => { m.mockReset(); })`        |
| [`npm-audit-ui`](../.pre-commit-config.yaml#L257) | [`scripts/check-npm-audit.py ui --omit=dev`](../scripts/check-npm-audit.py): keine HIGH- oder CRITICAL-Meldung in Produktionsabhängigkeiten                                                          | die Abhängigkeit aktualisieren; gibt es keinen Fix, ein befristeter Eintrag in [`docs/npm-audit-exceptions.json`](npm-audit-exceptions.json) mit Begründung, Issue und Ablaufdatum |

[Quality Gates](./quality-gates.md) und die
[Seite zu den Quality Gates](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/developer/quality-gates)
enthalten die Abdeckungszahlen und die noch ausstehenden Gates.

E2E, das WCAG-Audit und die Pentest-Specs laufen nicht mehr bei jedem Push. Ein Pull
Request führt die Specs aus, die er brechen kann ([`e2e.yml`](../.github/workflows/e2e.yml),
[ADR-079](./ADRs/ADR-079-e2e-runs-on-pull-requests-and-fails-visibly.md)), und
jede Spec läuft einmal pro Nacht, wenn sich `main` geändert hat
([ADR-074](./ADRs/ADR-074-e2e-and-compliance-suites-run-nightly-when-main-changed.md)).
Bevor Sie eine Änderung an UI-Seiten oder ihren API-Routen mergen, führen Sie sie
gegen den Compose-Stack aus: `docker compose up -d`, dann `cd ui && npm run test:e2e`.

---

## 6. Die Prüfungen auf GitHub

[`.github/workflows/`](../.github/workflows) enthält 52 Workflows. Nur das **PR Gate**, **E2E** und **Unit Tests** blockieren einen Merge.

### 6.1 PR Gate: eine erforderliche Prüfung

Bei jedem Pull Request und jedem Merge-Queue-Lauf, ohne Pfadfilter, höchstens etwa 15 Minuten:

1. die pre-commit-Hooks auf dem Diff des PR ([`pre-commit run --from-ref
origin/main --to-ref HEAD`](../.github/workflows/pr-gate.yml#L71)), was einen Commit erfasst, der mit
   `--no-verify` oder aus einem Klon ohne die Hooks erstellt wurde;
2. Abweichungen der API-Spezifikation ([`scripts/check-api-spec-drift.py`](../.github/workflows/pr-gate.yml#L82));
3. aktuelle Docs-Facts, wobei das Datum jeder geänderten Docs-Seite fortgeschrieben ist
   ([`scripts/gen-docs-facts.py --check`](../.github/workflows/pr-gate.yml#L90));
4. die Unit-Tests der Terminologieschlüssel des FHIR-Loaders, des NeDRex-Importers, des Code-Mapping-Seeds und des Link-Checkers der Website ([L95-L125](../.github/workflows/pr-gate.yml#L95-L125));
5. die API-Sammlung deckt jede Route ab ([`scripts/check-bruno-coverage.py`](../.github/workflows/pr-gate.yml#L129));
6. Konformität der Golden Files des Katalogs mit [HealthDCAT-AP Release 9](../.github/workflows/pr-gate.yml#L136-L147)
   ([pySHACL](https://github.com/RDFLib/pySHACL/releases/tag/v0.30.1) gegen die [offiziellen Shapes](https://data.health.europa.eu/healthdcat-ap/releases/release-9/html/shacl/HealthDCAT-AP_validator/config/rdf-validator/ehds/shapes/non-public-shapes.ttl));
7. keine ungenutzten Dateien, Exporte oder Abhängigkeiten ([`npm run --prefix ui knip`](../.github/workflows/pr-gate.yml#L154));
8. [gitleaks](../.github/workflows/pr-gate.yml#L158) über die Commits des PR, da der lokale Hook, der nur Gestagtes prüft, in CI
   nichts sieht.

### 6.2 Die übrigen Workflows

| Workflow                                                                                                                               | Läuft bei                                                                                                                                               | Was er tut                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Blockiert                                      |
| -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| [`test.yml`](../.github/workflows/test.yml) Test Suite                                                                                 | Push auf jeden Branch, PR auf `main` (Tests laufen für `ui/`, die Dienste, die Klarbefund-Docs)                                                         | 10 Jobs: `Unit Tests`, der die Tests zusammenfasst; Vitest für UI, Proxy, SPE-Loader, ePA-Ingest und Claude-Föderation; [OPA](https://www.openpolicyagent.org/docs/policy-testing)-Richtlinientests; die SPE-Policy-Messung (confcom); ein Job mit den Scans ([Trivy](https://github.com/aquasecurity/trivy/releases/tag/v0.69.3), [Kubescape](https://kubescape.io/), [npm audit](https://docs.npmjs.com/cli/v10/commands/npm-audit), SBOM, Lizenzen). Lint und gitleaks laufen im PR Gate                                                                                                                                                                                     | **ja** (`Unit Tests`); die Scans sind beratend |
| [`codeql.yml`](../.github/workflows/codeql.yml)                                                                                        | Push und PR auf `main`, außer wenn sich nur `docs/` oder Markdown geändert hat, wöchentlich                                                             | [CodeQL](https://docs.github.com/en/code-security/code-scanning/introduction-to-code-scanning/about-code-scanning-with-codeql) für JavaScript/TypeScript, Python und die Workflows; Ergebnisse im Security-Tab                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | nein                                           |
| [`security-scan.yml`](../.github/workflows/security-scan.yml)                                                                          | PR, wöchentlich, manueller Start                                                                                                                        | SBOM und CVEs des Quellcodes, Image-CVEs, die CVEs der ausgerollten Images, ein Schweregrad-Gate; ein PR liest die Trivy-Datenbank, die `main` gespeichert hat, und speichert keine                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | nein                                           |
| [`bruno-smoke.yml`](../.github/workflows/bruno-smoke.yml)                                                                              | PR und `main`, wenn sich die Sammlung oder [`ui/src/app/api/`](../ui/src/app/api) ändern                                                                | die API-Sammlung gegen die statischen Fixtures (Static-mock)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | nein                                           |
| [`python-services-test.yml`](../.github/workflows/python-services-test.yml)                                                            | PR, Push auf `main`                                                                                                                                     | [pytest](https://docs.pytest.org/) für die Python-Dienste                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | nein                                           |
| [`compliance.yml`](../.github/workflows/compliance.yml)                                                                                | aufgerufen von [`nightly.yml`](../.github/workflows/nightly.yml), manueller Start                                                                       | DSP-, DCP- und EHDS-Domänenprüfungen und die vollständige API-Sammlung gegen einen frischen JAD-Stack; der Berichtsjob schlägt unterhalb der hinterlegten Untergrenze fehl                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | nein (nächtlich)                               |
| [`eclipse-tck.yml`](../.github/workflows/eclipse-tck.yml)                                                                              | PR, wenn sich ändert, was die beiden Kits testen; aufgerufen von [`compliance.yml`](../.github/workflows/compliance.yml)                                | die Eclipse-DSP- und DCP-TCKs gegen die Laufzeiten des Hubs ([ADR-134](./ADRs/ADR-134-the-eclipse-tcks-run-on-the-pull-requests-that-can-break-them.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |                                                |
| [`nightly.yml`](../.github/workflows/nightly.yml)                                                                                      | einmal pro Nacht, wenn sich `main` geändert hat, manueller Start ([ADR-074](./ADRs/ADR-074-e2e-and-compliance-suites-run-nightly-when-main-changed.md)) | [Playwright](https://github.com/microsoft/playwright/releases/tag/v1.66.1)-E2E mit [WCAG](https://www.w3.org/TR/WCAG22/) und den [OWASP](https://owasp.org/Top10/2021/)/[BSI](https://www.bsi.bund.de/EN/Themen/Unternehmen-und-Organisationen/Informationen-und-Empfehlungen/Empfehlungen-nach-Angriffszielen/Cloud-Computing/Kriterienkatalog-C5/kriterienkatalog-c5_node.html)-Prüfungen gegen ein befülltes Neo4j (Berichte gehen auf die Pages-Seite), [Lighthouse](https://developer.chrome.com/docs/lighthouse), gitleaks über die gesamte Historie, [`compliance.yml`](../.github/workflows/compliance.yml); eine rote Nacht eröffnet ein Issue, eine grüne schließt es | nein                                           |
| [`deploy-azure.yml`](../.github/workflows/deploy-azure.yml)                                                                            | Push auf `main`, der Ausgeliefertes ändert, manueller Start                                                                                             | baut die UI- und Proxy-Images, rollt sie auf Azure Container Apps aus, prüft, dass die Anmeldung funktioniert, und führt dann Playwright gegen den Live-Hub aus                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | nur `main`                                     |
| [`pages.yml`](../.github/workflows/pages.yml)                                                                                          | jeder Push auf `main`, ein beendeter nächtlicher Lauf, manueller Start                                                                                  | baut den statischen Export mit den neuesten nächtlichen Testberichten und veröffentlicht ihn auf GitHub Pages (6.4)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | nur `main`                                     |
| [`release.yml`](../.github/workflows/release.yml)                                                                                      | Push auf `main`, der `ui/package.json` ändert, manueller Start                                                                                          | taggt und veröffentlicht ein GitHub Release (Abschnitt 8)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | nur `main`                                     |
| [`demo-smoke.yml`](../.github/workflows/demo-smoke.yml)                                                                                | täglich 06:00 UTC (startet Stunden später), manueller Start                                                                                             | ob der Live-Hub erreichbar ist, die API-Sammlung dagegen (Azure-Dev), Playwright auf öffentlichen Routen, eine [ZAP](https://www.zaproxy.org/docs/docker/baseline-scan/)-Baseline, danach Entfernen dessen, was die Sammlung angelegt hat                                                                                                                                                                                                                                                                                                                                                                                                                                       | nur `main`                                     |
| [`catalog-crawler.yml`](../.github/workflows/catalog-crawler.yml), [`catalog-enricher.yml`](../.github/workflows/catalog-enricher.yml) | Push auf `main`, der den Dienst ändert                                                                                                                  | testet und rollt die Katalogdienste aus                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | nur `main`                                     |
| [`cache-cleanup.yml`](../.github/workflows/cache-cleanup.yml)                                                                          | täglich, manueller Start                                                                                                                                | löscht Actions-Caches, die nichts mehr wiederherstellt: die geschlossener PRs und alle außer dem neuesten Eintrag für CodeQL, Next.js, Playwright und Trivy ([`scripts/prune-actions-caches.py`](../scripts/prune-actions-caches.py), [#847](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/847))                                                                                                                                                                                                                                                                                                                                                                | n/a                                            |
| [`aca-schedule.yml`](../.github/workflows/aca-schedule.yml)                                                                            | zweimal täglich, manueller Start                                                                                                                        | Rückfallebene für das Stoppen und Starten außerhalb der Betriebszeiten ([ADR-053](./ADRs/ADR-053-everything-stops-off-hours.md), [ADR-058](./ADRs/ADR-058-azure-triggers-the-off-hours-schedule.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | n/a                                            |

Zehn weitere laufen über eigene Auslöser: [`e2e.yml`](../.github/workflows/e2e.yml) (die erforderliche Prüfung E2E, Abschnitt 4.2), `cfm-fork.yml`, `eehrxf-validation.yml`, `fhir-omop.yml`, `guidelines-watch.yml`, `openehr-roundtrip.yml`, `site-links.yml`, `tls-proxy.yml`, `upstream-watch.yml` und [`weekly-ci-numbers.yml`](../.github/workflows/weekly-ci-numbers.yml), das jeden Montag die Zeit bis Grün und die Job-Minuten im Issue "CI numbers, week by week" veröffentlicht ([#1578](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1578)). Die übrigen 25 sind **Betriebs-Workflows, die von Hand gestartet werden** (`workflow_dispatch`),
gegen Azure: Befüllen von Neo4j, EDC-Teilnehmer, Daten-Assets und CFM; das
Vault-Bootstrap; der FHIR-Loader; GraphRAG; der EUDI-Verifier; die Keycloak-Domain;
Kostenwächter; einmalige Reparaturen und Stilllegungen, jeweils nach ihrem
Issue oder ADR benannt. Sie folgen derselben Regel wie alles andere: Eine Änderung der Umgebung
ist ein versionierter, wiederholbarer Workflow, kein Klick im Portal. Diejenigen,
die löschen oder umschreiben, haben einen `plan`-Modus, der nur liest.

### 6.3 Protokollkonformität

[`compliance.yml`](../.github/workflows/compliance.yml) startet den JAD-Stack innerhalb des Jobs, befüllt ihn und führt
die DSP-, DCP- und EHDS-Domänenprüfungen sowie die API-Sammlung aus. Jeder Suite-Schritt
darf fehlschlagen, ohne den Job anzuhalten; der Job **Compliance Report** vergleicht dann
jedes Ergebnis mit seiner Untergrenze in [`scripts/compliance-baseline.json`](../scripts/compliance-baseline.json) und schlägt bei einer
Verschlechterung fehl. Er prüft gegen eine hinterlegte Baseline, nicht auf Grün, sodass eine Suite, die
noch nicht besteht, trotzdem nicht schlechter werden kann. Die Suiten sind unsere eigenen und steuern unsere
APIs; sie sind nicht die Eclipse-TCKs ([DSP](https://github.com/eclipse-dataspacetck/dsp-tck), [DCP](https://github.com/eclipse-dataspacetck/dcp-tck)) und beweisen keine Konformität ([#338](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/338)).
Die Eclipse-TCKs für DSP und DCP ([#711](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/711), [#971](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/971)) sind ein eigener Workflow, [`eclipse-tck.yml`](../.github/workflows/eclipse-tck.yml),
ohne `continue-on-error`: Ein Fehler dort ist rot. Er läuft in jeder Nacht, in der sich `main` geändert hat, und bei einem Pull Request, der
die Launcher, die beiden Compose-Dateien oder die Einstellungen der Kits ändert
([ADR-134](./ADRs/ADR-134-the-eclipse-tcks-run-on-the-pull-requests-that-can-break-them.md)). Er ist keine erforderliche Prüfung.
Aktuelle Zahlen und wie Sie sie ausführen, stehen in
[Integrationstests über die APIs](developer/api-integration-tests.md).

### 6.4 GitHub Pages: die statische Demo

[`pages.yml`](../.github/workflows/pages.yml) baut die öffentliche Demo unter
[ma3u.github.io/MinimumViableHealthDataspacev2](https://ma3u.github.io/MinimumViableHealthDataspacev2/):
Es benennt [`ui/src/app/api/`](../ui/src/app/api) aus dem Weg, baut mit
`NEXT_PUBLIC_STATIC_EXPORT=true`, fügt die Testberichte des letzten
[`nightly.yml`](../.github/workflows/nightly.yml)-Laufs hinzu und veröffentlicht, bei jedem Push auf `main` und wenn ein nächtlicher Lauf endet. Der nächtliche Lauf befüllt sein eigenes Neo4j und führt
Vitest, [Playwright](https://github.com/microsoft/playwright/releases/tag/v1.66.1), das [WCAG](https://www.w3.org/TR/WCAG22/)-Audit und die Sicherheitsprüfungen aus; ein Fehler färbt ihn rot und eröffnet ein Issue ([ADR-079](./ADRs/ADR-079-e2e-runs-on-pull-requests-and-fails-visibly.md)). Ohne API-Routen liest jede
Seite [`ui/public/mock/*.json`](../ui/public/mock), die Fixtures im Repository; eine Seite, die einen `/api/...`-Pfad per GET abruft,
braucht daher dort ein Fixture, und [`static-mock-coverage.test.ts`](../ui/__tests__/unit/lib/static-mock-coverage.test.ts) schlägt ohne eines fehl. [`scripts/refresh-mocks.sh`](../scripts/refresh-mocks.sh) aktualisiert sie von Hand aus einem Stack, an dem Sie angemeldet sind.

### 6.5 Deployment nach Azure

Jeder Push auf `main`, der etwas Ausgeliefertes ändert (die UI, den Proxy,
Matchbox oder `scripts/azure/`; Tests und Dokumente außerhalb von `ui/` zählen
nicht), führt [`deploy-azure.yml`](../.github/workflows/deploy-azure.yml) aus:

1. Anmeldung bei Azure mit **[OIDC](https://docs.github.com/en/actions/security-for-github-actions/security-hardening-your-deployments/configuring-openid-connect-in-azure)** (kein gespeichertes Passwort: Ein föderierter Nachweis
   vertraut dem `main`-Branch dieses Repositorys);
2. Bauen der UI- und Neo4j-Proxy-Images, Push in die Registry
   `acrmvhdehds`;
3. Warten, während ein Lasttest läuft (eine laufende Ausführung von `mvhd-load-test` oder ein offenes
   `load-test`-Deployment, [ADR-092](ADRs/ADR-092-the-deploy-hold-reads-signals-the-deploy-job-can-read.md)), damit ein Merge
   nicht unter [k6](https://grafana.com/docs/k6/latest/) neu ausrollt;
4. Ausrollen beider auf Container Apps in `rg-mvhd-dev` als neue Revision (ACA
   cacht [`:latest`](../CLAUDE.md#L75), ein Neustart allein würde das Image also nicht übernehmen);
5. Prüfen der Revisionen, Warten auf die UI und Nachweis, dass die Anmeldung durchgängig funktioniert;
6. wenn der Hub live ist (nicht außerhalb der Betriebszeiten gestoppt), Ausführen von [Playwright](https://github.com/microsoft/playwright/releases/tag/v1.66.1), des [WCAG](https://www.w3.org/TR/WCAG22/)-Audits
   und der Sicherheitsprüfungen gegen ihn.

**OIDC funktioniert nur auf `main`.** Der föderierte Nachweis nennt
`refs/heads/main`, daher kann sich ein Azure-Schritt in einem Pull Request, einem Fork oder einem anderen
Branch nicht anmelden. Ein Job, der Azure braucht, ist auf `main`, den Zeitplan
oder einen manuellen Start auf `main` beschränkt; PRs zuzulassen heißt, in Azure einen föderierten Nachweis
hinzuzufügen, nicht den Workflow zu bearbeiten. Außerhalb der Betriebszeiten (Mo bis Fr 07:00 bis 20:00
Europe/Berlin ist eingeschaltet) ist alles gestoppt
([ADR-053](./ADRs/ADR-053-everything-stops-off-hours.md)), sodass ein Deployment dann
die Revision aktualisiert, ohne sie live testen zu können.

---

## 7. Teststrategie

[ADR-008](./ADRs/ADR-008-testing-strategy.md) legt die Stufen fest; die Konventionen
stehen in [`.claude/rules/testing.md`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/.claude/rules/testing.md).

| Stufe               | Framework                                                                                                                                        | Umfang                                                                                                                              | Wann sie läuft                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **Unit**            | [Vitest](https://github.com/vitest-dev/vitest/releases/tag/v5.0.2)                                                                               | Funktionen, Komponenten und API-Routen-Handler; Neo4j gemockt bei [`@/lib/neo4j`](../ui/src/lib/neo4j.ts), `fetch` je Test gestubbt | pre-push, jeder Push ([`test.yml`](../.github/workflows/test.yml))                      |
| **Dienst**          | Vitest, [pytest](https://docs.pytest.org/), [`opa test`](https://www.openpolicyagent.org/docs/policy-testing)                                    | der Neo4j-Proxy, SPE-Loader, ePA-Ingest, die Python-Dienste, die Trustee-Richtlinien                                                | jeder Push, der sie berührt                                                             |
| **iOS**             | [Swift Testing](https://developer.apple.com/documentation/testing), [XCUITest](https://developer.apple.com/documentation/xctest/xcuiapplication) | Parser und Modell der App; ihre Bildschirme mit festem Demo-Datensatz                                                               | auf dem Mac; Paritätsprüfung in CI                                                      |
| **API-Integration** | [Bruno](https://www.usebruno.com/), Shell-Suiten                                                                                                 | die Routen des Hubs je Persona; DSP, DCP, die Gesundheitsdomäne                                                                     | PR (Fixtures), `main`, wöchentlich, live täglich                                        |
| **E2E**             | [Playwright](https://github.com/microsoft/playwright/releases/tag/v1.66.1)                                                                       | nummerierte Journeys in [`ui/__tests__/e2e/journeys/`](../ui/__tests__/e2e/journeys)                                                | PRs (die Specs, die eine Änderung brechen kann), nächtlich, nach jedem Azure-Deployment |

Routentests laufen mit offen gemocktem Auth-Guard, sie testen also Geschäftslogik,
nicht das Gate; ein Test, der ein Gate festschreiben will, schließt es selbst, und der
Ordner `09 Access control` der API-Sammlung prüft die Gates gegen einen
echten Server. Abdeckung wird erhoben und veröffentlicht; der UI-Lauf schlägt unterhalb der
Schwellenwerte in [`ui/vitest.config.ts`](../ui/vitest.config.ts) fehl (78% Anweisungen, 69% Verzweigungen,
79% Funktionen, 80% Zeilen).

---

## 8. Releases und Versionen

[ADR-075](./ADRs/ADR-075-a-minor-release-every-month.md) legt den Rhythmus fest:

- **Der Hub hat eine Version**, die `version` in
  [`ui/package.json`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/ui/package.json).
- **Ein Minor-Release am ersten Werktag jedes Monats**, beginnend mit
  [v2.1.0](https://github.com/ma3u/MinimumViableHealthDataspacev2/releases/tag/v2.1.0) am 2026-11-04. Ein **Patch**-Release dazwischen nur für eine Korrektur, die ein
  Partner vor dem nächsten Monat braucht; ein **Major**-Release, wenn etwas bricht, gegen das
  ein Partner integriert (eine API-Route oder das Graphmodell).
- **Ein Release ist ein Pull Request**, `chore(release): vX.Y.Z`: die Version in
  `ui/package.json` und in der Wurzel von [`ui/package-lock.json`](../ui/package-lock.json) sowie ein einzeiliges
  Highlight auf der Seite [Release Notes](https://ma3u.github.io/MinimumViableHealthDataspacev2/docs/developer/releases) ([ADR-143](./ADRs/ADR-143-the-release-notes-have-their-own-page.md)), in allen fünf Sprachen.
- **Beim Merge erstellt [`release.yml`](../.github/workflows/release.yml) das Release:** Es taggt `vX.Y.Z`, schreibt die
  Notizen aus `git log` seit dem vorherigen Tag und veröffentlicht ein GitHub
  Release. Ein manueller Start mit `force_version` führt es erneut aus. Eine kurze, von Hand
  geschriebene Zusammenfassung kann danach über die erzeugte Liste gesetzt werden, wie bei [v2.0.0](https://github.com/ma3u/MinimumViableHealthDataspacev2/releases/tag/v2.0.0).
- **`main` ist weiterhin, was live läuft.** Ein Release markiert einen Stand, den man
  zitieren kann, und einen Changelog von höchstens einem Monat, kein Deployment.
- **Vor ADR-075** gab es keinen Rhythmus: elf Tags von [v1.0.0](https://github.com/ma3u/MinimumViableHealthDataspacev2/releases/tag/v1.0.0)
  (2026-03-30) bis [v2.0.0](https://github.com/ma3u/MinimumViableHealthDataspacev2/releases/tag/v2.0.0) (2026-09-29), danach etwa 350 Commits ohne
  Release; [v1.4.3](https://github.com/ma3u/MinimumViableHealthDataspacev2/tree/v1.4.3) ist ein Tag ohne Release.
- **Der Neo4j-Proxy und die übrigen Dienste werden nicht getrennt versioniert**
  ([`services/neo4j-proxy/package.json`](../services/neo4j-proxy/package.json#L3) sagt `0.1.0`); ihre Images werden
  per Commit getaggt.

### Die iPhone-App: TestFlight-Builds

Klarbefund wird getrennt versioniert, in
[`apps/ios/project.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/project.yml):
[`MARKETING_VERSION`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/project.yml#L19) (derzeit `1.0`) und die Build-Nummer
[`CURRENT_PROJECT_VERSION`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/project.yml#L22) (derzeit `26`). Jeder [TestFlight](https://developer.apple.com/testflight/)-Upload ist ein eigener PR,
`chore(ios): build N for TestFlight, with its What to Test`, der die
Build-Nummer erhöht und die Hinweise für Testende auf Englisch und Deutsch in
[`apps/ios/appstore/texts.py`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/appstore/texts.py) schreibt. Der Upload ist
[`apps/ios/Scripts/archive-and-upload.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/archive-and-upload.sh), ausgeführt auf dem Mac; [App Store Connect](https://developer.apple.com/app-store-connect/)
lehnt eine bereits bekannte Build-Nummer ab. Testende treten über den öffentlichen TestFlight-Link
bei ([ADR-050](./ADRs/ADR-050-klarbefund-beta-by-public-testflight-link.md)).
Die App hat noch kein App-Store-Release.

---

## 9. Von außen beitragen

Das Repository ist öffentlich unter der
[Apache License 2.0](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/LICENSE).
Die Kurzfassung steht in
[`.github/CONTRIBUTING.md`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/.github/CONTRIBUTING.md),
die GitHub aus den Issue- und PR-Formularen verlinkt.

1. **Beginnen Sie mit einer Discussion oder einem Issue** (Abschnitt 3), damit die Änderung
   vor der Arbeit abgestimmt ist. Kleine Korrekturen an Docs und Tippfehlern können direkt als
   PR kommen.
2. **Forken Sie, branchen Sie von `main`**, installieren Sie die Hooks (Abschnitt 5) und richten Sie den
   Stack ein, den Sie brauchen ([Der Stack und die Entwicklungsumgebung](developer/stack-and-environment.md)).
3. **Beschränken Sie den PR auf eine Änderung.** Folgen Sie den Konventionen in
   [`.claude/rules/`](https://github.com/ma3u/MinimumViableHealthDataspacev2/tree/main/.claude/rules):
   Codestil, Tests und API-Konventionen. Eine neue API-Route braucht
   [`requireAuth()`](../ui/src/lib/auth-guard.ts#L22), eine Anfrage in der API-Sammlung, ein Mock-Fixture und einen
   Eintrag in [`openapi.yaml`](../ui/public/openapi.yaml); die Hooks sagen Ihnen, was fehlt.
4. **Nur fiktive Organisationen.** Demodaten, Docs, Tests und Screenshots
   nennen AlphaKlinik Berlin, PharmaCo Research AG, MedReg DE, Limburg Medical
   Centre und Institut de Recherche Santé, nie ein echtes Krankenhaus, Unternehmen,
   eine echte Versicherung oder Behörde. Echte Namen erscheinen nur hinter dem
   Build-Flag `NEXT_PUBLIC_DEMO_TK`, und echte Screenshots Dritter werden
   nie committet. Niemals echte Patientendaten: Die Patientinnen und Patienten sind synthetisch
   ([Synthea](https://synthetichealth.github.io/synthea/)).
5. **Keine Secrets.** [gitleaks](https://github.com/gitleaks/gitleaks/releases/tag/v8.29.0) läuft lokal und im PR Gate; die lokalen
   Standardwerte (`neo4j` / `healthdataspace`) sind nur für die Entwicklung.
6. **Eröffnen Sie den PR.** Das PR Gate, E2E und Unit Tests müssen grün sein; Azure-Schritte laufen für einen
   Fork nicht (6.5), und der Maintainer führt aus, was den Live-Hub braucht. Beantworten Sie jeden
   Review-Thread; der Maintainer führt den Squash-Merge durch.

Sie müssen keinen Code schreiben, um beizutragen. Präzisere Issues, ADR-Vorschläge
und Reviews der nutzerseitigen Docs und Journeys verbessern jede spätere Änderung,
weil sie die Spezifikationen sind, die der KI-Autor liest.

---

## 10. Umgebungen

| Umgebung                 | Wie                                                                                                                                           | Zweck                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| **Lokal, minimal**       | Neo4j in Docker und `npm run dev`                                                                                                             | tägliche Arbeit an UI und Graph                                     |
| **Lokal, volles JAD**    | [`docker-compose.yml`](../docker-compose.yml) + [`docker-compose.jad.yml`](../docker-compose.jad.yml), Seed-Phasen 1 bis 7                    | jeder Dienst, die Anmeldung, die Protokollabläufe                   |
| **CI**                   | [`compliance.yml`](../.github/workflows/compliance.yml) startet den JAD-Stack innerhalb des Jobs                                              | die Compliance-Suiten                                               |
| **GitHub Pages**         | [`pages.yml`](../.github/workflows/pages.yml), statischer Export mit Fixtures                                                                 | die öffentliche Demo, ohne Backend                                  |
| **Azure Container Apps** | [`deploy-azure.yml`](../.github/workflows/deploy-azure.yml) und die Betriebs-Workflows, `rg-mvhd-dev`, [ehds.mabu.red](https://ehds.mabu.red) | der Live-Hub, eingeschaltet Mo bis Fr 07:00 bis 20:00 Europe/Berlin |

---

## 11. Die Anpassung an einen einzelnen Maintainer

| Ein Team von 10 bis 30 hat … | Dieses Projekt macht stattdessen                                                                                           | Warum das vorerst vertretbar ist                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| verpflichtendes Peer-Review  | KI-Review ([`/review`](../.claude/commands/review.md), `/code-review`, spezialisierte Agents) und die Gates; eigener Merge | die Gates fangen ab, was eine zweite Reviewerin fände; Review-Threads müssen aufgelöst sein |
| Merge blockiert bei roter CI | erzwungen: PR erforderlich, PR Gate grün, lineare Historie, kein Force-Push                                                | die Admin-Umgehung ist auf Pull Requests beschränkt                                         |
| einen Release-Manager        | [`release.yml`](../.github/workflows/release.yml) und eine menschliche Entscheidung über die Version                       | die Automatisierung ersetzt die Rolle, nicht das Urteil                                     |
| Sprint-Zeremonien            | Issues mit offenen Aufgaben, ADRs, der Planungsordner                                                                      | leichtgewichtig, asynchron, schriftlich festgehalten                                        |

### Nächste Schritte

1. Conventional Commits mit einem Commit-Message-Hook erzwingen.
2. Abdeckungsschwellen auf den kritischen Pfaden erzwingen, dann schrittweise anheben.
3. Die nur berichtenden Scanner (WCAG-Kontrast, die Pentest-Suite) auf Grün bringen
   und `continue-on-error` entfernen.
4. Den monatlichen Release-PR und den Changelog aus der Commit-Historie automatisieren
   ([release-please](https://github.com/googleapis/release-please) oder [semantic-release](https://semantic-release.gitbook.io/)), sobald Conventional Commits erzwungen werden.
5. Die Compliance-Untergrenzen, die nächtlich laufen, zu einem PR-Signal
   machen; Releases mit Herkunftsnachweisen ([SLSA](https://slsa.dev/)) versehen.

---

## 12. Wie Sie einen SDLC für ein DevSecOps- und KI-Projekt festlegen

Die Abschnitte oben beschreiben dieses Projekt. Dieser hier ist das Rezept dahinter,
für ein Team, das ein eigenes beginnt: was in jeder Phase zu entscheiden ist, welches Werkzeug es
übernimmt und wie dieses Repository es macht. Ein Gedanke trägt alles:

> **Spezifikationen sind die Eingabe, deterministische Gates die Steuerung, Nachweise die
> Ausgabe.** Ein KI-Autor wird wie jede andere mitwirkende Person behandelt, deren Arbeit Sie
> nicht vollständig vorhersagen können: Er arbeitet nach einer schriftlichen Spezifikation, innerhalb derselben Gates,
> und eine Person verantwortet den Merge.

### 12.1 Die Phasen und ihre Werkzeuge

| Phase                    | Entscheiden                                                                                                                            | Werkzeuge                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Hier                                                                                                                                                                                                                                                                                                               |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Erkunden**             | wo offene Fragen und Optionen diskutiert werden, bevor etwas zur Aufgabe wird                                                          | [GitHub Discussions](https://docs.github.com/en/discussions)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Discussions, Kategorie Ideas (Abschnitt 3)                                                                                                                                                                                                                                                                         |
| **Spezifizieren**        | das Format der Spezifikation: das Problem, Anforderungen, Akzeptanzkriterien, dann ein Plan und Aufgaben; wo sie im Repository liegt   | [GitHub Spec Kit](https://github.com/github/spec-kit) ([Einführung](https://github.blog/ai-and-ml/generative-ai/spec-driven-development-with-ai-get-started-with-a-new-open-source-toolkit/)), [Kiro-Spezifikationen](https://kiro.dev/docs/specs/), [AGENTS.md](https://agents.md/), [Claude-Code-Gedächtnis (CLAUDE.md)](https://docs.anthropic.com/en/docs/claude-code/memory)                                                                                                                                                                                                                                      | die Akzeptanzkriterien und offenen Aufgaben des Issues, eine Datei in `docs/planning/current/`, `CLAUDE.md` und `.claude/rules/`                                                                                                                                                                                   |
| **Entscheiden**          | welche Entscheidungen einen Eintrag brauchen, die Vorlage, wer annimmt, dass ein angenommener Eintrag abgelöst und nie bearbeitet wird | [Nygards ADR](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions), [adr.github.io](https://adr.github.io/), [MADR](https://adr.github.io/madr/), [adr-tools](https://github.com/npryce/adr-tools), [Log4brains](https://github.com/thomvaill/log4brains)                                                                                                                                                                                                                                                                                                                                         | `docs/ADRs/`, die Nygard-Vorlage in `docs/adr/0000-template.md`                                                                                                                                                                                                                                                    |
| **Planen und verfolgen** | Issue-Typen und -Vorlagen, Labels und Prioritäten, wo offene Aufgaben und Testschritte festgehalten werden                             | [Issues](https://docs.github.com/en/issues), [Issue-Vorlagen](https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/configuring-issue-templates-for-your-repository), [Projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects)                                                                                                                                                                                                                                                                                                                  | Issues mit offenen Aufgaben und manuellen Testschritten, `P1` bis `P3`, der Planungsordner                                                                                                                                                                                                                         |
| **Mit KI bauen**         | was der Agent liest, was er ausführen darf, welche Prüfungen bei jeder Bearbeitung laufen, wie Commits benannt werden                  | [Claude-Code-Hooks](https://docs.anthropic.com/en/docs/claude-code/hooks), [Subagents](https://docs.anthropic.com/en/docs/claude-code/sub-agents), [pre-commit](https://pre-commit.com/), [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), [commitlint](https://commitlint.js.org/)                                                                                                                                                                                                                                                                                                             | `CLAUDE.md`, Hooks und Agents in `.claude/`, 33 + 2 Hooks (Abschnitt 5)                                                                                                                                                                                                                                            |
| **Absichern**            | Secrets, statische Analyse, Abhängigkeiten, Images, SBOM; der Schweregrad, der blockiert                                               | [gitleaks](https://github.com/gitleaks/gitleaks), [Secret Scanning](https://docs.github.com/en/code-security/secret-scanning/introduction/about-secret-scanning), [Semgrep](https://semgrep.dev/docs/), [CodeQL](https://docs.github.com/en/code-security/code-scanning/introduction-to-code-scanning/about-code-scanning-with-codeql), [Dependabot](https://docs.github.com/en/code-security/dependabot), [Renovate](https://docs.renovatebot.com/), [Trivy](https://trivy.dev/), [CycloneDX](https://cyclonedx.org/)                                                                                                 | gitleaks, Semgrep und npm audit lokal; CodeQL, Trivy, SBOM und Dependabot auf GitHub (Abschnitte 5 und 6)                                                                                                                                                                                                          |
| **Testen**               | die Stufen und wo jede läuft; dass jede Prüfung fehlschlagen kann                                                                      | [Vitest](https://vitest.dev/), [Playwright](https://playwright.dev/), [Bruno](https://www.usebruno.com/)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Abschnitt 7, [ADR-031](./ADRs/ADR-031-checks-must-assert.md)                                                                                                                                                                                                                                                       |
| **Review und Merge**     | erforderliche Prüfungen, Freigaben, Code-Owner, Merge-Methode                                                                          | [Pull Requests](https://docs.github.com/en/pull-requests), [Rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets), [CODEOWNERS](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners), [Merge Queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue), [Claude Code GitHub Actions](https://docs.anthropic.com/en/docs/claude-code/github-actions) | zwei erforderliche Prüfungen, aufgelöste Review-Threads, Squash-Merge (Abschnitt 4)                                                                                                                                                                                                                                |
| **Ausliefern**           | wie CI die Cloud ohne gespeicherte Passwörter erreicht; wie Builds und Releases nachgewiesen werden                                    | [GitHub Actions](https://docs.github.com/en/actions), [OIDC](https://docs.github.com/en/actions/security-for-github-actions/security-hardening-your-deployments/about-security-hardening-with-openid-connect), [Artefakt-Attestierungen](https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations/using-artifact-attestations-to-establish-provenance-for-builds), [SLSA](https://slsa.dev/), [release-please](https://github.com/googleapis/release-please), [semantic-release](https://semantic-release.gitbook.io/)                                                               | OIDC auf `main`, `release.yml`; Attestierungen und SLSA noch nicht (Abschnitte 6.5 und 8)                                                                                                                                                                                                                          |
| **Den Prozess messen**   | das Rahmenwerk, an dem Sie den SDLC messen, und wie oft                                                                                | [NIST SSDF (SP 800-218)](https://csrc.nist.gov/pubs/sp/800/218/final), [OWASP SAMM](https://owaspsamm.org/), [OpenSSF Scorecard](https://scorecard.dev/)                                                                                                                                                                                                                                                                                                                                                                                                                                                               | die [Quality Gates](./quality-gates.md) und die Sicherheitsberichte                                                                                                                                                                                                                                                |
| **Die KI steuern**       | welche KI das Produkt enthält und welche KI den Code schreibt; die Risiken beider                                                      | [EU-KI-Verordnung (Verordnung (EU) 2024/1689)](https://eur-lex.europa.eu/eli/reg/2024/1689/oj), [NIST AI RMF](https://www.nist.gov/itl/ai-risk-management-framework), [ISO/IEC 42001](https://www.iso.org/standard/42001), [OWASP Top 10 für LLM-Anwendungen](https://genai.owasp.org/llm-top-10/)                                                                                                                                                                                                                                                                                                                     | die Abfrage in natürlicher Sprache verweigert das Lesen der Identität einer Patientin oder eines Patienten, sofern die UI es nicht erlaubt ([`api-conventions.md`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/.claude/rules/api-conventions.md)); den KI-Autor behandelt das Begleitdokument |

### 12.2 Spezifikationsgetriebene Entwicklung in der Praxis

Eine Spezifikation wird vor dem Code geschrieben und liegt im Repository, sodass eine Person und
ein Agent denselben Text lesen. [Spec Kit](https://github.com/github/spec-kit) benennt die Schritte: **specify** (was und
warum, mit Akzeptanzkriterien), **plan** (wie, innerhalb der Rahmenbedingungen des
Projekts), **tasks** (kleine, prüfbare Schritte), **implement**. Unabhängig vom
Werkzeug ist die Spezifikation gut, wenn:

- jedes Akzeptanzkriterium durch einen Test oder einen manuellen Schritt mit einem
  Link geprüft werden kann;
- sie benennt, was nicht zum Umfang gehört;
- sie auf die ADRs verweist, auf die sie sich stützt, und sagt, wann ein neues nötig ist;
- die dauerhaften Anweisungen des Agents ([`CLAUDE.md`](../CLAUDE.md), [`AGENTS.md`](https://agents.md/), Regeldateien)
  enthalten, was für jede Änderung gilt, sodass die Spezifikation nur diese eine enthält.

Dieses Repository verwendet Spec Kit nicht. Dieselben Schritte stehen im Issue (was,
warum, Akzeptanzkriterien, offene Aufgaben), im ADR (die Entscheidung), in der Planungsdatei
(der Plan) und in `CLAUDE.md` mit `.claude/rules/` (die Rahmenbedingungen).

### 12.3 Wohin jedes Gespräch gehört

| Es ist …                             | Gehört in                                                | Endet als                                     |
| ------------------------------------ | -------------------------------------------------------- | --------------------------------------------- |
| eine Frage, eine Idee, ein Vergleich | eine Discussion                                          | eine Antwort oder ein Issue                   |
| eine schwer umkehrbare Entscheidung  | ein ADR, vorgeschlagen in einem PR                       | angenommen, abgelehnt oder abgelöst           |
| etwas zu tun                         | ein Issue mit Akzeptanzkriterien und Aufgaben            | geschlossen durch einen PR, mit Testschritten |
| die Änderung selbst                  | ein Pull Request, der sein Issue und seine ADRs verlinkt | ein Squash-Merge bei Grün                     |
| was nach dem Merge geschah           | der Workflow-Lauf, das Release, das Issue                | Nachweise, die jede Person öffnen kann        |

### 12.4 Wo Sie anfangen

In dieser Reihenfolge, jeweils höchstens ein Tag Arbeit:

1. Ein Ruleset auf `main`: Pull Request erforderlich, eine erforderliche Prüfung ohne
   Pfadfilter, kein Force-Push.
2. pre-commit mit Formatierung, Typprüfungen und einem Secret-Scan, und dieselben
   Hooks erneut in jener erforderlichen Prüfung ausgeführt.
3. Discussions eingeschaltet, Issue-Vorlagen, Labels für Typ und Priorität.
4. Eine ADR-Vorlage und ein erstes ADR: wie Sie entscheiden.
5. Dauerhafte Anweisungen für den KI-Autor ([`CLAUDE.md`](../CLAUDE.md) oder [`AGENTS.md`](https://agents.md/)) und
   die Regeln, die er befolgen muss.
6. [CodeQL](https://docs.github.com/en/code-security/code-scanning/introduction-to-code-scanning/about-code-scanning-with-codeql), [Dependabot](https://docs.github.com/en/code-security/dependabot) oder [Renovate](https://docs.renovatebot.com/) und eine [SBOM](https://cyclonedx.org/).
7. Eine Spezifikationsvorlage für Features: Akzeptanzkriterien und Abgrenzung des Umfangs.
8. Ein Release-Workflow, dann Herkunftsnachweise (Attestierungen, [SLSA](https://slsa.dev/)) für das, was Sie ausliefern.

---

## Referenzen

- [`CLAUDE.md`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/CLAUDE.md): Befehle, Aufbau, die wichtigsten Stolpersteine.
- [`.pre-commit-config.yaml`](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/.pre-commit-config.yaml) und [`.github/workflows/`](https://github.com/ma3u/MinimumViableHealthDataspacev2/tree/main/.github/workflows).
- [`.claude/rules/`](https://github.com/ma3u/MinimumViableHealthDataspacev2/tree/main/.claude/rules): Codestil, Tests, API-Konventionen.
- [Integrationstests über die APIs](developer/api-integration-tests.md) · [Der Stack und die Entwicklungsumgebung](developer/stack-and-environment.md) · [Quality Gates](./quality-gates.md) · [Gotchas](./gotchas.md)
- [ADR-008, Teststrategie](./ADRs/ADR-008-testing-strategy.md) · [ADR-026, tokeneffiziente Planung](./ADRs/ADR-026-token-efficient-planning-structure.md) · [ADR-031, Prüfungen müssen etwas zusichern](./ADRs/ADR-031-checks-must-assert.md) · [ADR-032, die nach Personas geordnete API-Sammlung](./ADRs/ADR-032-persona-organised-api-collection.md)
- [Planungsindex](./planning/index.md) · [`docs/planning-health-dataspace-v2.md`](./planning-health-dataspace-v2.md)
