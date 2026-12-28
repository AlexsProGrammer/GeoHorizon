# GeoHorizon audit

Date: 2026-12-28, version 0.4.1, commit `4f1b50b`. No application code was changed.

This replaces the audit of 2026-12-27. Fixed issues were removed and the numbering starts again. Interface work is in [uiUX.md](uiUX.md).

## Summary

**The calculation is now correct, and no critical issue is open.** All critical and high code issues from the last audit are fixed. Both modes use the same engine and agree: a spot rated 91% open in an area search was also 91% open in point mode.

What still stands between you and useful answers:

1. **The input data.** Forest heights are a guess (30 m), and that guess decides most of the result (H1). Your OSM file covers only about 6% of your elevation data (H2).
2. **Two features break:** shared point links end in a blank map (H3), and large 360° searches are stopped before they finish (H4).
3. **Every change starts from zero.** Turning the cone or changing the target altitude recalculates everything, and nothing is cached (H6, M1).

### How to read this

- **High**: wrong or misleading results in common situations, or a feature that does not work.
- **Medium**: worth fixing, but the results can still be trusted.
- **[Tested]**: reproduced by running the app or its code. **[Code]**: found by reading the code.

### Index

| ID | Issue | Area |
|---|---|---|
| H1 | The assumed tree height decides most of the result | Data |
| H2 | Your data has to be imported again and covers too little | Data |
| H3 | Opening a shared point link leaves the map blank | Frontend |
| H4 | Large 360° searches are accepted, then stopped after 10 minutes | Backend |
| H5 | Small dot spacing creates results of hundreds of MB | Backend |
| H6 | Changing direction or target recalculates everything | Architecture |
| M1 | Nothing is cached | Speed |
| M2 | Small 360° searches use only one thread | Speed |
| M3 | Scores near the edge of the data are too low | Calculation |
| M4 | If the worker is down, a job waits forever | Backend |
| M5 | Imports can block all calculations | Backend |
| M6 | Changing the tab cancels a running search | Frontend |
| M7 | A new calculation deletes the old result first | Frontend |
| M8 | MapLibre has a known security issue | Security |
| M9 | OSM coverage can be reported too large | Data |
| M10 | Datasets cannot be deleted | Data |

---

## High

### H1. The assumed tree height decides most of the result [Tested]

