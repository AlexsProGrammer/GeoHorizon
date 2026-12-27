"""Import buildings and vegetation from an OSM extract into PostGIS."""

from __future__ import annotations

import json
import struct
import zlib
from pathlib import Path
from typing import Callable

import geopandas as gpd
import pandas as pd
import shapely
from pyrosm import OSM
from pyrosm.proto.fileformat_pb2 import Blob, BlobHeader
from pyrosm.proto.osmformat_pb2 import HeaderBlock
from shapely.geometry import LineString, MultiLineString, MultiPolygon, box
from sqlalchemy import text

from app.models.gis import upsert_dataset
from app.worker.osm_heights import obstacle_height

# highway value -> class. Motorways and trunk roads are left out on purpose.
WAY_CLASSES = {
    "path": "path", "footway": "path", "bridleway": "path", "steps": "path",
    "cycleway": "path", "pedestrian": "path",
    "track": "track",
    "residential": "road", "living_street": "road", "service": "road", "unclassified": "road",
    "tertiary": "road", "secondary": "road", "primary": "road",
}
ACCESS_KINDS = ("way", "water")

# kind -> OSM filter. ``None`` reads with pyrosm's building reader.
LAYERS = {
    "building": None,
    "forest": {"natural": ["wood"], "landuse": ["forest"]},
    "scrub": {"natural": ["scrub"]},
    "tree_row": {"natural": ["tree_row"]},
    "tree": {"natural": ["tree"]},
    "hedge": {"barrier": ["hedge"]},
    # Not obstacles: used to find positions that can be reached.
    "way": {"highway": list(WAY_CLASSES)},
    "water": {"natural": ["water"], "waterway": ["riverbank"]},
}
# Half widths / radius in metres for features mapped as lines or points.
BUFFER_M = {"tree_row": 4.0, "tree": 3.0, "hedge": 1.0}


def read_osm_layers(path: Path) -> dict[str, gpd.GeoDataFrame | None]:
    osm = OSM(str(path))
    return {
        kind: osm.get_buildings()
        if custom_filter is None
        else osm.get_data_by_custom_criteria(custom_filter, keep_nodes=kind == "tree")
        for kind, custom_filter in LAYERS.items()
    }


def header_bbox(path: Path):
    """Bounding box declared in the ``.pbf`` header, or ``None``."""
    with open(path, "rb") as handle:
        (size,) = struct.unpack(">L", handle.read(4))
        header = BlobHeader()
        header.ParseFromString(handle.read(size))
        blob = Blob()
        blob.ParseFromString(handle.read(header.datasize))
    block = HeaderBlock()
    block.ParseFromString(zlib.decompress(blob.zlib_data) if blob.zlib_data else blob.raw)
    if not block.HasField("bbox"):
        return None
    b = block.bbox
    return box(b.left * 1e-9, b.bottom * 1e-9, b.right * 1e-9, b.top * 1e-9)


def _tags(value) -> dict:
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        return json.loads(value)
    return {}


def _tag(frame: gpd.GeoDataFrame, key: str) -> list:
    """Values of an OSM tag, whether pyrosm made it a column or not."""
    column = frame[key] if key in frame.columns else [None] * len(frame)
    tags = frame["tags"] if "tags" in frame.columns else [None] * len(frame)
    return [v if isinstance(v, str) else _tags(t).get(key) for v, t in zip(column, tags)]


def _polygons(geometry) -> MultiPolygon | None:
    """The polygonal parts of a geometry as one multipolygon."""
    parts = []
    stack = [geometry]
    while stack:
        part = stack.pop()
        if part.geom_type == "Polygon":
            if not part.is_empty:
                parts.append(part)
        elif hasattr(part, "geoms"):
            stack.extend(part.geoms)
    return MultiPolygon(parts) if parts else None


def prepare_layer(kind: str, frame: gpd.GeoDataFrame | None) -> gpd.GeoDataFrame | None:
    """Repair, widen and convert one layer to the table layout."""
    if frame is None or frame.empty:
        return None
    frame = frame[frame.geometry.notna() & ~frame.geometry.is_empty]
    if frame.empty:
        return None
    frame = frame.set_crs(4326) if frame.crs is None else frame.to_crs(4326)
    geometry = gpd.GeoSeries(shapely.make_valid(frame.geometry.values), crs=4326)

    if kind in BUFFER_M:
        metric = geometry.to_crs(geometry.estimate_utm_crs())
        if kind != "tree":
            # A closed hedge or tree row is its outline, not the enclosed area.
            metric = gpd.GeoSeries(
                [g.boundary if "Polygon" in g.geom_type else g for g in metric], crs=metric.crs
            )
        geometry = metric.buffer(BUFFER_M[kind], resolution=4).to_crs(4326)

    heights = [
        obstacle_height(kind, height, levels)
        for height, levels in zip(_tag(frame, "height"), _tag(frame, "building:levels"))
    ]
    out = gpd.GeoDataFrame(
        {
            "name": _tag(frame, "name"),
            "osm_type": frame["osm_type"].to_list(),
            "osm_id": frame["id"].astype("int64").to_list(),
            "estimated_height": pd.array(heights, dtype="Float64").astype("float32"),
        },
        geometry=[_polygons(g) for g in geometry],
        crs=4326,
    )
    if kind != "building":
        out["kind"] = kind
    out = out[out.geometry.notna()].rename_geometry("geom")
    return None if out.empty else out


