# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

FROM node:22-alpine AS base

# Install dependencies only when package.json changes
FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts

# Build the application
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG BUILD_SHA=""
ARG BUILD_TIME=""
ARG BUILD_CHANNEL="local"
ENV DOCKER_BUILD=1 \
    BUILD_SHA=$BUILD_SHA \
    BUILD_TIME=$BUILD_TIME \
    BUILD_CHANNEL=$BUILD_CHANNEL
RUN npm run build

# Production image
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production

# The server starts with node, so npm, npx and corepack leave the runtime, and
# with them the packages npm bundles. busybox and ssl_client take Alpine's
# current fixed release; busybox's wget runs the HEALTHCHECK.
# hadolint ignore=DL3018
RUN apk add --no-cache --upgrade busybox busybox-binsh ssl_client && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack && \
    addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER 1001:1001
EXPOSE 3000
# Container Apps takes its probes from the app definition, not the image; this
# check is for compose and for anyone who runs the image by hand (security
# test report 2026-10-15, F6).
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["/bin/sh", "-c", "wget -q --spider http://127.0.0.1:${PORT:-3000}/api/health || exit 1"]
ENV PORT=3000
CMD ["node", "server.js"]
