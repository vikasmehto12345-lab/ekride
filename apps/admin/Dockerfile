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
# Stage 2: Install workspace dependencies for @ekride/shared & @ekride/admin
# (Includes typescript needed by Next.js 15 when loading next.config.ts at start)
# ==============================================================================
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY apps/admin/package.json ./apps/admin/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY apps/customer-app/package.json ./apps/customer-app/package.json
COPY apps/captain-app/package.json ./apps/captain-app/package.json
RUN CI=true pnpm --filter @ekride/admin... install --frozen-lockfile

# ==============================================================================
# Stage 3: Build @ekride/shared and @ekride/admin
# ==============================================================================
FROM deps AS builder
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ARG NEXT_PUBLIC_WS_URL=ws://localhost:4000
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
ENV NEXT_PUBLIC_WS_URL=${NEXT_PUBLIC_WS_URL}
ENV NEXT_TELEMETRY_DISABLED=1

COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/admin ./apps/admin
RUN pnpm --filter @ekride/shared build && pnpm --filter @ekride/admin build

# ==============================================================================
# Stage 4: Non-root Node 22 Slim runtime serving Next.js on port 3000
# ==============================================================================
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

COPY --from=deps --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=deps --chown=node:node /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=deps --chown=node:node /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=deps --chown=node:node /app/apps/admin/package.json ./apps/admin/package.json
COPY --from=deps --chown=node:node /app/apps/admin/node_modules ./apps/admin/node_modules

COPY --from=builder --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=node:node /app/apps/admin/next.config.ts ./apps/admin/next.config.ts
COPY --from=builder --chown=node:node /app/apps/admin/.next ./apps/admin/.next

RUN mkdir -p /home/node/.cache /home/node/.local/state /app/apps/admin /app/packages/shared && \
    chown -R node:node /home/node && \
    chown node:node /app /app/apps /app/apps/admin /app/packages /app/packages/shared

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["pnpm", "--filter", "@ekride/admin", "start"]
