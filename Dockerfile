# Pinned to the CI/engines major (22) — the previous node:26-alpine float
# drifted ahead of what CI actually tests.
FROM node:22-alpine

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