**Where:** [osm_heights.py:11](backend/app/worker/osm_heights.py#L11), [schemas.py](backend/app/api/schemas.py)

None of the 201 forests in your OSM file has a height, so all get the default of 30 m. The same search in open countryside near Traunreut (looking west, 40° wide, target 2°, dense forest skipped) gives:

| Trees / buildings | Green | Yellow | Red | Not enough data |
|---|---|---|---|---|
| 0 m / 0 m | 42% | 9% | 29% | 21% |
| 15 m / 8 m | 14% | 9% | 67% | 11% |
| 20 m / 10 m | 8% | 8% | 75% | 8% |
| 25 m / 10 m | 5% | 8% | 81% | 6% |
| 30 m / 15 m (default) | 3% | 7% | 87% | 3% |

At a target of 2°, a 30 m forest blocks the view up to about 800 m away. This is why the map still looks mostly red. The engine is right for these inputs, but the inputs are guesses.

**Fix:**

1. Support a measured surface model (DOM) as a second elevation file. Obstacle height is then DOM minus DGM, with no guessing. Check whether the Bavarian open data portal offers one for your area.
2. Until then, lower the default to about 25 m and show how sure a result is: calculate the best spots with lower and higher trees too, and mark those that stay good.
3. Fill in [docs/field-check.md](docs/field-check.md). No place has been compared with reality yet.

### H2. Your data has to be imported again and covers too little [Tested]

This needs you, not a code change:

- **The database folder is empty.** The app lists no dataset until you import both files again. In a test copy this took about 10 seconds and worked.
- **`traunreut.pbf` covers about 94 km² of the 1,450 km² with elevation data (6%).** Outside it the app sees no trees or buildings. It warns about this, but the scores are too good. Your saved position 47.84367, 12.65061 is outside.
- **There is no far terrain.** The check distance is 100 km, but your file is 44 × 43 km. In the tests the shortest checked direction was 8–12 km, so distant mountains are missed.

**Fix:** import an OSM extract for the whole elevation file and a coarse far terrain model, as described in the [data guide](README.md#data-guide). Fix H4 first or together: far terrain makes the rays longer and 360° searches slower.

### H3. Opening a shared point link leaves the map blank [Tested]

**Where:** [MapView.tsx:118-125](frontend/src/components/MapView.tsx#L118-L125)

Open a "Copy link" address of a point, then calculate. The map turns empty and stays empty until the page is loaded again without the link. This happened every time, on desktop and phone sizes. Area links and normal clicks are not affected.

The camera flight starts before the 3D terrain is switched on. MapLibre 4.7.1 then fails inside its drawing loop, hides that first error and never draws again. The map goes blank at the next size change, which is when the result panel opens.

**Fix:** move the `setTerrain` effect above the `focus` effect. This was tested in a separate copy and solves it, also with a slow server. Upgrading MapLibre (M8) also solves it. Add a browser test for it: no current test opens the real map.

### H4. Large 360° searches are accepted, then stopped after 10 minutes [Tested, total time calculated]

**Where:** [viewshed_tasks.py:117](backend/app/worker/viewshed_tasks.py#L117), [viewshed.py](backend/app/api/viewshed.py) (`_check_area`)

| View | Speed (4 threads, data to 100 km) | 50,000 positions |
|---|---|---|
| 40° | 575 positions/s | 1.5 min |
| 360° | 52 positions/s | 16 min |

The server accepts 50,000 positions for any view, but stops a job after 10 minutes. A 360° search above about 31,000 positions therefore fails, and all finished work is lost.

**Fix:**

- Use one ray every 2° for 360° searches instead of every 0.5°. This needs a quarter of the rays. The score changed by 0.002 on average and 0.010 at most.
- Recalculate only the 10 best spots at 0.5°.
- Limit positions × rays instead of positions alone, and show the expected time before the start.

### H5. Small dot spacing creates results of hundreds of MB [Tested]

**Where:** [schemas.py:37](backend/app/api/schemas.py#L37), [sightlines.py:96](backend/app/engine/sightlines.py#L96)

The number of dots in point mode has no limit. All of these can be set with the sliders (360° view):

| Radius / spacing | Dots | Result size |
|---|---|---|
| 10 km / 50 m | 91,000 | 14 MB |
| 10 km / 10 m | 667,000 | 100 MB |
| 50 km / 10 m | 3,500,000 | 531 MB |

The last row assumes elevation data everywhere. On your data the same request gave 224 MB, and the worker peaked at 4.1 GB (including file cache). Two of these at once could exceed its 8 GB limit.

**Fix:** limit the dots to about 50,000 by widening the spacing with distance. Better: send the visible ground as an image or as polygons instead of dots, which is also easier to read.

### H6. Changing direction or target recalculates everything [Tested]

**Where:** [request.ts](frontend/src/services/request.ts), [scoring.py](backend/app/engine/scoring.py)

The slow part is finding the skyline. Direction, width and target altitude only decide how it is rated. Still, each change needs a new calculation.

**Fix (you chose this):** always calculate the full 360° skyline and store it per position. Direction, width and target then become live filters in the browser.

- With one ray every 2°, a search needs 180 rays instead of 81 for a 40° view, so it takes about twice as long as today's 40° search. After that, every change is instant.
- Two bytes per direction are enough for the angle: about 3.6 MB for 10,000 positions, sent as binary instead of JSON.
- Views narrower than about 20° get few rays (5 for 10°). Calculate those more finely on request.
- Check distance, observer height and tree height still need a new calculation.

---

## Medium: speed and caching

### M1. Nothing is cached [Tested]

Each calculation loads and prepares the same terrain again. A point view took 3.8 s, and the identical request again 3.5 s. Where the time goes:

| Step | Time |
|---|---|
| Combine terrain with forests and buildings | 1.4–1.7 s |
| Prepare the coarse 100 km terrain | 1.5 s |
| Read elevation | 0.4–0.5 s |
| Forest mask | 0.3 s |
| Load obstacles from the database | 0.2 s |
| **Calculate the view and dots** (10 km, 360°) | **1.0–1.1 s** |

**What to cache, in this order:**

| Cache | Where | Saves |
|---|---|---|
| Coarse terrain (50 m) | File, written once at import | About 1.5 s per calculation |
| Obstacle heights as a raster | File, written once at import. Mark cells of unknown height, so the default stays adjustable | About 2 s per calculation |
| Last terrain model | Memory of the worker, 1–2 areas (about 400 MB each) | Almost all loading time for nearby points |
| Finished results | Existing result folder, found by a hash of the request | The whole calculation when repeated |
| Skylines per position | New table or files (see H6) | Repeated and overlapping searches |

Rules that make this safe:

- Each key must include the import time of the elevation and OSM data, so a new import never uses old values.
- The skyline key also needs tree, building and observer height and the check distance.
- **Use a fixed grid.** Today the grid starts at the corner of each polygon ([area_search.py](backend/app/engine/area_search.py), `sample_grid_points`), so two overlapping searches never share a position. Align it to multiples of the grid step.

### M2. Small 360° searches use only one thread [Tested]

**Where:** [area_search.py:26](backend/app/engine/area_search.py#L26)

Work is handed out in blocks of 128 positions. A 360° search with 128 positions runs on one thread at 14 positions/s. With blocks of 16 it reached 55 positions/s. Progress also moves only every few seconds.

**Fix:** choose the block size by the number of rays, for example 16 for 360°.

---

## Medium: calculation and backend

### M3. Scores near the edge of the data are too low [Tested]

**Where:** [scoring.py:19-34](backend/app/engine/scoring.py#L19-L34)

A blocked direction always counts, but an open one becomes "unknown" when the data ends within 10 km. Open directions therefore drop out of the score and blocked ones stay:

| View | Score with full data | Score near the edge |
|---|---|---|
| 60% blocked, 40% open | 40% | **0%** |

In a real 40° search, 50 of 1,390 positions had some unknown directions, and for 7 the score could be more than 10 points too low.

**Fix:** return a range, for example "0–40% open", or show the position as grey when the unknown part could change its colour.

### M4. If the worker is down, a job waits forever [Tested]

**Where:** [jobs.py:125](backend/app/core/jobs.py#L125), [main.py:50](backend/app/main.py#L50)

With the worker stopped, a job still said "Waiting for a free worker" after 75 seconds, and `/health` reported `ok`. Only running jobs are checked for a dead worker.

**Fix:** include worker, database and Redis in the health check. Show "The calculation service is not running" or the position in the queue.

### M5. Imports can block all calculations [Code]

**Where:** [docker-compose.yml:86](docker/docker-compose.yml#L86), [docker-compose.prod.yml:117](docker/docker-compose.prod.yml#L117)

Imports and calculations share two worker slots. Two large imports block everything, and a long area search plus an import blocks quick point checks.

**Fix:** use separate queues for imports and calculations, or keep one slot free for point views.

### M9. OSM coverage can be reported too large [Code]

**Where:** [vector_import.py:59](backend/app/worker/vector_import.py#L59)

Coverage comes from the rectangle in the file header. Regional extracts are usually cut along a border, so the corners of that rectangle hold no data. There the app sees no trees and does not warn. This matters once you import a larger extract (H2).

**Fix:** use the extract's boundary file (`.poly`) if there is one, or estimate coverage from cells that contain objects.

### M10. Datasets cannot be deleted [Code]

**Where:** [ingest.py](backend/app/api/ingest.py)

There is no way to remove an imported file, so an outdated OSM extract stays active. Also, `area.tif` and `area.vrt` overwrite each other because both become `area_cog.tif`.

**Fix:** add a delete button that also removes the file, rows and caches. Include the file type in the stored name.

---

## Medium: frontend and security

### M6. Changing the tab cancels a running search [Tested]

**Where:** [useMapStore.ts:200-204](frontend/src/store/useMapStore.ts#L200-L204)

Clicking "Point" during an area search cancels it on the server without asking.

**Fix:** let it continue, and show its progress in the area tab.

### M7. A new calculation deletes the old result first [Code]

**Where:** [useMapStore.ts:296](frontend/src/store/useMapStore.ts#L296)

If the new calculation fails or is cancelled, both results are gone.

**Fix:** keep the old result faded until the new one arrives.

### M8. MapLibre has a known security issue [Tested]

`npm audit` reports a critical cross-site scripting issue in `maplibre-gl` 4.7.1 ([advisory](https://github.com/advisories/GHSA-jrc7-96c5-q579)), fixed in 5.24.1. The practical risk here is low, because the app shows no HTML from other people.

**Fix:** upgrade to version 5.24.1 or later. The type check passes with 5.24.2 without changes. It is a major update, so do it after the browser test from H3 exists. Run `npm audit` in CI.

---

## Low

- Lanes up to about 6 m wide between buildings count as blocked, because the terrain cells are 5 m. From 8 m width the view was open in 87% of tests, from 10 m in all. [Tested]
- "Open in maps" uses `geo:` links, which usually do nothing on a desktop computer. [Code]
- The chart labels 0° and −1° overlap. [Tested]
- The whole sidebar is drawn again on every mouse move, because it follows the complete store ([Sidebar.tsx:15](frontend/src/components/Sidebar.tsx#L15)). It cost about 5 ms per move, so it is not noticeable yet. [Tested]
- Beyond 2 km the ray steps grow (25 m at 10 km), so narrow obstacles far away can be skipped. [Code]
- About 49 MB of files from old versions are left in `data/processed` (`area_*`, `point_*`, `viewshed_*`, `horizon_cache`) and can be deleted by hand.
- The terrain tile cache is only cleaned when the API starts, the migration path is fixed to `/app/alembic`, and `/ingest/scan` fails if `data/import` is missing. [Code]

---

## Missing features

Interface features are in [uiUX.md](uiUX.md). These need backend work first:

1. **Measured surface model** instead of assumed tree heights (H1).
2. **Stored 360° skylines** (H6), the base for most interface plans.
3. **Visible area in km²**, farthest visible point and visible share per direction. The engine already checks each stretch of ground in point mode, so only the summing up is missing.
4. **Sun, moon and planet positions** for a date and place. These can be calculated offline.
5. **Names of visible peaks** from OSM (`natural=peak`). The base map contains them, but the calculation needs them in the database.
6. **Light pollution layer** for stargazing (optional).

---

## Recommended order

| Step | What | Issues |
|---|---|---|
| 1 | Fix the blank map and add a browser test | H3 |
| 2 | Protect against overload: limits, block size, 2° rays | H4, H5, M2 |
| 3 | Import better data | H2, M9, M10 |
| 4 | Write the coarse terrain and obstacle heights at import, keep the last model in memory | M1 |
| 5 | Store 360° skylines on a fixed grid, with live direction and target | H6, M3 |
| 6 | Support a measured surface model, then do the field check | H1 |
| 7 | Rebuild the interface on top of this | uiUX.md, M6, M7 |
| 8 | The rest | M4, M5, M8, low |

Do steps 4 and 5 before the interface work: the heatmap and the live cone depend on them.

---

## What was checked

- **Tests:** 149 backend tests (6 of them against a temporary database), 61 frontend tests and the type check all pass.
- **Real app:** built the production setup with a copy of your data, imported both files, and ran point views, area searches, cancelling and invalid requests. Used it in Chrome at desktop and phone size.
- **Engine:** checked streets, tree rows, the far terrain and coarser rays with separate scripts.
- **Looked at and fine:** the 50 m far terrain lowers distant ridges by at most 0.06°, tree rows were always found up to 1.9 km, and cancelling and error messages work.

Your own database and `data` folder were not touched.

**Not checked:** results against real places, OSM files larger than yours, real phones, Firefox and Safari, and two heavy jobs at the same time. The speed values come from your 24-thread computer with 4 threads per job, mostly on synthetic terrain, and vary with other load.
