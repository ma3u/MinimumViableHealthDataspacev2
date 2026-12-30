/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/** Static-export mock path mapping — keyed by exact endpoint or prefix */
const STATIC_MOCK_MAP: Record<string, string> = {
  "/api/catalog": "/mock/catalog.json",
  "/api/catalog/jsonld": "/mock/catalog_jsonld.json",
  // Metadata quality scores from hdeu-mqa-evaluator (ADR-118)
  "/api/catalog/quality": "/mock/catalog_quality.json",
  "/api/graph": "/mock/graph.json",
  "/api/compliance": "/mock/compliance.json",
  "/api/compliance/tck": "/mock/compliance_tck.json",
  // Imports waiting for the access body's review (#1236)
  "/api/spe-imports/staged": "/mock/spe_imports_staged.json",
  "/api/permits": "/mock/permits.json",
  "/api/activity-report": "/mock/activity_report.json",
  "/api/compliance/requests": "/mock/requests.json",
  "/api/compliance/applications": "/mock/applications.json",
  "/api/compliance/findings": "/mock/findings.json",
  "/api/compliance/results": "/mock/results.json",
  "/api/information": "/mock/information.json",
  "/api/jurisdictions": "/mock/jurisdictions.json",
  "/api/compliance/information-requests": "/mock/information_requests.json",
  "/api/patient": "/mock/patient.json",
  "/api/patient/profile": "/mock/patient_profile_list.json",
  "/api/patient/insights": "/mock/patient_insights.json",
  "/api/patient/research": "/mock/patient_research.json",
  "/api/patient/programmes": "/mock/patient_programmes.json",
  "/api/patient/opt-out": "/mock/patient_opt_out.json",
  "/api/patient/observations": "/mock/patient_observations.json",
  "/api/patient/app-devices": "/mock/patient_app_devices.json",
  "/api/patient/wallet-link": "/mock/patient_wallet_link.json",
  "/api/analytics": "/mock/analytics.json",
  "/api/eehrxf": "/mock/eehrxf.json",
  "/api/eehrxf/national": "/mock/eehrxf_national.json",
  "/api/nlq": "/mock/nlq_templates.json",
  "/api/federated": "/mock/federated_stats.json",
  "/api/credentials": "/mock/credentials.json",
  "/api/credentials/definitions": "/mock/credential_definitions.json",
  "/api/trust-center": "/mock/trust_center.json",
  "/api/participants": "/mock/participants.json",
  "/api/participants/me": "/mock/participants_me.json",
  "/api/assets": "/mock/assets.json",
  "/api/admin/tenants": "/mock/admin_tenants.json",
  "/api/admin/participants": "/mock/admin_participants.json",
  "/api/admin/policies": "/mock/admin_policies.json",
  "/api/admin/components": "/mock/admin_components.json",
  "/api/admin/components/topology": "/mock/admin_components_topology.json",
  "/api/admin/components/managed": "/mock/admin_components_managed.json",
  "/api/credentials/actions": "/mock/credentials_actions.json",
  "/api/admin/spe": "/mock/admin_spe.json",
  "/api/odrl/scope": "/mock/odrl_scope.json",
};

