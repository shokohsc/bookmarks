# syntax=docker/dockerfile:1

# build stage — compile the Vite static site
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci && npm cache clean --force
COPY . .
# The full data pipeline (fetching every bookmark URL into docs/index.json)
# runs in CI, not in the image build. Ship an empty index so the served site
# loads cleanly; bake in real data by pre-populating docs/index.json.
RUN mkdir -p docs && echo '[]' > docs/index.json && npm run build:ui

# serve stage — serve the static site
FROM nginx:alpine
COPY --from=build /app/docs /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
