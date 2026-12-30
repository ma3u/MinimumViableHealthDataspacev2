/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import Link from "next/link";
import { ArrowLeft, ChartGantt, ExternalLink } from "lucide-react";
import { DocsLastUpdated } from "@/components/docs/DocsLastUpdated";
import { LinkedText } from "@/components/docs/LinkedText";
import RoadmapTimeline from "@/components/docs/RoadmapTimeline";
import {
  DISCUSSIONS,
  EPICS,
  ISSUE_PROGRESS,
  ITEMS,
  LANES,
  NEXT,
  REPO,
  ROADMAP_PLANNED_ON,
  ROADMAP_PROJECT,
  SRC,
  STATUS_LABEL,
  WAITING,
  ehdsArt,
  epicPercent,
  epicStatus,
  epicTaskId,
  epicWindow,
  issuePercent,
  issueUrl,
  itemEpic,
  type LaneId,
  type RoadmapEpic,
  type RoadmapItem,
} from "@/lib/docs/roadmap";
import { T } from "@/lib/i18n/translate";

export const metadata = {
  title: "Roadmap",
  description:
    "The roadmap to 2031 as an interactive timeline: the dates of the EHDS Regulation and its implementing acts, the EUDI and Business Wallets, Simpl-Open, the epics every open issue belongs to, and the drivers behind them.",
};

/** A link in a text, opened in a new tab. */
function inlineLink(href: string) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-(--accent) underline"
    />
  );
}

/** The six drivers, each with the sources it rests on. Titles, texts and
 *  link labels are keys of the docsCommon dictionary (ADR-071); a part of a
 *  text in <tag>...</tag> links to tags[tag], deep to the article, section,
 *  release or file it cites. */