/** Prefix-based mock paths — matched via startsWith (checked after exact, first match wins) */
const STATIC_MOCK_PREFIX: [string, string][] = [
  // The activity report for DG SANTE's Biennial Reporting Assistant (#1480)
  [
    "/api/activity-report?format=biennial",
    "/mock/activity_report_biennial.json",
  ],
  // HealthDCAT-AP Release 9 JSON-LD of one dataset (#700)
  ["/api/catalog/jsonld?", "/mock/catalog_jsonld.json"],
  // Persona-specific graph views (checked before default /api/graph)
  ["/api/graph?persona=patient", "/mock/graph_patient.json"],
  ["/api/graph?persona=hospital", "/mock/graph_hospital.json"],
  ["/api/graph?persona=researcher", "/mock/graph_researcher.json"],
  ["/api/graph?persona=edc-admin", "/mock/graph_edc_admin.json"],
  ["/api/graph?persona=hdab", "/mock/graph_hdab.json"],
  ["/api/graph?persona=trust-center", "/mock/graph_trust_center.json"],
  ["/api/graph?", "/mock/graph.json"],
  // Graph node properties (return empty in static mode)
  ["/api/graph/node?", "/mock/graph.json"],
  ["/api/graph/expand?", "/mock/graph.json"],
  // Patient profile — specific patient IDs first
  ["/api/patient/profile?patientId=P1", "/mock/patient_profile_patient1.json"],
  ["/api/patient/profile?patientId=P2", "/mock/patient_profile_patient2.json"],
  ["/api/patient/profile?", "/mock/patient_profile_patient1.json"],
  // Patient sub-routes with query params. The pages ask for the persona's
  // own record (useOwnRecord), so patient2 gets P2's file; any other id, P1
  // included, gets the P1 file.
  [
    "/api/patient/insights?patientId=P2",
    "/mock/patient_insights_patient2.json",
  ],
  [
    "/api/patient/research?patientId=P2",
    "/mock/patient_research_patient2.json",
  ],
  ["/api/patient/insights?", "/mock/patient_insights.json"],
  ["/api/patient/research?", "/mock/patient_research.json"],
  ["/api/patient/opt-out?", "/mock/patient_opt_out.json"],
  ["/api/patient/observations?", "/mock/patient_observations.json"],
  // FHIR documents of a record (#1171): P1's index, Patient Summary, newest
  // lab report and a hospital discharge report (#1386), whichever record or report is named.
  ["/api/patient/documents?", "/mock/patient_documents.json"],
  [
    "/api/patient/documents/patient-summary?",
    "/mock/patient_document_patient_summary.json",
  ],
  [
    "/api/patient/documents/lab-report?",
    "/mock/patient_document_lab_report.json",
  ],
  [
    "/api/patient/documents/discharge-report?",
    "/mock/patient_document_discharge_report.json",
  ],
  // Bonus programs (#934): the list for a named record, and the member's own
  // result for a program year, which the static demo shows as goal met.
  ["/api/patient/programmes?", "/mock/patient_programmes.json"],
  [
    "/api/patient/programmes/evaluation?",
    "/mock/patient_programmes_evaluation.json",
  ],
  // Persona overview (issue #271): the patient view is served, the rest say so
  ["/api/overview?persona=patient", "/mock/overview_patient.json"],
  ["/api/overview?persona=hdab", "/mock/overview_hdab.json"],
  ["/api/overview?persona=hospital", "/mock/overview_hospital.json"],
  ["/api/overview?persona=researcher", "/mock/overview_researcher.json"],
  ["/api/overview?persona=", "/mock/overview_not_implemented.json"],
  ["/api/overview", "/mock/overview_patient.json"],
  // One patient's clinical timeline, the same synthetic events for any id
  // (a PATIENT persona reads its own timeline from /api/patient instead)
  ["/api/patient?patientId=", "/mock/patient_timeline.json"],
  // Legacy patient endpoint
  ["/api/patient?", "/mock/patient_default.json"],
  // Other prefixes
  ["/api/compliance?", "/mock/compliance_check.json"],
  ["/api/negotiations", "/mock/negotiations.json"],
  // Which transfers the SPEs hold already (#876)
  ["/api/spe-imports?", "/mock/spe_imports.json"],
  // An imported transfer in the graph viewer (#876)
  ["/api/spe-imports/", "/mock/spe_import_graph.json"],
  ["/api/transfers", "/mock/transfers.json"],
  // An agreement held for an offer, used instead of negotiating (#1451);
  // before the one-agreement prefix below, which would answer it otherwise.
  ["/api/agreements/reusable", "/mock/agreements_reusable.json"],
  // One contract agreement, for the transfer details (#876)
  ["/api/agreements/", "/mock/agreement.json"],
  // The datasets a registered asset can be linked to (ADR-130), for the two
  // holders of the bundled list; the other participants publish none here.
  [
    "/api/assets/datasets?participantId=24be78bf13fc4873b503844d908fcbd2",
    "/mock/assets_datasets_alpha.json",
  ],
  [
    "/api/assets/datasets?participantId=c6ac1eb17d3342e29c726589ad85bace",
    "/mock/assets_datasets_lmc.json",
  ],
  ["/api/assets/datasets?", "/mock/assets_datasets_none.json"],
  // The dataset one asset releases, as neo4j/register-dataspace-assets.cypher
  // links the bundled ones.
  ["/api/assets/fhir-", "/mock/asset_dataset_fhir.json"],
  ["/api/assets/omop-cohort-statistics/", "/mock/asset_dataset_omop.json"],
  ["/api/assets/healthdcatap-catalog/", "/mock/asset_dataset_catalogue.json"],
  [
    "/api/assets/federated-healthdcatap-catalog/",
    "/mock/asset_dataset_catalogue.json",
  ],
  ["/api/assets/", "/mock/asset_dataset_none.json"],
  ["/api/tasks", "/mock/tasks.json"],
  ["/api/admin/audit", "/mock/admin_audit.json"],
  ["/api/participants/", "/mock/credentials.json"],
];

/** The demo patient persona in use, if any (static mode only). */
function patientPersona(): "patient1" | "patient2" | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("demo-persona");
    return raw === "patient1" || raw === "patient2" ? raw : null;
  } catch {
    return null;
  }
}

function resolveMockPath(endpoint: string): string {
  // PATIENT role restriction: return restricted patient data (own record only)
  const persona = endpoint === "/api/patient" ? patientPersona() : null;
  if (persona === "patient2") return "/mock/patient_restricted_patient2.json";
  if (persona === "patient1") return "/mock/patient_restricted.json";

  const exact = STATIC_MOCK_MAP[endpoint];
  if (exact) return exact;

  for (const [prefix, path] of STATIC_MOCK_PREFIX) {
    if (endpoint.startsWith(prefix)) return path;
  }
  return endpoint; // fallback: pass through unchanged
}

export async function fetchApi(
  endpoint: string,
  init?: RequestInit,
): Promise<Response> {
  const isStatic = process.env.NEXT_PUBLIC_STATIC_EXPORT === "true";
  const basePath = isStatic ? "/MinimumViableHealthDataspacev2" : "";

  if (isStatic) {
    // Return synthetic success for non-GET mutations (POST/PUT/DELETE/PATCH)
    // so donate/revoke/create buttons work visually in the static demo.
    const method = (init?.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return new Response(
        JSON.stringify({ ok: true, message: "Registered in demo mode." }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    const mockPath = resolveMockPath(endpoint);
    // Simulate small latency to make it feel natural
    await new Promise((resolve) => setTimeout(resolve, 300));
    return fetch(basePath + mockPath, init);
  }

  return fetch(endpoint, init);
}
