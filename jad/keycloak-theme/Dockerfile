# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# Keycloak with the EHDS Integration Hub login theme, for Azure, where nothing
# mounts the repo. The compose stack mounts jad/keycloak-theme/ehds-hub instead.
#
#   docker build -f jad/keycloak-theme/Dockerfile --build-arg KEYCLOAK_VERSION=26.8.0 jad/keycloak-theme
#
# Built ahead for `kc.sh start --optimized` (#577): the build-time options are
# fixed here, so the container starts without re-augmenting. One replica, so
# the cache is local; a second replica would need the default ispn cache.
ARG KEYCLOAK_VERSION=26.8.0
FROM quay.io/keycloak/keycloak:${KEYCLOAK_VERSION} AS builder
ENV KC_DB=postgres KC_CACHE=local KC_HEALTH_ENABLED=true
COPY --chown=1000:0 ehds-hub /opt/keycloak/themes/ehds-hub
RUN /opt/keycloak/bin/kc.sh build

FROM quay.io/keycloak/keycloak:${KEYCLOAK_VERSION}
COPY --from=builder /opt/keycloak/ /opt/keycloak/
# Keycloak's own image runs as 1000; stating it keeps the scanner honest (trivy DS-0002).
USER 1000
# The health endpoints live on the management port 9000, which no ingress
# exposes; the image has neither curl nor wget, so bash opens the socket, as
# the compose stack's check does (security test report 2026-10-15, F6).
ENV KC_HEALTH_ENABLED=true
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=5 \
  CMD ["/bin/bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/9000; printf 'GET /health/ready HTTP/1.0\\r\\n\\r\\n' >&3; grep -q ' 200 ' <&3"]
