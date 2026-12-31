# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# Neo4j Query Proxy — multi-stage Docker build
# =============================================================================
# Bridges DCore data planes ↔ Neo4j graph database (ADR-2).
# Translates HTTP requests into Cypher queries, serialises results as
# FHIR Bundle JSON, OMOP CSV/JSON, or HealthDCAT-AP JSON-LD.
# =============================================================================

# Build context is the repository root, for packages/query-rules, the query
# rules the workspaces' gateway builds from too (ADR-100 decision 2):
#   docker build -f services/neo4j-proxy/Dockerfile -t mvhd/neo4j-proxy:local .
# Dockerfile.dockerignore keeps the context to the proxy and the package.
#
# The build stage mirrors the repository (/src/services/neo4j-proxy beside
# /src/packages/query-rules): npm's lockfile names the package by its path
# relative to the proxy, ../../packages/query-rules, and npm ci fails on any
# other layout. The runtime gets the package as a copy inside node_modules
# instead of npm's link, so it needs no such layout.

FROM node:22-alpine AS builder
WORKDIR /src/services/neo4j-proxy
COPY packages/query-rules/package.json packages/query-rules/tsconfig.json /src/packages/query-rules/
COPY packages/query-rules/src /src/packages/query-rules/src
COPY services/neo4j-proxy/package.json services/neo4j-proxy/package-lock.json ./
RUN npm ci --ignore-scripts
COPY services/neo4j-proxy/tsconfig.json ./
COPY services/neo4j-proxy/src/ ./src/
RUN npm run build
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force && \
    rm node_modules/@health-dataspace/query-rules && \
    mkdir node_modules/@health-dataspace/query-rules && \
    cp -R /src/packages/query-rules/package.json /src/packages/query-rules/dist node_modules/@health-dataspace/query-rules/

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
# The server starts with node, so npm, npx and corepack leave the runtime, and
# with them the packages npm bundles. busybox and ssl_client take Alpine's
# current fixed release; busybox's wget runs the HEALTHCHECK.
# hadolint ignore=DL3018
RUN apk add --no-cache --upgrade busybox busybox-binsh ssl_client && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY services/neo4j-proxy/package.json ./
COPY --from=builder /src/services/neo4j-proxy/node_modules ./node_modules
COPY --from=builder /src/services/neo4j-proxy/dist ./dist

EXPOSE 9090
# Container Apps takes its probes from the app definition, not the image; this
# check is for compose and for anyone who runs the image by hand (security
# test report 2026-10-15, F6).
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["/bin/sh", "-c", "wget -q --spider http://127.0.0.1:${PORT:-9090}/health || exit 1"]
# The image's `node` user, by id (hadolint DL3066).
USER 1000:1000
# tracing.js first: OTel must hook the loader before express is imported.
# It does nothing unless OTEL_EXPORTER_OTLP_ENDPOINT is set (ADR-045, #418).
CMD ["node", "--import", "./dist/tracing.js", "dist/index.js"]
