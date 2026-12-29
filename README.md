# GeoHorizon

Version 0.11.0 · [Changelog](./CHANGELOG.md)

GeoHorizon answers one question: **from which places near me is the view towards a direction (or all
around), above a given altitude, open?** It was made to find spots for sunsets and the night sky.

It runs on your own computer with your own elevation and OpenStreetMap data. It calls no external
services and has no telemetry.

> **There is no login.** Run it only on a computer or home network you trust. Never open it to the
> internet.

## What you can do

- **One place:** stand on one position and get an answer in words: which directions are free, what is
  the highest obstacle and how far away it is. The map shades the ground you can see, and a 360°
  skyline chart shows what blocks; drag in it to turn the view, widen it or change the free height.
- **Find places:** draw a polygon and get a heatmap of the positions in it, with up to 10 best spots.
  Then turn the view, change its width or the free height, and the map and the list follow at once,
  without calculating. Click any position to see why it is good or bad, find its widest open
  direction and check it. Drag the corners to change the area.
- Set direction, width of view (up to 360°) and the height that must be free above the horizon.
  Check distance, tree heights and more are under “Advanced”.
- **Sun, moon and planets:** pick sunset, sunrise, moonrise, moonset or a planet and a date, and the
  view turns there. For one place the chart shows the path and the minute it disappears behind your
  real skyline, and for the sun in which months that skyline leaves it free. “Stars” rates the whole
  sky above 10°.
- Dark mode, and a red mode that keeps your eyes adapted to the dark.
- Find your way with town, road and peak names, hill shading and a scale bar. Search for a place or
  peak by name, or enter coordinates or a map link.
- Delete imported data again, and see where forest data or far terrain is missing.
- Use measured tree and building heights from a surface model, or enter single heights by hand.
  Best spots say when their rating depends on an assumed tree height.
- Rate positions by open sky or by how far you can see the landscape.
- Skip buildings, water and dense forest, and limit the distance to a path.
- Export spots as GPX or GeoJSON, or copy a link.
- **See a target:** pick a peak or a point and an area, and see from where there is a free line to it.
- Named peaks you can see from a place, where a `.pbf` file is imported.
- Compare 2 or 3 spots, with their skylines in one chart.
- Keep favourites with notes, and record what you really saw there. They are stored on the server, so
  your phone and computer share them. **There is no login: everyone in your network sees and can
  change them.**
