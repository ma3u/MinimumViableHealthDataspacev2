/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";

import Link from "next/link";
import {
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Bot,
  Building2,
  FileCheck,
  FlaskConical,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  KeyRound,
  LayoutDashboard,
  Lightbulb,
  ListChecks,
  Moon,
  PencilLine,
  Rocket,
  Target,
  Upload,
  UserCheck,
  UserRound,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import facts from "@/app/docs/docs-facts.json";
import { DocsLastUpdated } from "@/components/docs/DocsLastUpdated";
import { StepsPicture, type Actor } from "@/components/docs/StepsPicture";
import { T, useT } from "@/lib/i18n/translate";

// The guide a person reads first: the picture, the start, the way of a change.
// Details live in the documents it links to, not here.

const REPO = "https://github.com/ma3u/MinimumViableHealthDataspacev2";
const PAGES = "https://ma3u.github.io/MinimumViableHealthDataspacev2";
const SETUP_PROMPT =
  "https://gist.github.com/ma3u/09e76d3b604d132673bc4a59b092709a";
const ARTICLE =
  "https://www.linkedin.com/pulse/my-coding-agents-ship-fast-cicd-pipeline-does-matthias-buchhorn-roth-b0ypf/";

const COMMIT_HOOKS = facts.preCommitHooks.filter(
  (h) => h.stage === "pre-commit",
).length;

const LINK = "text-(--accent) underline hover:opacity-80";

/** A link inside a translated sentence: a page of the hub, a file of the
 *  repository, or any other address. <T> fills in the words. */
function to(target: string) {
  if (target.startsWith("/")) return <Link href={target} className={LINK} />;
  return (
    <a
      href={target.startsWith("https://") ? target : `${REPO}/${target}`}
      target="_blank"
      rel="noopener noreferrer"
      className={LINK}
    />
  );
}

function GoalLink({ target, children }: { target: string; children: string }) {
  const className =
    "flex items-center justify-between gap-2 hover:text-(--accent) hover:underline";
  const arrow = (
    <ArrowRight size={14} aria-hidden="true" className="shrink-0" />
  );
  return target.startsWith("/") ? (
    <Link href={target} className={className}>
      {children} {arrow}
    </Link>
  ) : (
    <a
      href={`${REPO}/${target}`}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
    >
      {children} {arrow}
    </a>
  );
}

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="mb-12">
      <h2 id={id} className="text-2xl font-semibold mb-3">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Box({
  icon: Icon,
  title,
  text,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
}) {
  return (
    <div className="flex-1 border border-(--border) rounded-xl p-4 text-center">
      <Icon
        size={26}
        aria-hidden="true"
        className="mx-auto mb-1 text-indigo-700 dark:text-indigo-400"
      />
      <strong className="block text-sm">{title}</strong>
      <span className="text-xs text-(--text-secondary)">{text}</span>
    </div>
  );
}

const Down = () => (
  <ArrowDown
    size={18}
    aria-hidden="true"
    className="mx-auto my-2 text-(--text-secondary)"
  />
);

function Code({ children }: { children: string }) {
  return (
    <pre
      tabIndex={0}
      className="bg-(--surface-2) border border-(--border) rounded-lg p-3 my-2 overflow-x-auto text-xs"
    >
      <code>{children}</code>
    </pre>
  );
}

export default function DeveloperGuidePage() {
  const t = useT("docsDeveloper");
  const p = "text-(--text-secondary) mb-4";
  const b = <strong className="text-(--text-primary)" />;
  const c = (
    <code className="text-xs bg-(--surface-2) px-1 rounded-sm break-words" />
  );
  const who = (kind: Actor) => ({
    kind,
    label: {
      person: t("Person"),
      agent: t("Agent"),
      either: t("Person or agent"),
      machine: t("Automatic"),
    }[kind],
  });

  const folders: [string, string][] = [
    [
      "ui/src/app",
      t("The hub: {pages} pages and {routes} API routes", {
        pages: facts.uiPages.length,
        routes: facts.apiRoutes.length,
      }),
    ],
    ["ui/src/messages", t("Every visible text, in five languages")],
    ["services", t("The Neo4j proxy and the catalogue services")],
    ["neo4j", t("The schema and the sample data of the graph")],
    ["jad", t("Start-up data for the connector and the sign-in")],
    ["scripts", t("Checks, tests and the Azure deployment")],
    ["bruno", t("API requests to try, one folder per role")],
    ["docs", t("Guides, decisions and plans")],
  ];

  const goals: [string, string][] = [
    [t("See the architecture in diagrams"), "/docs/architecture"],
    [
      t("Look up a service, a port or a variable"),
      "/docs/developer/stack-and-environment",
    ],
    [t("Call the API from the browser"), "/docs/developer/api"],
    [
      t("Test the API as a hospital or a researcher"),
      "/docs/developer/api-integration-tests",
    ],
    [
      t("Add a page or an API route"),
      "blob/main/docs/onboarding-guide.md#common-tasks",
    ],
    [
      t("Read about the graph, the databases and the tests"),
      "blob/main/docs/developer-guide.md",
    ],
    [
      t("Write or translate documentation"),
      "/docs/developer/writing-documentation",
    ],
    [t("Find out why something breaks"), "blob/main/docs/gotchas.md"],
    [t("Run the live hub and read its dashboards"), "/docs/operations"],
    [t("Check security and data protection"), "/docs/security"],
    [
      t("Query health data without moving it"),
      "/docs/developer/secure-processing-environment",
    ],
    [t("Bring in openEHR records"), "/docs/developer/openehr-demo"],
    [
      t("Choose cryptography that lasts"),
      "/docs/developer/post-quantum-cryptography",
    ],
    [t("Find a bottleneck under load"), "/docs/developer/edc-1-0-under-load"],
    [t("See what is planned"), "/docs/roadmap"],
  ];

  // One line per release, added with the release itself (ADR-075).
  const releases: [string, string, string][] = [
    [
      "v2.2.0",
      "2026-11-13",
      t(
        "EDC 1.0 (RC6) on Azure, in CI and on the local stack; a second data space with Klarbefund bonus programmes; an interactive roadmap and site search",
      ),
    ],
    [
      "v2.1.0",
      "2026-11-04",
      t(
        "Confidential SPE workspaces that start on demand, EUDI Wallet sign-in, the interface and documentation in five languages, Klarbefund connects to the hub",
      ),
    ],
    [
      "v2.0.0",
      "2026-09-29",
      t(
        "Klarbefund iPhone app, an overview per persona, the access body's tasks, compliance suites that can fail",
      ),
    ],
    [
      "v1.5.0",
      "2026-04-18",
      t(
        "GraphRAG for natural-language queries (GDS, FastRP, reranking), releases published automatically",
      ),
    ],
    [
      "v1.2.0",
      "2026-04-12",
      t(
        "Azure Container Apps deployment, SIMPL-Open gap analysis, nightly demo reset, 14 ADRs, quality gates documentation",
      ),
    ],
    [
      "v1.1.0",
      "2026-04-11",
      t(
        "WCAG 2.2 AA zero violations, ODRL policy enforcement, OWASP/BSI security pentest, 778 Playwright assertions",
      ),
    ],
    [
      "v1.0.0",
      "2026-03-30",
      t(
        "Initial release: 5-layer Neo4j knowledge graph, 127 synthetic patients, DSP 2025-1 + DCP v1.0, 7 personas, GitHub Pages demo",
      ),
    ],
  ];

  return (
    <div className="max-w-5xl mx-auto px-6 py-12">
      <Link
        href="/docs"
        className="inline-flex items-center gap-1 text-sm text-(--text-secondary) hover:text-(--text-primary) mb-6"
      >
        <ArrowLeft size={14} /> {t("Back to Docs")}
      </Link>
      <h1 className="text-3xl font-bold mb-2">{t("Developer Guide")}</h1>
      <DocsLastUpdated page="/docs/developer" />
      <p className="text-(--text-secondary) text-lg mb-10">
        {t(
          "How the hub is built, how you start it, and how a change goes live. The details are one click away.",
        )}
      </p>

      <Section id="system" title={t("The hub in one picture")}>
        <p className={p}>
          <T
            area="docsDeveloper"
            tags={{
              e: to("https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng"),
            }}
          >
            {
              "The hub shows how organisations can share health data under the <e>EHDS Regulation</e>. All patients and organisations in it are fictional."
            }
          </T>
        </p>
        <div className="max-w-3xl mx-auto mb-4" data-testid="system-picture">
          <Box
            icon={UserRound}
            title={t("You")}
            text={t("in the browser or in the iPhone app")}
          />
          <Down />
          <Box
            icon={LayoutDashboard}
            title={t("The hub")}
            text={t("the pages and the API, written in Next.js")}
          />
          <Down />
          <div className="flex flex-col sm:flex-row gap-3">
            <Box
              icon={Waypoints}
              title={t("Knowledge graph")}
              text={t("patients, datasets and permits, in Neo4j")}
            />
            <Box
              icon={ArrowLeftRight}
              title={t("Connector")}
              text={t("agrees contracts and transfers data, with Eclipse EDC")}
            />
            <Box
              icon={KeyRound}
              title={t("Identity")}
              text={t("who you are and what you may see, with Keycloak")}
            />
          </div>
          <Down />
          <Box
            icon={Building2}
            title={t("Other organisations")}
            text={t(
              "hospitals, researchers and authorities, each with its own connector",
            )}
          />
        </div>
        <p className={p}>
          <T
            area="docsDeveloper"
            tags={{
              a: to("/docs/architecture"),
              s: to("/docs/developer/stack-and-environment#glossary"),
            }}
          >
            {
              "The <a>architecture page</a> has the detailed diagrams. The <s>glossary</s> explains every service and abbreviation."
            }
          </T>
        </p>
      </Section>

      <Section id="quick-start" title={t("Start in three steps")}>
        <ol className="space-y-6">
          <li>
            <h3 className="text-lg font-semibold">{t("Look around")}</h3>
            <p className="text-(--text-secondary) text-sm">
              {t(
                "You need Git and Node.js 22 or later. The pages show sample data, so no database is needed.",
              )}
            </p>
            <Code>{`git clone ${REPO}.git
cd MinimumViableHealthDataspacev2/ui
npm install
NEXT_PUBLIC_STATIC_EXPORT=true npm run dev`}</Code>
            <p className="text-(--text-secondary) text-sm">
              <T
                area="docsDeveloper"
                tags={{ c }}
                vars={{
                  url: "http://localhost:3000/MinimumViableHealthDataspacev2",
                }}
              >
                {
                  "Open <c>{url}</c> and pick a person in the user menu to see the hub in another role."
                }
              </T>
            </p>
          </li>
          <li>
            <h3 className="text-lg font-semibold">
              {t("Start the whole hub")}
            </h3>
            <p className="text-(--text-secondary) text-sm">
              {t(
                "You need Docker with 8 GB of memory. The first start builds the connector and loads the sample data, so it takes a while.",
              )}
            </p>
            <Code>{`cd ..   # back to the root of the repository
docker compose -f docker-compose.yml -f docker-compose.jad.yml up -d
./scripts/bootstrap-jad.sh
./jad/seed-all.sh`}</Code>
            <p className="text-(--text-secondary) text-sm">
              <T
                area="docsDeveloper"
                tags={{
                  c,
                  a: to("/docs/developer/stack-and-environment"),
                }}
                vars={{ url: "http://localhost:3003" }}
              >
                {
                  "Open <c>{url}</c> and sign in. Ports, variables and known problems are in <a>the stack and the development environment</a>."
                }
              </T>
            </p>
          </li>
          <li>
            <h3 className="text-lg font-semibold">
              {t("Make your first change")}
            </h3>
            <p className="text-(--text-secondary) text-sm">
              {t(
                "Install the hooks once. They check every commit and every push on your machine.",
              )}
            </p>
            <Code>{`pip install pre-commit
pre-commit install --hook-type pre-commit --hook-type pre-push
git switch -c docs/my-first-change`}</Code>
            <p className="text-(--text-secondary) text-sm">
              <T
                area="docsDeveloper"
                tags={{
                  a: to("blob/main/docs/onboarding-guide.md"),
                  f: to("blob/main/.github/CONTRIBUTING.md"),
                }}
              >
                {
                  "The <a>onboarding guide</a> leads you through your first day. If you contribute from outside, start with <f>the contribution guide</f>."
                }
              </T>
            </p>
          </li>
        </ol>
      </Section>

      <Section id="lifecycle" title={t("From idea to live")}>
        <p className={p}>
          {t(
            "Every change takes the same five steps. An agent can do much of the work. A person decides what goes live.",
          )}
        </p>
        <StepsPicture
          label={t("From idea to live")}
          steps={[
            {
              icon: Lightbulb,
              title: t("Idea"),
              text: t(
                "An issue says what should be different, and when it is done.",
              ),
              actor: who("person"),
            },
            {
              icon: PencilLine,
              title: t("Change"),
              text: t("The code and its test, on a branch of its own."),
              actor: who("either"),
            },
            {
              icon: ListChecks,
              title: t("Checks"),
              text: t("The hooks, then the checks on the pull request."),
              actor: who("machine"),
            },
            {
              icon: GitMerge,
              title: t("Merge"),
              text: t("Someone reads the evidence and decides."),
              actor: who("person"),
            },
            {
              icon: Rocket,
              title: t("Live"),
              text: t("The public demo and the hub on Azure are updated."),
              actor: who("machine"),
            },
          ]}
        />
        <p className={p}>
          <T
            area="docsDeveloper"
            tags={{
              a: to("blob/main/docs/SDLC-explained.md"),
              s: to("/docs/developer/sdlc"),
            }}
          >
            {
              "Read it <a>in plain words</a>, or <s>with every rule and tool</s>."
            }
          </T>
        </p>
      </Section>

      <Section id="checks" title={t("Which check runs when")}>
        <p className={p}>
          {t(
            "Fast checks run first, slow ones later. So you find most mistakes on your own machine.",
          )}
        </p>
        <StepsPicture
          label={t("Which check runs when")}
          steps={[
            {
              icon: GitCommitHorizontal,
              title: t("Commit"),
              text: t("{n} hooks: format, types, secrets and more", {
                n: COMMIT_HOOKS,
              }),
            },
            {
              icon: Upload,
              title: t("Push"),
              text: t(
                "the unit tests, and known vulnerabilities in npm packages",
              ),
            },
            {
              icon: GitPullRequest,
              title: t("Pull request"),
              text: t("PR Gate and E2E must be green before a merge"),
            },
            {
              icon: Moon,
              title: t("Night"),
              text: t(
                "every browser test, and the protocol and accessibility checks",
              ),
            },
          ]}
        />
        <p className="text-(--text-secondary) text-sm">
          {t("Before you push, run only the tests your change can break:")}
        </p>
        <Code>{`(cd ui && npx vitest run --changed origin/main)
scripts/run-e2e-local.sh --changed`}</Code>
        <p className={p}>
          <T
            area="docsDeveloper"
            tags={{
              q: to("/docs/developer/quality-gates"),
              u: to(`${PAGES}/test-reports/`),
              e: to(`${PAGES}/e2e-report/`),
            }}
          >
            {
              "All checks and their limits: <q>quality gates</q>. Latest results: <u>unit tests</u> and <e>browser tests</e>."
            }
          </T>
        </p>
      </Section>

      <Section id="claude" title={t("Working with Claude")}>
        <p className={p}>
          {t(
            "Much of this hub is written with Claude Code. That works well when Claude knows the goal, checks its own work and shows you the result.",
          )}
        </p>
        <StepsPicture
          label={t("Working with Claude")}
          steps={[
            {
              icon: Target,
              title: t("Set the goal"),
              text: t("Say when it is done, best with a failing test."),
              actor: who("person"),
            },
            {
              icon: Bot,
              title: t("Let it work"),
              text: t("One purpose per pull request."),
              actor: who("agent"),
            },
            {
              icon: FlaskConical,
              title: t("Test"),
              text: t("Only what changed, and only once."),
              actor: who("agent"),
            },
            {
              icon: FileCheck,
              title: t("Show evidence"),
              text: t("The command, its result, and what was not checked."),
              actor: who("agent"),
            },
            {
              icon: UserCheck,
              title: t("Decide"),
              text: t("Merge, ask for changes, or stop."),
              actor: who("person"),
            },
          ]}
        />
        <ul className="text-(--text-secondary) space-y-2 list-disc ml-5">
          <li>
            <T
              area="docsDeveloper"
              tags={{
                a: to("blob/main/CLAUDE.md"),
                r: to("tree/main/.claude/rules"),
              }}
            >
              {
                "<a>CLAUDE.md</a> is what Claude reads first. <r>The rules</r> cover tests, the API, code style and languages."
              }
            </T>
          </li>
          <li>
            <T area="docsDeveloper" tags={{ a: to(SETUP_PROMPT) }}>
              {
                "<a>The setup prompt</a> brings this way of working to your own project."
              }
            </T>{" "}
            <T area="docsDeveloper" tags={{ a: to(ARTICLE) }}>
              {
                "Why we work this way: <a>My coding agents ship fast. The CI/CD pipeline does not.</a> (LinkedIn article)"
              }
            </T>
          </li>
          <li>
            <T
              area="docsDeveloper"
              tags={{
                a: to("blob/main/docs/AGENTIC-DEVELOPMENT-WITH-CLAUDE-CODE.md"),
              }}
            >
              {
                "<a>Agentic development with Claude Code</a> explains why it is set up like this, and where it falls short."
              }
            </T>
          </li>
        </ul>
      </Section>

      <Section id="project-structure" title={t("Where things live")}>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {folders.map(([path, text]) => (
            <li
              key={path}
              className="border border-(--border) rounded-lg px-4 py-3"
            >
              <a
                href={`${REPO}/tree/main/${path}`}
                target="_blank"
                rel="noopener noreferrer"
                className={`font-mono text-sm ${LINK}`}
              >
                {path}/
              </a>
              <span className="block text-sm text-(--text-secondary)">
                {text}
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="conventions" title={t("Six rules to know")}>
        <ul className="text-(--text-secondary) space-y-2 list-disc ml-5">
          <li>
            <T
              area="docsDeveloper"
              tags={{ b, a: to("blob/main/.claude/rules/code-style.md") }}
            >
              {
                "<b>Invented names only.</b> No real hospital, company or patient, not even in a test. The names to use are in <a>the code style</a>."
              }
            </T>
          </li>
          <li>
            <T
              area="docsDeveloper"
              tags={{ b, a: to("blob/main/.claude/rules/i18n.md") }}
            >
              {
                "<b>Five languages at once.</b> A new text comes in English, German, French, Dutch and Spanish, <a>in the same commit</a>."
              }
            </T>
          </li>
          <li>
            <T
              area="docsDeveloper"
              tags={{
                b,
                a: to("blob/main/.claude/rules/api-conventions.md"),
              }}
            >
              {
                "<b>Every new API route needs a session.</b> It also needs sample data and a request in the API collection. <a>The API conventions</a> show how."
              }
            </T>
          </li>
          <li>
            <T area="docsDeveloper" tags={{ b, c }}>
              {
                "<b>Graph scripts must run twice without harm.</b> Use <c>MERGE</c>, never a bare <c>CREATE</c>."
              }
            </T>
          </li>
          <li>
            <T area="docsDeveloper" tags={{ b }}>
              {
                "<b>No secrets in the repository.</b> A hook looks for them, but it does not find everything."
              }
            </T>
          </li>
          <li>
            <T area="docsDeveloper" tags={{ b, a: to("tree/main/docs/ADRs") }}>
              {
                "<b>Decisions stay as written.</b> To change one, write a new <a>decision record</a> that replaces it."
              }
            </T>
          </li>
        </ul>
      </Section>

      <Section id="find" title={t("I want to …")}>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
          {goals.map(([goal, target]) => (
            <li
              key={target}
              className="border-b border-(--border) py-2 text-sm"
            >
              <GoalLink target={target}>{goal}</GoalLink>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="releases" title={t("Release Notes")}>
        <ul className="text-sm text-(--text-secondary) space-y-2">
          {releases.map(([version, date, highlights]) => (
            <li key={version}>
              <a
                href={`${REPO}/releases/tag/${version}`}
                target="_blank"
                rel="noopener noreferrer"
                className={LINK}
              >
                {version}
              </a>{" "}
              ({date}): {highlights}
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