def _lines(geometry) -> MultiLineString | None:
    """The lines of a geometry; the outline of an area."""
    parts = []
    stack = [geometry]
    while stack:
        part = stack.pop()
        if part.geom_type == "Polygon":
            stack.append(part.boundary)
        elif hasattr(part, "geoms"):
            stack.extend(part.geoms)
        elif part.geom_type in ("LineString", "LinearRing") and not part.is_empty:
            parts.append(LineString(part.coords))
    return MultiLineString(parts) if parts else None


def prepare_access_layer(kind: str, frame: gpd.GeoDataFrame | None) -> gpd.GeoDataFrame | None:
    """Convert ways or water to their table layout."""
    if frame is None or frame.empty:
        return None
    frame = frame[frame.geometry.notna() & ~frame.geometry.is_empty]
    if frame.empty:
        return None
    frame = frame.set_crs(4326) if frame.crs is None else frame.to_crs(4326)
    geometry = shapely.make_valid(frame.geometry.values)
    convert = _lines if kind == "way" else _polygons
    values = {
        "osm_type": frame["osm_type"].to_list(),
        "osm_id": frame["id"].astype("int64").to_list(),
    }
    if kind == "way":
        values["road_class"] = [WAY_CLASSES.get(v) for v in _tag(frame, "highway")]
    else:
        values["name"] = _tag(frame, "name")
    out = gpd.GeoDataFrame(values, geometry=[convert(g) for g in geometry], crs=4326)
    out = out[out.geometry.notna()].rename_geometry("geom")
    return None if out.empty else out


def import_obstacles(
    engine, path: Path, on_progress: Callable[[int, str], None] = lambda progress, step: None,
) -> dict:
    """Replace everything previously imported from ``path`` in one transaction."""
    path = Path(path)
    on_progress(5, "Reading OpenStreetMap data")
    raw = read_osm_layers(path)
    on_progress(60, "Converting shapes")
    layers = {
        kind: (prepare_access_layer if kind in ACCESS_KINDS else prepare_layer)(kind, frame)
        for kind, frame in raw.items()
    }
    # Every kind is listed in the counts: this marks files with ways and water.
    for kind in ACCESS_KINDS:
        layers.setdefault(kind, None)
    present = [f for kind, f in layers.items() if f is not None and kind not in ACCESS_KINDS]
    if not present:
        raise ValueError(f"No buildings or vegetation found in {path.name}")

    counts = {kind: 0 if f is None else len(f) for kind, f in layers.items()}
    known = {
        kind: 0 if f is None else int(f["estimated_height"].notna().sum())
        for kind, f in layers.items()
        if kind not in ACCESS_KINDS
    }

    coverage = header_bbox(path)
    if coverage is None:
        bounds = [f.total_bounds for f in present]
        coverage = box(
            min(b[0] for b in bounds), min(b[1] for b in bounds),
            max(b[2] for b in bounds), max(b[3] for b in bounds),
        )

    tables = {
        "buildings": [layers["building"]],
        "forests": [f for kind, f in layers.items() if kind not in ("building", *ACCESS_KINDS)],
        "ways": [layers["way"]],
        "water": [layers["water"]],
    }
    on_progress(75, "Writing to the database")
    with engine.begin() as conn:
        for table, frames in tables.items():
            # Rows without a source file predate repeatable imports.
            conn.execute(
                text(f"DELETE FROM {table} WHERE source_file = :f OR source_file IS NULL"),
                {"f": path.name},
            )
            for frame in frames:
                if frame is not None:
                    frame.assign(source_file=path.name).to_postgis(
                        table, conn, if_exists="append", index=False, chunksize=10_000
                    )
        upsert_dataset(
            conn,
            filename=path.name,
            kind="obstacles",
            role=None,
            crs="EPSG:4326",
            cell_size_m=None,
            coverage=MultiPolygon([coverage]),
            stats={"counts": counts, "known_heights": known},
        )

    return {"status": "success", "counts": counts, "known_heights": known}
