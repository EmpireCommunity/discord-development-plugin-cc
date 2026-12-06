# syntax=docker/dockerfile:1
# Docker image for a discord.js 14 bot written in TypeScript (build script outputs dist/).
# Copy to the project root as "Dockerfile" (plus examples/deploy/dockerignore as ".dockerignore").
#
#   docker build -t discord-bot .
#   docker run -d --name discord-bot --init --restart on-failure:5 --env-file .env discord-bot
#
# No secret is baked in: DISCORD_TOKEN and friends arrive at run time (--env-file, compose env_file,
# or the platform's secret store). Never add ENV/ARG lines for them.
# Assumes npm with package-lock.json; adapt the install lines for pnpm, yarn or bun.

# Pick a current LTS major (Node 22 or 24 as of 2026-12; see https://nodejs.org/en/about/previous-releases).
ARG NODE_VERSION=24

# ---- build stage: dev dependencies + TypeScript compile ----
FROM node:${NODE_VERSION}-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- runtime stage: production dependencies + compiled output only ----
FROM node:${NODE_VERSION}-slim
ENV NODE_ENV=production
WORKDIR /app

# Voice bots only: FFmpeg from the Debian base image (confirm the package name for your base image).
# RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist

# Writable folder for local state (SQLite and similar); mount a volume here to keep it.
RUN mkdir -p /app/data && chown node:node /app/data

# The official Node images include an unprivileged "node" user.
USER node

# Optional: only if the app serves GET /healthz on HEALTH_PORT (see examples/js/graceful-shutdown.ts).
# ENV HEALTH_PORT=8080
# HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
#   CMD ["node", "-e", "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

# Exec form so SIGTERM reaches Node directly. The bot handles it and exits; fatal config errors exit 78.
CMD ["node", "dist/index.js"]
