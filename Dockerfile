# Pinned to the CI / .nvmrc major (24) so the container never drifts ahead of
# what CI actually tests.
FROM node:24-alpine

WORKDIR /app

# Install runtime dependencies from the committed lockfile (reproducible).
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY server.mjs ./
COPY lib ./lib
COPY public ./public
COPY bin ./bin
COPY eval ./eval
COPY scripts ./scripts
COPY skills ./skills
COPY .env.example ./

# Create data directory for persistence
RUN mkdir -p data logs

# Run as non-root
USER node

EXPOSE 3000

CMD ["node", "server.mjs"]
