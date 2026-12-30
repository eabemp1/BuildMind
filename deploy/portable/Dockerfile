# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_API_BASE_URL
ARG NEXT_PUBLIC_POSTHOG_KEY
ARG NEXT_PUBLIC_POSTHOG_HOST
ARG NEXT_PUBLIC_VAPID_PUBLIC_KEY
ARG NEXT_PUBLIC_DISCOVERY_ENABLED
ARG NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY
ARG NEXT_PUBLIC_PAYSTACK_PLAN_BUILDER
ARG NEXT_PUBLIC_PAYSTACK_AMOUNT_BUILDER
ARG NEXT_PUBLIC_SENTRY_DSN
# Give module-level validators build-only placeholders. Never expose server credentials at build.
RUN test -n "$NEXT_PUBLIC_APP_URL" && test -n "$NEXT_PUBLIC_SUPABASE_URL" && test -n "$NEXT_PUBLIC_SUPABASE_ANON_KEY" && \
    SUPABASE_SERVICE_ROLE_KEY=build-only-no-access GROQ_API_KEY=build-only-no-access npm run build && \
    test -f public/ocr/worker.min.js && test -f public/ocr/lang/eng.traineddata.gz && \
    rm -rf .next/cache && npm prune --omit=dev
FROM base AS runtime
ENV NODE_ENV=production PORT=3000
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 3000
CMD ["node","deploy/portable/start.mjs"]
