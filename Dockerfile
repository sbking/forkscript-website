# syntax=docker/dockerfile:1.7

FROM node:26.13.1-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS base

FROM base AS builder

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV CI=true

COPY --from=forkscript /package.json /forkscript/
COPY --from=forkscript /dist/ /forkscript/dist/
RUN test -s /forkscript/dist/index.js && test -s /forkscript/dist/effect/index.js

WORKDIR /workspace

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY packages ./packages
COPY apps ./apps
COPY scripts ./scripts

RUN npm install --global --ignore-scripts pnpm@12.23.0
RUN pnpm install --frozen-lockfile
RUN pnpm run build
RUN pnpm --filter @forkscript-website/gateway deploy --prod --legacy /runtime-deps \
 && for dist in apps/*/dist; do mkdir -p "/bundles/${dist%/dist}" && cp -R "$dist" "/bundles/$dist" || exit 1; done \
 && test -s /bundles/apps/forkflow-web/dist/server/ssr-preview.worker.js

FROM base AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4748
ENV PUBLIC_ORIGIN=https://forkscript.dev

COPY --from=builder /workspace/package.json ./
COPY --from=builder /workspace/scripts/gateway ./scripts/gateway
COPY --from=builder /workspace/scripts/serve-ssr.mjs /workspace/scripts/smoke-ssr.ts /workspace/scripts/probe.ts ./scripts/
COPY --from=builder /runtime-deps/node_modules ./node_modules
COPY --from=builder /bundles/apps ./apps

USER node

RUN node scripts/smoke-ssr.ts

EXPOSE 4748

CMD ["node", "scripts/serve-ssr.mjs"]
