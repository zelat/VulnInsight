# Built from Cyreslab-AI/nessus-mcp-server commit 5b71a1c plus local
# policy-file tools (inspect/modify/validate .nessus policies).
FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json tsconfig.json ./
RUN --mount=type=cache,id=vulninsight-nessus-npm,target=/root/.npm \
  npm ci --include=dev --ignore-scripts --no-audit --no-fund --prefer-offline
COPY src ./src
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
RUN --mount=type=cache,id=vulninsight-nessus-gateway-npm,target=/root/.npm \
  npm install --global --ignore-scripts --no-audit --no-fund --prefer-offline supergateway@4.5.0
COPY package.json package-lock.json ./
RUN --mount=type=cache,id=vulninsight-nessus-npm,target=/root/.npm \
  npm ci --omit=dev --ignore-scripts --no-audit --no-fund --prefer-offline
COPY --from=build /src/build ./build
COPY healthcheck.mjs ./
USER node
EXPOSE 8791
CMD ["supergateway", \
  "--stdio", "node /app/build/index.js", \
  "--outputTransport", "streamableHttp", \
  "--host", "0.0.0.0", "--port", "8791", \
  "--streamableHttpPath", "/mcp", "--stateful", "--sessionTimeout", "1800000", \
  "--healthEndpoint", "/health", "--healthCheck", "server"]
