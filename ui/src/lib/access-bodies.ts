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
 * Which Participant is a health data access body, as a Cypher condition on
 * the variable `h`. Seeds mark one in three ways: participantType 'HDAB',
 * type 'HDAB_AUTHORITY' (seed-es-hdab.cypher), or only by a DID that ends in
 * `:hdab`. The information page (Art. 58) and the activity report (Art. 59)
 * share this rule, so they name the same bodies (#1074).
 */
export const IS_ACCESS_BODY = `(toUpper(coalesce(h.participantType, '')) = 'HDAB'
              OR toUpper(coalesce(h.type, '')) = 'HDAB_AUTHORITY'
              OR coalesce(h.participantId, h.id) ENDS WITH ':hdab')`;
