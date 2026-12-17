FROM node:24-alpine AS build
WORKDIR /app
ADD --checksum=sha256:a58d9fcf9f18eedec2f00cc1cf480e64fc7692f1f16c0a8cf378a45179bb2ff2 https://codeload.github.com/Cyreslab-AI/nessus-mcp-server/tar.gz/5b71a1cde23e4af88fd5d5465aa32b334be36f88 /tmp/nessus-mcp.tar.gz
RUN tar -xzf /tmp/nessus-mcp.tar.gz --strip-components=1 -C /app \
  && npm ci --ignore-scripts --no-audit --no-fund \
  && npm run build \
  && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json /app/LICENSE ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build/mock-data.js ./mock-data.mjs
COPY server.mjs healthcheck.mjs ./
USER node
EXPOSE 8791
CMD ["node", "server.mjs"]
