# syntax=docker/dockerfile:1.7

FROM scratch AS forkscript

FROM node:24-slim AS builder

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV CI=true

RUN corepack enable && corepack prepare pnpm@12.23.0 --activate

COPY --from=forkscript / /forkscript

WORKDIR /workspace

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY packages ./packages
COPY apps ./apps
COPY scripts ./scripts

RUN pnpm install --frozen-lockfile

RUN pnpm --filter './packages/*' run build

RUN BASE_PATH=/ pnpm --filter @forkscript-website/gallery-web run build \
 && BASE_PATH=/forkcheck/web/ pnpm --filter @forkscript-website/forkcheck-web run build \
 && BASE_PATH=/forkgame/ pnpm --filter @forkscript-website/forkgame-web run build \
 && BASE_PATH=/forkprob/ pnpm --filter @forkscript-website/forkprob-web run build \
 && BASE_PATH=/forkdeck/ pnpm --filter @forkscript-website/forkdeck-web run build \
 && BASE_PATH=/forkgen/ pnpm --filter @forkscript-website/forkgen-web run build \
 && BASE_PATH=/forkstory/ pnpm --filter @forkscript-website/forkstory-web run build \
 && BASE_PATH=/forkflow/ pnpm --filter @forkscript-website/forkflow-web run build \
 && BASE_PATH=/forkparse/ pnpm --filter @forkscript-website/forkparse-web run build \
 && BASE_PATH=/forkrace/ pnpm --filter @forkscript-website/forkrace-web run build \
 && BASE_PATH=/forksim/ pnpm --filter @forkscript-website/forksim-web run build

RUN pnpm --filter @forkscript-website/forksim-web deploy --prod --legacy /runtime-deps \
 && rm -rf /runtime-deps/node_modules/@forkscript-website

FROM node:24-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4748
ENV PUBLIC_ORIGIN=https://forkscript.dev

COPY --from=builder /workspace/package.json ./package.json
COPY --from=builder /workspace/scripts/serve-ssr.mjs ./scripts/serve-ssr.mjs
COPY --from=builder /runtime-deps/node_modules ./node_modules

COPY --from=builder /workspace/apps/gallery-web/dist ./apps/gallery-web/dist
COPY --from=builder /workspace/apps/forkcheck-web/dist ./apps/forkcheck-web/dist
COPY --from=builder /workspace/apps/forkgame-web/dist ./apps/forkgame-web/dist
COPY --from=builder /workspace/apps/forkprob-web/dist ./apps/forkprob-web/dist
COPY --from=builder /workspace/apps/forkdeck-web/dist ./apps/forkdeck-web/dist
COPY --from=builder /workspace/apps/forkgen-web/dist ./apps/forkgen-web/dist
COPY --from=builder /workspace/apps/forkstory-web/dist ./apps/forkstory-web/dist
COPY --from=builder /workspace/apps/forkflow-web/dist ./apps/forkflow-web/dist
COPY --from=builder /workspace/apps/forkparse-web/dist ./apps/forkparse-web/dist
COPY --from=builder /workspace/apps/forkrace-web/dist ./apps/forkrace-web/dist
COPY --from=builder /workspace/apps/forksim-web/dist ./apps/forksim-web/dist

USER node

EXPOSE 4748

CMD ["node", "scripts/serve-ssr.mjs"]