const DRIVERS: {
  title: string;
  text: string;
  tags: Record<string, string>;
  links: { label: string; href: string }[];
}[] = [
  {
    title: "The EHDS Regulation, to 2031",
    text: "Regulation (EU) 2025/327 applies in stages (<art>Art. 105</art>): generally from 26 March 2027, secondary use in full from 26 March 2029, further data categories from 26 March 2031. The 2026 implementing acts turn articles into specifications: dataset descriptions (<a98>2026/2098</a98>), cross-border identification and authentication of persons and health professionals, with assurance levels (<a99>2026/2099</a99>), MyHealth@EU (<a83>2026/2083</a83>).",
    tags: {
      art: ehdsArt(105),
      a98: SRC.a2098,
      a99: SRC.a2099,
      a83: SRC.a2083,
    },
    links: [
      { label: "Regulation (EU) 2025/327", href: SRC.ehds },
      { label: "2026/2098", href: SRC.a2098 },
      { label: "2026/2099", href: SRC.a2099 },
      { label: "2026/2083", href: SRC.a2083 },
      {
        label: "The Commission's EHDS page",
        href: "https://health.ec.europa.eu/ehealth-digital-health-and-care/european-health-data-space-regulation-ehds_en",
      },
      {
        label: "TEHDAS2 guidance",
        href: "https://tehdas.eu/results-by-user-group/",
      },
      { label: "What the hub implements", href: "/docs/ehds" },
    ],
  },
  {
    title: "Simpl, the EU's data space middleware",
    text: "Simpl-Open is the Commission's open-source middleware for European data spaces; the EHDS secondary-use data space is one of the six data spaces of <w1>Simpl-Live wave 1</w1>. The hub meets it as a connector outside its agent, over <dsp>DSP</dsp> and <dcp>DCP</dcp>, and keeps the health rules in its own extension (<adr>ADR-064</adr>).",
    tags: {
      w1: SRC.simplWave1,
      dsp: SRC.dsp,
      dcp: SRC.dcp,
      adr: SRC.adr064,
    },
    links: [
      {
        label: "Simpl programme",
        href: "https://simpl-programme.ec.europa.eu/",
      },
      { label: "Development status", href: SRC.simplStatus },
      {
        label: "Gap analysis",
        href: `${REPO}/blob/main/docs/simpl-ehds-gap-analysis.md`,
      },
      { label: "ADR-064", href: SRC.adr064 },
    ],
  },
  {
    title: "eIDAS 2.0: the EUDI Wallet and the Business Wallet",
    text: "<eidas>eIDAS 2.0</eidas> obliges every Member State to offer a wallet. <a99>2026/2099, Art. 4(2)</a99> asks, for an online request through MyHealth@EU, for electronic identification means under eIDAS at assurance level substantial from 26 March 2027 and high from 26 March 2030; it does not single out the EUDI Wallet. The German wallet <dyou>d-you</dyou> starts on 2 January 2027. The <ebw>European Business Wallet</ebw>, provisionally agreed on 11 December 2026 and not yet adopted, lets a person act for an organisation, as a researcher applying for a permit does.",
    tags: {
      eidas: SRC.eidas,
      a99: `${SRC.a2099}#004.002`,
      dyou: SRC.dyou,
      ebw: SRC.businessWallet,
    },
    links: [
      { label: "Regulation (EU) 2024/1183", href: SRC.eidas },
      {
        label: "Architecture and Reference Framework",
        href: "https://github.com/eu-digital-identity-wallet/eudi-doc-architecture-and-reference-framework",
      },
      {
        label: "OpenID4VP 1.0",
        href: "https://openid.net/specs/openid-4-verifiable-presentations-1_0.html",
      },
      {
        label: "HAIP 1.0",
        href: "https://openid.net/specs/openid4vc-high-assurance-interoperability-profile-1_0.html",
      },
      { label: "d-you", href: SRC.dyou },
      { label: "European Business Wallet", href: SRC.businessWallet },
      { label: "ADR-065", href: SRC.adr065 },
    ],
  },
  {
    title: "Health standards: HL7 FHIR, OMOP, HealthDCAT-AP",
    text: "<fhir>HL7 FHIR R4</fhir> with the HL7 Europe guides carries the record and the European exchange format; <omop>OMOP CDM 5.4</omop> is the research model. <a98>2026/2098</a98> points dataset descriptions to the latest HealthDCAT-AP release without naming a number; the hub follows <r8>Release 9</r8>, the release that address led to when it was checked on 2026-12-22 (<adr>ADR-117</adr>).",
    tags: {
      fhir: SRC.fhir,
      omop: SRC.omop,
      a98: `${SRC.a2098}#anx_1`,
      r8: SRC.healthDcatR9,
      adr: `${SRC.adr117}?plain=1#L43-L54`,
    },
    links: [
      { label: "HL7 FHIR R4", href: SRC.fhir },
      { label: "HL7 Europe", href: "https://hl7.eu/fhir/" },
      { label: "Xt-EHR", href: "https://www.xt-ehr.eu/" },
      { label: "OMOP CDM", href: SRC.omop },
      { label: "HealthDCAT-AP Release 9", href: SRC.healthDcatR9 },
      { label: "ADR-117", href: SRC.adr117 },
    ],
  },
  {
    title: "Eclipse Dataspace: DSP, DCP and DPS",
    text: "The Dataspace Protocol came from IDSA and is standardised by the Eclipse Dataspace Working Group. <dsp>DSP</dsp> negotiates contracts and transfers, <dcp>DCP</dcp> proves identity with verifiable credentials, <dps>Data Plane Signaling</dps> lets the control plane start and stop a data plane. <simpl>Simpl-Open runs Eclipse EDC too</simpl>, so these are where the two meet.",
    tags: {
      dsp: SRC.dsp,
      dcp: SRC.dcp,
      dps: SRC.dps,
      simpl: SRC.simplArchitecture,
    },
    links: [
      { label: "Dataspace Protocol", href: SRC.dsp },
      { label: "Decentralized Claims Protocol", href: SRC.dcp },
      { label: "Data Plane Signaling", href: SRC.dps },
      { label: "Eclipse Dataspace", href: "https://dataspace.eclipse.org/" },
      { label: "IDSA", href: "https://internationaldataspaces.org/" },
      { label: "Eclipse EDC", href: SRC.edc },
    ],
  },
  {
    title: "Apache Iceberg and the lakehouse formats",
    text: "Open table formats are how the large data platforms store analytical data. In the hub they belong inside the secure processing environment: OMOP as Iceberg tables behind a REST catalog, with storage credentials handed out only under a valid agreement. That is the spike <i649>#649</i649>, under <i716>#716</i716>.",
    tags: { i649: issueUrl(649), i716: issueUrl(716) },
    links: [
      { label: "Apache Iceberg", href: "https://iceberg.apache.org/" },
      { label: "Apache Parquet", href: "https://parquet.apache.org/" },
      { label: "Apache Arrow", href: "https://arrow.apache.org/" },
      { label: "Spike #649", href: issueUrl(649) },
    ],
  },
];

