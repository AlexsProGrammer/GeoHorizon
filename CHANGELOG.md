# Changelog

## [0.11.0] - Unreleased
Compare, peaks and outdoor use (audit 2 plan 10).

**Upgrading:**
- Rebuild and start the containers:
  `docker compose --env-file .env -f docker/docker-compose.yml up --build -d`. The new table for
  favourites is created automatically; nothing has to be imported or prepared again.
- Stored point results are calculated again the next time you ask, so that they include peaks.
- Favourites now live on the server. The app offers to copy the ones of each browser there; the old
  ones stay in the browser.
- Using a phone outdoors is optional and needs HTTPS in the production setup: see the README,
  “HTTPS”. Without it nothing changes.
- API: new `/favourites` and `POST /viewshed/sight`. A point result also has `peaks`,
  `path_distance_m` and `meta.peaks_limited`.

### Added
- Favourites on the server, the same on every device in your network: with a note, stars on the map,
  and “I was here” with the date and what you really saw. These give rows for the field check.
  There is no login, so everyone in the network sees and can change them.
- Compare 2 or 3 spots from the list, the map or the favourites: their skylines in one chart, and a
  table with open share, highest obstacle, visible ground, farthest point, sunset time and path
  distance.
- Names of the peaks you can see, with distance and direction, in the answer, the skyline chart and
  on the map.
- A third mode, “See a target”: pick a peak or a point and an area, and see from where there is a
  free line to it, and by how many metres it is missed elsewhere. “Look the other way” below a point
  result starts it with that point as the target.
- Outdoors, over HTTPS: your location on the map, “Check where I am”, and “Point the phone” to set
  the direction with the compass.
- The last results stay readable without a connection to the server, and over HTTPS the app also
  opens without one.
- Optional `https` service in the production setup (Caddy with its own certificate authority).

### Changed
- New dependency: `geomagnetism` 0.2.0 (Apache-2.0) with the World Magnetic Model 2025, which works
  offline and is only loaded when the compass is used.

## [0.10.0] - Unreleased
Sun, moon, planets and night mode (audit 2 plan 09).

**Upgrading:**
- Rebuild and start the containers:
  `docker compose --env-file .env -f docker/docker-compose.yml up --build -d`. Only the frontend
  changed: nothing has to be imported, prepared or calculated again.
- The presets “Sunset / sunrise”, “Low planet” and “Stargazing” are replaced by goals, and
  “Far view” by the existing “Far landscape” button. Old links and favourites work as before.

### Added
- Goals: sunset, sunrise, moonrise, moonset, a planet at a time, and stars. The app turns the view
  to the right direction for the place and date, until you turn it yourself; then “Follow the date”
  brings it back. Where the object does not rise or set, the app says so and offers the next time.
- For one place with a result: the path through the skyline chart, a time slider, and the moment
  in words, such as “The sun disappears behind the forest at 20:41, 12 minutes before the official
  sunset.” Other disappearances between hills are listed too.
- For sunsets and sunrises: the directions of the longest and shortest day on the map and in the
  chart, and in which months the skyline leaves it free.
- A line on the map towards the sun, moon or planet at the chosen moment.
- Night mode next to “Reset”: light, dark or red, remembered in the browser.
- Links and favourites keep the goal, its date, and the planet and time.
- “Copy for the field check” includes the calculated moment.

### Changed
- New dependency: `astronomy-engine` 2.1.19 (MIT), which works offline and is only loaded when a
  goal needs it.

## [0.9.0] - Unreleased
One place: answer, skyline, visible ground (audit 2 plan 08).

**Upgrading:**
- Rebuild and start the containers:
  `docker compose --env-file .env -f docker/docker-compose.yml up --build -d`. Nothing has to be
  imported or prepared again.
- A point result from before the upgrade has to be calculated again.
- API: a point result no longer contains dots. Send `"include_dots": true` to get them.

### Added
- A point result starts with the answer in words: a verdict, which directions are free or blocked,
  the highest obstacle with its distance and kind, and whether its height is only assumed. Below it:
  visible ground, farthest visible point (marked on the map), widest open section, checked distance
  and height above the surroundings.
- The visible ground is shaded on the map instead of drawn as dots: visible, barely visible, hidden,
  no data, and a hatched green where you only see treetops or roofs. The tooltip names what is under
  the pointer. What is outside the view is dimmed.
- The skyline chart shows all directions with the view as a window: drag it to turn, its edges to
  change the width, the line to change “Free above”. Terrain, forest and buildings have their own
  colours, and a strip shows how far each direction was checked.
- In the chart, the arrow keys move along the horizon, a click keeps a direction, “Zoom to the cone”
  enlarges the view and “Copy picture” copies or saves the chart. The obstacle of the picked
  direction is marked on the map.
- API: `include_dots`; `kind`, `farthest_km`, `visible_km2` and `assumed` per direction; `relief_m`;
  `meta.ground` and `GET /viewshed/result/{id}/layers/ground` (PNG).

### Changed
- A point result has all directions, whatever the view. Direction, width and “Free above” apply at
  once, without calculating, and no longer mark it as outdated.
- GPX, GeoJSON and the field check row of a point describe the view as it is shown.
- “Dot spacing” is gone. A large radius now makes a small result: under 2 MB at 50 km.

### Fixed
- A square heatmap whose side is a power of two (such as 64 × 64 positions) would be drawn black.

## [0.8.0] - Unreleased
Live heatmap and connected workflow (audit 2 plan 07).

**Upgrading:**
- Rebuild and start the containers:
  `docker compose --env-file .env -f docker/docker-compose.yml up --build -d`. Nothing has to be
  imported or prepared again.

