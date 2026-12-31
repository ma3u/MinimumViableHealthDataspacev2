/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { type Request, type Response, type NextFunction } from "express";
import neo4j from "neo4j-driver";
import { runGraphRag, type GraphRagTraceStage } from "../graphrag.js";
import {
  ANTHROPIC_API_KEY,
  AZURE_OPENAI_API_KEY,
  AZURE_OPENAI_GPT4O_URL,
  MIN_COHORT_SIZE,
  OLLAMA_URL,
  OPENAI_API_KEY,
} from "../config.js";
import {
  driver,
  federationAvailable,
  getSpeDrivers,
  readSession,
} from "../db.js";
import { app } from "../app.js";
import { noteSpeQueried } from "../spe-status.js";
import {
  logDispatch,
  newFederationQueryId,
  tagFederatedResponse,
} from "../federation-query.js";
import { auditContext, logTransferEvent } from "../audit.js";
import {
  type AuditPermit,
  appendQueryAudit,
  auditPermits,
  auditUnavailable,
} from "../audit-chain.js";
import { refusedAnswer, refusedCypher } from "@health-dataspace/query-rules";
import { askSpe, permitIdOf } from "../spe-dispatch.js";
import {
  AdverseEventContext,
  CypherSection,
  GRAPH_LAYER_META,
  GraphLayer,
  OdrlScope,
  QUERY_TEMPLATES,
  checkOdrlTemporal,
  checkReIdentification,
  revealsPatientIdentity,
  computeCohortDataQuality,
  fulltextSearch,
  generateEmbedding,
  graphRagRerank,
  llmText2Cypher,
  ModelBusyError,
  modelConnected,
  withoutTerminator,
  matchTemplate,
  resolveAdverseEventContext,
} from "../nlq/engine.js";
import { logger } from "../logger.js";
import { answerBasis, type AnswerBasis } from "../nlq/basis.js";
import { assistantSession, forAssistant } from "../opt-out.js";
import {
  anonymiseAnswer,
  federatedAnswer,
  isRowLevelAboutPersons,
  readsPersonData,
  withheldRowLevel,
  type Contribution,
  type KOutcome,
} from "@health-dataspace/query-rules";

/**
 * A refused query is recorded too, before the refusal goes out. The refusal
 * stands even if the record cannot be written: nothing is released either way.
 */
async function auditRefusal(r: {
  participantId?: string;
  question: string;
  cypher: string | null;
  method: string;
  reason: string;
  permits?: AuditPermit[];
}): Promise<void> {
  try {
    await appendQueryAudit({
      ...r,
      resultCount: 0,
      odrlEnforced: true,
      outcome: "refused",
    });
  } catch (err) {
    logger.error({ err }, "audit of a refused query failed");
  }
}

/** Why nothing answered, and what the reader can do about it. */
function noAnswer(busy?: ModelBusyError): string {
  if (busy) {
    const wait = busy.retryAfterSeconds
      ? `in about ${Math.ceil(busy.retryAfterSeconds)} seconds`
      : "in a minute";
    return `This question needs the language model, and it is busy: it answers only a few questions a minute. Ask again ${wait}, or start from an example question.`;
  }
  const ask =
    "No answer to the whole question. Ask for one condition, medication or dataset by its name, or start from an example question.";
  return modelConnected()
    ? `${ask} The language model found no query for it either.`
    : `${ask} A language model can answer more: the operator connects one with ANTHROPIC_API_KEY, OPENAI_API_KEY or OLLAMA_URL.`;
}

