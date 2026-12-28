FROM python:3.12-slim AS base

WORKDIR /app

# The source tree is mounted in development, so keep compiled Numba kernels
# outside it. /tmp is also writable for the unprivileged production user.
ENV NUMBA_CACHE_DIR=/tmp/numba_cache \
    HOME=/tmp

RUN apt-get update && apt-get install -y --no-install-recommends \
    gdal-bin libgdal-dev build-essential \
    gcc libpq-dev && \
    rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt


# Development and CI: adds the test and lint tools.
FROM base AS dev
COPY backend/requirements-dev.txt .
RUN pip install --no-cache-dir -r requirements-dev.txt
COPY backend/ .
EXPOSE 8000


FROM base AS prod
# A named user, so that Celery does not mistake it for root.
RUN groupadd --gid 1000 app && useradd --uid 1000 --gid 1000 --no-create-home app
COPY backend/ .
USER app
EXPOSE 8000
