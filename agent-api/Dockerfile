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

RUN mkdir -p /workspace /codex-home /dao-workspaces /dao-analysis

ENV CODEX_HOME=/codex-home
EXPOSE 4500

CMD ["npm", "run", "dev"]