/**
 * POST /nlq
 * Natural Language Query — translates a question to Cypher and executes it.
 *
 * Body: { question: string, federated?: boolean, odrlScope?: OdrlScope }
 * - question: Natural language question about the health data
 * - federated: If true, dispatch to all SPEs (default: false, primary only)
 * - odrlScope: Caller's effective ODRL scope (forwarded from UI auth layer)
 *
 * Returns: {
 *   question, cypher, method ("template"|"fulltext"|"graphrag"|"llm"|"none"),
 *   templateName?, results, totalRows, odrlEnforced,
 *   interpretation? (pharmacovigilance role resolution — issue #19),
 *   dataQuality?   (cohort/coverage snapshot — issue #19),
 *   basis?         (how recent and how coded the data is, and what was left
 *                   out — issue #1581)
 * }
 */
app.post("/nlq", async (req: Request, res: Response, next: NextFunction) => {
  let cypher: string | null = null;
  let method: "template" | "fulltext" | "graphrag" | "llm" | "none" = "none";

  try {
    const { question, odrlScope } = req.body;
    let federated: boolean = req.body.federated === true;

    if (!question || typeof question !== "string") {
      res.status(400).json({ error: "Missing 'question' in request body" });
      return;
    }

    let templateName: string | undefined;
    let params: Record<string, any> = {};
    let odrlEnforced = false;

    // ODRL enforcement: check temporal limits and prohibitions
    const scope = odrlScope as OdrlScope | undefined;
    if (scope) {
      odrlEnforced = true;
      const temporalErr = checkOdrlTemporal(scope);
      if (temporalErr) {
        res.status(403).json({ error: temporalErr, odrlEnforced: true });
        return;
      }
    }

    // Step 1: Try template matching
    const templateMatch = matchTemplate(question);
    let graphLayers: GraphLayer[] | undefined;
    let cypherSections: CypherSection[] | undefined;
    if (templateMatch) {
      cypher = templateMatch.template.cypher;
      params = templateMatch.params;
      method = "template";
      templateName = templateMatch.template.name;
      graphLayers = templateMatch.template.graphLayers;
      cypherSections = templateMatch.template.cypherSections;
      if (templateMatch.template.everySpe) federated = true;
    }

    // Step 1b: Pharmacovigilance template needs glossary-resolved params
    // (issue #19). The generic extractParams returns a stub; here we
    // populate drugCode/drugText/indicationCode/indicationText/sideEffect*
    // from the :NlqGlossary nodes so the Cypher filters are deterministic.
    //
    // For each role we prefer the longest, most-specific text the
    // researcher could have meant. The user's raw token (e.g. "uti") is
    // often a 2-3 letter abbreviation that wouldn't appear inside the
    // SNOMED display string ("Urinary tract infectious disease"); the
    // glossary `display` for the same row IS a substring of typical
    // EHR-coded display strings ("Recurrent urinary tract infection
    // (disorder)" CONTAINS "urinary tract infection"). Picking the
    // longer of the two — the raw token vs. a normalised slice of the
    // resolved display — gives the Cypher CONTAINS clause a much higher
    // hit-rate against real Synthea / FHIR seed data.
    const longerText = (raw?: string, display?: string): string | null => {
      const r = raw?.toLowerCase().trim() ?? "";
      // Strip parenthesised qualifier (e.g. "Rupture of tendon (finding)")
      // and pick the most-substring-friendly head of the resolved display.
      // SNOMED preferred terms are noun-phrase-shaped: the first two words
      // are usually the distinctive ones ("urinary tract" → matches
      // "Recurrent urinary tract infection"; "rupture of" → meh, but
      // "tendon" alone is distinctive). We pick the longer of:
      //   - the user's raw token (e.g. "uti", "tendon rupture")
      //   - the first 2 words of the cleaned glossary display
      const clean = (display ?? "")
        .toLowerCase()
        .replace(/\s*\([^)]+\)\s*$/, "")
        .trim();
      const head2 = clean.split(/\s+/).slice(0, 2).join(" ");
      const d = head2.length >= 4 ? head2 : clean;
      if (!r && !d) return null;
      if (r.length >= d.length) return r || null;
      return d || null;
    };
    let interpretation: AdverseEventContext | undefined;
    if (templateName === "adverse_event_in_cohort" && driver) {
      const resolverSession = driver.session({ database: "neo4j" });
      try {
        interpretation = await resolveAdverseEventContext(
          question,
          resolverSession,
        );
        params = {
          ...params,
          drugCode: interpretation.drug?.code ?? null,
          drugText: longerText(
            interpretation.raw.drugText,
            interpretation.drug?.generic ?? interpretation.drug?.display,
          ),
          indicationCode: interpretation.indication?.code ?? null,
          indicationText: longerText(
            interpretation.raw.indicationText,
            interpretation.indication?.display,
          ),
          sideEffectCode: interpretation.sideEffect?.code ?? null,
          sideEffectText: longerText(
            interpretation.raw.sideEffectText,
            interpretation.sideEffect?.display,
          ),
        };
      } finally {
        await resolverSession.close();
      }
    }

    // Step 2: Try native fulltext search
    if (!cypher) {
      const ftResult = await fulltextSearch(question);
      if (ftResult) {
        cypher = ftResult.cypher;
        params = ftResult.params;
        method = "fulltext";
      }
    }

    // Step 3: Try GraphRAG (Phase 25e — vector search + neighbourhood
    // expansion + optional gpt-5-mini rerank). Returns null unless at least
    // one vector index is online.
    let graphragTrace: GraphRagTraceStage[] | undefined;
    if (!cypher && driver) {
      const ragResult = await runGraphRag(question, {
        driver,
        generateSemanticEmbedding: generateEmbedding,
        llmRerank:
          AZURE_OPENAI_GPT4O_URL && AZURE_OPENAI_API_KEY
            ? graphRagRerank
            : null,
      });
      if (ragResult) {
        cypher = ragResult.cypher;
        params = ragResult.params as Record<string, any>;
        method = "graphrag";
        graphragTrace = ragResult.trace;
      }
    }

    // Step 4: Try LLM if no template, fulltext, or GraphRAG matched
    let busy: ModelBusyError | undefined;
    if (!cypher) {
      try {
        cypher = await llmText2Cypher(question);
        if (cypher) method = "llm";
      } catch (err) {
        if (!(err instanceof ModelBusyError)) throw err;
        busy = err;
      }
    }

    if (cypher) cypher = withoutTerminator(cypher);

    // Step 5: If still no match, return available templates
    if (!cypher) {
      res.json({
        question,
        method: "none",
        message: noAnswer(busy),
        availableTemplates: QUERY_TEMPLATES.map((t) => ({
          name: t.name,
          description: t.description,
          examplePatterns: t.patterns.map((p) => p.source),
        })),
      });
      return;
    }

    // Safety check for non-template Cypher (#779, src/cypher-guard.ts). The
    // read-only session is the barrier against writes; reads outside the
    // graph (LOAD CSV, apoc.load.*) are refused only here.
    if (method === "llm" || method === "graphrag" || method === "fulltext") {
      const refused = cypher ? refusedCypher(cypher) : null;
      if (refused === "outside") {
        await auditRefusal({
          participantId: scope?.participantId,
          question,
          cypher,
          method,
          reason: "reads outside the graph (#779)",
          permits: auditPermits(scope),
        });
        res.status(403).json({
          error:
            "Query blocked: it would read files, URLs or server settings outside the graph",
          cypher,
        });
        return;
      }
      if (refused === "write") {
        res.status(403).json({
          error: "LLM generated a write query — blocked for safety",
          cypher,
        });
        return;
      }
      // A count in a form the mask cannot see (#1236, answer-shape.ts).
      const disguised = cypher ? refusedAnswer(cypher) : null;
      if (disguised) {
        await auditRefusal({
          participantId: scope?.participantId,
          question,
          cypher,
          method,
          reason: `disguised count (#1236): ${disguised}`,
          permits: auditPermits(scope),
        });
        res.status(403).json({
          error: `Query blocked: ${disguised}`,
          cypher,
        });
        return;
      }
    }

    // Who a patient is stays out of every answer for a caller who does not
    // see patient identity (#475). The UI says which in X-Patient-Identity;
    // anything but "shown", including no header, is treated as withheld.
    // Across SPEs it is secondary use whoever asks: no header shows it, and a
    // node with no label counts as a possible patient, as in a workspace. On
    // one SPE it does too once the query reads persons: in
    // `MATCH (n)-->(c:Condition) RETURN n.name` the patient has no label
    // (#1236). A catalogue question reads no person and keeps its nodes.
    const identityShown =
      req.headers["x-patient-identity"] === "shown" && !federated;
    if (
      !identityShown &&
      cypher &&
      revealsPatientIdentity(cypher, {
        unlabelledAsPerson: federated || readsPersonData(cypher),
      })
    ) {
      await auditRefusal({
        participantId: scope?.participantId,
        question,
        cypher,
        method,
        reason: "patient identity withheld (#475)",
        permits: auditPermits(scope),
      });
      res.status(403).json({
        error:
          "Query blocked: it would show who a patient is. Research questions are answered with aggregates and clinical values, not with names, birth dates or addresses.",
        method,
        ...(templateName ? { templateName } : {}),
      });
      return;
    }

    // ODRL: check re-identification prohibition before execution
    if (scope && cypher && checkReIdentification(cypher, scope)) {
      await auditRefusal({
        participantId: scope.participantId,
        question,
        cypher,
        method,
        reason: "ODRL re-identification prohibition",
        permits: auditPermits(scope),
      });
      res.status(403).json({
        error:
          "Query blocked: potential re-identification prohibited by ODRL policy",
        odrlEnforced: true,
        policyIds: scope.policyIds,
      });
      return;
    }

    // Art. 71 (ADR-062): whoever wrote the query, it runs without the persons
    // who opted out of secondary use, unless the permit carries an approved
    // Art. 71(4) exception. Nor does it count a record whose status says the
    // event did not happen or was not confirmed (ADR-135). The audit and the
    // answer show the query as run.
    cypher = forAssistant(cypher, scope);

    // Execute query
    const toRow = (r: neo4j.Record, source?: string) => {
      const obj: Record<string, any> = source ? { _source: source } : {};
      r.keys.forEach((key) => {
        const val = r.get(key);
        obj[String(key)] = neo4j.isInt(val) ? val.toNumber() : val;
      });
      return obj;
    };
    const contributions: Contribution[] = [];
    // A query asked of every SPE gets one id for all its logs (ADR-100
    // decision 4); a query of one SPE is not federated and gets none.
    const federationQueryId =
      federated && federationAvailable() ? newFederationQueryId() : undefined;
    if (federationQueryId) tagFederatedResponse(res, federationQueryId);

    const withholdList =
      federated && federationAvailable() && isRowLevelAboutPersons(cypher);
    if (withholdList) {
      // A list of records about persons is never asked of a federation
      // (#1236, draft Art. 18(2)(g)): no SPE runs it, nothing leaves.
    } else if (federated && federationAvailable()) {
      // Federated execution across all SPEs
      const spes = getSpeDrivers();
      // When each workspace was last asked, for the idle stop (ADR-072).
      noteSpeQueried(spes.map((s) => s.label));
      // Each workspace through its gateway, which records the query and
      // masks its own counts (ADR-100 decision 2), or over Bolt where the
      // compose stack has no gateway (spe-dispatch.ts).
      const permitId = permitIdOf(scope);
      await Promise.all(
        spes.map(async (spe) => {
          const { label } = spe;
          const started = Date.now();
          try {
            const { rows, via } = await askSpe(spe, {
              federationQueryId: federationQueryId!,
              cypher: cypher!,
              params,
              minK: MIN_COHORT_SIZE,
              permitId,
              scope,
            });
            contributions.push({ source: label, records: rows });
            logDispatch({
              federationQueryId: federationQueryId!,
              route: "/nlq",
              spe: label,
              via,
              outcome: "answered",
              rows: rows.length,
              ms: Date.now() - started,
            });
          } catch (err) {
            logDispatch({
              federationQueryId: federationQueryId!,
              route: "/nlq",
              spe: label,
              outcome: "failed",
              rows: 0,
              ms: Date.now() - started,
            });
            throw err;
          }
        }),
      );
      // In SPE order, not in the order they answered.
      contributions.sort((a, b) => a.source.localeCompare(b.source));
    } else {
      // Single SPE execution
      const session = readSession();
      try {
        // nosemgrep: cypher-built-from-request-input -- generated Cypher in a read-only session; WRITE_PATTERN and checkReIdentification above
        const result = await session.run(cypher, params);
        contributions.push({
          source: "SPE-1",
          records: result.records.map((r) => toRow(r)),
        });
      } finally {
        await session.close();
      }
    }
    // What leaves an SPE is k-anonymous. Across several SPEs only counts
    // move, each SPE's masked on its own, as on /federated/query (#1236);
    // from one SPE the rule that fits the answer applies.
    const acrossSpes = federated && federationAvailable();
    const kOutcome: KOutcome = withholdList
      ? withheldRowLevel(MIN_COHORT_SIZE)
      : (acrossSpes ? federatedAnswer : anonymiseAnswer)(
          cypher,
          contributions,
          MIN_COHORT_SIZE,
        );
    const results = kOutcome.rows;

    const participantId =
      (req.headers["x-participant"] as string) ?? scope?.participantId;

    // Issue #19: for the pharmacovigilance template, attach a coverage
    // snapshot so the researcher sees whether the dataset can actually
    // answer the question (before reading rows).
    let dataQuality:
      | Awaited<ReturnType<typeof computeCohortDataQuality>>
      | undefined;
    if (templateName === "adverse_event_in_cohort" && driver) {
      const dqSession = driver.session({ database: "neo4j" });
      try {
        dataQuality =
          (await computeCohortDataQuality(assistantSession(dqSession, scope), {
            drugCode: interpretation?.drug?.code ?? null,
            drugText: interpretation?.raw.drugText?.toLowerCase() ?? null,
            indicationCode: interpretation?.indication?.code ?? null,
            indicationText:
              interpretation?.raw.indicationText?.toLowerCase() ?? null,
          })) ?? undefined;
      } finally {
        await dqSession.close();
      }
    }

    // What the answer rests on (#1581).
    let basis: AnswerBasis | undefined;
    if (driver) {
      const basisSession = readSession();
      try {
        basis = await answerBasis(basisSession, cypher, {
          federated: acrossSpes,
          scope,
        });
      } finally {
        await basisSession.close();
      }
    }

    // Fail closed (ADR-045, #418): no record, no answer.
    try {
      await appendQueryAudit({
        ...(federationQueryId ? { federationQueryId } : {}),
        participantId,
        question,
        cypher,
        method,
        resultCount: results.length,
        odrlEnforced,
        outcome: "success",
        permits: auditPermits(scope),
        ...(kOutcome.minKApplied > 0
          ? {
              federated: {
                contributors: contributions.map((c) => c.source),
                aggregateSuppressed: kOutcome.aggregateSuppressed,
                suppressionReason: kOutcome.suppressionReason,
              },
            }
          : {}),
      });
    } catch (err) {
      auditUnavailable(res, err);
      return;
    }

    res.json({
      question,
      cypher,
      method,
      templateName,
      federated: federated && federationAvailable(),
      ...(federationQueryId ? { federationQueryId } : {}),
      results,
      totalRows: results.length,
      odrlEnforced,
      minKApplied: kOutcome.minKApplied,
      filtered: kOutcome.filtered,
      aggregateSuppressed: kOutcome.aggregateSuppressed,
      suppressionReason: kOutcome.suppressionReason,
      ...(graphragTrace ? { trace: graphragTrace } : {}),
      ...(graphLayers
        ? {
            graphLayers: graphLayers.map((id) => ({
              id,
              label: GRAPH_LAYER_META[id].label,
              short: GRAPH_LAYER_META[id].short,
            })),
          }
        : {}),
      ...(cypherSections ? { cypherSections } : {}),
      ...(interpretation
        ? {
            interpretation: {
              drug: interpretation.drug,
              indication: interpretation.indication,
              sideEffect: interpretation.sideEffect,
              unresolved: {
                drug: !interpretation.drug && interpretation.raw.drugText,
                indication:
                  !interpretation.indication &&
                  interpretation.raw.indicationText,
                sideEffect:
                  !interpretation.sideEffect &&
                  interpretation.raw.sideEffectText,
              },
              raw: interpretation.raw,
            },
          }
        : {}),
      ...(dataQuality ? { dataQuality } : {}),
      ...(basis ? { basis } : {}),
    });

    logTransferEvent(
      "/nlq",
      "POST",
      participantId,
      200,
      results.length,
      auditContext(req, res),
    );
  } catch (err: any) {
    // Return structured NLQ error (not generic 500) so the UI can display it
    const errMsg = err?.message ?? String(err);
    logger.error({ err, method }, "NLQ execution failed");
    res.status(200).json({
      question: req.body?.question ?? "",
      cypher: cypher ?? "",
      method: method ?? "none",
      error: `Query execution failed: ${errMsg.slice(0, 300)}`,
      results: [],
      totalRows: 0,
      odrlEnforced: false,
    });
  }
});

