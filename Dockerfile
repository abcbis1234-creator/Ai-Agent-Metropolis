FROM node:26-alpine

WORKDIR /app

# Install runtime dependencies only (zero npm runtime deps, but we need the
# app source and a minimal production footprint).
COPY package.json ./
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