### Added
- An area result is shown as a heatmap with 7 colour steps, hatched grey where data is missing. The
  legend has a palette for colour-blind people, the opacity, “Compare within this area” and, for the
  far view, colouring by visible area.
- Click any position to see its score, its skyline in all directions, the highest obstacle and what
  it is, the visible area, height and path distance. “Best direction here” turns the view to its
  widest open section, and “Check this spot” calculates it as one place.
- When less than a tenth of an area is green, a sentence says what blocks it, how far away, and which
  “Free above” would help.
- The search area can be edited: drag corners, add and remove them, move the whole area, undo the
  last corner, use the visible map or a circle around the middle of the map. An outline that crosses
  itself is reported at once.

### Changed
- In “Find places”, direction, width and “Free above” apply at once, without calculating. They no
  longer mark a result as outdated. The height certainty is only shown for the searched view.
- The dots of an area result are off; “Show positions” in the legend brings them back.
- The list is headed “Least blocked spots” when even the best one is below 30%.
- With a result on the map, the view cone is only drawn at the selected position.
- After a search, the corners of the area can only be dragged after “Edit area”.

## [0.7.0] - Unreleased
Stored 360° skylines (audit 2 plan 06).

**Upgrading:**
- Rebuild and start the containers:
  `docker compose --env-file .env -f docker/docker-compose.yml up --build -d`. The imported data is
  prepared again in the background.
- Old links still work, but their results are calculated again. Scores can differ slightly: the
  grid has moved, rays are 2° apart, and positions with much unknown data are rated differently.

### Added
- An area search stores the full 360° skyline of every position. A search that overlaps an earlier
  one, or has another direction, width, target altitude or grid step, only calculates new positions.
  The progress text says how many are already known.
- Stored skylines take up to 5 GB in `data/processed/skylines/` (`SKYLINE_CACHE_GB`).
- API: `GET /viewshed/result/{id}/layers/{layer}`, the properties `cell`, `score_min`, `score_max`
  and `visible_km2`, and `meta.grid`, `meta.layers` and `meta.known_positions`.

### Changed
- The grid of an area search is fixed to multiples of the distance between positions, instead of
  starting at the corner of the drawn area.
- Area searches use one ray every 2°; the listed best spots are still calculated every 0.5°. A
  narrow view takes about twice as long as before the first time.
- Best spots are ranked by the score with all unknown directions counted as blocked.

### Fixed
- Scores near the edge of the elevation data were too low. A position is now grey when the unknown
  directions could change its colour.

## [0.6.1] - Unreleased
Obstacle heights and certainty (audit 2 plan 05).

**Upgrading:**
- Rebuild and start the containers:
  `docker compose --env-file .env -f docker/docker-compose.yml up --build -d`. The database is
  migrated automatically, and the imported data is prepared again in the background.
- The default tree height changed, so new calculations can rate positions better than before. Old
  links keep the value they were made with.
