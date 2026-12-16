# Build from workers/sandbox against the server image with installed plugins.
ARG BASE
FROM node:24-bookworm-slim AS coordinator
WORKDIR /srv/coordinator
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY server.mjs managed.mjs main.mjs environment.mjs daytona.mjs job.mjs launch.mjs Snapshot.Dockerfile ./
FROM ${BASE}
COPY --from=coordinator /usr/local/bin/node /usr/local/bin/node
COPY --from=coordinator /srv/coordinator /srv/coordinator
WORKDIR /srv/coordinator
USER tokamaq
ENTRYPOINT ["node","server.mjs"]
