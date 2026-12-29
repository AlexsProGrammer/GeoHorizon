"""Request models of the viewshed API."""

from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator
from shapely.geometry import shape
from shapely.validation import explain_validity

from app.core.settings import MAX_POLYGON_VERTICES


class _ViewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    # A file name from the datasets table, never a path or URL.
    dataset: Annotated[str, Field(max_length=255, pattern=r"^[^/\\:\x00]+$")]
    azimuth: Annotated[float, Field(ge=0, le=360)]
    fov: Annotated[float, Field(ge=5, le=360)]
    target_altitude_deg: Annotated[float, Field(ge=-5, le=60)] = 2.0
    horizon_km: Annotated[float, Field(ge=5, le=200)] = 100.0
    radius_km: Annotated[float, Field(ge=0.5, le=50)] = 10.0
    observer_height: Annotated[float, Field(ge=0, le=500)] = 1.8
    tree_height: Annotated[float, Field(ge=0, le=100)] = 25.0
    building_height: Annotated[float, Field(ge=0, le=100)] = 15.0

    @field_validator("azimuth")
    @classmethod
    def _north(cls, value: float) -> float:
        return value % 360.0


class PointRequest(_ViewRequest):
    lat: Annotated[float, Field(ge=-90, le=90)]
    lng: Annotated[float, Field(ge=-180, le=180)]
    include_dots: bool = False  # visible ground as dots, too large for the app itself
    display_spacing_m: Annotated[float, Field(ge=5, le=1000)] = 25.0


class _SearchArea(BaseModel):
    search_area: dict  # GeoJSON Polygon (WGS84)
    grid_step_m: Annotated[float, Field(ge=5, le=1000)] = 50.0
    skip_buildings_water: bool = True
    skip_dense_forest: bool = False
    max_path_distance_m: Annotated[float, Field(gt=0, le=1000)] | None = None

    @field_validator("search_area")
    @classmethod
    def _polygon(cls, value: dict) -> dict:
        if value.get("type") != "Polygon":
            raise ValueError("The search area must be a GeoJSON Polygon.")
        try:
            vertices = sum(len(ring) - 1 for ring in value["coordinates"])
            if vertices > MAX_POLYGON_VERTICES:
                raise ValueError(
                    f"The search area has {vertices} vertices; "
                    f"at most {MAX_POLYGON_VERTICES} are allowed."
                )
            polygon = shape(value)
        except (KeyError, TypeError, IndexError, AttributeError) as error:
            raise ValueError("The search area is not a valid GeoJSON Polygon.") from error
        if polygon.is_empty:
            raise ValueError("The search area is empty.")
        west, south, east, north = polygon.bounds
        # NaN fails these comparisons too.
        if not (-180 <= west <= east <= 180 and -90 <= south <= north <= 90):
            raise ValueError("The search area has coordinates outside longitude/latitude.")
        if not polygon.is_valid:
            raise ValueError(f"The search area is not a valid polygon: {explain_validity(polygon)}")
        return value


class AreaSearchRequest(_ViewRequest, _SearchArea):
    pass


class Target(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    lat: Annotated[float, Field(ge=-90, le=90)]
    lng: Annotated[float, Field(ge=-180, le=180)]


class SightRequest(_SearchArea):
    """From which positions of an area can the target be seen?"""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    dataset: Annotated[str, Field(max_length=255, pattern=r"^[^/\\:\x00]+$")]
    target: Target
    target_height: Annotated[float, Field(ge=0, le=500)] = 0.0  # above its ground
    summit: bool = False  # a named peak: the highest ground around it counts
    observer_height: Annotated[float, Field(ge=0, le=500)] = 1.8
    tree_height: Annotated[float, Field(ge=0, le=100)] = 25.0
    building_height: Annotated[float, Field(ge=0, le=100)] = 15.0
