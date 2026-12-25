FROM node:22-slim

# Install Python 3 for the zero-dependency stdlib AI solver worker
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install production Node dependencies only
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Copy backend source, Python worker, and bundled competition sample datasets
COPY src ./src
COPY worker ./worker
COPY data ./data

ENV NODE_ENV=production
ENV PORT=4000
ENV PYTHON_BIN=/usr/bin/python3
ENV MAX_CONCURRENT_JOBS=1

EXPOSE 4000

CMD ["node", "src/server.js"]
