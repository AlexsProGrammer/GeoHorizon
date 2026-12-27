# GeoHorizon audit

Date: 2026-12-27, at commit `bc90f6c`. No code was changed.

**Goal the app was audited against:** given a direction and field of view (or 360°), find the places in a region with an open view of the horizon or sky, taking terrain, forests and buildings into account.

## Summary

The app does not reliably answer that question yet. Area mode marks excellent viewpoints as bad, and point mode marks blocked views as clear. The green dots in area mode are also assigned by ranking, so they appear even when every spot is poor.

The clearest example is one of your own saved observer positions, 47.84367, 12.65061, looking west (270°, 40° field of view), on your real elevation data:

| Measure | Result |
|---|---|
| Real terrain horizon, azimuths 250–290° | 0.67° to 0.77° **below** eye level: a completely open view |
| App's horizon score | 1.0 (fully open) |
| App's visibility score | 0.06 |
| App's final area score (2 km radius) | **0.29, "Poor"** |

This matches the "always red" problem in `update_file.md`. The 17 non-empty area results saved in `data/processed` are 86–100% below the 0.3 "red" limit.

Two separate errors cause it: the line-of-sight algorithm blocks far too much (C1), and the score measures the wrong thing (C2). Fixing only one will not be enough.

### How to read this

- **Critical**: gives wrong results in normal use.
- **High**: wrong results in common situations, lost data, or a feature that does not work.
- **Medium**: worth fixing, but does not decide whether the results can be trusted.
- **[Tested]**: reproduced by running the project's code, on synthetic terrain or your real data. **[Code]**: found by reading the code, not reproduced. The app was not run in a browser, so UI behaviour is [Code] unless marked otherwise.

### Index

| ID | Issue | Area |
|---|---|---|
| C1 | One tree blocks almost a whole quadrant | Calculation |
| C2 | Area score measures visible ground, not open view | Calculation |
| C3 | Ground hidden behind an obstacle is shown as clear | Calculation |
| C4 | In point mode the observer stands on top of trees and roofs | Calculation |
| C5 | "Point Spacing" changes the result and skips nearby obstacles | Calculation / settings |
| C6 | Near the DEM's west and north edges, the wrong terrain is used | Calculation |
| C7 | Missing elevation and forest data counts as open view | Data |
| C8 | "Horizon check (100 km)" does nothing in point mode | Calculation / settings |
| C9 | Horizon cache returns another location's horizon | Calculation |
| C10 | Area colours are relative, so bad spots turn green | Frontend |
| H1–H5 | Horizon angle, Earth curvature, true north, shared rays, geographic DEMs | Calculation |
| H6–H8 | Database persistence, OSM import, heights and vegetation | Data |
| H9–H12 | Cancel, endless loading, memory, speed | Backend |
| H13–H16 | Horizon arcs, browser freeze, localhost only, no explanation of results | Frontend |
| H17 | Tests pass while the results are wrong | Tests |

---

## Critical

### C1. One tree blocks almost a whole quadrant [Tested]

