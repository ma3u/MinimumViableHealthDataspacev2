# EDC runtimes (ADR-076)

Thin launchers for the control plane, IdentityHub and IssuerService, assembled
from released `org.eclipse.edc` modules. The EDC version is set once, in
`gradle/libs.versions.toml`.

```bash
docker compose -f docker-compose.yml -f docker-compose.jad.yml build controlplane identityhub issuerservice
```

`docker-compose.jad.yml` names them `mvhd/edc-<runtime>:1.0.0-RC5` with a
`build:` section, so `docker compose up` builds them when they are missing. The
build runs inside the Gradle image, so no local JDK or Gradle is needed. CI
builds them once per run (`compliance.yml`, job `edc-images`).

The build asks Maven Central first. When it answers 429, which some of GitHub's
runners get for minutes on end, `build-launcher.sh` goes on with Google's copy
of it (`MAVEN_MIRROR`, read by `settings.gradle.kts`).

## The official DSP TCK (#338, #711)

`controlplane-tck` is a fourth launcher, never deployed: the same virtual
control plane and EHDS policy vocabulary as `controlplane`, with EDC's own
connector-under-test modules in place of DCP (`iam-mock`, and
`tasks-tck-extension`, which seeds the TCK's offers and agreements and opens
the `/tck` endpoint the TCK uses to start a negotiation or a transfer). EDC
builds its TCK connector the same way, in
`system-tests/tck/dsp-tck-virtual-connector-under-test`.

