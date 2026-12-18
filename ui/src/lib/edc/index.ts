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
 * EDC-V / CFM API client barrel export
 *
 * @example
 *   import { edcClient, EDC_CONTEXT } from '@/lib/edc';
 *
 *   // List catalog
 *   const catalog = await edcClient.management('/v5/participants/{ctxId}/catalog/request', 'POST', {
 *     '@context': [EDC_CONTEXT],
 *     '@type': 'QuerySpec',
 *     counterPartyAddress: 'http://health-dataspace-controlplane:8082/api/dsp',
 *     protocol: DSP_PROTOCOL,  // see lib/dsp-protocol.ts (#180)
 *   });
 */
export { edcClient, EDC_CONTEXT, newestFirstQuery } from "./client";
export type { ApiName, RequestOptions } from "./client";
