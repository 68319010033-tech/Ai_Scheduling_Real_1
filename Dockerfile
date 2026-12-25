# Stage 1: Build Vue 3 + Vite + Tailwind CSS v4 frontend
FROM node:22-slim AS frontend-builder

WORKDIR /frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
RUN npm run build

# Stage 2: Production runtime (Express 5 API + Python 3 OR-Tools CP-SAT AI Solver + built Vue SPA)
FROM node:22-slim AS runtime

# Install Python 3 + venv and Google OR-Tools CP-SAT inside /opt/venv
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-venv python3-pip ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Create Python venv and install OR-Tools CP-SAT
COPY backend/worker/requirements.txt ./worker/requirements.txt
RUN python3 -m venv /opt/venv \
  && /opt/venv/bin/pip install --no-cache-dir --upgrade pip \
  && /opt/venv/bin/pip install --no-cache-dir -r ./worker/requirements.txt

# Install backend production dependencies only
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev

# Copy backend source, Python Agentic CP-SAT worker, and bundled sample datasets
COPY backend/src ./src
COPY backend/worker ./worker
COPY backend/data ./data

# Copy built frontend SPA into /app/public to be served by Express
COPY --from=frontend-builder /frontend/dist ./public

ENV NODE_ENV=production
ENV PORT=4000
ENV PYTHON_BIN=/opt/venv/bin/python
ENV STATIC_DIR=/app/public
ENV MAX_CONCURRENT_JOBS=1

EXPOSE 4000

CMD ["node", "src/server.js"]
