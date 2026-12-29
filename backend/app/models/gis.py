from datetime import date, datetime
from uuid import uuid4

from geoalchemy2 import Geometry
from geoalchemy2.shape import from_shape
from sqlalchemy import BigInteger, Date, DateTime, Float, Integer, String, func, select
from sqlalchemy.dialects.postgresql import JSONB, REAL, insert
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class _OsmObstacle:
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str | None] = mapped_column(String, nullable=True)
    # NULL means unknown: the request's default height applies.
    estimated_height: Mapped[float | None] = mapped_column(REAL, nullable=True)
    source_file: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    osm_type: Mapped[str | None] = mapped_column(String, nullable=True)
    osm_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    geom = mapped_column(Geometry("MULTIPOLYGON", srid=4326, spatial_index=True))


class Building(_OsmObstacle, Base):
    __tablename__ = "buildings"


class Forest(_OsmObstacle, Base):
    """All vegetation; ``kind`` is forest, scrub, tree_row, tree or hedge."""

    __tablename__ = "forests"

    kind: Mapped[str | None] = mapped_column(String, nullable=True)


class _OsmFeature:
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    source_file: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    osm_type: Mapped[str | None] = mapped_column(String, nullable=True)
    osm_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)


class Way(_OsmFeature, Base):
    """Paths, tracks and roads without motorways; ``road_class`` is path, track or road."""

    __tablename__ = "ways"

    road_class: Mapped[str | None] = mapped_column(String, nullable=True)
    geom = mapped_column(Geometry("MULTILINESTRING", srid=4326, spatial_index=True))


class Water(_OsmFeature, Base):
    __tablename__ = "water"

    name: Mapped[str | None] = mapped_column(String, nullable=True)
    geom = mapped_column(Geometry("MULTIPOLYGON", srid=4326, spatial_index=True))


class Place(_OsmFeature, Base):
    """Names to search for; ``kind`` is city, town, village, hamlet or peak."""

    __tablename__ = "places"

    name: Mapped[str] = mapped_column(String, nullable=False)
    kind: Mapped[str] = mapped_column(String, nullable=False)
    ele: Mapped[float | None] = mapped_column(REAL, nullable=True)
    geom = mapped_column(Geometry("POINT", srid=4326, spatial_index=True))


def new_version() -> str:
    return uuid4().hex


class Dataset(Base):
    __tablename__ = "datasets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    filename: Mapped[str] = mapped_column(String, unique=True, nullable=False)
    kind: Mapped[str] = mapped_column(String, nullable=False)  # elevation | obstacles
    role: Mapped[str | None] = mapped_column(String, nullable=True)  # detail | far
    crs: Mapped[str | None] = mapped_column(String, nullable=True)
    cell_size_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    coverage = mapped_column(Geometry("MULTIPOLYGON", srid=4326, spatial_index=True))
    stats: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    imported_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    # New at every import: caches of the data carry it in their names.
    version: Mapped[str] = mapped_column(String, nullable=False, default=new_version)


class HeightOverride(Base):
    """A height entered by hand. Kept apart, so that it survives a new import."""

    __tablename__ = "height_overrides"

    osm_type: Mapped[str] = mapped_column(String, primary_key=True)
    osm_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    height: Mapped[float] = mapped_column(REAL, nullable=False)


class Favourite(Base):
    """A view somebody kept, shared by everyone who uses this server."""

    __tablename__ = "favourites"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String, nullable=False)
    view: Mapped[str] = mapped_column(String, nullable=False)  # as in a link
    geom = mapped_column(Geometry("POINT", srid=4326, spatial_index=False), nullable=True)
    note: Mapped[str | None] = mapped_column(String, nullable=True)
    visited_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    seen: Mapped[str | None] = mapped_column(String, nullable=True)  # open | partly | blocked
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


def override_versions(session) -> list[str]:
    """One entry per height entered by hand, for cache keys."""
    rows = session.execute(
        select(HeightOverride.osm_type, HeightOverride.osm_id, HeightOverride.height)
        .order_by(HeightOverride.osm_type, HeightOverride.osm_id)
    ).all()
    return [f"{row.osm_type}/{row.osm_id}={row.height:g}" for row in rows]


def data_versions(session) -> list[str]:
    """The versions of everything that is imported or entered by hand."""
    versions = session.execute(select(Dataset.version).order_by(Dataset.version)).scalars()
    return list(versions) + override_versions(session)


def upsert_dataset(connection, *, filename: str, coverage, **values) -> None:
    """Insert or replace the ``datasets`` row for ``filename``."""
    values["coverage"] = from_shape(coverage, srid=4326)
    values["version"] = new_version()
    statement = insert(Dataset).values(filename=filename, **values)
    connection.execute(
        statement.on_conflict_do_update(
            index_elements=[Dataset.filename], set_={**values, "imported_at": func.now()}
        )
    )
