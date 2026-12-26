# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# The store builder (ADR-110): the workspaces' own Neo4j image with the loader
# in it. It runs once per extract, in the access body's admin job, never in a
# workspace: it loads the extract into its Neo4j, stops it cleanly and seals
# the database files with the extract's key (`spe-loader extract --store-out`).
#
# NEO4J_IMAGE must be the image the workspaces run, digest and all: a store is
# only used by the Neo4j that wrote it, and the workspace compares this name
# with its own (SPE_STORE_NEO4J_IMAGE on both sides).
#
#   docker build -f services/spe-loader/store-builder.Dockerfile \
#     --build-arg LOADER_IMAGE=<spe-loader image> \
#     --build-arg NEO4J_IMAGE=<the workspaces' Neo4j image> services/spe-loader
ARG NEO4J_IMAGE=neo4j:5.26.35-community
ARG LOADER_IMAGE=mvhd/spe-loader:local

# hadolint ignore=DL3006
FROM ${LOADER_IMAGE} AS loader

# hadolint ignore=DL3006
FROM ${NEO4J_IMAGE}
ARG NEO4J_IMAGE
# Root only to install; the image ends as the loader's own user (below).
USER 0:0
# kbs-client puts the extract's key into Trustee over TLS.
# hadolint ignore=DL3008
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates openssl && \
    rm -rf /var/lib/apt/lists/*
COPY --from=loader /usr/local/bin/node /usr/local/bin/node
COPY --from=loader /usr/local/bin/kbs-client /usr/local/bin/kbs-client
COPY --from=loader /app /app
# Fails the build, not the first extract, if either binary cannot start here.
RUN ln -s /app/dist/cli.js /usr/local/bin/spe-loader && \
    node --version && kbs-client --version
ENV NODE_ENV=production \
    SPE_STORE_NEO4J_IMAGE=${NEO4J_IMAGE}
WORKDIR /app
# The loader's user and Neo4j's group, as in the loader image. The Neo4j image
# takes any user (its directories are world-writable, its entrypoint only
# drops privileges when it starts as root), so Neo4j and the loader that
# reads its files afterwards are one user and nothing here runs as root.
USER 1000:7474
ENTRYPOINT ["spe-loader"]
