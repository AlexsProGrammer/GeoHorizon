"""Paths and limits in one place."""

from __future__ import annotations

import os
from pathlib import Path

DATA_DIR = Path(os.getenv("DATA_DIR", "/data"))
IMPORT_DIR = DATA_DIR / "import"
PROCESSED_DIR = DATA_DIR / "processed"
RESULTS_DIR = DATA_DIR / "results"
TERRAIN_CACHE_DIR = PROCESSED_DIR / "terrain_cache"
TILES_DIR = DATA_DIR / "pmtiles"

REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")

MAX_AREA_POINTS = int(os.getenv("MAX_AREA_POINTS", "50000"))
MAX_AREA_SIDE_M = 40_000.0  # bounds the memory of the near grid
MAX_POLYGON_VERTICES = 500
MAX_DOTS = 50_000  # map dots of a point view; 3.5 million are 531 MB of JSON
VIEWSHED_THREADS = int(os.getenv("VIEWSHED_THREADS", "4"))

# Skylines kept for later searches; the longest unused are deleted first.
SKYLINE_CACHE_GB = float(os.getenv("SKYLINE_CACHE_GB", "5"))

JOB_TTL_S = 24 * 3600
JOB_STALE_S = 60.0  # a running job without an update for this long is dead
JOB_HEARTBEAT_S = 5.0
# Parsing OSM data can block the heartbeat thread for minutes.
IMPORT_STALE_S = 900.0
CALCULATION_QUEUE = "celery"  # Celery's default
IMPORT_QUEUE = "imports"
WORKER_BEAT_S = 10.0
WORKER_TTL_S = 30  # without a heartbeat for this long, a worker is gone
RESULT_MAX_AGE_DAYS = float(os.getenv("RESULT_MAX_AGE_DAYS", "7"))
CLEANUP_INTERVAL_S = 3600.0
