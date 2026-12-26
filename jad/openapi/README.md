# Connector API descriptions

The OpenAPI files of the services the hub calls, not of the hub itself. The
hub's own API is [`ui/public/openapi.yaml`](../../ui/public/openapi.yaml).

| Service               | Base path on the compose stack        | Segment         | OpenAPI file                                                                                                                                           |
| --------------------- | ------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| EDC control plane     | `http://localhost:11003/api/mgmt`     | `/v5`           | [Management API 4.4.0](https://eclipse-edc.github.io/Connector/openapi/management-api/4.4.0/management-api.yaml), which holds `/v4` and `/v5`          |
| EDC IdentityHub       | `http://localhost:11005/api/identity` | `/v1`           | [Identity API 1.2.0](https://eclipse-edc.github.io/IdentityHub/openapi/identity-api/1.2.0/identity-api.yaml)                                           |
| EDC IssuerService     | `http://localhost:10013/api/admin`    | `/v1`           | [Issuer Admin API 1.3.0](https://eclipse-edc.github.io/IdentityHub/openapi/issuer-admin-api/1.3.0/issuer-admin-api.yaml)                               |
| CFM Provision Manager | `http://localhost:18182`              | `/api/v1alpha1` | [cfm v0.1.0](https://github.com/eclipse-cfm/cfm/blob/v0.1.0/pmanager/docs/openapi.json)                                                                |
| CFM Tenant Manager    | `http://localhost:18181`              | `/api/v1alpha1` | [`tenant-manager.yaml`](tenant-manager.yaml), taken from the JAD repository on 2026-03-09 and not compared with the running service; none is published |

The EDC versions are the ones EDC 1.0.0 names for itself, in
[`management-api-version.json`](https://github.com/eclipse-edc/Connector/blob/v1.0.0/extensions/common/api/management-api-configuration/src/main/resources/management-api-version.json),
[`identity-api-version.json`](https://github.com/eclipse-edc/IdentityHub/blob/v1.0.0/extensions/api/identity-api/identity-api-configuration/src/main/resources/identity-api-version.json) and
[`issuer-admin-api-version.json`](https://github.com/eclipse-edc/IdentityHub/blob/v1.0.0/extensions/api/issuer-admin-api/issuer-admin-api-configuration/src/main/resources/issuer-admin-api-version.json).
When `runtimes/edc/gradle/libs.versions.toml` moves to another EDC release,
read them there again and change the links.

Until 2026-12-26 this folder held copies of the first four from March 2026.
Every path in the three EDC copies is in the published files, which have 92
more, and nothing used the TypeScript types a script made from the copies, so
copies and script were removed (#1074).

A deployment still on EDC 0.18 serves `/v5beta`; the hub's client rewrites the
segment from `EDC_MGMT_API_VERSION` (`ui/src/lib/edc/client.ts`).

## What exercises the real services

`bruno/MVHDv2/10 Connecting partner` sends its requests to the Management API,
IdentityHub and IssuerService of a local stack, DSP 2025-1 and DCP v1.0
included: `./scripts/run-api-tests.sh Local "10 Connecting partner"`.
