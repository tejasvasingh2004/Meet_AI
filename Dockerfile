# Everything but the database in one container: the web app, the API that serves
# it, and the proxy, which asks hosted models here because there is no GPU.
# "Putting it online" in README.md lists the settings.

FROM oven/bun:1.3.14-slim AS web
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile
RUN bun run --filter @meetai/web build

FROM oven/bun:1.3.14-slim
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile --production --filter @meetai/api --filter @meetai/proxy \
  && rm -rf /root/.bun/install/cache
COPY --from=web /app/apps/web/dist apps/web/dist
# What visitors paste and ask stays out of the logs.
ENV NODE_ENV=production LOG_CONTENT=false LOG_FORMAT=json
USER bun
EXPOSE 3000
CMD ["bun", "scripts/serve.ts"]
