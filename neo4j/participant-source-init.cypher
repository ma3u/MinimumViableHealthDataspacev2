// Copyright (c) 2026 Sopra Steria SE and others
//
// This program and the accompanying materials are made available under the
// terms of the Apache License, Version 2.0 which is available at
// https://www.apache.org/licenses/LICENSE-2.0.
//
// SPDX-License-Identifier: Apache-2.0

// ==============================================================================
// Phase 26a: Dynamic participant directory — source + walletType + crawl targets
//
// Augments the :Participant nodes created by insert-synthetic-schema-data.cypher
// with fields the catalog crawler reads to discover DSP catalogs across the
// dataspace. Idempotent — safe to re-run.
//
// source     : 'seed' | 'dcp' | 'business-wallet' | 'private-wallet'
// walletType : 'business' | 'private'
// country    : ISO-3166-1 alpha-2
// dspCatalogUrl : publisher's DSP /catalog endpoint (null = not crawlable)
// crawlerEnabled: boolean — set false to temporarily skip without deletion
// onboardedAt   : ISO8601 datetime (used by UI to show "joined" age)
// ==============================================================================

// AlphaKlinik Berlin — DATA_HOLDER, business wallet, DE
MERGE (alpha:Participant {participantId: 'did:web:alpha-klinik.de:participant'})
  SET alpha.source        = coalesce(alpha.source, 'seed'),
      alpha.walletType    = 'business',
      alpha.country       = 'DE',
      // Points at the mock DSP route inside mvhd-ui so the crawler has a
      // real endpoint to fetch. Real per-participant DSP connectors will
      // replace this when a participant stands up their own.
      alpha.dspCatalogUrl = 'https://ehds.mabu.red/api/mock-dsp/alpha-klinik',
      alpha.crawlerEnabled = true,
      alpha.onboardedAt   = coalesce(alpha.onboardedAt, datetime('2026-01-15T09:00:00Z'));

// PharmaCo Research AG — DATA_USER, business wallet, DE
MERGE (pharmaco:Participant {participantId: 'did:web:pharmaco.de:research'})
  SET pharmaco.source        = coalesce(pharmaco.source, 'seed'),
      pharmaco.walletType    = 'business',
      pharmaco.country       = 'DE',
      pharmaco.dspCatalogUrl = 'https://ehds.mabu.red/api/mock-dsp/pharmaco-research',
      pharmaco.crawlerEnabled = true,
      pharmaco.onboardedAt   = coalesce(pharmaco.onboardedAt, datetime('2026-02-01T09:00:00Z'));

// MedReg DE — HDAB_AUTHORITY, business wallet, DE
MERGE (medreg:Participant {participantId: 'did:web:medreg.de:hdab'})
  SET medreg.source        = coalesce(medreg.source, 'seed'),
      medreg.walletType    = 'business',
      medreg.country       = 'DE',
      medreg.dspCatalogUrl = null,
      medreg.crawlerEnabled = false,
      medreg.onboardedAt   = coalesce(medreg.onboardedAt, datetime('2026-01-10T09:00:00Z'));

// Limburg Medical Centre — DATA_HOLDER, business wallet, NL
MERGE (lmc:Participant {participantId: 'did:web:lmc.nl:clinic'})
  SET lmc.source        = coalesce(lmc.source, 'seed'),
      lmc.walletType    = 'business',
      lmc.country       = 'NL',
      lmc.dspCatalogUrl = 'https://ehds.mabu.red/api/mock-dsp/limburg-medical',
      lmc.crawlerEnabled = true,
      lmc.onboardedAt   = coalesce(lmc.onboardedAt, datetime('2026-01-20T09:00:00Z'));

// Institut de Recherche Santé — HDAB/DATA_USER, business wallet, FR
MERGE (irs:Participant {participantId: 'did:web:irs.fr:hdab'})
  SET irs.source        = coalesce(irs.source, 'seed'),
      irs.walletType    = 'business',
      irs.country       = 'FR',
      irs.dspCatalogUrl = 'https://ehds.mabu.red/api/mock-dsp/institut-recherche-sante',
      irs.crawlerEnabled = true,
      irs.onboardedAt   = coalesce(irs.onboardedAt, datetime('2026-02-14T09:00:00Z'));

// AlphaKasse DE — fictional statutory insurer of a second data space,
// "insurance and wellbeing" (#934). Its catalogue is DCAT-AP, not
// HealthDCAT-AP: it offers a bonus programme (a dcat:DataService), no health
// dataset (ui/src/content/catalogues/alphakasse-dcat-ap.json).
MERGE (ak:Participant {participantId: 'did:web:alphakasse.de:insurer'})
  ON CREATE SET ak.name            = 'AlphaKasse DE',
                ak.participantType = 'INSURER'
  SET ak.source        = coalesce(ak.source, 'seed'),
      ak.walletType    = 'business',
      ak.country       = 'DE',
      ak.dataSpace     = 'insurance-wellbeing',
      ak.dspCatalogUrl = 'https://ehds.mabu.red/api/mock-dsp/alphakasse',
      ak.crawlerEnabled = true,
      ak.onboardedAt   = coalesce(ak.onboardedAt, datetime('2026-11-09T09:00:00Z'));

// Indexes that speed up the crawler's MATCH
CREATE INDEX participant_source_idx IF NOT EXISTS FOR (p:Participant) ON (p.source);
CREATE INDEX participant_wallet_idx IF NOT EXISTS FOR (p:Participant) ON (p.walletType);
CREATE INDEX participant_country_idx IF NOT EXISTS FOR (p:Participant) ON (p.country);
