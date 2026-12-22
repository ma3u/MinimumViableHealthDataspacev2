# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# The hub's own TLS proxy (ADR-115): Caddy with our rules baked in. The binary
# carries cap_net_bind_service, so an unprivileged user may open 80 and 443.
# /data holds the certificates and the ACME account: mount it, or every start
# orders new certificates and runs into Let's Encrypt's weekly limit.
FROM caddy:2.11.9-alpine
COPY Caddyfile /etc/caddy/Caddyfile
RUN chown -R 1000:1000 /data /config
USER 1000:1000
EXPOSE 80 443
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
