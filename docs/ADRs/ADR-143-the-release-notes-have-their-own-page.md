# ADR-143: The release notes have their own page

Date: 2026-12-31

**Status:** Accepted (2026-12-31)
**Relates to:** [ADR-075](ADR-075-a-minor-release-every-month.md) (replaces where its decision 4 puts the release list), [ADR-071](ADR-071-the-documentation-follows-the-language-picker.md) (the five languages), [ADR-082](ADR-082-the-site-search-is-pagefind-built-from-the-sources.md) (the site search)

## Context

ADR-075 makes every release a pull request that adds a one-line highlight, in five languages, to the
release list of the developer guide (`ui/src/app/docs/developer/page.tsx`). Its consequences say
that the list grows by one entry a month and that older entries stay on the page.

The developer guide has a limit of its own. A test keeps it under 1,200 words
(`ui/__tests__/unit/pages/docs-pages.test.tsx`, "stays short enough to read in one go"): the guide
was 5,666 words once, and details belong in the documents it links to.

The two collide. On 2026-12-31 the guide had 1,192 words, about 130 of them in the release list. The
line for v2.3.0 brought it to 1,232, so the release pull request could not pass. Every later release adds
another 25 to 40 words.

## Decision

1. **The release notes are a page of their own**, `/docs/developer/releases`
   (`ui/src/app/docs/developer/releases/page.tsx`): one line per release, newest first, each version
   linking to its GitHub Release with the full list of changes.
2. **The developer guide keeps its "Release Notes" heading** with one sentence that links to the
   page, so `/docs/developer#releases` still lands where it did.
3. **A release pull request** (ADR-075, decision 4) changes the version, the root of the lockfile
   and one line on the new page, in all five languages. It no longer touches the developer guide.
   A test checks that the newest line is the version in `ui/package.json`.
4. **The guide's limit of 1,200 words stays.**
5. The page is in the site search and the sitemap (`ui/src/content/site-pages.json`), has its own
   "last updated" date (`scripts/gen-docs-facts.py`) and is checked by the accessibility suite
   (`ui/__tests__/e2e/journeys/27-wcag-accessibility.spec.ts`).

## Consequences

- The developer guide goes down to 1,075 words and no longer grows with each release.
- The release page grows by a line a month. At twelve lines a year it stays easy to read for years;
  when it no longer is, a later decision can group the lines by year.
- ADR-075 stays in force. Only the place of its list changes, and the older entries still stay,
  on the new page.
- The highlights keep their translations in the `docsDeveloper` area, which covers
  `/docs/developer/**` (ADR-071), so no new area is needed.

## Alternatives considered

- **Raise the limit to about 1,300 words.** Reached again within about three months. A limit that
  moves every quarter no longer keeps the guide short.
- **Keep only the latest releases on the guide.** Loses the history ADR-075 keeps, and every
  release pull request would also have to delete a line.
- **Link to the GitHub Releases only.** Their notes are a commit log in English, not one line in
  five languages that a reader takes in at a glance.
