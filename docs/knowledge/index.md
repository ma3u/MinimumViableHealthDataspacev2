# Knowledge bundle (OKF v0.2)

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-30 · [All documents](../README.md) · Previous: [Architecture decisions](../ADRs/README.md) · Next: [UI](services/ui.md)

<details open>
<summary>Contents</summary>

- [services/ — running components](#services--running-components)
- [datamodels/ — graph & wire formats](#datamodels--graph--wire-formats)
- [apis/ — surfaces & contracts](#apis--surfaces--contracts)
- [runbooks/ — operational procedures](#runbooks--operational-procedures)
- [security/ — reports and assessments](#security--reports-and-assessments)
- [decisions/](#decisions)

</details>

<!-- docs-index:end -->

One concept per file; the path is the concept identity; concepts cross-link into
a graph. Change history in [log.md](log.md). Populated only from real repo
content — gaps are marked `UNKNOWN`.

Frontmatter carries the v0.2 trust signals: `generated: { by, at }` (producer +
last meaningful change, taken from git), `verified: { by, at }` (human review at
merge), and `status:`. `index.md` and `log.md` are reserved files and carry no
frontmatter. Spec:
[open-knowledge-format/SPEC.md](https://github.com/GoogleCloudPlatform/open-knowledge-format/blob/main/SPEC.md).

## services/ — running components

[neo4j](services/neo4j.md) · [neo4j-proxy](services/neo4j-proxy.md) ·
[ui](services/ui.md) · [keycloak](services/keycloak.md) ·
[catalog-crawler](services/catalog-crawler.md) ·
[catalog-enricher](services/catalog-enricher.md) ·
[dataplane](services/dataplane.md) · [nats](services/nats.md) · [vault](services/vault.md) ·
[postgres](services/postgres.md)

## datamodels/ — graph & wire formats

[graph-5layer](datamodels/graph-5layer.md) ·
[fhir-r4-nodes](datamodels/fhir-r4-nodes.md) ·
[omop-cdm-nodes](datamodels/omop-cdm-nodes.md) ·
[dsp-contract-chain](datamodels/dsp-contract-chain.md) ·
[healthdcat-ap](datamodels/healthdcat-ap.md) ·
[participant-directory](datamodels/participant-directory.md) ·
[secondary-use-opt-out](datamodels/secondary-use-opt-out.md) ·
[bonus-programme-consent](datamodels/bonus-programme-consent.md) ·
[openehr-source](datamodels/openehr-source.md)

## apis/ — surfaces & contracts

[nextjs-api-routes](apis/nextjs-api-routes.md) ·
[neo4j-proxy-endpoints](apis/neo4j-proxy-endpoints.md) ·
[mock-fixtures](apis/mock-fixtures.md) ·
[persona-overview](apis/persona-overview.md) ·
[hdab-tasks](apis/hdab-tasks.md)

## runbooks/ — operational procedures

[local-minimal-stack](runbooks/local-minimal-stack.md) ·
[jad-stack-seeding](runbooks/jad-stack-seeding.md) ·
[azure-deploy](runbooks/azure-deploy.md) ·
[keycloak-realm-drift](runbooks/keycloak-realm-drift.md) ·
[attacks-on-the-hub](runbooks/attacks-on-the-hub.md) (#586) ·
[federated-discovery](runbooks/federated-discovery.md) ·
[postgres-16-to-17-azure](runbooks/postgres-16-to-17-azure.md) (retired) ·
[aca-postgres-ephemeral-recovery](runbooks/aca-postgres-ephemeral-recovery.md) (retired) ·
[eudi-wallet-backend-local](runbooks/eudi-wallet-backend-local.md) ·
[eudi-wallet-ios-local](runbooks/eudi-wallet-ios-local.md) ·
[eudi-verifier-self-hosted](runbooks/eudi-verifier-self-hosted.md) ·
[postgres-certificate-check](runbooks/postgres-certificate-check.md) ·
[tls-proxy](runbooks/tls-proxy.md) (not deployed yet) ·
[cost-efficient-logging](runbooks/cost-efficient-logging.md) ·
[klarbefund-connect](runbooks/klarbefund-connect.md) ·
[live-demo-off-hours](runbooks/live-demo-off-hours.md) ·
[query-audit-chain](runbooks/query-audit-chain.md) ·
[neo4j-backup](runbooks/neo4j-backup.md) (proposed) ·
[load-and-stress-test](runbooks/load-and-stress-test.md) ·
[edc-v018-on-azure](runbooks/edc-v018-on-azure.md) (historical) ·
[edc-1-on-azure](runbooks/edc-1-on-azure.md) (draft) ·
[fewer-hops-rollout](runbooks/fewer-hops-rollout.md) (#1430) ·
[dataplane-on-azure](runbooks/dataplane-on-azure.md) (draft) ·
[spe-attestation-azure](runbooks/spe-attestation-azure.md) ·
[cfm-fork](runbooks/cfm-fork.md) (draft) ·
[claude-oidc-setup](runbooks/claude-oidc-setup.md) ·
[healthdata-eu-starter-kit-local](runbooks/healthdata-eu-starter-kit-local.md) (#1480)

## security/ — reports and assessments

Security and data protection are tested by the project itself; see
[README: Security and data protection](../../README.md#security-and-data-protection).
[operational-guideline](../security/operational-guideline.md) ·
[security-test-report-2026-10-15](../security/security-test-report-2026-10-15.md) ·
[threat-model (hub)](../security/threat-model.md) ·
[threat-model-klarbefund](../security/threat-model-klarbefund.md) ·
[bsi-c5-gap-analysis](../security/bsi-c5-gap-analysis.md) ·
[klarbefund user guide](../klarbefund/user-guide.md) ·
[klarbefund developer guide](../klarbefund/developer-guide.md) ·
[klarbefund self-assessment](../klarbefund/self-assessment.md) ·
[klarbefund evidence](../klarbefund/evidence.md) ·
[report-for-health-insurers](../klarbefund/report-for-health-insurers.md) ·
[sbom](../sbom/README.md)

## decisions/

[decisions/index.md](decisions/index.md) → canonical ADR corpus in `docs/ADRs/`.