/** A lane's label by its id. */
const laneLabel = (id: LaneId) => LANES.find((l) => l.id === id)!.label;

/** Items by priority, then by start, then by number. */
const byPriority = (items: readonly RoadmapItem[]) =>
  [...items].sort(
    (a, b) =>
      a.priority.localeCompare(b.priority) ||
      a.start.localeCompare(b.start) ||
      a.issue - b.issue,
  );

/** A bar filled as far as the work is done, with the number beside it. */
function Progress({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span
        aria-hidden="true"
        className="inline-block h-2 w-14 overflow-hidden rounded-full border border-(--border-ui) bg-(--surface-2)"
      >
        <span
          className="block h-full bg-(--accent)"
          style={{ width: `${value}%` }}
        />
      </span>
      {value}%
    </span>
  );
}

/** One line of the "What comes next" lists: the issue, what it is and why now. */
function NextIssue({ issue, why }: { issue: number; why: string }) {
  const item = ITEMS.find((i) => i.issue === issue)!;
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
      <div className="min-w-0 flex-1 basis-72">
        <a
          href={issueUrl(issue)}
          target="_blank"
          rel="noopener noreferrer"
          className="text-(--accent) underline"
        >
          #{issue}
        </a>{" "}
        <LinkedText area="docsCommon" text={item.title} links={item.links} />
        <span className="block text-(--text-secondary)">
          <T area="docsCommon">{why}</T>
        </span>
      </div>
      <Progress value={issuePercent(issue)} />
    </div>
  );
}

/** One epic's items: issue, what, priority, status, window; the lane under
 *  the note. */