- Outdoors, over [HTTPS](#https-for-phones-outdoors): see where you are, check that spot, and point
  the phone to set the direction.
- On a phone the settings and results are in a panel at the bottom; a long press sets the position.

Everything stays on your computer, with one exception: on a computer without touch, “Open in
OpenStreetMap” sends that position to openstreetmap.org when you click it. On touch devices “Open in
maps” passes it to a map app on the device.

## How it works

For each direction the app follows a ray over the terrain, including forests, hedges, trees and
buildings from OpenStreetMap, and keeps the highest angle it meets.

| Term | Meaning |
|---|---|
| Azimuth | Degrees clockwise from true north |
| Horizon angle | Highest angle, seen from your eye, at which something blocks a direction |
| Target altitude (“Free above”) | The angle above the horizontal you want to see (default 2°) |
| Checked distance | How far elevation data was available in that direction |
| Eye height | Bare ground at your position plus your height, never on top of a tree or roof |

Each direction gets one status. The first rule that applies wins:

1. **Blocked:** the horizon angle is above the target altitude.
2. **Unknown:** the data ends before 10 km (or before the check distance, if that is shorter).
3. **Tight:** open by less than 0.5°.
4. **Open:** everything else.

**Score** = (open + tight) / (open + tight + blocked). Unknown directions could be either, so the
app also works out the lowest and highest possible share (all unknown ones blocked, or all open).
If these two have different colours, there is no score.

| Colour | Score |
|---|---|
| Green | 0.7 or more |
| Yellow | 0.3 to 0.7 |
| Red | below 0.3 |
| Grey | not enough data |

## Limits

- Tree and building heights are estimates unless a surface model, you or OpenStreetMap give them.
- A surface model shows the day of its flight. Power lines, cranes and bridges appear in it as solid
  walls, water can be noisy, and on steep slopes it can add a metre or two that is not there.
- No seasons: a bare winter forest blocks like a summer one.
- Rise and set times are calculated offline, in the time zone of your browser. The moment behind the
  skyline is only as good as the heights of that skyline.
- “Free above” goes up to 45°, so a planet higher than that is rated at 45°.
- In red mode, the date and list pop-ups of the browser itself are dark, but not red.
- Weather, haze and clouds are not considered.
- At most 30 peaks are listed for a place, only within the check distance and where a `.pbf` file is
  imported. “See a target” reaches at most 200 km.
- The phone compass is often a few degrees off, more near metal.
- Without a connection you can read the last results, not calculate new ones.
- Accuracy depends on the elevation data.
- Buildings and vegetation more than 15 km away are ignored; only the terrain counts there.
- Access rights are not checked: a good spot may be private land.
- An area search is limited to 40 × 40 km and 50,000 positions.
- The shaded ground of a point is an image of at most 1024 × 1024 pixels: about 100 m per pixel at a
  radius of 50 km.
- Area searches use one ray every 2°; only the listed best spots are calculated every 0.5°, for the
  view you searched with. Views narrower than 20° are therefore rough: check the spot.

[docs/field-check.md](./docs/field-check.md) records how the answers compare with real places.

## Getting started

You need Docker with Docker Compose. Run all commands from the repository root.

1. `cp .env.example .env` and set your own `POSTGRES_PASSWORD` (letters and digits).
2. Put a base map at `data/pmtiles/basemap.pmtiles` and your data into `data/import/`
   (see [Data guide](#data-guide)).
3. Start:
   ```bash
   docker compose --env-file .env -f docker/docker-compose.yml up --build -d
   ```
4. Open `http://localhost:3002`. A guide lets you import the files on first start; later use
   **Data** in the sidebar. Import the elevation file and the `.pbf` file. Afterwards the data is prepared once
   in the background (“Preparing obstacles”), which makes every later calculation faster.

This is the development setup: the code is reloaded when you change it. The API
(`http://localhost:8000`, documentation at `/docs`) and the database (`localhost:5436`) listen on
localhost only; the app on port 3002 is reachable from your network.

Stop it with `docker compose --env-file .env -f docker/docker-compose.yml down`. Your data stays in
`data/` (the database in `data/postgres_data/`).

## Production

The production setup serves the built app with nginx, publishes only port 3002, runs without root
and refuses to start with the example database password.

```bash
docker compose --env-file .env -f docker/docker-compose.prod.yml up --build -d
docker compose --env-file .env -f docker/docker-compose.prod.yml down
```

It uses the same `data/` folder as the development setup, so **stop one before starting the other**.

If `up` reports that `preflight` failed:
`docker compose --env-file .env -f docker/docker-compose.prod.yml logs preflight`.

### HTTPS, for phones outdoors

Browsers only give the location and the compass to pages loaded over HTTPS. An optional service of
the production setup adds it, with a certificate authority of its own.

> **For your home network or a VPN only.** The app has no login. Do not forward the port in your
> router or otherwise open it to the internet. To reach it on the way, use a VPN into your home
> network.

1. In `.env`, set `HTTPS_HOST` to the address or name your phone uses for the computer, for example
   `192.168.1.20` (give the computer a fixed address in your router).
2. Start with the profile:
   ```bash
   dc="docker compose --env-file .env -f docker/docker-compose.prod.yml --profile https"
   $dc up --build -d
   $dc cp https:/data/caddy/pki/authorities/local/root.crt geohorizon-root.crt
   ```
3. Send `geohorizon-root.crt` to the phone and install it:
   - **Android:** Settings → search for “CA certificate” (usually under Security → Encryption &
     credentials → Install a certificate) → pick the file. Chrome then trusts it.
   - **iPhone and iPad:** open the file (AirDrop or mail), then Settings → General → VPN & Device
     Management → install the profile. Then General → About → Certificate Trust Settings → switch it
     on. Without this second step Safari still refuses it.
4. Open `https://<HTTPS_HOST>:3443`.

The authority is kept in a Docker volume. If you delete it (`down -v`), install the new certificate
again. Use `--profile https` with `down` as well.

### Switching from the development setup

1. **Database password.** An existing database keeps the password it was created with; changing
   `.env` alone does not change it. With the development setup running, set the new one in the
   database, then put the same value into `.env`:
   ```bash
   docker compose --env-file .env -f docker/docker-compose.yml exec db \
     sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\password $POSTGRES_USER"'
   ```
2. Stop the development setup (`down`).
3. **File owner.** The development setup writes files as root; production runs as user 1000. Hand
   the folders over (not `postgres_data`):
   ```bash
   mkdir -p data/results
   sudo chown -R "$(id -u):$(id -g)" data/import data/pmtiles data/processed data/results
   ```
   If your user id is not 1000, set `APP_UID` and `APP_GID` in `.env`.

### Memory

The calculation worker is limited to 8 GB (`WORKER_MEMORY_LIMIT`) and runs up to two calculations at
once. Imports run one at a time in a second worker with its own limit (`IMPORTER_MEMORY_LIMIT`, 8 GB).
Measured:

| Job | Peak memory |
|---|---|
| Benchmark (20 × 20 km of terrain, 2,000 positions) | 0.6 GB |
| Largest search area on a 43 × 44 km file with 5 m cells | 1.9 GB |

A detailed file that extends 15 km beyond a 40 × 40 km search area needs about 5 GB at 5 m cells,
and a large `.pbf` import can need more.

Imports and preparation, measured for one district (the [example](#example-upper-bavaria)) on a
24-thread computer:

| Step | Time | Peak memory |
|---|---|---|
| Elevation, 44 × 43 km with 5 m cells | 10 s | 1.3 GB |
| OpenStreetMap, 22 MB, 147,000 buildings | 73 s | 1.4 GB |
| Far terrain, 16 Copernicus tiles (56 MB) | 3 s | – |
| Preparing all of it | 25 s | 1.2 GB |

The prepared files are in `data/processed/derived/`: about 3 MB of obstacles for this district, and
up to 4 bytes per 50 × 50 m of terrain (180 MB for the far terrain above). A point view then took
1–2 s instead of about 10 s, and a repeated one 0.1 s. If a worker is stopped for using too much, raise its
limit or search a smaller area.

## Data guide

### Elevation (`.tif` or `.vrt`)

This is the detailed terrain the positions are chosen on. For Bavaria the open DGM data of the
[Bavarian surveying office](https://geodaten.bayern.de/opengeodata/) fits; elsewhere look for your
national terrain model or [OpenTopography](https://opentopography.org/). The file needs a
coordinate system. Missing cells are detected on import.

Downloads often come as many tiles (or a `.meta4` list of them). Merge them first:

```bash
sudo apt install -y aria2 gdal-bin
aria2c --follow-metalink=mem your_file.meta4      # only for .meta4 lists
gdalbuildvrt -a_srs EPSG:25832 tiles.vrt *.tif    # or *.xyz / *.txt; use your data's CRS
gdal_translate -co COMPRESS=DEFLATE -co TILED=YES -co BIGTIFF=IF_SAFER tiles.vrt merged_dgm.tif
```

### Far terrain, for the distant horizon

The check distance is 100 km by default, usually much more than the detailed file covers. Where the
data ends, directions can become unknown and distant mountains are missed. Add a coarser model that
reaches at least the check distance around your area, for example the Copernicus DEM (30 m or 90 m)
or [Viewfinder Panoramas](https://viewfinderpanoramas.org/). Import it the same way: files with
cells of 20 m or more get the role `far` and are only used for the horizon. The data manager says
when the elevation data covers less than 90% of the check distance around your detailed file.

### Obstacles (`.pbf`)

Get an OpenStreetMap extract from [Geofabrik](https://download.geofabrik.de/) or
[BBBike](https://extract.bbbike.org/). **It must cover your whole elevation file.** Outside it the
app sees no forests or buildings and reports this, and the data manager warns when less than 90% of
the elevation data is covered. Import several files if needed; importing a file again replaces its
earlier content.

What an extract covers is worked out from its content: cells of about 2 × 1.5 km that hold any
object, with small gaps closed. If you have the boundary the extract was cut with, put it next to it
as `<name>.poly` (for `town.osm.pbf`: `town.poly`), and it is used instead.

Forests, scrub, tree rows, hedges, single trees and buildings are obstacles. Paths, roads and water
are used to find reachable positions, and names of places and peaks for the search.

### Surface model, for measured heights

A surface model (DOM or DSM) is the ground together with trees and buildings. Its height above your
elevation file is the height of the obstacle, which replaces the guess and also the OpenStreetMap
value there. A forest that has been cut down disappears. OpenStreetMap still decides which cells are
buildings and dense forest. Outside the model, and farther than 15 km away, nothing changes.

It needs cells of 5 m or finer, must overlap a detailed elevation file (import that first) and use
the same height system. Name the file with `dom` or `dsm` as a word of its own, for example
`district_dom.tif`, or choose the role “Surface (DOM)”. It is never offered to calculate on.

Bavaria publishes [DOM20](https://geodaten.bayern.de/opengeodata/) as tiles of 1 × 1 km with 20 cm
cells. That is 25 million cells per km², so download only the area you need and reduce it to 1 m
first, keeping the highest values:

```bash
gdalbuildvrt dom.vrt dom_tiles/*.tif
gdalwarp -tr 1 1 -r max -co COMPRESS=DEFLATE -co TILED=YES -co BIGTIFF=IF_SAFER \
  dom.vrt data/import/district_dom.tif
```

### Heights by hand

Without a surface model, switch on **Forests and buildings** under **Data**, zoom in, click a shape
and enter its height. It has priority over OpenStreetMap, but not over a surface model, and stays
when the `.pbf` file is imported again.

The order is: measured, entered by hand, OpenStreetMap, default.

### Example: Upper Bavaria

For an elevation file of about 44 × 43 km between Traunstein and Wasserburg. Change the numbers to
your own area; `gdalinfo your_file.tif` shows its corners.

**Forests and buildings.** Take the
[Upper Bavaria extract](https://download.geofabrik.de/europe/germany/bayern/oberbayern.html) (about
250 MB) and cut it to your elevation file, as west,south,east,north:

```bash
sudo apt install -y osmium-tool
osmium extract --bbox 12.38,47.68,13.01,48.10 --set-bounds \
  oberbayern-latest.osm.pbf -o data/import/district.osm.pbf     # about 22 MB
```

**Far terrain.** For 100 km around that area, the 90 m Copernicus DEM needs 16 tiles (80 MB). Put
them into the coordinate system of your detailed file:

```bash
mkdir copernicus && cd copernicus
for lat in 46 47 48 49; do for lon in 011 012 013 014; do
  n=Copernicus_DSM_COG_30_N${lat}_00_E${lon}_00_DEM
  curl -fO https://copernicus-dem-90m.s3.amazonaws.com/$n/$n.tif
done; done
gdalbuildvrt far.vrt *.tif
gdalwarp -t_srs EPSG:25832 -tr 90 90 -r bilinear -co COMPRESS=DEFLATE -co TILED=YES \
  far.vrt ../data/import/far_terrain.tif                          # about 56 MB
```

### Deleting data

The bin next to an imported file under **Data** removes it, with everything made from it. The file in
`data/import/` stays, so it can be imported again. `area.tif` and `area.vrt` are stored separately.

### Base map (`.pmtiles`)

Save it as `data/pmtiles/basemap.pmtiles`, in the OpenMapTiles schema. It is only the background;
calculations do not use it. You can generate one with
[planetiler](https://github.com/onthegomap/planetiler):

```bash
docker run --rm -v "$PWD/data/pmtiles:/data" ghcr.io/onthegomap/planetiler:latest \
  --download --area=bayern --output=/data/basemap.pmtiles
```

This download needs the internet. For another schema, adapt `frontend/public/style.json`.

## Troubleshooting

**Everything is red**
- Positions in forests and towns are red. That is correct.
- Check direction and “Free above”. At 0° almost nothing passes in hilly land.
- The default tree height (25 m) may be too high for your area. Import a surface model or enter
  heights by hand.
- Data imported before version 0.2.0 can contain zeros where cells are missing. Import it again.
- Open one red spot in “One place”: the chart shows what blocks, and at which distance. The data
  manager can show the forests and buildings on the map.

**Everything is grey**
- Grey means "not enough data": the elevation data ends within 10 km in most directions.
- Add [far terrain](#far-terrain-for-the-distant-horizon), or choose a position farther from the
  edge of your data.
- Check that the right dataset is selected.

**No trees are considered**
- The warning "No buildings or forests are imported" means the `.pbf` file is missing or does not
  cover the area.
- Import `.pbf` files again if they were imported before version 0.4.0.

**"The calculation service is not running" or "The import service is not running":** look at the
log of the `worker` or `importer` container (`... logs worker`). `GET /status` shows what is missing.

**The map is empty:** `data/pmtiles/basemap.pmtiles` is missing.

**`docker compose` says variables are not set:** add `--env-file .env`.

## API

The paths below are for direct calls to `http://localhost:8000` (development setup). Through the app
on port 3002 they start with `/api`, for example `http://localhost:3002/api/ingest/scan`. The
production setup publishes port 3002 only.

### Import

| Endpoint | Behaviour |
|---|---|
| `GET /ingest/scan` | `files` in `data/import/`, each with its latest job (kept 24 hours) or `null`; `preparing` is the latest preparation job or `null` |
| `POST /ingest/start` | Imports one file: `{ "filename": "town.pbf" }`. 409 while it is already being imported |
| `GET /ingest/status/{task_id}` | `state` (`QUEUED`, `RUNNING`, `SUCCESS`, `FAILURE`), `progress`, `step`, `result`, `error`; 404 if unknown |
| `PUT /ingest/heights/{osm_type}/{osm_id}` | Sets the height of one forest or building: `{ "height": 12 }` (1–400 m); 404 if unknown |
| `DELETE /ingest/heights/{osm_type}/{osm_id}` | Removes that height again |
| `GET /ingest/datasets?horizon_km=` | Imported datasets with kind, role, CRS, cell size, size, date and coverage, and `warnings` about missing data for that check distance (default 100) |
| `DELETE /ingest/datasets/{filename}` | Removes one dataset and what was made from it; 404 if unknown, 409 while an import runs |

For elevation files `POST /ingest/start` also accepts `crs` (e.g. `EPSG:25832`, required when the
file has none), `nodata` (an extra value for missing cells; giving it keeps zeros) and `role`
(`detail`, `far` or `surface`).

Elevation is stored as a Cloud Optimized GeoTIFF in a metric CRS; rasters in degrees are
reprojected to UTM. Missing are the declared nodata value, `-9999`, NaN and values below -500 m or
above 9000 m. Exact zeros also count as missing when the file declares no nodata, more than 1% of
its cells are 0 and the other ground starts above 10 m.

### Calculation

`POST /viewshed/point` and `POST /viewshed/area-search` share these fields; unknown fields are
rejected with 422:

```json
{
  "dataset": "merged_dgm_cog.tif",
  "azimuth": 270, "fov": 40,
  "target_altitude_deg": 2.0,
  "horizon_km": 100,
  "radius_km": 10,
  "observer_height": 1.8,
  "tree_height": 25, "building_height": 15
}
```

A point adds `lat` and `lng`, and optionally `include_dots` (default `false`) with
`display_spacing_m`. An area adds `search_area` (GeoJSON polygon,
WGS84) and `grid_step_m`, and optionally `skip_buildings_water` (default `true`),
`skip_dense_forest` (default `false`) and `max_path_distance_m` (default `null`, at most 1000).

The answer is 202 with `{ "task_id": "…", "warnings": [] }`. If the same request was answered before
and no data was imported or deleted since, the `task_id` of that finished job is returned (for up to
24 hours).

| Endpoint | Behaviour |
|---|---|
| `GET /viewshed/status/{task_id}` | `state` (`QUEUED`, `RUNNING`, `SUCCESS`, `FAILURE`, `CANCELLED`), `progress`, `step`, `error` |
| `GET /viewshed/result/{task_id}` | 200 result, 409 not finished, 410 failed or cancelled, 404 unknown |
| `POST /viewshed/cancel/{task_id}` | Stops the calculation |
| `WS /ws/progress/{task_id}` | The job record, then every change; closes with 1000 when final, 4404 if unknown |
| `GET /status` | `database`, `redis`, `calculations`, `imports`: each `true` or `false` |

A queued job also has `worker_available`; it is `false` when no worker is running to start it.

A point result has the type `PointView`. `horizon` has one entry every 0.5° around the full circle
(angle, blocker distance, checked distance, status, `kind` as in the table below, `farthest_km`,
`visible_km2`, and `assumed` when the obstacle has a default height). `summary` rates the requested
direction, `relief_m` is the ground above the average within 1 km, and `samples` holds map dots only
with `include_dots`. The visible ground is `GET /viewshed/result/{task_id}/layers/ground`, a palette
PNG placed by `meta.ground.corners`: transparent outside the radius, then visible, treetop or roof,
barely visible, hidden and no data. An area result is
a GeoJSON `FeatureCollection` of scored positions (with `score_min`, `score_max`, `visible_km2` and
their grid `cell`; `meta.grid` describes the grid, which is fixed to multiples of the grid step); `best` and `best_view` hold the indices of up to
10 positions with the most open sky and the farthest view, at least `max(3 × grid step, 200 m)`
apart, and `meta.skipped` counts the positions left out per reason. With `include_dots`, `meta.display_spacing_m`
is the dot spacing used. Listed spots of an area also have `score_range`, the
lowest and highest score with trees of unknown height 5 m lower and higher. Results are kept in
`data/results/` for 7 days.

A point result also lists `peaks` (`name`, `height_m`, `lng`, `lat`, `azimuth`, `distance_km`,
`angle_deg`, `visible`: `null` beyond the checked distance), `path_distance_m` and
`meta.peaks_limited` (the terrain reaches farther than the imported peaks).

`POST /viewshed/sight` answers “from where can this be seen”. It takes `dataset`, `search_area`,
`grid_step_m`, the skip options, the three heights, `target` (`{ "lat", "lng" }`), `target_height`
(above the ground, 0–500 m) and `summit` (use the highest ground within 100 m). The result has the
type `Sight`: per grid `cells` a `states` value (0 visible, 1 barely, 2 hidden, 3 unknown) and
`missed_m`. The target must be inside the elevation data and at most 200 km from the area.

An area search always stores the full 360° skyline of every position, one ray every 2°. Direction,
width and target altitude only decide how it is rated; the listed best spots are calculated again
every 0.5°. `GET /viewshed/result/{task_id}/layers/{layer}` returns one array of
positions × 180 little-endian values, in the order of `features`; ray `k` points to true azimuth
`2k`°. It answers 404 for unknown layers and otherwise like the result.

| Layer | Type | Meaning |
|---|---|---|
| `angle` | int16 | Horizon angle in 0.01°. Data ends too early: value + 20000. No data: −32768 |
| `blocker` | uint16 | Distance to the highest point, in 10 m |
| `kind` | uint8 | 0 nothing, 1 terrain, 2 vegetation, 3 building |
| `checked` | uint16 | Checked distance, in 10 m |
| `farthest` | uint16 | Farthest visible ground within the landscape radius, in 10 m |
| `visible` | uint16 | Visible ground in this 2° sector, in 0.001 km² |

Skylines are also kept in `data/processed/skylines/`, so a later search only calculates new
positions. A new import, another height, check distance or landscape radius starts afresh.

### Favourites

| Endpoint | Behaviour |
|---|---|
| `GET /favourites` | `favourites` (`id`, `name`, `view` (the text of a link), `lng`, `lat`, `note`, `visited_on`, `seen`, `created_at`) |
| `POST /favourites` | `{ "name", "view", "note" }`: 201, or 200 if the same name and view exist; 409 above 500 |
| `PATCH /favourites/{id}` | Changes `name`, `view`, `note`, `visited_on` or `seen` (`open`, `partly`, `blocked`) |
| `DELETE /favourites/{id}` | Removes it |

### Map data

| Endpoint | Behaviour |
|---|---|
| `GET /viewshed/datasets` | Elevation datasets with their coverage, the area limits and the measured speed (`limits.rays_per_s`) |
| `GET /viewshed/places?q=&limit=10` | `places` (`name`, `kind`, `ele`, `lng`, `lat`): names starting with `q` first, then those containing it |
| `GET /viewshed/elevation?lng=&lat=&dataset=` | `{ "elevation": 576.67 }`, or `null` without data |
| `GET /viewshed/terrain/{dataset}/{z}/{x}/{y}.png` | Terrain-RGB tile for the 3D terrain |
| `GET /viewshed/obstacles/{z}/{x}/{y}.pbf` | Vector tile (zoom ≥ 12) with the layers `vegetation` and `buildings`; each shape has `osm_type`, `osm_id`, `height` and `by_hand` |

## Configuration

Set in `.env` (see `.env.example`). Recreate the containers (`up -d`) after a change.

| Variable | Description |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Database credentials |
| `DATABASE_URL` | Connection string used by the API and the worker |
| `REDIS_URL`, `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND` | Redis |
| `VIEWSHED_THREADS` | Threads per calculation (default 4) |
| `MAX_AREA_POINTS` | Largest number of positions in an area search (default 50,000) |
| `RESULT_MAX_AGE_DAYS` | Age after which result files are deleted (default 7) |
| `SKYLINE_CACHE_GB` | Disk space for stored skylines; the longest unused are deleted first (default 5) |
| `FRONTEND_PORT` | Production: published port (default 3002) |
| `HTTPS_HOST` | Production with `--profile https`: address or name phones use (default `localhost`) |
| `HTTPS_PORT` | Production: published HTTPS port (default 3443) |
| `APP_UID`, `APP_GID` | Production: user that owns `data/` (default 1000) |
| `WORKER_MEMORY_LIMIT` | Production: memory limit of the calculation worker (default 8g) |
| `IMPORTER_MEMORY_LIMIT` | Production: memory limit of the import worker (default 8g) |

## Development

React, MapLibre GL and Vite; FastAPI, Celery, Redis and PostGIS; NumPy, Numba, Rasterio and Pyrosm.

```text
backend/app/
  api/       HTTP and WebSocket routes
  core/      settings, database, job records, result files
  engine/    terrain model, ray kernels, scoring, area search, terrain tiles
  worker/    Celery tasks and the elevation and OSM imports
  benchmark.py
backend/tests/
frontend/src/
  components/  store/  services/  hooks/
docker/      Dockerfiles, both compose files, nginx.conf, Caddyfile
data/        your files, results and database (not in git)
```

Tests and checks, with the development setup running:

```bash
dc="docker compose --env-file .env -f docker/docker-compose.yml"
$dc exec api pytest -m "not realdata and not db"
$dc exec api ruff check .
$dc exec api python -m app.benchmark
(cd frontend && npm ci && npm run typecheck && npm test)
# Browser tests with a mocked server; the second line is needed once.
(cd frontend && npx playwright install chromium)
(cd frontend && npm run test:e2e)
```

Tests marked `db` need an empty PostGIS database in `TEST_DATABASE_URL` (never the app's own one).
Tests marked `realdata` need a local elevation file.
