ARG NODE_IMAGE=node:24.24.0-bookworm-slim

FROM ${NODE_IMAGE} AS toolchain
WORKDIR /opt/nexus/source
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
RUN --mount=type=secret,id=nexus_build_ca \
    if [ -r /run/secrets/nexus_build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/nexus_build_ca; fi; \
    npm install --prefix /opt/nexus-tools --no-audit --no-fund pnpm@12.29.0
ENV PATH=/opt/nexus-tools/node_modules/.bin:$PATH
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

FROM toolchain AS production-dependencies
RUN --mount=type=secret,id=nexus_build_ca \
    if [ -r /run/secrets/nexus_build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/nexus_build_ca; fi; \
    pnpm install --prod --frozen-lockfile --filter @nexus/api

FROM toolchain AS build
RUN --mount=type=secret,id=nexus_build_ca \
    if [ -r /run/secrets/nexus_build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/nexus_build_ca; fi; \
    pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM build AS migrate
ARG NEXUS_REVISION=unknown
LABEL org.opencontainers.image.revision=${NEXUS_REVISION}
WORKDIR /opt/nexus/source/apps/api
# Keep the configuration readable by the run user even from a private checkout.
RUN chmod a+rx /opt/nexus/source/apps . \
    && chmod a+r /opt/nexus/source/package.json package.json prisma.config.ts \
    && chmod -R a+rX prisma
ENV NODE_ENV=production
USER node
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM ${NODE_IMAGE} AS runtime
ARG NEXUS_REVISION=unknown
LABEL org.opencontainers.image.revision=${NEXUS_REVISION}
WORKDIR /opt/nexus/source/apps/api
ENV NODE_ENV=production API_HOST=0.0.0.0 API_PORT=3000 APP_STATIC_DIR=/opt/nexus/web
COPY --from=production-dependencies /opt/nexus/source/node_modules /opt/nexus/source/node_modules/
COPY --from=production-dependencies /opt/nexus/source/apps/api/node_modules ./node_modules/
COPY --from=build --chmod=0644 /opt/nexus/source/apps/api/package.json ./
COPY --from=build /opt/nexus/source/apps/api/dist ./dist/
COPY --from=build /opt/nexus/source/apps/web/dist /opt/nexus/web/
RUN chmod -R a+rX ./dist /opt/nexus/web
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=4s --start-period=20s \
    CMD ["node", "--input-type=module", "-e", "const r = await fetch('http://127.0.0.1:3000/health/ready', { signal: AbortSignal.timeout(3000) }); process.exit(r.ok ? 0 : 1)"]
CMD ["node", "dist/main.js"]
