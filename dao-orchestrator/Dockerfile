FROM node:22-bookworm-slim

WORKDIR /srv

COPY dao-orchestrator/package.json dao-orchestrator/package-lock.json ./
RUN npm ci

COPY dao-orchestrator/src ./src
COPY shared /shared
COPY convex/_generated ./convex/_generated

RUN mkdir -p /analysis/runs

ENV PORT=4700
EXPOSE 4700

CMD ["npm", "run", "dev"]
