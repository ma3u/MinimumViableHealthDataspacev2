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
 * Every component the hub deploys, once, for the operator's components page
 * (/admin/components) and its two API routes.
 *
 * `aca` is the Container App in rg-mvhd-dev (scripts/azure/), `docker` the
 * container of the compose stacks (docker-compose*.yml). An empty name means
 * the component has no equivalent there: Traefik is ACA's own ingress on
 * Azure, the CFM and the EUDI verifier have their own compose files with
 * other container names. The routes also list any app they find in the
 * resource group that is not in this list, so a new app shows up before it
 * gets a row here.
 */

export type ComponentLayer =
  | "edc-core"
  | "provisioning"
  | "identity"
  | "trust"
  | "infrastructure"
  | "operations";

export const LAYER_ORDER: readonly ComponentLayer[] = [
  "edc-core",
  "provisioning",
  "identity",
  "trust",
  "infrastructure",
  "operations",
];

export interface DeployedComponent {
  component: string;
  aca: string;
  docker: string;
  layer: ComponentLayer;
}

export const DEPLOYED_COMPONENTS: readonly DeployedComponent[] = [
  // EDC-V core: the control plane holds every participant's context (ADR-078)
  {
    component: "Control Plane",
    aca: "mvhd-controlplane",
    docker: "health-dataspace-controlplane",
    layer: "edc-core",
  },
  // siglet is the data plane on EDC 1.0 (runtimes/edc/README.md)
  {
    component: "Data Plane (siglet)",
    aca: "mvhd-siglet",
    docker: "health-dataspace-siglet",
    layer: "edc-core",
  },
  // The push data plane with Event Hubs as its Kafka broker (ADR-095, ADR-096)
  {
    component: "Data Plane (push)",
    aca: "mvhd-dataplane",
    docker: "health-dataspace-dataplane",
    layer: "edc-core",
  },
  {
    component: "NATS",
    aca: "mvhd-nats",
    docker: "health-dataspace-nats",
    layer: "edc-core",
  },
  // Connector Fabric Manager v0.1.0 (#1285): tenant and participant managers
  // and the agents that provision a participant's context, keys and DID
  {
    component: "CFM Tenant Manager",
    aca: "mvhd-cfm-tmanager",
    docker: "health-dataspace-cfm7-tmanager",
    layer: "provisioning",
  },
  {
    component: "CFM Provision Manager",
    aca: "mvhd-cfm-pmanager",
    docker: "health-dataspace-cfm7-pmanager",
    layer: "provisioning",
  },
  {
    component: "CFM Agents",
    aca: "mvhd-cfm-agents",
    docker: "health-dataspace-cfm7-edcvagent",
    layer: "provisioning",
  },
  {
    component: "Identity Hub",
    aca: "mvhd-identityhub",
    docker: "health-dataspace-identityhub",
    layer: "identity",
  },
  {
    component: "Issuer Service",
    aca: "mvhd-issuerservice",
    docker: "health-dataspace-issuerservice",
    layer: "identity",
  },
  {
    component: "Keycloak",
    aca: "mvhd-keycloak",
    docker: "health-dataspace-keycloak",
    layer: "identity",
  },
  // The patient's sign-in with the EUDI Wallet (#182)
  {
    component: "EUDI Verifier",
    aca: "mvhd-eudi-verifier",
    docker: "",
    layer: "identity",
  },
  {
    component: "Vault",
    aca: "mvhd-vault",
    docker: "health-dataspace-vault",
    layer: "trust",
  },
  // The access body's Trustee (KBS, Attestation Service, RVPS) for the SPEs
  // (ADR-068, #774)
  {
    component: "Trustee",
    aca: "mvhd-trustee",
    docker: "health-dataspace-trustee",
    layer: "trust",
  },
  {
    component: "Neo4j",
    aca: "mvhd-neo4j",
    docker: "health-dataspace-neo4j",
    layer: "infrastructure",
  },
  {
    component: "Neo4j Proxy",
    aca: "mvhd-neo4j-proxy",
    docker: "health-dataspace-neo4j-proxy",
    layer: "infrastructure",
  },
  {
    component: "Catalog Enricher",
    aca: "mvhd-catalog-enricher",
    docker: "",
    layer: "infrastructure",
  },
  {
    component: "Claude Federation",
    aca: "mvhd-claude-federation",
    docker: "",
    layer: "infrastructure",
  },
  {
    component: "UI",
    aca: "mvhd-ui",
    docker: "health-dataspace-ui",
    layer: "infrastructure",
  },
  {
    component: "Traefik",
    aca: "",
    docker: "health-dataspace-traefik",
    layer: "infrastructure",
  },
  // Grafana, Loki, Prometheus and the OTel collector (ADR-045)
  {
    component: "Observability (Grafana)",
    aca: "mvhd-observability",
    docker: "mvhd-lgtm",
    layer: "operations",
  },
];

/** The Flexible Server every database lives on (ADR-041). Not a Container App. */
export const AZURE_POSTGRES_SERVER = "mvhd-pg-b53a0449";

/** The component an unknown app in the resource group is shown as. */
export function componentForApp(app: string): DeployedComponent {
  return (
    DEPLOYED_COMPONENTS.find((c) => c.aca === app) ?? {
      component: app,
      aca: app,
      docker: "",
      layer: "infrastructure",
    }
  );
}

/** The Grafana on Azure (scripts/azure/16-observability-app.sh); sign-in with Keycloak. */
export const GRAFANA_URL = "https://grafana.ehds.mabu.red";

export const GRAFANA_DASHBOARDS = [
  {
    title: "EHDS audit trail",
    path: "/d/mvhd-ehds-audit/ehds-audit-trail",
    description:
      "Both hash chains re-verified on every refresh, refused requests, failed audit writes",
  },
  {
    title: "EDC contracts and transfers",
    path: "/d/mvhd-edc-dsp/edc-contracts-and-transfers",
    description:
      "DSP negotiations and transfers by state, the ones that did not complete and why",
  },
  {
    title: "Load and stress test",
    path: "/d/mvhd-load-test/load-and-stress-test",
    description: "k6 runs: users, p95 by kind, which container saturates",
  },
] as const;
