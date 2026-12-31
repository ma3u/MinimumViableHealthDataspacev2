// Copyright (c) 2026 Sopra Steria SE and others
//
// This program and the accompanying materials are made available under the
// terms of the Apache License, Version 2.0 which is available at
// https://www.apache.org/licenses/LICENSE-2.0.
//
// SPDX-License-Identifier: Apache-2.0

// =============================================================================
// App accounts are for the person's own use (ADR-133)
//
// Puts the OwnUseOnly label on accounts and records that an older hub wrote
// without it. The hub sets it itself since ADR-133 (ui/src/lib/app-accounts.ts,
// ui/src/lib/patient/app-observations.ts, app-wearables.ts). Every research
// read excludes the label (packages/query-rules/src/opt-out.ts).
//
// Run before the dataset descriptions, which count people. Idempotent.
// =============================================================================

MATCH (p:Patient)
WHERE p.sandbox = true OR p.appAccount IS NOT NULL
SET p:OwnUseOnly;

// Every record of theirs, through person-level nodes only, as the opt-out does.
MATCH path = (:Patient&OwnUseOnly)-[*1..3]->(n)
WHERE all(x IN nodes(path) WHERE
  x:Patient|Encounter|Condition|Observation|MedicationRequest|MedicationStatement|Procedure|DiagnosticReport|Immunization|AllergyIntolerance|OMOPPerson|OMOPConditionOccurrence|OMOPMeasurement|OMOPDrugExposure|OMOPVisitOccurrence|OMOPProcedureOccurrence|OMOPObservation)
SET n:OwnUseOnly;

// What the app sent, whoever's record it is in (ADR-124 decision 1).
MATCH (o:Observation {contributedBy: 'klarbefund-app'})
SET o:OwnUseOnly;

// An app account is in no dataset.
MATCH (:Patient&OwnUseOnly)-[link:FROM_DATASET]->(:HealthDataset)
DELETE link;

// A connected phone, whose name can say whose it is (ADR-142).
MATCH (a:AppConnection)
SET a:OwnUseOnly;

// A device's kind in place of its name: Apple Health calls a watch "Apple Watch
// von <first name>". The hub does this itself since ADR-142
// (deviceKinds() in ui/src/lib/patient/app-wearables.ts, the same list).
MATCH (o:Observation {contributedBy: 'klarbefund-app', sourceReport: 'apple-health-weekly'})
WHERE o.performer IS NOT NULL
WITH o, [k IN ['Apple Watch', 'iPhone', 'iPad', 'Fitbit', 'Garmin', 'Oura', 'Polar', 'WHOOP', 'Withings']
         WHERE toLower(o.performer) CONTAINS toLower(k)] AS kinds
SET o.performer = CASE WHEN size(kinds) = 0 THEN 'Health app or device'
  ELSE reduce(text = kinds[0], k IN kinds[1..] | text + ', ' + k) END;
