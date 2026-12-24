# Development image for the API, the web app, migrations and the test
# commands. Dependencies are installed inside the image so native packages
# (sharp, esbuild) get Linux binaries; compose bind-mounts the source over it.
FROM node:24-bookworm-slim AS dev

# psql runs the SQL constraint tests (pnpm test:sql).
RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-client ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
RUN corepack install && pnpm install --frozen-lockfile

COPY . .
