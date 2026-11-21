# Build context is the repo root (needs shared/):
#   docker build -f haunted-house/Dockerfile --build-arg NEXT_PUBLIC_ENGINE_URL=http://localhost:3001 .
FROM node:20-alpine AS builder
WORKDIR /app/haunted-house
COPY haunted-house/package*.json ./
RUN npm ci
COPY shared/ /app/shared/
COPY haunted-house/ ./
# Fixed at build time: Next inlines NEXT_PUBLIC_* into the browser bundle.
# No default; the build fails in parseEngineUrl (next.config.mjs) when it is missing.
ARG NEXT_PUBLIC_ENGINE_URL
ENV NEXT_PUBLIC_ENGINE_URL=$NEXT_PUBLIC_ENGINE_URL
RUN npm run build && npm prune --omit=dev

# Not `output: standalone`: `next start` loads next.config.mjs, so the start-time URL check still runs.
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
ARG NEXT_PUBLIC_ENGINE_URL
ENV NEXT_PUBLIC_ENGINE_URL=$NEXT_PUBLIC_ENGINE_URL
COPY --from=builder /app/haunted-house/.next ./.next
COPY --from=builder /app/haunted-house/node_modules ./node_modules
COPY --from=builder /app/haunted-house/package.json ./
COPY --from=builder /app/haunted-house/next.config.mjs ./
COPY --from=builder /app/haunted-house/lib/engine-url.mjs ./lib/engine-url.mjs
EXPOSE 3100
CMD ["npm", "run", "start"]
