/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { notFound } from "next/navigation";
import { PublishedDocPage } from "@/components/docs/PublishedDoc";
import { docsInSection, findDoc } from "@/lib/docs/published-docs";

export const dynamicParams = false;

export function generateStaticParams() {
  return docsInSection("klarbefund").map((d) => ({ slug: d.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const doc = findDoc("klarbefund", (await params).slug);
  return doc ? { title: doc.title, description: doc.summary } : {};
}

export default async function KlarbefundDocPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const doc = findDoc("klarbefund", (await params).slug);
  if (!doc) notFound();
  return (
    <PublishedDocPage
      doc={doc}
      backHref="/docs/klarbefund"
      backLabel="Klarbefund"
      lastUpdatedPage="/docs/klarbefund/[slug]"
    />
  );
}
