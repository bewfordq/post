# syntax=docker/dockerfile:1.7
# Hanzo Post — the SPA, the Postiz door, and a /v1 proxy to api.hanzo.ai.
FROM node:24-alpine AS build
WORKDIR /build
ENV CI=true PNPM_HOME=/pnpm PATH=/root/.local/bin:$PNPM_HOME:$PATH
RUN apk add --no-cache curl ca-certificates \
 && curl -fsSL https://hanzo.sh | sh -s -- hanzo \
 && corepack enable && corepack prepare pnpm@11.24.0 --activate

# Manifests first so a source edit re-runs the build and not the resolve.
#
# pnpm-workspace.yaml is REQUIRED even though this repo has no workspace
# members: every dependency is `catalog:`, and the catalog lives in that file.
# It also carries the overrides that keep ONE copy of the gui runtime — two are
# two theme contexts, and every themed component then throws.
#
# FROZEN, and the lockfile ships. A resolver left free to drift builds a tree
# nobody ran; frozen, the image gets the tree the gate passed against.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY tsconfig.json index.html ./
COPY src src
COPY scripts scripts
COPY server server
COPY e2e e2e

# Native TypeScript 7 (`tsgo`) + Hanzo bundler (`/v1/build` pipeline).
RUN (if hanzo build --help 2>&1 | grep -q -- '--base'; then pnpm build; else pnpm typecheck && hanzo serve build && node --no-warnings=ExperimentalWarning scripts/base.ts dist; fi) \
 && [ -s dist/index.html ] \
 && [ -d dist/post/assets ] \
 && grep -q /post/assets/ dist/index.html

# One process serves the SPA, the Postiz paths (/mcp, /api/mcp, /public/v1),
# and proxies /v1 — including /v1/social — to HANZO_API. PORT defaults to 3000.
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=build /build/dist ./dist
COPY server ./server
EXPOSE 3000
CMD ["node", "--no-warnings=ExperimentalWarning", "server/http.ts"]
