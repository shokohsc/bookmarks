# build stage
FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci && npm cache clean --force
COPY . .
# Vite-only build: the data pipeline (node build.js) fetches every bookmark
# URL and needs bookmarks.html, so it runs in CI, not in the image build.
RUN npm run build:ui

FROM scratch
COPY --from=build /app/docs /
