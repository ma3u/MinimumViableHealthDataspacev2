# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# Builds one EDC launcher image (ADR-076):
#   docker build --build-arg RUNTIME=controlplane -t edc-controlplane runtimes/edc
# RUNTIME is controlplane, identity-hub, issuerservice, or dataplane (the push
# data plane of ADR-095, which is not an EDC runtime but builds the same way).
# The jar is the same on every platform, so it builds on the builder's own
# (a linux/amd64 image for Azure builds on an arm64 laptop without emulating
# Gradle); only the runtime stage is the target platform. The unit tests of
# the hub's own extensions run here, so no image is built when they fail.
FROM --platform=$BUILDPLATFORM gradle:9.8.2-jdk21-alpine AS build
ARG RUNTIME
WORKDIR /src
COPY . .
# Tests, then packs. When Maven Central refuses the builder's address (429) the
# script goes on with a mirror; what was fetched stays in the cache mount.
RUN --mount=type=cache,target=/home/gradle/.gradle/caches \
    sh build-launcher.sh "${RUNTIME}"

FROM eclipse-temurin:21.0.13_9-jre-alpine
ARG RUNTIME
ARG EDC_VERSION
ARG SOURCE_REVISION=unknown
LABEL org.opencontainers.image.source="https://github.com/ma3u/MinimumViableHealthDataspacev2" \
      org.opencontainers.image.revision="${SOURCE_REVISION}" \
      org.opencontainers.image.version="${EDC_VERSION}" \
      org.opencontainers.image.title="edc-${RUNTIME}"
# curl for the compose healthchecks; the base image is pinned, and so is its package index
# hadolint ignore=DL3018
RUN apk --no-cache add curl && addgroup -S -g 10001 edc && adduser -S -u 10001 -G edc edc
WORKDIR /app
COPY --from=build /src/${RUNTIME}/build/libs/${RUNTIME}.jar edc-runtime.jar
# The OpenTelemetry Java agent, for tracing every hop of a negotiation (#1430,
# ADR-111). It does nothing unless the java launcher is told to load it:
#   JDK_JAVA_OPTIONS=-javaagent:/app/opentelemetry-javaagent.jar
# which scripts/azure/trace-edc.sh sets and removes. JDK_JAVA_OPTIONS, not
# JAVA_TOOL_OPTIONS: that one carries the pool cap, the DCP scopes and the
# trusted issuer's quoted JSON, and switching tracing must not rewrite it.
# Pinned by version and SHA-256 (the same on Maven Central and the GitHub
# release, 2026-12-19); a jar that does not match fails the build. curl and
# sha256sum rather than ADD --checksum, which needs a newer BuildKit than
# every builder here may have. The mirror of build-launcher.sh when Maven
# Central refuses; the checksum holds for both.
ARG OTEL_AGENT_VERSION=2.34.0
ARG OTEL_AGENT_SHA256=da44154cea128257779c8a782b9651fd7c0c6aa177cd3810f9a867ac8509555d
RUN jar="io/opentelemetry/javaagent/opentelemetry-javaagent/${OTEL_AGENT_VERSION}/opentelemetry-javaagent-${OTEL_AGENT_VERSION}.jar"; \
    { curl -fsSL -o /app/opentelemetry-javaagent.jar "https://repo1.maven.org/maven2/${jar}" \
      || curl -fsSL -o /app/opentelemetry-javaagent.jar "https://maven-central.storage-download.googleapis.com/maven2/${jar}"; } \
    && echo "${OTEL_AGENT_SHA256}  /app/opentelemetry-javaagent.jar" > /tmp/otel-agent.sha256 \
    && sha256sum -c /tmp/otel-agent.sha256 \
    && rm /tmp/otel-agent.sha256 \
    && chmod 444 /app/opentelemetry-javaagent.jar
# The runtime only reads the jar and writes to stdout, so it needs no root (Trivy DS-0002).
USER 10001:10001
CMD ["sh", "-c", "exec java -Djava.security.egd=file:/dev/urandom ${JAVA_OPTS:-} -jar edc-runtime.jar"]
