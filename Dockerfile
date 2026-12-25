FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY web/package.json ./web/
RUN --mount=type=cache,id=vulninsight-npm,target=/root/.npm \
  npm ci --include=dev --prefer-offline --no-audit --no-fund
COPY server/ ./server/
COPY web/ ./web/
RUN npm run build

FROM node:24-alpine
ENV NODE_ENV=production
RUN apk add --no-cache bash git tzdata su-exec \
  && npm install -g pnpm@10.34.10
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server/package.json ./server/
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/resources ./server/resources
COPY --from=build /app/web/package.json ./web/
COPY --from=build /app/web/dist ./web/dist
COPY harness/ ./harness/
COPY skills/vuln-patch-mg/ ./skills/vuln-patch-mg/
COPY deploy/app/ ./deploy/app/
RUN sed -i 's/\r$//' deploy/app/entrypoint.sh \
  && find skills -type f -name '*.sh' -exec sed -i 's/\r$//' {} + \
  && chmod -R a+rX /app \
  && chmod 755 deploy/app/entrypoint.sh \
  && mkdir -p server/data \
  && chown node:node server/data
USER root
ENTRYPOINT ["/app/deploy/app/entrypoint.sh"]
CMD ["./node_modules/.bin/concurrently", "-k", "-n", "app,ports", "npm start", "node deploy/app/loopback-relay.mjs"]