- Optional: import a surface model of your area to replace the guessed heights (see the
  [data guide](README.md#surface-model-for-measured-heights)).

### Added
- Import of a surface model (DOM). Where it has data, the heights of trees and buildings are
  measured instead of guessed. It has the role `surface` and is recognised by `dom` or `dsm` in the
  file name. The data manager warns when it lies far above or below the ground, and shows where it
  has data.
- A height of a forest or building can be entered by hand, by clicking it in the obstacle layer. It
  stays when the `.pbf` file is imported again.
- The best spots of an area search show “depends on tree height” when trees 5 m lower or higher
  would change their colour.
- “Copy for the field check” in “One place” gives one table row for `docs/field-check.md`.
- API: `PUT` and `DELETE /ingest/heights/{osm_type}/{osm_id}`, `score_range` for listed spots, and
  `osm_type`, `osm_id` and `by_hand` in the obstacle tiles.

### Changed
- The default tree height is 25 m instead of 30 m.

## [0.6.0] - Unreleased
Prepared terrain and data management (audit 2 plan 04).

**Upgrading:**
- Rebuild and start the containers:
  `docker compose --env-file .env -f docker/docker-compose.yml up --build -d`. The database is
  migrated automatically, and already imported data is prepared in the background.
- Import your `.pbf` files again. Only then can you search for places, and only then is their
  coverage worked out from their content.
- A `.vrt` file is now stored as `<name>_vrt_cog.tif`. Importing one again therefore adds a second
  dataset; delete the old one.

### Added
- The slow preparation of the data happens once after an import. A point view took 1–2 s instead of
  about 10 s on a district, with identical results.
- A repeated calculation returns its earlier result at once, until data is imported or deleted.
- Imported data can be deleted.
- The search box finds places and peaks by name.
- The data manager warns when forest and building data covers less than 90% of the elevation data,
  and when elevation data does not reach the check distance.
- A `<name>.poly` file next to a `.pbf` file sets what it covers.
- A worked example for Upper Bavaria in the data guide.
- API: `DELETE /ingest/datasets/{filename}`, `GET /viewshed/places`, `warnings` in
  `GET /ingest/datasets` and `preparing` in `GET /ingest/scan`.

### Changed
- What an OpenStreetMap file covers is no longer the rectangle in its header, but the cells that hold
  objects. Areas without data are now reported.
- Known obstacle heights are used in steps of 0.1 m.
- The coarse far terrain is aligned to multiples of 50 m, so distant angles can differ very slightly
  from before.

### Fixed
- `area.tif` and `area.vrt` overwrote each other.
- At the edge of an elevation file, the far terrain could hold heights where the file has no data.

## [0.5.0] - Unreleased
Layout, map basics and messages (audit 2 plan 03).

**Upgrading:**
- Rebuild the images:
  `docker compose --env-file .env -f docker/docker-compose.yml up --build -d`. No data or settings
  change. Old links and favourites keep working.

### Added
- Town, road and peak names on the map, hill shading (can be switched off), a scale bar and zoom
  buttons.
- A search box for coordinates: decimal degrees, degrees with minutes and seconds, and `geo:` or
  `#map=` links.
- A panel at the bottom on phones, with three heights. A long press sets a new position.
- A dot shows that an advanced value differs from the default, with “Reset to default”.
- “Undo” for 10 seconds after “Reset”.
- The part of a search area without forest and building data is hatched.

### Changed
- The Calculate button is always visible, and less used settings are under “Advanced”.
- Renamed: Point / Area are now One place / Find places, Azimuth is Direction, Field of View is Width
  of view, Target altitude is Free above, Grid Step is Distance between positions, Landscape radius is
  How far to show the ground, and Check distance is How far to look for mountains. The API is
  unchanged.
- 360° is a button next to the compass directions, “Filter results” is with the results, and
  “Reset” is at the top.
- Warnings are behind a “Data notes” button and say what they mean, for example how far and in which
  direction the check ended. The API adds `params` to `HORIZON_DATA_LIMITED`.
- “Complete” disappears after 3 seconds.
- Without touch, “Open in maps” is now “Open in OpenStreetMap”, which opens openstreetmap.org.
- The handle that turns the view is an arrow at the end of a line.

### Fixed
- The lowest label of the horizon chart overlapped the 0° label.
- The whole sidebar was drawn again on every mouse move.

## [0.4.3] - Unreleased
Job limits and reliability (audit 2 plan 02).

**Upgrading:**
- Let running imports finish first, and start an import that was interrupted by the upgrade again.
- Rebuild and start the containers. There is a new one, `importer`:
  `docker compose --env-file .env -f docker/docker-compose.yml up --build -d`. No data changes.
- A worker that you start yourself now needs `-Q celery` (calculations) or `-Q imports`.

### Added
- Imports run in their own worker and no longer block calculations. `IMPORTER_MEMORY_LIMIT` sets its
  memory limit in production.
- The interface says when the calculation or import service is not running, instead of waiting for a
  free worker.
- `GET /status` reports the database, Redis and both workers. `/health` still covers the API only.
- Area searches show the expected time before the start (from the second search on) and the
  remaining time while running.

### Changed
- Area searches with a wide view use one ray every 1° (above 90°) or 2° (above 180°). The listed best
  spots are calculated again every 0.5°; other positions can differ slightly from before.
- A point view draws at most 50,000 dots and widens their spacing with a warning.
- An area search may run for 30 minutes instead of 10.
- The benchmark also measures a 360° search.

### Fixed
- The largest accepted 360° searches were stopped before they finished.
- Small 360° searches used only one thread.
- A small dot spacing created results of hundreds of MB.
- The terrain tile cache was only cleaned when the API started, the migration path only worked in
  Docker, and the import list failed without a `data/import` folder.

## [0.4.2] - Unreleased
Map stability and safe results (audit 2 plan 01).

**Upgrading:**
- Rebuild the images:
  `docker compose --env-file .env -f docker/docker-compose.yml up --build -d`. No data or settings
  change.
- With the development setup, the frontend container has to be rebuilt to get the new MapLibre.

### Added
- Browser tests of the real map against a mocked server (`npm run test:e2e`), run by CI.
- A progress ring on the Point or Area tab while its calculation runs in the background.
- CI fails on a known security issue of high severity in the frontend's packages (`npm audit`).

### Changed
- MapLibre GL 4.7 is replaced by 5.24.
- Point and area mode each have their own calculation. Switching the tab no longer cancels it, and
  both can run at the same time. Starting again cancels only the job of the same mode; "Reset"
  cancels both.
- The old result stays on the map, faded, until the new one arrives. It is also still there after a
  failed or cancelled calculation.

### Fixed
- Opening a shared point link left the map blank after the next calculation.

### Security
- The MapLibre upgrade fixes a cross-site scripting issue
  ([GHSA-jrc7-96c5-q579](https://github.com/advisories/GHSA-jrc7-96c5-q579)).

## [0.4.1] - Unreleased
Cleanup, documentation and deployment (audit plan 07).

**Upgrading:**
- Rebuild the images:
  `docker compose --env-file .env -f docker/docker-compose.yml up --build -d`. Pass `--env-file .env`
  from now on; a fresh clone does not start without it.
- `data/processed/horizon_cache/` is no longer used and can be deleted by hand.
- Before using the new production setup, change the database password and the owner of the data
  folders (README, "Switching from the development setup").

### Added
- Production setup `docker/docker-compose.prod.yml`: the built frontend behind nginx, only port 3002
  published, no root, health checks, a memory limit for the worker, and no start with the example
  database password.
- A benchmark of the current engine (`python -m app.benchmark`): positions per second and peak
  memory on a synthetic landscape. CI fails if it gets more than 3× slower.
- `backend/requirements-dev.txt` with the test and lint tools, and `ruff` checks.
- `docs/field-check.md` to compare the app with real places.

### Changed
- All Python packages are pinned to exact versions, including the dependencies of dependencies. A
  fresh build had started to fail: the new `kombu` 5.7 does not work with `redis` 5.
- CI runs backend, database, frontend (including the build) and benchmark as separate jobs.
- The frontend image uses `npm ci`; npm is the only package manager.
- The README is rewritten: how the score works, limits, data guide, troubleshooting and the
  production setup. It no longer lists `.xyz` as an import format or `/api` paths on port 8000.

### Fixed
- `MAX_AREA_POINTS` and `RESULT_MAX_AGE_DAYS` set in `.env` now reach the containers.

### Removed
- The old engine (NumPy sweep, WhiteboxTools, cone filter, horizon profiler, pipeline, overlay) and
  its tests, the `whitebox` and `aiofiles` packages, and the pnpm files.
- The environment variables `VIEWSHED_ENGINE`, `VIEWSHED_KERNEL`, `HORIZON_SCORING` and
  `HORIZON_PASS_THRESHOLD`.

## [0.4.0] - Unreleased
Viewpoint features (audit plan 06): from an area search to "where should I go, and what will I see
there?".

**Upgrading:**
- Rebuild the images (`docker compose -f docker/docker-compose.yml up --build`). A database
  migration adds the `ways` and `water` tables when the API starts.
- **Import your `.pbf` files again** (sidebar → Data). Without this there are no paths and no water,
  and area searches warn about it.

### Added
- **Best spots:** up to 10 ranked positions below the map, numbered on the map, with "Check this
  spot", "Back to results" and "Open in maps". The area result has `best` and `best_view`.
- **Horizon chart** in point mode, with a text summary for screen readers. Hovering it draws that
  direction on the map.
- **Goal** "Sky / horizon" or "Far landscape", switched without a new calculation.
- **Target and direction input:** number fields for all sliders, compass buttons, a handle on the map
  to turn the view, and presets (sunset, low planet, stargazing, far view).
- **Filters:** minimum open share, and no blocked section wider than a chosen angle. Results have
  `largest_blocked_deg`.
- **Reachable places** for area searches: `skip_buildings_water`, `skip_dense_forest` and
  `max_path_distance_m`; results have `path_distance_m` and `meta.skipped`.
- **Data manager:** import files and follow the progress, see the imported datasets, and show
  elevation coverage, obstacle coverage and the forests and buildings used in the calculation
  (`GET /viewshed/obstacles/{z}/{x}/{y}.pbf`). A guide appears while there is no elevation data.
- **Save and share:** GPX and GeoJSON export, "Copy link" and favourites stored in the browser.
- Frontend dev dependency `xmllint-wasm`, to test the GPX export against its schema.

### Changed
- Area searches skip positions on buildings and water by default, so they return fewer positions
  than before.
- Switching between point and area mode keeps both results and the search area.
- **API (breaking):** imports are jobs. `GET /ingest/status/{id}` returns `state` (`QUEUED`,
  `RUNNING`, `SUCCESS`, `FAILURE`), `progress`, `step`, `result` and `error`, and 404 for unknown
  ids. `GET /ingest/scan` lists each file's latest job. `POST /ingest/start` answers 409 while the
  same file is being imported.
- `GET /ingest/datasets` includes `size_bytes`.

## [0.3.2] - Unreleased
Frontend correctness (audit plan 05). The frontend now works with the API of 0.3.1, so plans 03–05
are complete and can be released together. This replaces the "Do not release yet" notes below.

**Upgrading:** rebuild the images (`docker compose -f docker/docker-compose.yml up --build`); the
map style and the frontend packages changed.

### Fixed
- Dot colours use fixed score thresholds instead of ranking the results against each other. Positions
  without enough data are grey.
- Horizon arcs are drawn per direction and no longer go the wrong way round across north.
- The app works from other devices in the network: WebSocket and base map use the address of the page.
- Cancel stays visible while a job runs, errors of failed jobs are shown, a lost connection is
  retried, and a result that could not be loaded can be requested again.
- Hover information keeps its details when the elevation arrives, disappears outside the map and
  stays inside the window. Elevation is shown to the metre, from the selected dataset.
- The compass follows the map.
- Roads are drawn above their casing.

### Added
- Settings for the target altitude (default 2°) and the check distance (5–200 km).
- Hover details for area dots, point dots and horizon arcs.
- Result warnings, and a "Settings changed" notice with faded dots for outdated results.
- Observer marker, dataset coverage outline and a message for clicks outside it.
- Slider for the 3D terrain exaggeration (default 1.0, was 1.5).
- Sidebar as a panel that opens and closes on narrow screens. On touch screens, tapping a result
  shows its details.
- The search button is disabled, with the reason, for areas above the server limits.
  `GET /viewshed/datasets` returns these `limits`.
- Frontend unit tests (Vitest), run in CI together with the type check.

### Changed
- Dot colours also differ in size and outline, and shrink when zoomed out.
- The legend filters the map layers, also for point results. Forest has its own colour.
- "Point Spacing" is now "Dot spacing (display only)", "Preview Radius" is "Landscape radius", and
  the tree and building offsets are default heights. The horizon check is always on.
- The map starts at the coverage of the selected dataset.
- `MapView` is split into hooks and a layer module.

## [0.3.1] - Unreleased
API and background jobs (audit plan 04). **Do not release yet:** the frontend still uses the old API
and does not work with this version until audit plan 05 is done.

### Changed
- Both modes now calculate with the new horizon engine, each as one task. The Celery chord, the
  shared `.npy` files and the horizon data in Redis are gone.
- **API (breaking):**
  - Requests take `dataset` (the file name of an imported raster) instead of `cog_path`, and reject
    unknown fields.
  - `POST /viewshed/point` and `/area-search` return 202 with `task_id` and `warnings`.
  - `GET /viewshed/status/{id}` returns the job record (`state`, `progress`, `step`, `error`). The
    WebSocket sends the same record.
  - `GET /viewshed/result/{id}` returns 409 while unfinished and 410 after failure or cancellation.
  - `GET /viewshed/datasets` replaces `/bounds`.
  - Terrain tiles moved to `/viewshed/terrain/{dataset}/{z}/{x}/{y}.png`.
  - `/viewshed/start`, `/area-result` and `/overlay` are removed.
- Results are stored in `data/results/` and deleted after 7 days (`RESULT_MAX_AGE_DAYS`). They no
  longer go to Redis.
- Docker: database and API listen on localhost only, Redis publishes no port, and the worker runs 2
  processes with `VIEWSHED_THREADS` threads each (default 4). `WORKER_CONCURRENCY` and
  `VIEWSHED_ENGINE` are no longer used by the services.

The files `area_*.json`, `point_*.json` and `viewshed_*.tif` in `data/processed` are no longer used
and can be deleted by hand.

### Fixed
- Every calculation ends as success, failure or cancelled. A job whose worker was killed is reported
  as failed after 60 seconds instead of loading forever.
- Cancel stops the calculation without `SIGKILL`.
- Invalid or oversized requests are rejected with a 422 message before anything is queued.
- The WebSocket sends the current state on connect, so no update can be missed, and ends when the
  browser disconnects.
- Terrain tiles fill missing cells from far datasets or the nearest height instead of leaving cliffs.

### Added
- Warnings for missing obstacle data and short horizon data in the results.
- `dataset` option for `GET /viewshed/elevation`.
- Test dependencies `fakeredis[lua]` and `httpx` (rebuild the backend image).

## [0.3.0] - Unreleased
New horizon engine (audit plan 03). **Do not release yet:** 0.3.0 also needs plans 04 (API and
jobs) and 05 (frontend). Until then the app still calculates with the old engine.

### Added
- One ray-based engine for both modes: observer on bare terrain, obstacles from the surface model,
  true north, Earth curvature and refraction, up to the full horizon distance.
- Near (full resolution) and far (50 m) elevation grids. Datasets with the role `far` extend the
  horizon.
- Score as the share of directions open below the target altitude, with `unknown` where the
  elevation data ends too early, and a `HORIZON_DATA_LIMITED` warning.
- Threaded area scoring with progress and cancellation.
- Point result with the horizon per azimuth and map dots thinned to the chosen spacing.
- The Celery worker compiles the Numba kernels at start (`NUMBA_CACHE_DIR` in the backend image;
  rebuild it).

### Changed
- Elevation import rejects rasters that are rotated, not north-up or without square cells.
- The old area search and sightlines moved to `legacy_area_search.py` and `legacy_sightlines.py`
  until the worker switches over.

## [0.2.0] - 2026-12-27
Correct data import and coverage (audit plan 02).

**After updating, import your data again** (elevation `.tif`/`.vrt` and `.pbf`):
- The old COG still contains unmarked zeros and `-9999` cells.
- Old obstacle rows have no source file. They are **deleted** by the next `.pbf` import.
- All previously stored obstacle heights are reset to unknown, because they were import defaults.
- The database now lives in `data/postgres_data/data`. To keep an existing database, export it
  with `pg_dump` before updating.

### Fixed
- A terrain window reaching past the edge of the raster no longer shifts the terrain.
- Missing elevation is no longer read as ground at 0 m or -9999 m.
- The database survives `docker compose down`.
- Importing the same `.pbf` twice no longer duplicates rows, and multi-part buildings no longer
  make the import fail. A failed import changes nothing, and errors are no longer hidden.
- Buildings inside forests no longer add both heights, and areas no longer grow by up to one cell.
- Cell lookup uses the containing cell instead of rounding to the next one.
- Cached horizon profiles are no longer reused after a raster is imported again.
- `POST /ingest/start` only accepts names returned by `/ingest/scan`.

### Added
- Elevation import: CRS, `nodata` and `role` options, reprojection of rasters in degrees, block-wise
  processing, and replacement of the old file only after success.
- Import of scrub, tree rows, hedges and single trees.
- Heights from OSM `height` and `building:levels`. The tree and building sliders now apply only to
  objects without a known height.
- `datasets` table with coverage outlines, `GET /ingest/datasets`, and obstacle coverage warnings
  (returned by the viewshed API in a later release).
- Database tests against a temporary PostGIS in CI (marker `db`).

## [0.1.12] - 2026-08-09
Unified point & area viewshed scoring, a 360° panoramic toggle, and bug fixes for the
overlay rendering and the Celery area-search task. Both analysis modes now produce the
same scored GeoJSON result (green/yellow/red quality bands) instead of a separate PNG
overlay, so the legend and the map rendering are shared.

- **Unified result format (point = circle area).** Point mode no longer renders a single
  green PNG overlay. The clicked observer position is wrapped in a circular search area
  (frontend `buildCirclePolygon`; backend `run_viewshed_task` also auto-builds the same
  circle) and scored by the same multi-point engine as area mode, returning a scored
  GeoJSON FeatureCollection. Frontend result fetching (`fetchTaskResult` /
  `GET /api/viewshed/result/{task_id}`) is now identical for both modes.
- **360° / Directional toggle.** New "View Direction" switch in the sidebar
  (`panoramicMode`). 360° scores every candidate by average visibility across discrete
  directions (`score_viewshed_panoramic` — a cheap per-direction cone average over one
  computed viewshed, default 12 directions / every 30°); Directional keeps the
  azimuth/FOV cone. Azimuth + FOV sliders are hidden in 360° mode.
- **Removed Deck.gl green mask.** The single-point viewshed `BitmapLayer` /
  `MapboxOverlay` is gone — it caused z-fighting with the 3D terrain and drifted with the
  camera when panning/rotating. All results now render as native MapLibre layers that stay
  glued to the terrain. This also removes the interleaved Deck.gl render pass.
- **Celery chord fix.** Area-search orchestration no longer calls `result.get()` inside a
  task (which raised `Never call result.get() within a task!`). The grid batches now run as
  a Celery chord whose `merge_area_search_results` callback merges, persists, cleans up the
  shared DSM (fixing the `FileNotFoundError` that occurred when the orchestrator deleted the
  DSM before the async batches loaded it) and publishes the final progress.
- **Renamed result endpoint.** `GET /api/viewshed/area-result/{task_id}` is now
  `GET /api/viewshed/result/{task_id}` (old path kept as a backward-compatible alias).

## [0.1.11] - 2026-08-09
Area-search performance overhaul (the "viewshed performance optimization" plan, steps 1-7).

The biggest win: area search no longer spawns an external WhiteboxTools process and rewrites the
same DSM to disk for **every** sampled grid point. A new in-memory NumPy viewshed engine computes
visibility entirely in RAM, and the DSM render + horizon profiles are now built once and shared across
all points. For a 1 km² area at a 50 m grid step (10 000+ points with no disk I/O) this is an order of
magnitude faster. WhiteboxTools remains available behind `VIEWSHED_ENGINE=whitebox` as a fallback.

- **In-memory NumPy viewshed (`engine/numpy_viewshed.py`).** A vectorized reference-line-of-sight
  viewshed that evaluates every cell exactly once (no external process, no disk). `numpy_viewshed`
  computes a single observer; `numpy_viewshed_multi` computes many observers against one DSM. A
  `reference_viewshed` reference implementation validates it on random terrain (>=95% agreement).
  The `VIEWSHED_ENGINE=auto|numpy|whitebox` env var routes between in-memory and WhiteboxTools.
- **DSM write-once & station batch (`engine/viewshed.py`, `engine/area_search.py`).** Extracted a
  standalone `write_dsm`/`write_stations`; `calculate_viewshed` gained an optional `dsm_path` so the
  shared DSM GeoTIFF is written exactly once per area search and reused by every point instead of N
  times. Verified by a mocked-filesystem test asserting a single write.
- **Celery-parallel area search (`worker/viewshed_tasks.py`).** `run_area_search_task` builds the DSM
  once, writes it to a shared `.npy`, splits the grid round-robin across workers
  (`run_area_search_batch_task`), merges the batches in order and persists the GeoJSON. Worker count
  comes from `WORKER_CONCURRENCY` or a Celery control ping. Falls back to the serial path on a single
  slot or when the whitebox engine is forced.
- **Pre-computed cone filter (`engine/cone_filter.py`).** New `precompute_cone_geometry` builds the
  `(col, row)` meshgrid once per DSM; `create_directional_mask` accepts an optional `geometry` tuple
  (backward-compatible signature), removing the per-point `np.arange`/`np.meshgrid` allocation —
  a large cost when scoring 10k+ points. Unit tests verify identical masks with/without geometry.
- **Frontend density control (`Sidebar.tsx`, `useMapStore.ts`, `services/geometry.ts`).** The Grid Step
  slider now shows a live readout of the estimated sampled points and density (`≈ N points`,
  `Density: X pts/km²`), recomputed client-side from the polygon area and grid step with no API call.
  New `estimateGridPointCount`/`polygonAreaKm2` helpers and a `computeEstimatedCount` store action.
- **Horizon profile pre-computation (`area_search.py`, `worker/viewshed_tasks.py`).** Profiles are
  already computed once at the search-area centroid; they are now stored in Redis keyed by task ID so
  every Celery batch references one shared copy instead of duplicating the distance/elevation arrays
  into each message (with an embedded-dict fallback if Redis is unavailable).
- **Validation, benchmark & CI.** Added/cross-checked the validation tests
  (`test_numpy_viewshed_matches_wbt`, `test_area_search_parallel_matches_serial`,
  `test_cone_filter_precomputed_identical`). New `python -m app.benchmark` times a 1 km² area search
  through the NumPy vs WhiteboxTools engines and reports the speedup, with an optional
  `--assert-threshold` guard. A new GitHub Actions workflow builds the backend image, runs the unit
  tests, and asserts >=4x area-search speedup in Docker.

## [0.1.10] - 2026-08-08
Bug fixes for the 3D terrain layer & hover tooltip introduced in 0.1.9:
- **Fixed terrain-RGB encoding:** `engine/terrain_tiles.py` now stores the Mapbox-standard
  24-bit value `round((elevation_m + 10000) * 10)` instead of the raw `elevation + 10000`.
  MapLibre decodes this with `value * 0.1 - 10000`, so the old encoder made the terrain mesh
  decode every elevation ~10x too small and shifted. Verified round-trip against the real DEM
  within 0.03 m.
- **Fixed hover elevation (absolute height):** `map.queryTerrainElevation()` returns the
  elevation *relative to the map-center reference* (it subtracts MapLibre's `transform.elevation`),
  so it showed only local relief instead of true sea level. MapLibre's terrain read also returns
  `0` once a point's DEM tile falls out of its cache after panning/zooming. The hover tooltip now
  samples the DEM **directly from the COG** via a new throttled endpoint `GET /api/viewshed/elevation?lng=&lat=`
  (backend `api/viewshed.py`), which is always correct regardless of client tile cache.
- **Area "Clear" button fixed:** it previously only cleared the in-progress draft vertices,
  leaving a finalized search polygon on the map (so it appeared to do nothing). It now clears
  both the finalized search polygon and the draft.
- **3D camera navigation:** raised the map's `maxPitch` from MapLibre's default 60° to the safe
  maximum 85° (with `maxZoom` 22), so the mouse/touch can tilt down to a near-ground, ground-level
  view to get very close to the terrain without pitching past the horizon (which would clip
  through the ground).
- **Performance (lag fix):** two major sources of map/hover lag removed.
  - The Deck.gl `MapboxOverlay` is now created **lazily** — it is only added to the map when a
    viewshed PNG result is present, and removed otherwise. Previously it rendered into
    MapLibre's GL loop on every frame even with zero layers, a significant per-frame cost that
    made camera movement janky.
  - The hover handler now **skips** the expensive `queryRenderedFeatures()` + elevation fetch
    entirely while the camera is panning/zooming/rotating (so it can never block movement), and
    throttles them to ~150 ms when hovering still. Position updates stay instant so the tooltip
    still tracks the cursor smoothly.
- **Overlay placement fixed (no parallax / no vanishing):** the interactive geometry
  overlays — the directional cone, finalized search polygon, live drawing draft, and the
  scored area-search result points — are now rendered as **native MapLibre vector layers**
  (`fill`/`line`/`circle` GeoJSON sources) instead of Deck.gl `GeoJsonLayer`/`ScatterplotLayer`.
  MapLibre drapes native vector layers directly onto the 3D terrain surface, so they stay glued
  to the ground when panning, pitching and rotating (no parallax/floating) and are never
  depth-occluded at certain zoom levels (no intermittent disappearing). Only the single-point
  viewshed PNG image remains a Deck.gl `BitmapLayer`.
- **Stale tile cache busted:** old buggy-encoded terrain tiles were cached both on disk and in
  the browser (`Cache-Control: max-age=86400`), so viewers kept seeing outdated heights (e.g.
  `-8945`). The disk cache was purged and the `raster-dem` tile URL now carries a `?v=2` cache
  busting query param. Stale tiles were also a contributor to the `Invalid LngLat (NaN, NaN)`
  transform errors during interaction; correct tiles stabilize the mesh.
- **Restored Deck.gl interleaved rendering:** `MapboxOverlay` renders with `interleaved: true`
  (shared depth buffer with terrain), keeping the cone/search-area/result overlays glued to the
  terrain when panning and rotating. A brief `interleaved: false` experiment fixed the map
  blanking but broke overlay 3D placement (parallax / floating polygons), so interleaved
  rendering is used again now that the terrain mesh is correct.

## [0.1.9] - 2026-08-08
Added 3D terrain, z-fighting fixes, a compass and a hover tooltip:
- **3D terrain:** New `engine/terrain_tiles.py` renders Mapbox terrain-RGB PNG tiles from the DEM COG on demand (Web-Mercator warp + RGB elevation encoding), served at `GET /api/viewshed/terrain/{z}/{x}/{y}.png` and cached to `/data/processed/terrain_cache/`. `MapView` adds a `raster-dem` source and `map.setTerrain(...)` (exaggeration 1.5) so hills and valleys render in 3D.
- **Z-fighting fix:** The Deck.gl `MapboxOverlay` now shares the depth buffer with MapLibre terrain (`parameters: { depthTest: true, blend: true }`), preventing the overlay surfaces from fighting with the 3D relief, especially when rotating.
- **Compass:** New `Compass.tsx` control in the top-right corner showing N/S/E/W that rotates with the map; clicking it eases the view back to north (bearing 0).
- **Hover tooltip:** New `HoverTooltip.tsx` shows live coordinates, terrain elevation, and OSM feature labels (water, road, building, forest, etc.) as you move the mouse, using `queryTerrainElevation` / `queryRenderedFeatures`.

## [0.1.8] - 2026-08-08
Added long-range horizon ray casting with caching (the "mountain 50 km away blocks the view" case):
- **Backend:** New `engine/horizon_profiler.py` module. `compute_horizon_profiles` samples DEM elevation along rays in the requested directions (one every ~5° within the FOV, 72 even rays for 360°) out to 100 km and caches each profile as `.npz` in `/data/processed/horizon_cache/` keyed by COG + azimuth + params.
- **Backend:** Earth-curvature-corrected horizon test. `horizon_fraction` checks whether any terrain beyond the observer, corrected for curvature, rises above eye level (DEM elevation at the observer + observer height); a ray scores 1.0 if clear, 0.0 if blocked.
- **Backend:** Horizon per-direction profiles are computed once relative to the search-area centroid and reused for every sampled point in an area search. When enabled, a position's final score = `local sky-visibility × horizon clear fraction`.
- **Backend:** Single-point pipeline gains optional `horizon_enabled` / `horizon_max_km`; it returns `horizon_pass` / `horizon_score` in the task result.
- **Backend:** New `HorizonProfile` dataclass, `ray_azimuths`, `observer_distance_along_ray`; both `ViewshedRequest` and `AreaSearchRequest` accept `horizon_enabled` / `horizon_max_km`.
- **Tests:** New `tests/test_horizon_profiler.py` covering ray-azimuth generation, flat-vs-mountain horizon blocking, observer projection, and profile caching.
- **Frontend:** "Horizon check (100 km)" checkbox in the sidebar, wired into both the area-search and single-point request payloads.

## [0.1.7] - 2026-08-08
Added color-coded results and a toggleable legend for area-search positions:
- **Frontend:** Area-search scatter results are now colored by sky-visibility score instead of a flat green — green (≥0.70), yellow (0.30–0.70), red (<0.30).
- **Frontend:** New `Legend` component shown in the sidebar whenever a scored area result is present. Each quality band (Excellent/Moderate/Poor) has a checkbox that toggles whether that color is drawn on the map, isolating just the best spots.
- **Frontend:** Store gains a `legendVisibility` state + `toggleLegendColor` action; `MapView` filters the rendered scatter features accordingly and colors them per-threshold.

## [0.1.6] - 2026-08-08
Added the multi-point area search engine for finding the best viewing positions inside a user-drawn area:
- **Backend:** New `engine/area_search.py` module. It transforms the WGS84 search polygon into the DEM CRS, crops the DEM window and builds the DSM **once** for the whole area, samples a regular grid of points at a configurable step, runs a WhiteboxTools viewshed from every point, and scores each by sky-visibility ratio (visible cells / cells in the viewing cone).
- **Backend:** New Celery task `viewshed.run_area_search` persisting the scored result as GeoJSON (`/data/processed/area_{task_id}.json`) and streaming stage-by-stage progress (`PREPARING_AREA`, `BUILDING_DSM`, `SAMPLING`, `CALCULATING`).
- **Backend:** New endpoints `POST /api/viewshed/area-search` and `GET /api/viewshed/area-result/{task_id}`.
- **Backend:** New `AreaSearchRequest` model (`cog_path`, `search_area` GeoJSON, `radius_km`, `azimuth`, `fov`, `grid_step_m`, heights).
- **Tests:** New `tests/test_area_search.py` covering grid sampling, sky-ratio scoring, and the scored FeatureCollection output.
- **Frontend:** "Analysis Mode" toggle in the sidebar (Point / Area). In Area mode the user draws a polygon on the map (click to add vertices, "Finish area" to close) with a live draft preview, sets a grid-step slider, and runs a Search Area task.
- **Frontend:** Result rendered as a scored green scatter overlay via Deck.gl `ScatterplotLayer`; the single-point flow is unchanged.

## [0.1.5] - 2026-08-08
Added 360° panoramic viewshed support on top of the existing directional cone mode:
- **Backend:** The viewshed pipeline now treats `fov >= 360` as a full panoramic sweep. It skips the directional wedge and applies a simple circular radius mask instead, producing a symmetric 360° line-of-sight result. Directional cone behaviour is unchanged for `fov < 360`.
- **Tests:** Added `test_pipeline_panoramic_mask_is_circular` verifying the 360° output is a full circle with no directional bias.
- **Frontend:** FOV slider now spans up to 360°. At 360° the label switches to "Field of View (Panoramic)" and the live map preview renders a full circle polygon instead of a wedge (`buildConePolygon` handles the panoramic sweep).

## [0.1.4] - 2026-08-08
Implemented the interactive frontend UI for viewshed visualization (Part 5):
- MapLibre GL JS base map with local PMTiles support for DSGVO-compliant offline rendering.
- Deck.gl hardware-accelerated overlay layers for the directional cone preview and the viewshed result visualization.
- Interactive control sidebar with parameter sliders (radius, azimuth, FOV, tree/building offsets).
- Live geometric cone preview on the map that updates in real-time as parameters change.
- Zustand state management for observer position, parameters, task progress, and result data.
- Real-time progress bar driven by a WebSocket connection to `/ws/progress/{task_id}`.
- Kill Switch cancel button with hard task termination via `/api/viewshed/cancel/{task_id}`.
- PNG viewshed result endpoint (`GET /api/viewshed/result/{task_id}/image`) converting GeoTIFF output to Deck.gl BitmapLayer-compatible images.
- Fixed Vite proxy configuration to properly route API requests through the development proxy.
- Local font bundling via @fontsource/inter — zero external requests.
- Tailwind CSS for styling with Lucide React icons.

## [0.1.3] - 2026-08-08
Implemented real-time task progress and a hard Kill Switch (Part 4):
- WebSocket endpoint `/ws/progress/{task_id}` streaming Redis Pub/Sub progress frames to the frontend in real time.
- Hard "Kill Switch" endpoint `POST /api/viewshed/cancel/{task_id}` revoking the Celery process with `SIGKILL` to instantly stop runaway CPU calculations.
- COG bounds endpoint `GET /api/viewshed/bounds` exposing spatial extent, CRS, and resolution of processed COGs for frontend map configuration.
- Celery configuration tuned for reliability: `task_track_started`, `result_expires=3600`, and `worker_prefetch_multiplier=1`.
- Viewshed pipeline now publishes stage-by-stage progress (FETCHING_DEM → BUILDING_DSM → COMPUTING_VIEWSHED → APPLYING_CONE → SUCCESS) via Redis.
- Added optional `point_density` field to the viewshed request model for future use.

## [0.1.2] - 2026-08-08
Implemented the core geospatial viewshed engine (Part 3):
- COG windowed read extraction via bounding box (never loads full DEMs into RAM).
- Digital Surface Model (DSM) builder: PostGIS obstacles (buildings + forests) rasterized and added to terrain.
- Directional cone filter (azimuth + FOV) for selective viewing angle calculation.
- WhiteboxTools viewshed execution for multi-core line-of-sight maps.
- Pipeline orchestrator connecting BBOX → DSM → viewshed → cone filter, exposed as a Celery task with `/api/viewshed` endpoints.

## [0.1.1] - 2026-08-08
Standardized project version to 0.1.1 across README, CHANGELOG, FastAPI, and frontend. Prepared ground-work for the data ingestion pipeline (environment, dependencies, models, worker tasks, and API endpoints are built out in subsequent phases).

## [0.0.1] - 2026-08-07
Init Project, with Dockerized FastAPI backend, Celery worker, PostgreSQL/PostGIS database, and React frontend with MapLibre GL JS and Deck.gl for hardware-accelerated rendering. Added support for processing elevation (.vrt/.tif) and vector (.pbf) data to generate viewsheds and line-of-sight analyses.