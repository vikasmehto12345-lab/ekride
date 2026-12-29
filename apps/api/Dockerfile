# syntax=docker/dockerfile:1

# ==============================================================================
# Stage 1: Base Node 22 Slim + pnpm
# ==============================================================================
FROM node:22-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN npm install -g pnpm@12.21.0
WORKDIR /app

# ==============================================================================
# Stage 2: Install all workspace dependencies (for TypeScript compilation)
# ==============================================================================
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY apps/admin/package.json ./apps/admin/package.json
COPY apps/customer-app/package.json ./apps/customer-app/package.json
COPY apps/captain-app/package.json ./apps/captain-app/package.json
RUN CI=true pnpm --filter @ekride/api... install --frozen-lockfile

# ==============================================================================
# Stage 3: Build @ekride/shared and @ekride/api
# ==============================================================================
FROM deps AS builder
COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
RUN pnpm --filter @ekride/shared build && pnpm --filter @ekride/api build

# ==============================================================================
# Stage 4: Install production-only dependencies for @ekride/api
# ==============================================================================
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY apps/admin/package.json ./apps/admin/package.json
COPY apps/customer-app/package.json ./apps/customer-app/package.json
COPY apps/captain-app/package.json ./apps/captain-app/package.json
RUN CI=true pnpm --filter @ekride/api... install --prod --frozen-lockfile --ignore-scripts

# ==============================================================================
# Stage 5: Minimal non-root production runtime
# ==============================================================================
FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4000

COPY --from=prod-deps --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=prod-deps --chown=node:node /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=prod-deps --chown=node:node /app/apps/api/package.json ./apps/api/package.json
COPY --from=prod-deps --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules

COPY --from=builder --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=node:node /app/apps/api/dist ./apps/api/dist

RUN mkdir -p /app/apps/api/data /app/apps/api/uploads && \
    chown -R node:node /app/apps/api/data /app/apps/api/uploads

WORKDIR /app/apps/api
USER node

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "dist/server.js"]
