# ---- deps ----
FROM node:22.23.2-alpine@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32 AS deps
WORKDIR /app

# Security: run as non-root
RUN addgroup -g 1001 -S nodejs && adduser -S nextjs -u 1001

# Copy dependency files
COPY package*.json ./

# Install only production dependencies initially (skip scripts to avoid Husky)
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# ---- build ----
FROM node:22.23.2-alpine@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32 AS build
WORKDIR /app

# Copy deps from previous stage
COPY --from=deps /app/node_modules ./node_modules
COPY package*.json ./

# Install dev dependencies for build (skip scripts to avoid Husky issues)
RUN npm ci --ignore-scripts

# Copy source code
COPY . .

# Build with error checking and optimization
RUN npm run build && \
    npm run check && \
    npm prune --omit=dev

# ---- runtime ----
FROM node:22.23.2-alpine@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32 AS prod
WORKDIR /app

# Security hardening
# hadolint ignore=DL3018,DL3017
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nextjs -u 1001 && \
    # CVE-2026-14456: pinned base digest ships libcrypto3/libssl3 3.5.7-r0
    # CVE-2026-85091: the same digest ships zlib 1.3.2-r0
    apk upgrade --no-cache libcrypto3 libssl3 zlib && \
    apk add --no-cache dumb-init 'musl>=1.2.6-r3' 'musl-utils>=1.2.6-r3' \
        'busybox>=1.37.0-r35' 'busybox-binsh>=1.37.0-r35' 'ssl_client>=1.37.0-r35' && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

# Environment
ENV NODE_ENV=production
ENV PORT=3000
ENV HUSKY=0

# Copy built application
COPY --from=build --chown=nextjs:nodejs /app/dist ./dist
COPY --from=build --chown=nextjs:nodejs /app/node_modules ./node_modules
COPY --from=build --chown=nextjs:nodejs /app/package*.json ./

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD ["node", "-e", "require('http').get('http://localhost:3000/health', (res) => process.exit(res.statusCode === 200 ? 0 : 1))"]

# Security: switch to non-root user
USER 1001:1001

EXPOSE 3000

# Use dumb-init for proper signal handling
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/index.js"]
