/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Art. 71 opt-out from secondary use (Regulation (EU) 2025/327), ADR-062.
 *
 * A person who opted out is marked on the holder's side: the UI's opt-out
 * route puts the `OptedOut` label on their Patient, their OMOPPerson and every
 * person-level node of theirs (ui/src/lib/opt-out.ts keeps it in step). Every
 * query that serves secondary use is rewritten here so each node pattern on a
 * person-level label excludes that label, whoever wrote the query: a template,
 * full-text, GraphRAG or a model. `releasable()` checks the nodes again before
 * a FHIR resource leaves the proxy.
 *
 * The rewrite is packages/query-rules/src/opt-out.ts. Its twin for the UI's
 * own research reads is ui/src/lib/opt-out.ts; the two share their test
 * vectors.
 */
import type { Session, QueryResult } from "neo4j-driver";
import {
  OPTED_OUT_LABEL,
  OWN_USE_LABEL,
  forAssistant,
  forSecondaryUse,
  type OptOutScope,
} from "@health-dataspace/query-rules";

// The rewrite itself is in the package the workspaces' gateway builds from
// too (packages/query-rules, ADR-100 decision 2); this file adds what needs a
// Neo4j session, and the check before release.
export {
  NOT_REALISED_LABEL,
  OPTED_OUT_LABEL,
  OWN_USE_LABEL,
  PERSON_LABELS,
  secondaryUseView,
  forAssistant,
  forSecondaryUse,
  type OptOutScope,
} from "@health-dataspace/query-rules";

/** The third argument of Session.run. */
type TransactionConfig = NonNullable<Parameters<Session["run"]>[2]>;

/** session.run for secondary use: without persons who opted out or app accounts. */
export function runSecondaryUse(
  session: Session,
  cypher: string,
  params?: Record<string, unknown>,
  scope?: OptOutScope,
): Promise<QueryResult> {
  return session.run(forSecondaryUse(cypher, scope), params);
}

/**
 * A session whose every run is narrowed the same way, for helpers that run
 * their own secondary-use queries on a session they are handed.
 */
export function secondaryUseSession(
  session: Session,
  scope?: OptOutScope,
): Session {
  return rewritingSession(session, (cypher) => forSecondaryUse(cypher, scope));
}

/** The same for the question assistant's own queries (ADR-135). */
export function assistantSession(
  session: Session,
  scope?: OptOutScope,
): Session {
  return rewritingSession(session, (cypher) => forAssistant(cypher, scope));
}

function rewritingSession(
  session: Session,
  rewrite: (cypher: string) => string,
): Session {
  return new Proxy(session, {
    get(target, prop, receiver) {
      if (prop === "run") {
        return (
          cypher: string,
          params?: Record<string, unknown>,
          config?: TransactionConfig,
        ) =>
          config === undefined
            ? target.run(rewrite(cypher), params)
            : target.run(rewrite(cypher), params, config);
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/**
 * The check before release: false for a node that carries a marker. A node
 * reaches here only if a query slipped past the rewrite, so it is dropped
 * rather than sent.
 */
export function releasable(
  node: { labels?: readonly string[] } | null,
): boolean {
  return !node?.labels?.some(
    (l) => l === OPTED_OUT_LABEL || l === OWN_USE_LABEL,
  );
}
