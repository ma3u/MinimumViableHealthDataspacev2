#!/usr/bin/env bash
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# Runs inside the Azure environment as the one-shot job of
# scripts/azure/26-postgres-tls.sh probe (#442). It reads and changes nothing.
# PGSSLMODE=verify-full comes from the job, so a first line at all proves that
# the live certificate chains to a public root and carries the server's name.
set -euo pipefail
psql -X -v ON_ERROR_STOP=1 -At -c \
  "select 'certificate and name accepted, ' || version from pg_stat_ssl where pid = pg_backend_pid()"
echo "connections now: source address | role | database | encrypted | count"
psql -X -v ON_ERROR_STOP=1 -At -c \
  "select a.client_addr, a.usename, a.datname, s.ssl, count(*)
     from pg_stat_activity a join pg_stat_ssl s using (pid)
    where a.client_addr is not null and a.usename not like 'azure%'
    group by 1, 2, 3, 4 order by 1, 2, 3"
