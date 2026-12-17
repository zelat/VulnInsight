FROM node:24-alpine AS fixtures
WORKDIR /fixtures
ADD --checksum=sha256:a58d9fcf9f18eedec2f00cc1cf480e64fc7692f1f16c0a8cf378a45179bb2ff2 https://codeload.github.com/Cyreslab-AI/nessus-mcp-server/tar.gz/5b71a1cde23e4af88fd5d5465aa32b334be36f88 /tmp/nessus-mcp.tar.gz
RUN tar -xzf /tmp/nessus-mcp.tar.gz --strip-components=1 \
  'nessus-mcp-server-5b71a1cde23e4af88fd5d5465aa32b334be36f88/src/mock-data.ts' \
  'nessus-mcp-server-5b71a1cde23e4af88fd5d5465aa32b334be36f88/LICENSE'

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN --mount=type=cache,id=vulninsight-nessus-npm,target=/root/.npm \
  npm ci --omit=dev --ignore-scripts --no-audit --no-fund --prefer-offline
COPY --from=fixtures /fixtures/LICENSE ./UPSTREAM-LICENSE
COPY --from=fixtures /fixtures/src/mock-data.ts ./mock-data.ts
COPY server.mjs nessus-reports.mjs healthcheck.mjs ./
USER node
EXPOSE 8791
CMD ["node", "server.mjs"]
