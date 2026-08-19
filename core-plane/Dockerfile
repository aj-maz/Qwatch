FROM node:22-bookworm-slim

WORKDIR /srv

COPY core-plane/package.json core-plane/package-lock.json ./
RUN npm ci --omit=dev

COPY core-plane/src ./src
COPY core-plane/migrations ./migrations
COPY core-plane/test ./test
COPY core-plane/fixtures ./fixtures
COPY shared /shared
COPY scripts/deploy-fabric-runner.mjs /scripts/deploy-fabric-runner.mjs
COPY repo-runner/Dockerfile /repo-runner/Dockerfile
COPY repo-runner/package.json /repo-runner/package.json
COPY repo-runner/src/command.mjs /repo-runner/src/command.mjs
COPY repo-runner/src/server.mjs /repo-runner/src/server.mjs

RUN mkdir -p /core-objects && chown node:node /core-objects

USER node

EXPOSE 4400

CMD ["node", "src/server.mjs"]
