# ---------- сборка ----------
FROM node:25-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund
COPY server server
COPY web web
RUN npm run build
# голосовой помощник: официальная модель Vosk (≈45 МБ) скачивается при сборке и раздаётся с нашего сервера
RUN node web/scripts/fetch-voice-model.mjs
RUN npm prune --omit=dev

# ---------- запуск ----------
FROM node:25-bookworm-slim
ENV NODE_ENV=production
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends ffmpeg ca-certificates tini \
  && rm -rf /var/lib/apt/lists/* \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/server/package.json server/
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/server/migrations server/migrations
COPY --from=build /app/web/dist web/dist
USER node
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server/dist/index.js"]
