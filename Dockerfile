# check=skip=InvalidDefaultArgInFrom
# review:reviewed by:flipvanhaaren (2026-12-11, 65ff655c)

# Each target is a service's `target` in cella/infra/description.yml; `backend` also serves mcp, oauth and jobs.
# NODE_VERSION is package.json `engines.node`, the version CI tests; `check=skip` on top lets it have no default.
# The release build passes NODE_IMAGE by digest from cella-cli:src/infra/lib/deploy/node-image.ts.

ARG NODE_VERSION
ARG NODE_IMAGE=node:${NODE_VERSION}-alpine

# One stage for all services: with `--filter` and the lockfile, an unused manifest changes nothing installed.
FROM ${NODE_IMAGE} AS manifests

WORKDIR /app

# Node 25+ images ship no corepack: pnpm comes from npm at the `packageManager` pin CI's pnpm/action-setup reads.
COPY package.json ./
RUN npm install -g --no-fund --no-audit "$(node -p "require('./package.json').packageManager")"

COPY pnpm-lock.yaml pnpm-workspace.yaml ./
# pnpm refuses an install that misses a patch file, filtered or not; the glob lets an app without patches build.
COPY patche[s] ./patches/
COPY backend/package.json ./backend/
COPY shared/package.json ./shared/
COPY sdk/package.json ./sdk/
COPY cdc/package.json ./cdc/
COPY yjs/package.json ./yjs/

# The process can read its code and dependencies but not rewrite them: files a production stage copies stay root's.
FROM ${NODE_IMAGE} AS runtime

# A service starts with `node` alone: npm and its bundled packages would only serve a shell in the container.
RUN addgroup --system --gid 1001 app && \
    adduser --system --uid 1001 app && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

WORKDIR /app

# The release's Git SHA, which `/health` serves for the deploy verifier to confirm the new code is live.
ARG RELEASE_SHA=unknown
ENV RELEASE_SHA=${RELEASE_SHA}

ENV NODE_ENV=production

USER app

# =============================================================================
# backend: Hono API server
# =============================================================================

# No dependency needs its install script, and `...` on the filter would add the dependencies the bundle inlines.
FROM manifests AS backend-deps

RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --prod --ignore-scripts --filter backend

FROM manifests AS backend-builder

RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter backend...

# Every workspace tsconfig extends the root version.
COPY tsconfig.json ./
COPY backend/ ./backend/
COPY shared/ ./shared/
COPY cdc/ ./cdc/
COPY yjs/ ./yjs/

WORKDIR /app/backend
RUN pnpm build

FROM runtime AS backend

COPY --from=backend-builder /app/backend/dist ./backend/dist
COPY --from=backend-builder /app/backend/package.json ./backend/

COPY --from=backend-deps /app/node_modules ./node_modules
COPY --from=backend-deps /app/backend/node_modules ./backend/node_modules

COPY backend/drizzle ./backend/drizzle

# GeoIP databases download here at runtime (backend/src/lib/geoip.ts); the image ships none.
USER root
RUN mkdir -p backend/geoip && chown app:app backend/geoip
USER app

WORKDIR /app/backend
CMD ["node", "dist/main.js"]

# =============================================================================
# cdc: Change Data Capture
# =============================================================================

# None of these dependencies needs its install script.
FROM manifests AS cdc-deps

RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --prod --ignore-scripts --filter cdc

# The bundle inlines backend/src imports, which need the backend's dependencies.
FROM manifests AS cdc-builder

RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter cdc... --filter backend...

COPY tsconfig.json ./
COPY cdc/ ./cdc/
COPY backend/src ./backend/src
COPY shared/ ./shared/

WORKDIR /app/cdc
RUN pnpm build

FROM runtime AS cdc

COPY --from=cdc-builder /app/cdc/dist ./cdc/dist
COPY --from=cdc-builder /app/cdc/package.json ./cdc/

COPY --from=cdc-deps /app/node_modules ./node_modules
COPY --from=cdc-deps /app/cdc/node_modules ./cdc/node_modules

WORKDIR /app/cdc
CMD ["node", "dist/main.js"]

# =============================================================================
# yjs: the Yjs relay for collaborative editing
# =============================================================================

# None of these dependencies needs its install script.
FROM manifests AS yjs-deps

RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --prod --ignore-scripts --filter yjs-relay

# The bundle inlines backend/src imports, which need the backend's dependencies.
FROM manifests AS yjs-builder

RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter yjs-relay... --filter backend...

COPY tsconfig.json ./
COPY yjs/ ./yjs/
COPY backend/src ./backend/src
COPY shared/ ./shared/

WORKDIR /app/yjs
RUN pnpm build

FROM runtime AS yjs

COPY --from=yjs-builder /app/yjs/dist ./yjs/dist
COPY --from=yjs-builder /app/yjs/package.json ./yjs/

COPY --from=yjs-deps /app/node_modules ./node_modules
COPY --from=yjs-deps /app/yjs/node_modules ./yjs/node_modules

WORKDIR /app/yjs
CMD ["node", "dist/main.js"]
