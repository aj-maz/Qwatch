FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends bubblewrap ca-certificates git ripgrep \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /srv

COPY agent-api/package.json agent-api/package-lock.json ./
RUN npm ci

COPY agent-api/src ./src
COPY shared /shared
COPY convex/_generated ./convex/_generated
COPY dashboard /dashboard

# Credential-free, versioned source used only to create disposable maintainer
# workspaces. The root .dockerignore excludes Git metadata, dependencies, and
# environment files from this build context.
COPY repo-runner /qwatch-source/repo-runner
COPY dao-orchestrator /qwatch-source/dao-orchestrator
COPY core-plane /qwatch-source/core-plane
COPY agent-api /qwatch-source/agent-api
COPY fabric-gateway /qwatch-source/fabric-gateway
COPY shared /qwatch-source/shared
COPY convex /qwatch-source/convex
COPY scripts /qwatch-source/scripts
COPY test /qwatch-source/test
COPY package.json package-lock.json compose.yaml /qwatch-source/

RUN mkdir -p /workspace /codex-home /dao-workspaces /dao-analysis /qwatch-repairs

ENV CODEX_HOME=/codex-home
EXPOSE 4500

CMD ["npm", "run", "dev"]
