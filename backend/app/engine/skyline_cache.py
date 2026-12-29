"""Skylines of earlier searches, one file per map tile.

``<root>/<key>/<column>_<row>.npz`` holds the positions of a tile in centimetres
of the dataset's CRS and all their layers. The key covers everything a skyline
depends on except the position, so searches with any grid step share it.
The cache only saves time: a file that cannot be read or written is ignored.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import time
import uuid
from pathlib import Path

import numpy as np

from app.engine import ENGINE_VERSION
from app.engine.skyline import DTYPES, RAYS, empty_layers

log = logging.getLogger(__name__)

TILE_M = 3200.0
_TEMPORARY_MAX_AGE_S = 24 * 3600
_POSITION = np.dtype([("x", "<i8"), ("y", "<i8")])


def cache_key(dataset: str, versions: list[str], params: dict) -> str:
    settings = ("tree_height", "building_height", "observer_height", "horizon_km", "radius_km")
    content = json.dumps(
        [dataset, sorted(versions), [params[name] for name in settings], ENGINE_VERSION],
        separators=(",", ":"),
    )
    return hashlib.sha256(content.encode()).hexdigest()[:32]


def _keys(xy: np.ndarray) -> np.ndarray:
    """One comparable value per position."""
    cm = np.ascontiguousarray(np.rint(np.asarray(xy, dtype=float) * 100.0), dtype="<i8")
    return cm.reshape(-1, 2).view(_POSITION).ravel()


def _tiles(xy: np.ndarray):
    """``(file name, indices)`` for each tile with positions."""
    tiles = np.floor(np.asarray(xy, dtype=float).reshape(-1, 2) / TILE_M).astype(int)
    unique, inverse = np.unique(tiles, axis=0, return_inverse=True)
    for number, (column, row) in enumerate(unique.tolist()):
        yield f"{column}_{row}.npz", np.flatnonzero(inverse.ravel() == number)


def _read(path: Path) -> tuple[np.ndarray, dict] | None:
    try:
        with np.load(path, allow_pickle=False) as file:
            positions = file["position"]
            layers = {name: file[name] for name in DTYPES}
        if positions.dtype != _POSITION or any(
            layer.dtype != DTYPES[name] or layer.shape != (positions.size, RAYS)
            for name, layer in layers.items()
        ):
            raise ValueError("unexpected content")
    except FileNotFoundError:
        return None
    except Exception:
        # A damaged zip file raises all sorts of errors.
        log.warning("Deleting the unreadable %s", path, exc_info=True)
        path.unlink(missing_ok=True)
        return None
    return positions, layers


class SkylineCache:
    def __init__(self, root: Path, key: str):
        self.folder = Path(root) / key

    def load(self, xy: np.ndarray) -> tuple[dict, np.ndarray]:
        """``(layers, found)`` for the positions ``xy`` (n × 2, metres)."""
        keys = _keys(xy)
        layers = empty_layers(keys.size)
        found = np.zeros(keys.size, dtype=bool)
        for name, index in _tiles(xy):
            path = self.folder / name
            stored = _read(path)
            if stored is None:
                continue
            try:
                os.utime(path)  # the least recently used files are deleted first
            except OSError:
                pass
            _, here, there = np.intersect1d(keys[index], stored[0], return_indices=True)
            for layer, values in layers.items():
                values[index[here]] = stored[1][layer][there]
            found[index[here]] = True
        return layers, found

    def store(self, xy: np.ndarray, layers: dict) -> None:
        """Add positions. Of two jobs writing the same tile, the last one wins."""
        keys = _keys(xy)
        try:
            for name, index in _tiles(xy):
                path = self.folder / name
                positions = keys[index]
                values = {layer: layers[layer][index] for layer in DTYPES}
                stored = _read(path)
                if stored is not None:
                    keep = ~np.isin(stored[0], positions)
                    positions = np.concatenate([stored[0][keep], positions])
                    values = {
                        layer: np.concatenate([stored[1][layer][keep], values[layer]])
                        for layer in DTYPES
                    }
                path.parent.mkdir(parents=True, exist_ok=True)
                temporary = path.with_name(f".{uuid.uuid4().hex}.tmp.npz")
                try:
                    np.savez(temporary, position=positions, **values)
                    os.replace(temporary, path)
                finally:
                    temporary.unlink(missing_ok=True)
        except OSError:
            log.warning("Could not store skylines in %s", self.folder, exc_info=True)


def prune(root: Path, max_bytes: float) -> None:
    """Delete the longest unused files until the cache holds at most ``max_bytes``."""
    files = []
    for path in Path(root).glob("*/*.npz"):
        try:
            info = path.stat()
            if not path.name.startswith("."):
                files.append((info.st_mtime, info.st_size, path))
            elif time.time() - info.st_mtime > _TEMPORARY_MAX_AGE_S:
                path.unlink()  # left behind by a killed worker
        except OSError:
            continue
    total = sum(size for _, size, _ in files)
    for _, size, path in sorted(files):
        if total <= max_bytes:
            break
        path.unlink(missing_ok=True)
        total -= size
    for folder in Path(root).glob("*"):
        try:
            folder.rmdir()  # only succeeds when empty
        except OSError:
            pass
