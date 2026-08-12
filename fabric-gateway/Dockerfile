FROM node:22-bookworm-slim

WORKDIR /srv

COPY fabric-gateway/package.json ./package.json
COPY fabric-gateway/src ./src

USER node

EXPOSE 4800

CMD ["node", "src/server.mjs"]
