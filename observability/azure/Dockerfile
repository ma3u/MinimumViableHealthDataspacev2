# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# mvhd-observability: the one observability app ADR-045 plans for Azure (#418).
#
#   docker build -f observability/azure/Dockerfile -t mvhd-observability observability
#
# grafana/otel-lgtm runs the OpenTelemetry Collector, Loki, Tempo, Prometheus
# and Grafana in one container (monolithic mode). This image adds what the
# compose stack mounts from the repo: the MVHD dashboards and datasources, and
# a collector config with the redaction and sampling of
# observability/otel-collector.yaml. Sign-in is Keycloak only, set in
# grafana-custom.ini; the deploy script adds the URLs and the client secret.
FROM grafana/otel-lgtm:0.35.0

ENV GF_PLUGINS_PREINSTALL=yesoreyeram-infinity-datasource@4.1.0
# Prometheus keeps 90 days, not its default 15 (#1451): the k6 runs are
# compared over months, and the October and November runs had aged out by
# December. The TSDB is on the Azure Files share at /data, so the nightly stop
# keeps it. On 2026-12-21 the share held 1.1 GB for 15 days of Prometheus,
# Loki and Tempo together, so its 20 GiB hold 90 days of Prometheus.
ENV PROMETHEUS_EXTRA_ARGS="--storage.tsdb.retention.time=90d"

COPY azure/otelcol-config.yaml /otel-lgtm/otelcol-config.yaml
COPY azure/grafana-custom.ini /otel-lgtm/grafana/conf/custom.ini
COPY grafana/provisioning/datasources/mvhd.yaml /otel-lgtm/grafana/conf/provisioning/datasources/mvhd.yaml
COPY azure/datasource-azure-monitor.yaml /otel-lgtm/grafana/conf/provisioning/datasources/azure-monitor.yaml
COPY grafana/provisioning/dashboards/mvhd.yaml /otel-lgtm/grafana/conf/provisioning/dashboards/mvhd.yaml
COPY grafana/dashboards /otel-lgtm/mvhd-dashboards
# The live hub's variants (Azure Monitor instead of Docker and Loki), same uids.
COPY grafana/dashboards-azure/ /otel-lgtm/mvhd-dashboards/

# The base image's start script turns anonymous access on (as Admin) unless
# the environment says otherwise, and the environment beats custom.ini. Make
# its default "off", and fail the build if the script changed under us.
# Grafana's plugins stay on the container's own disk: /data is an Azure Files
# share mounted without the exec bit, and Grafana 13 runs Prometheus, Loki,
# Tempo and Infinity as plugin binaries, which then never started ("Plugin not
# registered", 2026-10-06). They are downloaded again at every start, as before.
# Then run as an unprivileged user: the components write to /data, and
# Tempo its shutdown marker to /var/tempo.
RUN sed -i 's/GF_AUTH_ANONYMOUS_ENABLED:-true/GF_AUTH_ANONYMOUS_ENABLED:-false/' /otel-lgtm/run-grafana.sh \
 && grep -q 'GF_AUTH_ANONYMOUS_ENABLED:-false' /otel-lgtm/run-grafana.sh \
 && sed -i 's|GF_PATHS_PLUGINS=/data/grafana/plugins|GF_PATHS_PLUGINS=/var/lib/grafana-plugins|' /otel-lgtm/run-grafana.sh \
 && grep -q 'GF_PATHS_PLUGINS=/var/lib/grafana-plugins' /otel-lgtm/run-grafana.sh \
 && mkdir -p /data /var/tempo /var/lib/grafana-plugins \
 && chown -R 1000:1000 /data /var/tempo /var/lib/grafana-plugins /otel-lgtm

USER 1000:1000
# Grafana answers /api/health on 3000 once the stack is up; bash opens the
# socket so the check does not depend on curl being in the base image
# (security test report 2026-10-15, F6).
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=5 \
  CMD ["/bin/bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/3000; printf 'GET /api/health HTTP/1.0\\r\\n\\r\\n' >&3; grep -q ' 200 ' <&3"]
