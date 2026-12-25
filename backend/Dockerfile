FROM node:22-slim

# Install Python 3 + venv and Google OR-Tools CP-SAT inside /opt/venv
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-venv python3-pip ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Create Python venv and install OR-Tools CP-SAT
COPY worker/requirements.txt ./worker/requirements.txt
RUN python3 -m venv /opt/venv \
  && /opt/venv/bin/pip install --no-cache-dir --upgrade pip \
  && /opt/venv/bin/pip install --no-cache-dir -r ./worker/requirements.txt

# Install production Node dependencies only
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Copy backend source, Python Agentic CP-SAT worker, and bundled competition datasets
COPY src ./src
COPY worker ./worker
COPY data ./data

ENV NODE_ENV=production
ENV PORT=4000
ENV PYTHON_BIN=/opt/venv/bin/python
ENV MAX_CONCURRENT_JOBS=1

EXPOSE 4000

CMD ["node", "src/server.js"]
