# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# The gate in front of the self-hosted EUDI verifier (ADR-066): nginx, run
# unprivileged, passing /wallet/* and nothing else. The image's entrypoint
# renders templates/*.template with envsubst, which fills VERIFIER_UPSTREAM.
FROM nginxinc/nginx-unprivileged:1.29.3-alpine
COPY gate.conf.template /etc/nginx/templates/default.conf.template
# The base image already runs as nginx (101); said here so scanners see it.
USER 101:101
EXPOSE 8081
