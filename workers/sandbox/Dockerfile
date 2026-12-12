FROM node:24-bookworm-slim
WORKDIR /srv/coordinator
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY managed.mjs Snapshot.Dockerfile main.mjs environment.mjs job.mjs daytona.mjs launch.mjs ./
USER node
CMD ["node", "main.mjs"]
