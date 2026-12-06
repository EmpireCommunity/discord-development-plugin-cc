# syntax=docker/dockerfile:1
# Docker image for a discord.py 2.x bot. Copy to the project root as "Dockerfile"
# (plus examples/deploy/dockerignore as ".dockerignore").
#
#   docker build -t discord-bot .
#   docker run -d --name discord-bot --restart on-failure:5 --env-file .env discord-bot
#
# No secret is baked in: DISCORD_TOKEN and friends arrive at run time (--env-file, compose env_file,
# or the platform's secret store). Never add ENV/ARG lines for them.
# Assumes requirements.txt and an entry point bot.py; adapt for uv or poetry.

# Use a Python release that still gets security fixes (https://devguide.python.org/versions/).
ARG PYTHON_VERSION=3.12
FROM python:${PYTHON_VERSION}-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# Voice bots only: FFmpeg and the opus library that discord.py loads on Linux
# (confirm package names for your base image's distro), and install "discord.py[voice]".
# RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libopus0 \
#     && rm -rf /var/lib/apt/lists/*

WORKDIR /app
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY requirements.txt ./
RUN pip install -r requirements.txt
COPY . .

# Unprivileged user; the code stays owned by root and read-only for the bot.
# /app/data is the only writable folder (SQLite and similar); mount a volume there to keep it.
RUN useradd --system --no-create-home --shell /usr/sbin/nologin bot \
    && mkdir -p /app/data && chown bot:bot /app/data
USER bot

# client.run() treats SIGINT as a clean stop but has no SIGTERM handler. Either handle SIGTERM in code
# (examples/py/graceful_shutdown.py) or let `docker stop` send SIGINT:
STOPSIGNAL SIGINT

# Optional: only if the app serves GET /healthz on HEALTH_PORT (see examples/py/graceful_shutdown.py).
# ENV HEALTH_PORT=8080
# HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
#   CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/healthz', timeout=4)"]

# Exec form so the stop signal reaches Python directly. Fatal config errors exit 78.
CMD ["python", "bot.py"]