**Where:** [numpy_viewshed.py:210-247](backend/app/engine/numpy_viewshed.py#L210-L247), and the same logic in [numpy_viewshed.py:320-335](backend/app/engine/numpy_viewshed.py#L320-L335)

Each cell inherits the *maximum* horizon of both its row neighbour and its column neighbour. A high cell therefore blocks every cell further out in that quadrant, in all directions, instead of only the narrow strip behind it.

| Test on flat ground | App | Correct |
|---|---|---|
| One 5 m wide, 30 m tall tree: share of its quadrant blocked | 86% | 16% |
| 20 scattered single trees: ground visible | 47% | 94% |
| 40 scattered single trees: ground visible | 36% | 87% |

On synthetic hills, hilltops showed 7–17% visible ground where the correct value was 26–35%.

**Fix:** replace the sweep with one that follows real sight lines: either one ray per azimuth, or a sweep that interpolates between the two neighbours the ray actually passes. Rays are the better choice because C2 needs them too.

### C2. The area score measures visible ground, not open view [Tested]

**Where:** [area_search.py:374-390](backend/app/engine/area_search.py#L374-L390), [area_search.py:479](backend/app/engine/area_search.py#L479), [area_search.py:618-624](backend/app/engine/area_search.py#L618-L624)

The score is the share of *ground cells* the observer can see. That is a different question from "can I see the sky and horizon in the west?" From a hill you look over valleys and slopes whose ground is hidden, which lowers the score even though nothing blocks the sky.

At the position in the summary, a *correct* ground-visibility calculation still gives only 0.31 to the west. So this remains wrong after C1 is fixed.

The horizon check does measure roughly the right thing, but it is optional and counts for only 25%.

**Fix:** score by horizon angle.

1. For each azimuth in the field of view (for example every 1°), find the highest angle at which terrain, trees or buildings block the view. Include Earth curvature and the full distance.
2. The score is the share of azimuths where that angle is at or below the altitude the user needs (see H1).
3. Also report the average and worst horizon angle.

"How far can I see the landscape?" is a valid second question, but it should be its own score.

### C3. Ground hidden behind an obstacle is shown as clear [Tested]

**Where:** [sightlines.py:332-334](backend/app/engine/sightlines.py#L332-L334)

Any sample lower than the observer's eye is marked `clear` before the check for something in front of it. In a test with a 20 m wall 200 m away on flat ground, **100% of the ground behind the wall was reported clear**.

This contradicts your specification that everything behind a tree should be red. On a hill, nearly everything is below eye level, so point mode turns almost entirely green: four of your seven saved point results are 100% clear.

Related: visible terrain *above* eye level is always "grazing" (yellow), because `clearance` can never exceed 0 there. A fully visible uphill slope came out 98% yellow.

**Fix:** compare each sample's slope with the highest slope *before* it. Lower means blocked, slightly higher means grazing, otherwise clear. Do not treat samples below eye level as a special case.

### C4. In point mode the observer stands on top of trees and roofs [Tested]

**Where:** [sightlines.py:254-255](backend/app/engine/sightlines.py#L254-L255), called from [viewshed_tasks.py:484-496](backend/app/worker/viewshed_tasks.py#L484-L496)

The module description says eye height uses bare terrain, but the function only receives the surface model that already includes trees and buildings.

Tested 540 m inside your largest real forest: eye height was 630 m where the ground is 598 m, and the view was **84% clear**. Area mode scores the same spot 0.002. The API also reports an eye altitude based on the ground, which hides the error.

**Fix:** pass both the terrain and the surface model, and take the observer's ground height from the terrain.

### C5. "Point Spacing" changes the result and skips nearby obstacles [Tested]

**Where:** [Sidebar.tsx:106-107](frontend/src/components/Sidebar.tsx#L106-L107), [viewshed_tasks.py:482](backend/app/worker/viewshed_tasks.py#L482), [sightlines.py:297](backend/app/engine/sightlines.py#L297)

The slider looks like a display option, but it also sets how often the terrain is checked. The first two samples of each ray are always skipped.

| Point Spacing | First distance checked |
|---|---|
| 10 m | 20 m |
| 50 m (default) | 100 m |
| 200 m | 400 m |
| 500 m | 1,000 m |

At the default, a forest edge 60 m away is ignored, and houses or tree rows further out can fall between samples. A 20 m wall at 60 m was found by the horizon arcs at 5 m and 10 m spacing, but missed at 50 m and above.

**Fix:** always calculate at DEM resolution (5 m for your data), at least for the first few kilometres. Use the slider only to choose which dots are drawn. Skip only the observer's own cell.

### C6. Near the DEM's west and north edges, the wrong terrain is used [Tested]

**Where:** [dsm_builder.py:54-58](backend/app/engine/dsm_builder.py#L54-L58)

When the requested window extends past the raster, the data is cut to the raster but the coordinates still describe the uncut window. All terrain is then shifted, by up to the full search radius.

An observer 1.5 km from the west edge got a ground height of 518.0 m where the DEM says 538.95 m. With the default 10 km radius, this affects every position within 10 km of the west or north edge, about 40% of your DEM's area. Nothing warns the user.

**Fix:** clip the window to the raster *before* computing its transform, or read with `boundless=True` and NaN as fill. Round the window to whole pixels, and return a clear error if the observer is outside the DEM.

### C7. Missing elevation and forest data counts as open view [Tested]

**Where:** [horizon_profiler.py:109-115](backend/app/engine/horizon_profiler.py#L109-L115), [horizon_profiler.py:274-278](backend/app/engine/horizon_profiler.py#L274-L278), [dsm_builder.py:48-58](backend/app/engine/dsm_builder.py#L48-L58), [ingestion_tasks.py:52-61](backend/app/worker/ingestion_tasks.py#L52-L61)

The state of your current data:

- **23.5% of the DEM is filler with height 0**, and the file does not mark it as missing. The app treats it as real ground at sea level.
- **The DEM is 44 × 43 km**, but the check claims 100 km. From the position in the summary, on average only 21% of each 100 km ray has real elevation data. To the west the data ends after 19 km, and the rest counts as clear. Mountains outside the DEM can never block the view.
- **The OSM extract covers about 10% of the DEM.** Everywhere else has no forests or buildings. Your saved positions around 47.843, 12.65 are outside it, so trees there are ignored completely.

**Fix:**

- Set nodata during import, detect large zero areas, and turn missing cells into NaN.
- Return "unknown" for directions without data, and show it in grey with the distance actually checked.
- Store the coverage of each OSM import, and warn when a search leaves it.
- Use a coarse DEM (for example Copernicus 30 m or 90 m) for long distances and your 5 m DEM nearby.
- Import an OSM extract that covers the whole DEM. Fix H7 first.

### C8. "Horizon check (100 km)" does nothing in point mode [Code]

**Where:** [viewshed_tasks.py:438-496](backend/app/worker/viewshed_tasks.py#L438-L496)

`horizon_enabled` and `horizon_max_km` are sent to the task but never read. The coloured arcs are always drawn, and they only cover the selected radius. A user who ticks the box and sees green arcs believes 100 km was checked.

**Fix:** run the long-range calculation when the box is ticked. Show the distance checked in the result.

### C9. The horizon cache returns another location's horizon [Tested]

**Where:** [horizon_profiler.py:96-98](backend/app/engine/horizon_profiler.py#L96-L98)

The cache key contains the file, azimuth, distance and spacing, but **not the location**. After the first search in a direction, every later search in that direction reuses the first location's horizon, wherever it is.

Tested with two places 25 km apart: the second received the first one's profile (100 m elevation instead of 900 m). Replacing a DEM under the same file name also keeps the old profiles.

**Fix:** add the rounded origin and the DEM's modification time to the key. Delete `data/processed/horizon_cache` once after the fix.

### C10. Area colours are relative, so bad spots turn green [Tested]

**Where:** [MapView.tsx:24-41](frontend/src/components/MapView.tsx#L24-L41), [MapView.tsx:260](frontend/src/components/MapView.tsx#L260), [Legend.tsx:9-13](frontend/src/components/Legend.tsx#L9-L13)

The legend says green means 70–100%, but colours are assigned by rank within the current result.

- Ten spots scoring 1–10%: four green, four yellow, two red.
- Ten spots scoring 90–99%: also four green, four yellow, two red.
- Every spot scoring 0: all green.

The legend checkboxes use the real thresholds, so hiding "Poor" can remove green dots.

**Fix:** use the fixed thresholds for both colour and filter. Show the best spots separately, for example as a numbered top 10. Do this together with C1 and C2; otherwise the map just turns red again.

---

## High: calculation

### H1. Any terrain above eye level counts as blocked, and there is no target altitude [Tested]

**Where:** [horizon_profiler.py:273-285](backend/app/engine/horizon_profiler.py#L273-L285), [sightlines.py:202-213](backend/app/engine/sightlines.py#L202-L213)

The check compares heights, not angles. A bump that rises 0.03° above the horizontal at 2 km scores 0.02, almost the worst possible. A mountain at 80 km that covers 0.57° scores 0.8. For sky viewing the angle matters, not the distance.

Users also cannot say how high their target is. A planet at 15° is visible over a ridge that hides a sunset at 1°.

**Fix:** add a "Target altitude above horizon" setting (0–90°), and compare each azimuth's horizon angle with it.

### H2. Area mode ignores Earth curvature, and the app uses three different models [Code]

**Where:** [numpy_viewshed.py:137-143](backend/app/engine/numpy_viewshed.py#L137-L143) (none), [horizon_profiler.py:274](backend/app/engine/horizon_profiler.py#L274) (no refraction), [sightlines.py:109-110](backend/app/engine/sightlines.py#L109-L110) (with refraction)

Curvature lowers distant terrain by about 7 m at 10 km and 174 m at 50 km, with refraction included. The radius slider goes to 50 km.

**Fix:** use one shared function everywhere.

### H3. Directions are up to 2.7° off from true north [Tested]

**Where:** [sightlines.py:267-275](backend/app/engine/sightlines.py#L267-L275), [horizon_profiler.py:101-106](backend/app/engine/horizon_profiler.py#L101-L106), [cone_filter.py:19-28](backend/app/engine/cone_filter.py#L19-L28)

The backend measures azimuth from the map grid's north (UTM zone 32), while astronomy apps, corrected compasses and the blue preview cone use true north. In your region the difference is **2.71°**, more than five times the width of the sun, or about 2.4 km sideways at 50 km.

**Fix:** calculate the grid convergence at the observer and add it to every azimuth.

### H4. All area points share horizon rays from the polygon's centre, without trees [Code]

**Where:** [area_search.py:284-304](backend/app/engine/area_search.py#L284-L304), [area_search.py:340-355](backend/app/engine/area_search.py#L340-L355)

Horizon rays are cast once from the centre, and each point is moved onto that line. A point 2 km to the side is judged by terrain 2 km away from its real line of sight. The rays also use bare terrain, so forests never affect the horizon score.

**Fix:** calculate rays per point. Sharing is only reasonable for terrain far beyond the size of the polygon.

### H5. DEMs in degrees are accepted but give nonsense [Tested]

**Where:** [dsm_builder.py:33-45](backend/app/engine/dsm_builder.py#L33-L45), [README.md:109](README.md#L109)

The README recommends OpenTopography and Viewfinder Panoramas, whose files usually use latitude and longitude. The code adds metres to degrees: a 10 km radius became a box from -9987° to 10012°.

**Fix:** reproject to a metric CRS during import, or reject such files with a clear message.

---

## High: data

### H6. The database is not stored where the README says [Tested]

**Where:** [docker-compose.yml:12](docker/docker-compose.yml#L12)

The volume is mounted at `/var/lib/postgresql`, but this image stores its data in its own anonymous volume at `/var/lib/postgresql/data`. Your `data/postgres_data/data` folder is empty.

After `docker compose down` and `up`, the database starts empty. Calculations still run, but **without any forests or buildings, and without a warning**.

**Fix:** mount to `/var/lib/postgresql/data`. Export the current data first if you want to keep it. Warn in the UI when no obstacle data exists.

### H7. OSM import creates duplicates and can fail completely [Tested]

**Where:** [ingestion_tasks.py:75-105](backend/app/worker/ingestion_tasks.py#L75-L105), [gis.py:14](backend/app/models/gis.py#L14)

- Importing `traunreut.pbf` twice doubled every row (8,441 to 16,882 buildings, 201 to 402 forests).
- The buildings table only accepts simple polygons. One multi-part building makes the whole insert fail, and since forests are inserted afterwards, they are lost too. Your current extract has no such building, but a larger one may.
- If reading forests fails, the error is hidden and the import reports success with 0 forests ([ingestion_tasks.py:79-80](backend/app/worker/ingestion_tasks.py#L79-L80)).

**Fix:** use `MULTIPOLYGON` for buildings, replace existing rows by source file or OSM ID, use one transaction, and report errors.

### H8. Real heights are ignored and much vegetation is missing [Tested]

**Where:** [ingestion_tasks.py:31-38](backend/app/worker/ingestion_tasks.py#L31-L38), [ingestion_tasks.py:76-78](backend/app/worker/ingestion_tasks.py#L76-L78), [dsm_builder.py:109-114](backend/app/engine/dsm_builder.py#L109-L114)

- Every building is imported as 10 m. In your extract, 473 buildings have a floor count and 3 have a height, and all are ignored.
- Heights in the database are never used anyway, because the two sliders always override them. The README's "dynamic heights for buildings" does not exist.
- Only forest areas are requested. Your extract also has 794 single trees, 77 tree rows, 94 scrub areas and 9 hedges.
- Where a forest and a building overlap, both heights are added (45 m).

**Fix:** use `height`, then `building:levels × 3 m`, then the slider as the default. Add tree rows, trees, hedges and scrub with their own heights. Use the larger height where obstacles overlap. A measured surface model (DOM), if available for your region, would be better than any estimate.

---

## High: backend

### H9. Cancel does not stop an area search [Code]

**Where:** [viewshed.py:175-213](backend/app/api/viewshed.py#L175-L213), [viewshed_tasks.py:348-367](backend/app/worker/viewshed_tasks.py#L348-L367)

Cancel stops only the main task, which has already finished once it has handed the work to the batches. The batches keep using the CPU. Cancel also deletes their shared terrain files, so batches that have not started yet fail.

**Fix:** save the batch and merge task IDs and revoke all of them. Also check a "cancelled" flag between points.

### H10. If a batch fails, the app loads forever [Code]

**Where:** [viewshed_tasks.py:348-356](backend/app/worker/viewshed_tasks.py#L348-L356), [viewshed.py:160-166](backend/app/api/viewshed.py#L160-L166)

If a batch crashes or runs out of memory, the merge step never runs, so no failure is reported. The status endpoint sees a finished main task without a result file and answers `STARTED` indefinitely. The temporary terrain files also stay on disk.

**Fix:** add an error callback that reports the failure and cleans up, plus a time limit.

### H11. No input limits, so large settings can exhaust memory [Partly tested]

**Where:** [viewshed.py:27-74](backend/app/api/viewshed.py#L27-L74), [cone_filter.py:19-28](backend/app/engine/cone_filter.py#L19-L28), [docker-compose.yml:26-27](docker/docker-compose.yml#L26-L27)

- At 10 km radius, scoring one point peaked at 1.3 GB in one process. At 50 km (allowed by the slider), the helper grids alone need roughly 16 GB **per process** by calculation, with up to three batches running.
- The number of area points is unlimited. At 10 km radius each point takes about 0.65 s, so 10,000 points need about 1.8 CPU hours.
- Each point result is stored in Redis for an hour as well as on disk. Your largest is 7.3 MB and Redis is limited to 256 MB without eviction, so about 35 such results within an hour can fill it and stop all tasks.
- Negative radii, a zero field of view and similar values are accepted.

**Fix:** validate all inputs, limit the point count, show an estimate before starting, and return only a file reference from tasks. Calculating rays instead of full grids removes most of the memory use.

### H12. Point mode is slow because dots are converted one at a time [Tested]

**Where:** [viewshed_tasks.py:432-434](backend/app/worker/viewshed_tasks.py#L432-L434), [viewshed_tasks.py:501-522](backend/app/worker/viewshed_tasks.py#L501-L522)

A new coordinate converter is created for every dot, at 1.66 ms each. That is about 26 s for a default directional search (15,920 dots) and 59 s for your largest saved result. Casting 35,820 samples took only 0.6 s.

**Fix:** create the converter once and transform all points in one call.

---

## High: frontend

### H13. Horizon arcs draw full circles when they cross north [Tested]

**Where:** [sightlines.py:220](backend/app/engine/sightlines.py#L220), [geometry.ts:87-112](frontend/src/services/geometry.ts#L87-L112)

The end angle wraps at 360° but the start angle does not. The last arc of every 360° result runs from 359.5° *back* to 0°, drawing a full ring in one colour over all other arcs. A view facing north draws many such rings.

**Fix:** do not wrap the end angle, or add 360° in the frontend when the end is smaller than the start.

### H14. The browser freezes with many area results [Tested]

**Where:** [MapView.tsx:31-32](frontend/src/components/MapView.tsx#L31-L32)

Every dot sorts the complete score list again. Measured: 3.3 s for 4,000 points and 15 s for 8,000. This repeats on every legend click.

**Fix:** disappears with the fixed thresholds from C10. Let MapLibre handle colours and filters.

### H15. The app only works on the computer that runs it [Code]

**Where:** [useTaskWebSocket.ts:7](frontend/src/hooks/useTaskWebSocket.ts#L7), [style.json:7](frontend/public/style.json#L7)

The progress connection and the base map use fixed `localhost` addresses. On a phone in the same network, the map stays empty and progress does not update. This matters for an app you want to use outdoors.

**Fix:** use addresses relative to the current page, and send the WebSocket through the existing proxy.

### H16. Results cannot be understood or compared, and Cancel disappears [Code]

- Area dots show no score on hover, although the backend sends the score, horizon score and sector values ([HoverTooltip.tsx:26-40](frontend/src/components/HoverTooltip.tsx#L26-L40)).
- In point mode, state, distance and clearance disappear as soon as the elevation loads, because that update leaves them out ([MapView.tsx:443-465](frontend/src/components/MapView.tsx#L443-L465)).
- There is no list of best spots and no way to open an area dot in point mode, which is the workflow described in `update_file.md`.
- The status list lacks `CASTING_RAYS` and `HORIZON` ([Sidebar.tsx:7-17](frontend/src/components/Sidebar.tsx#L7-L17)). During the longest step of point mode, Cancel is replaced by Calculate, so a second task can be started.

**Fix:** show the score and its reason on hover, add a top 10 list with a "Check this spot" button, and treat every status except idle, success, failure and cancelled as running.

---

## High: tests

### H17. All tests pass although the results are wrong [Tested]

41 of 41 selected tests pass, with one external test skipped. Reasons:

- The two viewshed kernels are compared with each other, and both contain the C1 error.
- The spike test only checks cells directly behind the spike and at 90° to it ([test_numpy_viewshed.py](backend/tests/test_numpy_viewshed.py)).
- The "samples behind wall are blocked" test only checks that *some* sample is blocked, which the wall itself satisfies ([test_sightlines.py:81-88](backend/tests/test_sightlines.py#L81-L88)).
- The cache test uses one location only.
- The "97% agreement" claim in [numpy_viewshed.py:20](backend/app/engine/numpy_viewshed.py#L20) does not hold in the tests under C1.

**Fix:** add tests with known answers before changing the engine:

| Scenario | Expected result |
|---|---|
| Flat plain | Score 1.0, horizon about 0° |
| Hilltop above its surroundings | Score 1.0 |
| Middle of a forest | Near 0, in both modes |
| West edge of a forest, looking west / east | Open / blocked |
| One tree | Blocks only its own angular width |
| Wall | Everything hidden behind it is blocked |
| Ridge at 5°, target at 3° / 10° | Blocked / visible |
| Observer near the DEM edge | Correct ground height |
| No elevation data | "Unknown", not "clear" |
| 47.84367, 12.65061, looking west (real data) | Open |

---

## Medium

**Calculation**
- Positions are rounded to the wrong cell about half the time per axis; use `floor` instead of `round` ([area_search.py:446](backend/app/engine/area_search.py#L446), [sightlines.py:81-82](backend/app/engine/sightlines.py#L81-L82)). Interpolation is also shifted by half a pixel (2.5 m).
- `best_azimuth` and `worst_azimuth` are 15° off: an open view due north is reported as 15°. In directional mode the "worst" direction is usually outside the field of view ([area_search.py:603-616](backend/app/engine/area_search.py#L603-L616)). [Tested]
- Dots are only thinned above 50,000 samples, so the crowding near the observer from `update_file.md` remains in directional mode. Thinning also uses the position in the full list rather than each ray ([sightlines.py:139-159](backend/app/engine/sightlines.py#L139-L159)).

**Frontend**
- The compass probably never turns with the map, because it looks for the map before the map exists ([Compass.tsx:9-20](frontend/src/components/Compass.tsx#L9-L20)).
- The tooltip stays when the mouse leaves the map; MapLibre needs `mouseout` here instead of `mouseleave` ([MapView.tsx:475](frontend/src/components/MapView.tsx#L475)).
- Legend checkboxes have no effect in point mode ([MapView.tsx:269-281](frontend/src/components/MapView.tsx#L269-L281)).
- Error details are lost: the backend sends them as `step`, the frontend reads `message` ([useTaskWebSocket.ts:67-82](frontend/src/hooks/useTaskWebSocket.ts#L67-L82)). Errors while loading a result are ignored.
- Old results stay visible after changing the position or settings, without a hint that they are outdated.
- "Preview Radius" in area mode is the real calculation radius and should be named accordingly.
- There is no marker at the observer's position.
- 3D terrain is exaggerated 1.5× without saying so, which misleads when judging views. Missing data appears as a drop to -10,000 m ([terrain_tiles.py:73](backend/app/engine/terrain_tiles.py#L73)).
- Hover elevation and 3D terrain always use the first DEM, even if another is selected.

**Backend and security**
- `cog_path` accepts any path, and `/ingest/start` accepts `../` ([viewshed.py:28](backend/app/api/viewshed.py#L28), [ingest.py:50-51](backend/app/api/ingest.py#L50-L51)). The API, database and Redis ports are open to your network, and the API and Redis have no login. Bind them to `127.0.0.1` unless needed.
- Progress connections are not closed on the server when the browser disconnects ([ws.py:39-46](backend/app/api/ws.py#L39-L46)).
- Old results are never deleted from `data/processed`.
- Progress can jump backwards, because each batch reports from its own starting point.

**Documentation**
- The README lists `/api/...` under `http://localhost:8000`, but that prefix only works through the frontend on port 3002.
- The README mentions importing data in the UI, but there is no such screen.

---

## Missing settings and features

Ordered by value for the app's purpose:

1. **Target altitude (degrees above the horizon).** You already know the direction and height of what you want to see, but can only enter the direction.
2. **Horizon profile chart.** For a clicked point, show the skyline by direction with the target marked. This answers "will I see it?" directly, and is more useful than thousands of dots.
3. **Ranked best spots**, with score, elevation, open directions and a "Check this spot" button.
4. **Data coverage on the map.** Show where elevation and forest data exist, and draw the forests and buildings used in the calculation.
5. **Reachable places.** Option to exclude building interiors, water and dense forest, and to prefer spots near paths, roads or parking.
6. **Minimum open share**, such as "at least 90% of the view must be open", because an average can hide one large obstacle in the middle.
7. **Separate goals:** "Sky / horizon" and "Far landscape view" need different scores.
8. **Horizon distance setting.** The backend already supports it; the UI is fixed at 100 km.
9. **Number inputs** next to the azimuth, field of view and radius sliders, plus N/E/S/W buttons.
10. **Import screen** with progress and coverage warnings.
11. **Save and export** spots, for example as GPX or a map link.
12. **Light pollution layer** (optional), useful for stargazing.

---

## Recommended order

1. **Add the tests from H17.** They should fail at first.
2. **Build one shared horizon engine**: rays per observer, observer on bare terrain, obstacles from the surface model, full DEM resolution nearby, curvature, true north, and "unknown" for missing data. Use it in both modes. This resolves C1–C5, C8, C9 and H1–H4 together, and is safer than patching three separate engines.
3. **Fix the data path:** C6, C7 and H5–H8. Then import an OSM extract that covers the whole DEM.
4. **Fix the display:** C10, H13, H14 and H16, then add target altitude, the horizon chart and the ranked list.
5. **Make it robust:** H9–H12 and H15, then the medium issues.

Until steps 2 and 3 are done, do not rely on the app's colours to choose a spot.

---

## What was checked

- Read the calculation engine, API, worker and frontend code, the Docker and CI setup, and the README. The benchmark script and some tests were only partly read.
- Ran the backend tests and the frontend type check; both pass.
- Compared the engine with an independent line-of-sight calculation, on synthetic terrain and on your DEM.
- Tested the OSM import in a temporary database container, which has been removed. Your own database was not touched.

**Not checked:** the full app in a browser, a real area search across several workers (H9 and H10 come from the code), and results against real photos or on-site observations. The horizon in the summary comes from the terrain only, within the DEM (about 19 km to the west), and trees there are unknown because the OSM extract does not cover that spot.
