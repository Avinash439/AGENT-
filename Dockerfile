# ─────────────────────────────────────────────────────────────────────────────
# Stage 1 — deps
#   Install production node_modules (native addons compiled here)
# ─────────────────────────────────────────────────────────────────────────────
FROM node:24-bookworm-slim AS deps

WORKDIR /app

# System libs needed by better-sqlite3 native build
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci --omit=dev

# ─────────────────────────────────────────────────────────────────────────────
# Stage 2 — playwright-install
#   Download Chromium into the image so it is baked in.
#   This runs in a separate stage so layer caching works — the ~100 MB
#   browser download only re-runs when playwright version changes.
# ─────────────────────────────────────────────────────────────────────────────
FROM node:24-bookworm-slim AS playwright-install

# Playwright system dependencies for Chromium on Debian
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
      libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 \
      libgbm1 libasound2 libpangocairo-1.0-0 libpango-1.0-0 \
      libcairo2 libatspi2.0-0 libgtk-3-0 libx11-xcb1 \
      fonts-liberation fonts-noto-cjk \
      wget curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
# Install only the Chromium browser used by this project
RUN npx playwright install chromium --with-deps 2>&1 | tail -5

# ─────────────────────────────────────────────────────────────────────────────
# Stage 3 — production runtime
# ─────────────────────────────────────────────────────────────────────────────
FROM node:24-bookworm-slim AS production

LABEL org.opencontainers.image.title="tatkal-booking-agent"
LABEL org.opencontainers.image.description="AI-powered IRCTC Tatkal booking agent"
LABEL org.opencontainers.image.source="https://github.com/your-org/tatkal-agent"

# Runtime Chromium deps (same as playwright-install stage)
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
      libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 \
      libgbm1 libasound2 libpangocairo-1.0-0 libpango-1.0-0 \
      libcairo2 libatspi2.0-0 libgtk-3-0 libx11-xcb1 \
      fonts-liberation fonts-noto-cjk \
      xvfb \
    && rm -rf /var/lib/apt/lists/*

# Non-root user for security
RUN groupadd --gid 1001 agent && useradd --uid 1001 --gid agent --shell /bin/bash --create-home agent

WORKDIR /app

# Copy compiled node_modules from deps stage
COPY --from=deps          /app/node_modules ./node_modules
# Copy Playwright browser cache from playwright-install stage
COPY --from=playwright-install /root/.cache/ms-playwright /home/agent/.cache/ms-playwright
RUN chown -R agent:agent /home/agent/.cache

# Copy application source
COPY --chown=agent:agent . .

# Create data and logs dirs and give agent ownership
RUN mkdir -p data logs && chown -R agent:agent data logs

# Initialize the SQLite database at build time so the image is ready
RUN node src/db/setup.js

USER agent

# Xvfb is used when HEADLESS=false inside a container (virtual display)
# For pure headless runs set HEADLESS=true; the xvfb-run wrapper is not needed.
ENV PLAYWRIGHT_BROWSERS_PATH=/home/agent/.cache/ms-playwright
ENV NODE_ENV=production
ENV HEADLESS=true

# Default: interactive CLI agent
# Override CMD in docker-compose to run the scheduler instead
CMD ["node", "src/agent/cli.js"]