One part of `tasks-tck-extension` is replaced: its guard saves a test's next
step and the state that step leads to in two transactions, and a step read in
between is lost, so a test timed out in about one run of three on GitHub.
`StepGuardExtension` saves both in one (#1578, ADR-134).

```bash
./scripts/run-eclipse-dsp-tck.sh      # build, run eclipsedataspacetck/dsp-tck-runtime, report, clean up
```

`docker-compose.tck.yml` is standalone (own project, network and database), so
it runs next to the JAD stack. On 2026-11-08 the TCK 1.0.2 passed all 65 tests
against EDC 1.0.0-RC5. `eclipse-tck.yml` runs it and the DCP TCK below: every
night `main` changed, and on a pull request that changes this directory
(ADR-134).

### The same TCK against Simpl-Open's connector

```bash
./scripts/run-eclipse-dsp-tck.sh --simpl   # simpl-edc 1.0.26 (compose profile simpl), report to test-results/dsp-tck-simpl
```

Simpl's published image, `simpl-edc` 1.0.26 (EDC 0.10.1), seeded through its
Management API with the offers EDC seeds for its own run. It is amd64 only and
takes about three minutes to boot emulated on arm64. It has no TCK hook, so
the tests in which it acts as consumer, and the transfers that need a seeded
agreement, cannot pass; the summary counts them apart. Not in the nightly: its
result is a finding about Simpl, not a gate for the hub. The findings are in
#711.

## The official DCP TCK (#971)

`identity-hub-tck` is a fifth launcher, never deployed: the same IdentityHub
modules as `identity-hub`, in memory, with the hooks IdentityHub's own TCK
tests install (`e2e-tests/tck-tests` at v1.0.0-RC8). Its one extension,
`DcpTckHooksExtension`, reads the TCK's scope alias
(`org.eclipse.dspace.dcp.vc.type`), creates the holder's participant context
with an STS account, and saves the credential request the TCK's test
credentials answer, so the Storage API accepts them.

```bash
./scripts/run-eclipse-dcp-tck.sh      # build, run eclipsedataspacetck/dcp-tck-runtime per package, report, clean up
```

`issuerservice-tck` is a sixth, also never deployed: the IssuerService modules,
in memory, with what IdentityHub's issuer TCK test sets up
(`DcpIssuerIssuanceFlowWithDockerTest`): an attestation type `tck-test` that
always answers, the issuer's participant context, the TCK's holder, the
MembershipCredential and SensitiveDataCredential definitions, and a hook that
drops an earlier issuance for a repeated holderPid.

`controlplane-dcp-tck` is a seventh, never deployed: the hub's virtual control
plane with its DCP feature and EHDS extension, in memory, as the verifier.
EDC's own verifier TCK test (`DcpPresentationFlowWithDockerTest`) runs a
classic connector with a mocked STS; there is no virtual one upstream. Its one
extension, `DcpVerifierTckExtension`, registers an STS type `tck` that signs
with a key made at start, serves the verifier's DID document with that key on
7083, and creates the `verifier` participant context with the configuration
`scripts/seed-cp-participant-config.sh` gives the hub's participants and
`edc.iam.sts.type = tck`. Everything the verifier checks is the hub's DCP code.
Two settings matter: `-Dorg.bouncycastle.native.cpu_variant=java` (bc-lts's
native probe cannot load on Alpine arm64, and every signature check then
fails with a 500), and `edc.did.resolver.cache.expiry = 0` (the TCK makes new
keys on every run).

The script runs four test packages: the Credential Service's presentation
(19 tests) and issuance (35), the Issuer Service's issuance (41), and the
verifier's presentation flow (22), all passing with dcp-tck 1.3.0 and 1.2.2.
Since 1.3.0 the TCK issues VC 2.0 JOSE credentials by default and reads the VP
JWT itself, so the holder hook requests both formats and `identityhub-tck` sets
`edc.iam.presentation.vcdm20.plain.enabled`; the hub's IdentityHub keeps the
enveloped default (IdentityHub #1238). EDC's own TCK tests needed the same two
changes ([IdentityHub#1388](https://github.com/eclipse-edc/IdentityHub/issues/1388)).
`docker-compose.dcp-tck.yml` is standalone, like the DSP TCK's.

## Running them in the compose stack (#881)

`docker-compose.jad.yml` runs the five EDC containers on these images, each on
its own `*_v1` database. A fresh `postgres_data` volume gets them from
`jad/init-postgres-edc1.sql`; on an existing volume, run that file once with
psql as `cp`. The 0.18 services (the CFM managers and agents, the JAD data
planes) are behind the `edc018` profile until #927 removes them. Back up the
`vault_data` and `postgres_data` volumes before switching an existing stack:
seeding writes keys to Vault.

What the 1.0 stack needs beyond the image swap, found in the spike:

- Keycloak: the operator clients (`admin`, `provisioner`) need the scopes
  `management-api:admin`, `identity-api:admin` and `issuer-admin-api:admin`.
  1.0 authorizes by scope, not by the `role` claim. A tenant is identified by
  its token's `sub`, which must equal the participant context id; the `issuer`
  client gets a hardcoded `sub` mapper and requests its scopes explicitly.
- API versions: Management API `v5` only; IdentityHub and IssuerService `v1`.
- Each participant context is linked to the DSP profile:
  `PUT /v5/participants/{id}/profiles` with `["http-dsp-profile-2025-1"]`.
- There is no EDC data plane. siglet 0.1.6 is the data plane (`jad/siglet-edc1.toml`):
  it answers the control plane's Data Plane Signaling and issues the access
  token. The consumer reads `{endpoint, token}` from its siglet
  (`GET /tokens/{participantContextId}/{transferId}` on port 8080), and the
  endpoint is the neo4j-proxy's `/dataspace/data`, which verifies the token
  against siglet's JWKS and serves the dataset the token names. The JAD data
  planes `dataplane-fhir` and `dataplane-omop` are not needed. A consumer
  context needs a data plane registration as well as the provider's, or its
  transfer ends "No dataplane found". The bonus programme's answer
  (`bonus-programme-answer`, ADR-091) is one of those datasets, and its route
  answers such a pull only.

Two pieces of code, both exceptions to ADR-076 decision 1 awaiting their own ADR:

- `issuerservice/.../DemoAttestationsExtension.java`: the "membership",
  "manufacturer" and "purpose" attestation types our seeds use ("purpose"
  since ADR-090, for a DataProcessingPurposeCredential).
- `controlplane/.../EhdsPolicyVocabularyExtension.java`: declares the EHDS
  actions and left operands of the standard policies (ADR-077), so 1.0's
  policy validation accepts them. Declared, not enforced: they are bound to a
  scope EDC never evaluates, as on 0.18, where they were not enforced either.

And two with their ADR:

- `controlplane/.../policy/EhdsAttestedPurposeExtension.java`
  ([ADR-090](../../docs/ADRs/ADR-090-the-connector-admits-only-an-attested-bonus-payout-purpose.md)):
  the one EHDS term the control plane enforces, `ehds:attestedPurpose`, bound
  to the negotiation and transfer scopes. The consumer presents its
  DataProcessingPurposeCredential for it (`AttestedPurposeScopeExtractor`) and
  the provider admits only a purpose the policy names
  (`AttestedPurposeFunction`). The bonus programme policy uses it; the TCK
  launcher has no DCP, so there only the function is bound.

- `controlplane/.../nats/NatsTaskStreamsLivenessExtension.java`
  ([ADR-084](../../docs/ADRs/ADR-084-the-control-plane-restarts-when-its-nats-task-streams-are-gone.md)):
  liveness fails when NATS has lost `cn-stream` or `tp-stream`, which 1.0
  creates in memory and at startup only. EDC's own subscriber check sees only
  the connection, which the client reopens after a NATS restart. Read
  `/api/check/liveness`: `/api/check/health` is the startup status.
  `MVHD_NATS_TASKSTREAMS_LIVENESS_ENABLED=false` turns it off. It stays here:
  EDC declined the check upstream on 2026-11-10
  ([eclipse-edc/Connector#6211](https://github.com/eclipse-edc/Connector/pull/6211)).
  It assumes `edc.nats.{cn,tp}.subscriber.autocreate=true`; with the streams
  provisioned outside EDC, turn it off, or a lost stream restarts the control
  plane in a loop.

The image build runs the unit tests of these extensions
(`gradle :<runtime>:test :<runtime>:shadowJar` in the Dockerfile), so no image
is built when one fails.

### Back to 0.18 on the compose stack

Rehearsed on 2026-11-09 (#927): the 0.18 images came back on the databases and
Vault keys that 1.0 had left alone, with no new seed, and the three suites
reached the 0.18 floors (identity 27/0/0, dataspace 32/0/1, health domain
27/0/3).

- **The 0.18 point is `80fea9ad^` (`ddb660c4`), not `ba42e85^`.** #920 moved
  the compose files to 1.0 before #932 switched the images: the control
  plane's POLICY scopes to `prefix.mapping`, the CFM shim and the live UI to
  Management API `v5`, the seeds and the suites to the 1.0 paths. On
  `ba42e85^` the 0.18 control plane stops at boot, because 0.18 reads
  `prefix-mapping`:
  `Error booting runtime: DcpScope prefixMapping cannot be null for POLICY type`.
- **Copy the volumes first**, with the containers that write to them stopped:
  `postgres_data`, `vault_data`, `vault_keys` and `nats_data`.
- **Start 0.18 from a worktree at `80fea9ad^`**, in the order of its
  `scripts/bootstrap-jad.sh`, each step with
  `docker compose -p minimumviablehealthdataspacev2 ... up -d --no-deps <services>`,
  so the containers use the existing volumes and nothing else is recreated.
  Not with the script itself: its `down --remove-orphans` also removes the EUDI
  wallet containers. The 0.18 readiness URL answers 401, so a wait must accept
  that. Then run that worktree's three suites.
- **Forward** with `scripts/bootstrap-jad.sh` on `main`. From a worktree, set
  `COMPOSE_PROJECT_NAME=minimumviablehealthdataspacev2`, or compose names the
  project after the folder and starts on empty volumes. Bind mounts point into
  the folder a container was created from, so create the stack from a checkout
  that stays.

Azure does not use this commit: `migrate-edc-to-v1.sh rollback` restores the
definitions saved on 2026-11-06, whose control plane still carries
`prefix-mapping`.
