FROM ghcr.io/foundry-rs/foundry:stable AS foundry

FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git python3 python3-pip ripgrep \
  && pip3 install --break-system-packages --no-cache-dir slither-analyzer \
  && rm -rf /var/lib/apt/lists/*

COPY --from=foundry /usr/local/bin/forge /usr/local/bin/forge
COPY --from=foundry /usr/local/bin/cast /usr/local/bin/cast

WORKDIR /srv

COPY repo-runner/package.json ./package.json
COPY repo-runner/src ./src

RUN mkdir -p /work/runs && chown -R node:node /work /srv

USER node

ENV PORT=4600
EXPOSE 4600

CMD ["npm", "run", "dev"]
