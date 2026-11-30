# build stage
FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
# --legacy-peer-deps: the lock has a vitest/coverage-v8 peer conflict that
# npm 10 hard-errors on (ERESOLVE); npm 11 only warns. This makes the build
# work on either.
RUN npm ci --legacy-peer-deps && npm cache clean --force
COPY . .
# Vite-only build: the data pipeline (node build.js) fetches every bookmark
# URL and needs bookmarks.html, so it runs in CI, not in the image build.
RUN npm run build:ui

FROM scratch
COPY --from=build /app/docs /