/**
 * GET /nlq/templates
 * Returns the list of available NLQ query templates.
 */
app.get("/nlq/templates", (_req: Request, res: Response) => {
  res.json({
    templates: QUERY_TEMPLATES.map((t) => ({
      name: t.name,
      description: t.description,
      examplePatterns: t.patterns.map((p) => p.source),
    })),
    llmAvailable: !!(OPENAI_API_KEY || OLLAMA_URL),
  });
});

/**
 * GET /nlq/backend — Phase 25f (Issue #13).
 * Reports which NLP backend is currently detected from environment so the UI
 * can render a status badge on /query. Discovery is cheap and synchronous.
 */
app.get("/nlq/backend", async (_req: Request, res: Response) => {
  let vectorIndexes: string[] = [];
  if (driver) {
    const session = driver.session({ database: "neo4j" });
    try {
      const r = await session.run(
        `SHOW INDEXES YIELD name, type, state
         WHERE type = 'VECTOR' AND state = 'ONLINE'
         RETURN name`,
      );
      vectorIndexes = r.records.map((rec) => String(rec.get("name")));
    } catch {
      // GDS / vector index not present — leave list empty
    } finally {
      await session.close();
    }
  }

  let chatBackend: string;
  if (AZURE_OPENAI_GPT4O_URL && AZURE_OPENAI_API_KEY) {
    chatBackend = "azure-openai";
  } else if (OPENAI_API_KEY) {
    chatBackend = "openai";
  } else if (OLLAMA_URL) {
    chatBackend = "ollama";
  } else if (ANTHROPIC_API_KEY) {
    chatBackend = "anthropic";
  } else {
    chatBackend = "none";
  }

  const embeddingsBackend =
    process.env.AZURE_OPENAI_EMBEDDINGS_URL && AZURE_OPENAI_API_KEY
      ? "azure-openai"
      : OLLAMA_URL
        ? "ollama"
        : OPENAI_API_KEY
          ? "openai"
          : "none";

  res.json({
    chat: chatBackend,
    embeddings: embeddingsBackend,
    vectorIndexes,
    graphragReady: vectorIndexes.length > 0 && embeddingsBackend !== "none",
    cascade: ["template", "fulltext", "graphrag", "llm", "none"],
  });
});
