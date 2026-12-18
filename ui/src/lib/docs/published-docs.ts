/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import data from "@/content/published-docs.json";

/** A section of the published documentation, one route under /docs each. */
export type DocSection =
  | "security"
  | "klarbefund"
  | "operations"
  | "ehds"
  | "developer";

export interface PublishedDoc {
  section: DocSection;
  slug: string;
  title: string;
  summary: string;
  /** Path of the source file in the repository. */
  source: string;
  markdown: string;
}

export const REPO_URL =
  "https://github.com/ma3u/MinimumViableHealthDataspacev2";

/** Every document copied from docs/ by scripts/gen-docs-content.py, in
 *  index order. */
export const publishedDocs: PublishedDoc[] = data.docs as PublishedDoc[];

export function docsInSection(section: DocSection): PublishedDoc[] {
  return publishedDocs.filter((d) => d.section === section);
}

export function findDoc(
  section: DocSection,
  slug: string,
): PublishedDoc | undefined {
  return publishedDocs.find((d) => d.section === section && d.slug === slug);
}

/** What a section page's cards show of a document; the Markdown stays on
 *  the server. */
export type DocCard = Pick<
  PublishedDoc,
  "section" | "slug" | "title" | "summary"
>;

export function docCards(docs: readonly PublishedDoc[]): DocCard[] {
  return docs.map(({ section, slug, title, summary }) => ({
    section,
    slug,
    title,
    summary,
  }));
}
