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
 * The three list queries of GET /api/admin/audit, here so a test can run them
 * on a real Neo4j.
 *
 * Each takes the newest $limit records first and looks the rest up for those
 * only. Until 2026-12-30 the lookups ran for every record and LIMIT cut the
 * finished list: each transfer and each negotiation read every audit event to
 * count its own, so the time grew with their product. Load tests add to all
 * three, and the hub's answer went from 7 s to 102 s in eight days (#1578).
 *
 * `where` is a clause built from fixed text; what the caller typed goes in as
 * parameters. The second ORDER BY and LIMIT stay because a lookup may find
 * more than one node for a record.
 */

/** Newest transfers, with both parties, the asset and their audit events. */
export function transfersCypher(where: string): string {
  return `MATCH (t:DataTransfer)
         ${where}
         WITH t ORDER BY t.timestamp DESC LIMIT $limit
         OPTIONAL MATCH (consumer:Participant {participantId: t.consumerDid})
         OPTIONAL MATCH (provider:Participant {participantId: t.providerDid})
         OPTIONAL MATCH (t)-[:TRANSFERS]->(a)
         RETURN t {
           .*,
           consumerName:             consumer.name,
           consumerCountryCode:      consumer.country,
           consumerComplianceName:   consumer.complianceOfficerName,
           consumerComplianceEmail:  consumer.complianceOfficerEmail,
           providerName:             provider.name,
           providerCountryCode:      provider.country,
           providerComplianceName:   provider.complianceOfficerName,
           providerComplianceEmail:  provider.complianceOfficerEmail,
           asset:                    coalesce(a.name, a.title),
           accessLogCount:           COUNT { (te:TransferEvent) WHERE te.contractId = t.contractId }
         } AS transfer
         ORDER BY transfer.timestamp DESC
         LIMIT $limit`;
}

/** Newest contract negotiations, with the same lookups. */
export function negotiationsCypher(where: string): string {
  return `MATCH (n:ContractNegotiation)
         ${where}
         WITH n ORDER BY n.timestamp DESC LIMIT $limit
         OPTIONAL MATCH (consumer:Participant {participantId: n.consumerDid})
         OPTIONAL MATCH (provider:Participant {participantId: n.providerDid})
         OPTIONAL MATCH (n)-[:FOR_ASSET]->(a)
         RETURN n {
           .*,
           consumerName:             consumer.name,
           consumerCountryCode:      consumer.country,
           consumerComplianceName:   consumer.complianceOfficerName,
           consumerComplianceEmail:  consumer.complianceOfficerEmail,
           consumerEdcEndpoint:      consumer.edcEndpoint,
           providerName:             provider.name,
           providerCountryCode:      provider.country,
           providerComplianceName:   provider.complianceOfficerName,
           providerComplianceEmail:  provider.complianceOfficerEmail,
           providerEdcEndpoint:      provider.edcEndpoint,
           asset:                    coalesce(a.name, a.title),
           accessLogCount:           COUNT { (te:TransferEvent) WHERE te.contractId = n.contractId }
         } AS negotiation
         ORDER BY negotiation.timestamp DESC
         LIMIT $limit`;
}
