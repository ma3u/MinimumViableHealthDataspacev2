# syntax=docker/dockerfile:1.7
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

# =============================================================================
# Eos (openEHR to OMOP CDM 5.4) and its OMOP database (#1386 A1, ADR-116)
# =============================================================================
# Built here rather than pulled: ghcr.io/sevkohler/eos has only the tags
# latest, 0.1 and 0.1.1, for linux/amd64 only, and its CI builds it with the
# OMOCL submodule moved to whatever main is that day. This builds one Eos
# commit with one OMOCL commit, both verified by checksum, for amd64 and
# arm64.
#
# Two targets from the same source:
#   eos      the Spring Boot service, run exploded (see below)
#   omop-db  postgres:17.7-alpine with Eos's CDM 5.4 DDL, rendered for the
#            schema `public`, as init scripts
#
# Both base images are pinned by tag and digest (ADR-029).
#
# Eos reads its OMOCL mappings with ClassLoader.getResource(...).getPath()
# and walks that directory on disk, so it cannot read them from inside a
# fat jar. The jar is extracted and started with Spring Boot's JarLauncher;
# the mappings are then plain files under
# /app/BOOT-INF/classes/mapping_conf/{medical_data,person_data}. Eos parses
# every file under those folders as a mapping, whatever its name.
# =============================================================================

ARG EOS_COMMIT=b0a3210528722722cb591907865d72ada5fb94f2
ARG OMOCL_COMMIT=cfb26bad3ad035f975736299b53a494696b2e604

FROM maven:3.9-eclipse-temurin-21@sha256:99e61abcff91a9b1333463bd8451fb18495d6eba9250ac66a338b518f8278320 AS source
ARG EOS_COMMIT
ARG OMOCL_COMMIT
ADD --checksum=sha256:daa29a4635db2f5a7957e1c5c9075115b13064baf7689b0d06ed8e889c89510c \
    https://codeload.github.com/SevKohler/Eos/tar.gz/${EOS_COMMIT} /tmp/eos.tar.gz
ADD --checksum=sha256:f76e948adfcc4279c5e862664e8df2d89d341202df7224c5407a9e6e1fe1ad65 \
    https://codeload.github.com/SevKohler/OMOCL/tar.gz/${OMOCL_COMMIT} /tmp/omocl.tar.gz
WORKDIR /src
RUN tar -xzf /tmp/eos.tar.gz --strip-components=1 \
 && mkdir -p src/main/resources/mapping_conf \
 && tar -xzf /tmp/omocl.tar.gz --strip-components=1 -C src/main/resources/mapping_conf

FROM source AS build
# Eos's pom lists repo.ohdsi.org before Maven Central, and that host did not
# answer on 2026-12-22 (connection timeout per artifact, a build that never
# ends). Its one artifact from there, SqlRender, ships in Eos's libs/ and is
# installed locally, so every other lookup goes to Central through a mirror.
RUN printf '%s\n' '<settings><mirrors><mirror><id>central-only</id>' \
      '<mirrorOf>*</mirrorOf><url>https://repo.maven.apache.org/maven2</url>' \
      '</mirror></mirrors></settings>' > /tmp/settings.xml
RUN --mount=type=cache,target=/root/.m2 \
    mvn -B -q -s /tmp/settings.xml install:install-file \
      -Dfile=libs/SqlRender-1.19.4.jar -DpomFile=libs/SqlRender-1.19.4.pom \
 && mvn -B -q -s /tmp/settings.xml package -DskipTests \
 && find /src/target -maxdepth 1 -name 'Eos-*.jar' -exec cp {} /tmp/eos.jar \;
WORKDIR /out
RUN jar -xf /tmp/eos.jar

FROM eclipse-temurin:21-jre@sha256:29a28010cbba870b62ada5c495c258393aef8476c9ba886059de4901024bbd6b AS eos
RUN groupadd --system eos && useradd --system --gid eos --home-dir /app eos
WORKDIR /app
COPY --from=build --chown=eos:eos /out /app
# Eos writes its log file relative to the working directory (logging.file.name).
RUN mkdir -p /app/logs && chown eos:eos /app/logs
USER eos
EXPOSE 8081
ENTRYPOINT ["java", "org.springframework.boot.loader.launch.JarLauncher"]

FROM source AS ddl
# Eos's DDLs name the schema @cdmDatabaseSchema; its own image replaces that
# with `public` (setup/ddls/replace_schema_variables.sh). Left out on
# purpose: the vocabulary, which scripts/openehr/vocabulary.py builds from
# the public OHDSI service and loads into the running database (ADR-116
# decision 9, #1386 A9), and the DDL's foreign-key constraints. Eos adds
# its own anyway: it runs Hibernate with ddl-auto: update, which creates
# 121 foreign keys on its first start, most of them to concept.
RUN mkdir /ddl \
 && cp setup/ddls/create_schema.sql /ddl/A_create_schema.sql \
 && cp setup/ddls/OMOPCDM_postgresql_ddl.sql /ddl/B_OMOPCDM_postgresql_ddl.sql \
 && cp setup/ddls/OMOPCDM_postgresql_primary_keys.sql /ddl/D_OMOPCDM_postgresql_primary_keys.sql \
 && cp setup/ddls/OMOPCDM_postgresql_indices.sql /ddl/F_OMOPCDM_postgresql_indices.sql \
 && cp setup/ddls/create_sequences_and_ehr_to_person.sql /ddl/G_create_sequences_and_ehr_to_person.sql \
 && sed -i -e 's/@cdmDatabaseSchema/public/g' /ddl/*.sql

FROM postgres:17.7-alpine@sha256:bb377b7239d2774ac8cc76f481596ce96c5a6b5e9d141f6d0a0ee371a6e7c0f2 AS omop-db
COPY --from=ddl /ddl/ /docker-entrypoint-initdb.d/