function ItemTable({ items }: { items: readonly RoadmapItem[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[48rem] table-fixed text-sm">
        <colgroup>
          <col className="w-16" />
          <col />
          <col className="w-20" />
          <col className="w-28" />
          <col className="w-32" />
          <col className="w-56" />
        </colgroup>
        <thead>
          <tr className="text-left text-(--text-secondary) border-b border-(--border)">
            <th className="py-1 pr-3 font-medium">
              <T area="docsCommon">{"Issue"}</T>
            </th>
            <th className="py-1 pr-3 font-medium">
              <T area="docsCommon">{"What"}</T>
            </th>
            <th className="py-1 pr-3 font-medium">
              <T area="docsCommon">{"Priority"}</T>
            </th>
            <th className="py-1 pr-3 font-medium">
              <T area="docsCommon">{"Status"}</T>
            </th>
            <th className="py-1 pr-3 font-medium">
              <T area="docsCommon">{"Progress"}</T>
            </th>
            <th className="py-1 pr-3 font-medium">
              <T area="docsCommon">{"Window"}</T>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.issue} className="border-b border-(--border) align-top">
              <td className="py-1.5 pr-3">
                <a
                  href={issueUrl(i.issue)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-(--accent) underline"
                >
                  #{i.issue}
                </a>
              </td>
              <td className="py-1.5 pr-3">
                <LinkedText area="docsCommon" text={i.title} links={i.links} />
                <span className="block text-xs text-(--text-secondary)">
                  <LinkedText area="docsCommon" text={i.note} links={i.links} />
                </span>
                <span className="block text-xs text-(--text-secondary)">
                  <T area="docsCommon">{laneLabel(i.lane)}</T>
                </span>
              </td>
              <td className="py-1.5 pr-3">{i.priority}</td>
              <td className="py-1.5 pr-3">
                <T area="docsCommon">{STATUS_LABEL[i.status]}</T>
              </td>
              <td className="py-1.5 pr-3">
                <Progress value={issuePercent(i.issue)} />
              </td>
              <td className="py-1.5 pr-3 whitespace-nowrap">
                <T area="docsCommon" vars={{ start: i.start, end: i.end }}>
                  {"{start} to {end}"}
                </T>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** An epic's open issues without a bar of their own: how far each is. The
 *  titles are the issues' own, in English as on GitHub. */
function OtherIssues({ e }: { e: RoadmapEpic }) {
  const rows = [
    ...(["P1", "P2", "P3"] as const).flatMap((p) =>
      e.open[p].map((n) => ({ n, p: p as string })),
    ),
    ...Object.entries(e.nested ?? {}).flatMap(([parent, list]) =>
      list.map((n) => ({ n, p: `#${parent}` })),
    ),
  ].filter(({ n }) => !ITEMS.some((i) => i.issue === n));
  if (!rows.length) return null;
  return (
    <div className="mb-3">
      <p className="text-xs font-medium text-(--text-secondary) mb-1">
        <T area="docsCommon">{"Its other open issues"}</T>
      </p>
      <ul className="text-sm">
        {rows.map(({ n, p }) => (
          <li
            key={n}
            className="flex flex-wrap items-baseline gap-x-3 border-b border-(--border) py-1.5"
          >
            <a
              href={issueUrl(n)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-(--accent) underline"
            >
              #{n}
            </a>
            <span lang="en" className="min-w-0 flex-1 basis-60">
              {ISSUE_PROGRESS[n]?.title}
            </span>
            <span className="text-xs">{p}</span>
            <span className="w-24 text-xs">
              <T area="docsCommon">
                {STATUS_LABEL[ISSUE_PROGRESS[n]?.status ?? "planned"]}
              </T>
            </span>
            <Progress value={issuePercent(n)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** An epic: how much is done, its dated items, its other issues, its link. */
function EpicCard({
  e,
  items,
}: {
  e: RoadmapEpic;
  items: readonly RoadmapItem[];
}) {
  const w = epicWindow(e);
  const total =
    e.open.P1.length + e.open.P2.length + e.open.P3.length + e.done.length;
  return (
    <article
      id={epicTaskId(e.issue)}
      data-testid="roadmap-epic"
      className="border border-(--border) rounded-xl p-5"
    >
      <p className="text-xs text-(--text-secondary)">
        <T area="docsCommon">{"Epic"}</T> #{e.issue} ·{" "}
        <T area="docsCommon">{LANES.find((l) => l.id === e.lane)!.label}</T>
      </p>
      <h3 className="font-semibold mt-1 mb-2">
        <T area="docsCommon">{e.title}</T>
      </h3>
      <p className="mb-2 flex flex-wrap gap-1 text-xs">
        <span className="rounded-full border border-(--border-ui) px-2">
          {e.priority}
        </span>
        <span className="rounded-full border border-(--border-ui) px-2">
          <T area="docsCommon">{STATUS_LABEL[epicStatus(e)]}</T>
        </span>
        <span className="rounded-full border border-(--border-ui) px-2">
          <T area="docsCommon" vars={w}>
            {"{start} to {end}"}
          </T>
        </span>
        <span className="rounded-full border border-(--border-ui) px-2">
          <T area="docsCommon" vars={{ done: e.done.length, total }}>
            {"{done} of {total} done"}
          </T>
        </span>
        <Progress value={epicPercent(e)} />
      </p>
      <p className="text-sm text-(--text-secondary) mb-3">
        <LinkedText area="docsCommon" text={e.note} links={e.links} />
      </p>
      {items.length > 0 && (
        <div className="mb-3">
          <p className="text-xs font-medium text-(--text-secondary) mb-1">
            <T area="docsCommon">{"Its dated items"}</T>
          </p>
          <ItemTable items={items} />
        </div>
      )}
      <OtherIssues e={e} />
      {e.done.length > 0 && (
        <p className="mb-3 flex flex-wrap gap-x-2 text-sm">
          <span className="font-medium">
            <T area="docsCommon">{"Done"}</T>
          </span>
          {e.done.map((n) => (
            <a
              key={n}
              href={issueUrl(n)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-(--accent) underline line-through"
            >
              #{n}
            </a>
          ))}
        </p>
      )}
      <a
        href={issueUrl(e.issue)}
        target="_blank"
        rel="noopener noreferrer"
        className="text-sm text-(--accent) underline inline-flex items-center gap-1"
      >
        <T area="docsCommon" vars={{ n: e.issue }}>
          {"Open epic #{n}"}
        </T>{" "}
        <ExternalLink size={11} aria-hidden="true" />
      </a>
    </article>
  );
}

export default function RoadmapDocsPage() {
  return (
    <div className="max-w-6xl mx-auto px-6 py-12">
      <Link
        href="/docs"
        className="inline-flex items-center gap-1 text-sm text-(--text-secondary) hover:text-(--text-primary) mb-6"
      >
        <ArrowLeft size={14} /> <T area="docsCommon">{"Back to Docs"}</T>
      </Link>

      <div className="mb-6">
        <h1 className="text-3xl font-bold mb-2 inline-flex items-center gap-2">
          <ChartGantt size={28} aria-hidden="true" />{" "}
          <T area="nav">{"Roadmap"}</T>
        </h1>
        <DocsLastUpdated page="/docs/roadmap" />
        <p className="text-(--text-secondary) text-lg">
          <T
            area="docsCommon"
            vars={{ date: ROADMAP_PLANNED_ON }}
            tags={{
              e: inlineLink(ehdsArt(105)),
              a: inlineLink(issueUrl(725)),
            }}
          >
            {
              "The roadmap to 2031, set by the dates of the <e>EHDS Regulation</e> and its implementing acts, the EUDI and Business Wallets and Simpl-Open. The diamonds are dates set by law or by the programmes; the bars show the work itself, filled as far as it was done on {date}. P1 is due by 26 March 2027, P2 by 26 March 2029; the work is planned well before. The plan is <a>#725</a>."
            }
          </T>
        </p>
        <p className="text-(--text-secondary) mt-2">
          <T area="docsCommon" tags={{ p: inlineLink(ROADMAP_PROJECT) }}>
            {
              "The plan is edited in the <p>GitHub Project</p>: drag a bar in its Roadmap view, or change a start, a target, a priority or a status. This page draws the same plan with its notes and sources."
            }
          </T>
        </p>
        <p className="text-(--text-secondary) mt-2">
          <T
            area="docsCommon"
            tags={{ e: inlineLink(`${ROADMAP_PROJECT}/views/6`) }}
          >
            {
              "Every open issue belongs to an <e>epic</e>, a parent issue on GitHub with the work as its sub-issues. An issue's percentage is the share of its tasks found done in the code; an epic's is the average of its issues, the closed ones in full."
            }
          </T>
        </p>
      </div>

      <section aria-labelledby="chart">
        <h2 id="chart" className="text-xl font-semibold mb-2">
          <T area="docsCommon">{"The chart"}</T>
        </h2>
        <ul className="flex flex-wrap gap-4 text-xs text-(--text-secondary) mb-2">
          <li>
            <T area="docsCommon">{"Dashed border: planned"}</T>
          </li>
          <li>
            <T area="docsCommon">{"Blue fill: the share already done"}</T>
          </li>
          <li>
            <T area="docsCommon">{"Red border: waits for someone else"}</T>
          </li>
          <li>
            <T area="docsCommon">{"Grey bar: done"}</T>
          </li>
          <li>
            <T area="docsCommon">{"Hatched bar: an epic"}</T>
          </li>
          <li>
            <T area="docsCommon">{"Diamond: a fixed date"}</T>
          </li>
          <li>
            <T area="docsCommon">{"Red line: today"}</T>
          </li>
        </ul>
        <RoadmapTimeline />
      </section>

      <section aria-labelledby="next" className="mt-10">
        <h2 id="next" className="text-xl font-semibold mb-2">
          <T area="docsCommon">{"What comes next"}</T>
        </h2>
        <p className="text-(--text-secondary) mb-3">
          <T area="docsCommon">
            {
              "The next issues, in the order to work on them. First what has a date, then what the later ones build on."
            }
          </T>
        </p>
        <ol className="text-sm">
          {NEXT.map((n, k) => (
            <li
              key={n.issue}
              className="flex gap-3 border-b border-(--border) py-2"
            >
              <span aria-hidden="true" className="w-5 shrink-0 font-semibold">
                {k + 1}
              </span>
              <NextIssue {...n} />
            </li>
          ))}
        </ol>
        <h3 className="font-semibold mt-5 mb-1">
          <T area="docsCommon">{"Waiting for others"}</T>
        </h3>
        <ul className="text-sm">
          {WAITING.map((n) => (
            <li
              key={n.issue}
              className="flex border-b border-(--border) py-2 pl-8"
            >
              <NextIssue {...n} />
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="drivers" className="mt-10">
        <h2 id="drivers" className="text-xl font-semibold mb-4">
          <T area="docsCommon">{"What drives it"}</T>
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {DRIVERS.map((d) => (
            <article
              key={d.title}
              className="border border-(--border) rounded-xl p-5"
            >
              <h3 className="font-semibold mb-2">
                <T area="docsCommon">{d.title}</T>
              </h3>
              <p className="text-sm text-(--text-secondary) mb-3">
                <LinkedText area="docsCommon" text={d.text} links={d.tags} />
              </p>
              <ul className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
                {d.links.map((l) => (
                  <li key={l.href}>
                    {l.href.startsWith("/") ? (
                      <Link href={l.href} className="text-(--accent) underline">
                        <T area="docsCommon">{l.label}</T>
                      </Link>
                    ) : (
                      <a
                        href={l.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-(--accent) underline inline-flex items-center gap-1"
                      >
                        <T area="docsCommon">{l.label}</T>{" "}
                        <ExternalLink size={11} aria-hidden="true" />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <section aria-labelledby="epics" className="mt-10">
        <h2 id="epics" className="text-xl font-semibold mb-4">
          <T area="docsCommon">{"Epics and items"}</T>
        </h2>
        <div className="flex flex-col gap-4">
          {EPICS.map((e) => (
            <EpicCard
              key={e.issue}
              e={e}
              items={byPriority(
                ITEMS.filter((i) => itemEpic(i)?.issue === e.issue),
              )}
            />
          ))}
          {(() => {
            const items = byPriority(ITEMS.filter((i) => !itemEpic(i)));
            if (items.length === 0) return null;
            return (
              <article
                id="closed-before-the-epics"
                className="border border-(--border) rounded-xl p-5"
              >
                <h3 className="font-semibold mb-1">
                  <T area="docsCommon">{"Closed before the epics"}</T>
                </h3>
                <p className="text-xs text-(--text-secondary) mb-2">
                  <T area="docsCommon">
                    {
                      "Done before every open issue was given an epic on 2026-11-08."
                    }
                  </T>
                </p>
                <ItemTable items={items} />
              </article>
            );
          })()}
        </div>
      </section>

      <section aria-labelledby="discussions" className="mt-10">
        <h2 id="discussions" className="text-xl font-semibold mb-2">
          <T area="docsCommon">{"Discussions"}</T>
        </h2>
        <p className="text-(--text-secondary) mb-4">
          <T area="docsCommon">
            {
              "Every open discussion on GitHub, and the issues it led to. A question without an issue is not planned work yet: add your view there."
            }
          </T>
        </p>
        {(
          [
            ["Led to work", DISCUSSIONS.filter((d) => d.issues.length)],
            [
              "Open questions, no issue yet",
              DISCUSSIONS.filter((d) => !d.issues.length && !d.process),
            ],
            [
              "How the project works",
              DISCUSSIONS.filter((d) => !d.issues.length && d.process),
            ],
          ] as const
        ).map(([title, list]) => (
          <div key={title} className="mb-5">
            <h3 className="font-semibold mb-1">
              <T area="docsCommon">{title}</T>
            </h3>
            <ul className="text-sm">
              {list.map((d) => (
                <li
                  key={d.number}
                  className="flex flex-wrap items-baseline gap-x-3 border-b border-(--border) py-1.5"
                >
                  <a
                    href={`${REPO}/discussions/${d.number}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    lang="en"
                    className="min-w-0 flex-1 basis-72 text-(--accent) underline"
                  >
                    {d.title}
                  </a>
                  <span className="flex flex-wrap gap-x-2">
                    {d.issues.map((n) => (
                      <a
                        key={n}
                        href={issueUrl(n)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-(--accent) underline"
                      >
                        #{n}
                      </a>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}
