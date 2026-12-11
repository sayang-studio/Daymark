# Daymark in one image: the server, the management app and the deck renderer.
# Build from the repository root: docker build -f docker/Dockerfile .

# Pinned by tag and digest; Dependabot moves both (it doesn't follow an ARG in FROM).
FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
# better-sqlite3 downloads a prebuilt binary; the compilers are its fallback when there is none.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /src
ENV SKIP_INSTALL_SIMPLE_GIT_HOOKS=1 CI=1
# The manifests first, so a change to the code alone reuses the installed dependencies.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/admin/package.json apps/admin/
COPY apps/server/package.json apps/server/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/presentation/package.json packages/presentation/
COPY packages/storage/package.json packages/storage/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
# Only the bundle and the two native modules it leaves out (better-sqlite3, sharp).
RUN pnpm --filter @daymark/server deploy --prod /out

FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
# Video backgrounds (M27) need ffmpeg, with libx264 and libvpx, from Debian's own signed packages.
# `--build-arg DAYMARK_VIDEO=off` makes an image without it, smaller; video uploads are then off.
ARG DAYMARK_VIDEO=on
RUN if [ "$DAYMARK_VIDEO" != "off" ]; then \
    apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*; \
  fi
# The release workflow passes the tag (v1.2.0) for the admins' update notice; empty otherwise.
ARG DAYMARK_RELEASE=
ENV DAYMARK_RELEASE=${DAYMARK_RELEASE} \
  NODE_ENV=production \
  DAYMARK_DATA_DIR=/data \
  PORT=3000 \
  HOST=0.0.0.0
WORKDIR /app
COPY --from=build --chown=root:root /out ./
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/main.js"]
