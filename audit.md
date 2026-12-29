# GeoHorizon audit

Date: 2026-12-28, version 0.4.1, commit `4f1b50b`. No application code was changed for the audit. Issues fixed since then (0.4.2, 0.4.3, 0.5.0, 0.6.0, 0.6.1) are removed; the remaining IDs are unchanged.

This replaces the audit of 2026-12-27. Fixed issues were removed and the numbering starts again. Interface work is in [uiUX.md](uiUX.md).

## Summary

**The calculation is now correct, and no critical issue is open.** All critical and high code issues from the last audit are fixed. Both modes use the same engine and agree: a spot rated 91% open in an area search was also 91% open in point mode.

What still stands between you and useful answers:

1. **The input data.** Forest heights are a guess until you import a surface model, and that guess decides much of the result (H1). Your OSM file covers only about 6% of your elevation data (H2).
2. **Every change means a new calculation.** Turning the cone or changing the target altitude recalculates the whole skyline (H6, M1).

### How to read this

- **High**: wrong or misleading results in common situations, or a feature that does not work.
- **Medium**: worth fixing, but the results can still be trusted.
- **[Tested]**: reproduced by running the app or its code. **[Code]**: found by reading the code.

### Index

| ID | Issue | Area |
|---|---|---|
| H1 | Obstacle heights are not yet checked against reality | Data |
| H2 | Your data has to be imported again and covers too little | Data |
| H6 | Changing direction or target recalculates everything | Architecture |
| M1 | Skylines are not cached | Speed |
| M3 | Scores near the edge of the data are too low | Calculation |

---

## High

### H1. Obstacle heights are not yet checked against reality

Since 0.6.1 heights can come from a surface model or be entered by hand, the default is 25 m, and best spots say when their rating depends on it. What is left needs you, not a code change:

- **Import a surface model** (see the [data guide](README.md#surface-model-for-measured-heights)). None is in `data/import` yet, so forest heights are still guessed.
- **Fill in [docs/field-check.md](docs/field-check.md)** with at least 5 places. No place has been compared with reality yet.

### H2. Your data has to be imported again and covers too little [Tested]

This needs you, not a code change. The app now warns about both gaps in the data manager.

- **Import your files again.** Import the elevation file and the `.pbf` file.
- **`traunreut.pbf` covers about 94 km² of the 1,450 km² with elevation data (6%).** Outside it the app sees no trees or buildings, so the scores there are too good. Your saved position 47.84367, 12.65061 is outside.
- **There is no far terrain.** The check distance is 100 km, but your file is 44 × 43 km. In the tests the shortest checked direction was 8–12 km, so distant mountains are missed.

**Fix:** follow the [worked example](README.md#example-upper-bavaria) in the data guide.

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

### M1. Skylines are not cached [Tested]

Terrain and obstacles are now prepared at import, and an identical request returns its earlier result. A search that overlaps an earlier one still calculates every position again.

**Fix:** store the skyline of each position (see H6).

- The key must include the data versions, the engine version, tree, building and observer height and the check distance.
- **Use a fixed grid.** Today the grid starts at the corner of each polygon ([area_search.py](backend/app/engine/area_search.py), `sample_grid_points`), so two overlapping searches never share a position. Align it to multiples of the grid step.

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

---

## Low

- Lanes up to about 6 m wide between buildings count as blocked, because the terrain cells are 5 m. From 8 m width the view was open in 87% of tests, from 10 m in all. [Tested]
- Beyond 2 km the ray steps grow (25 m at 10 km), so narrow obstacles far away can be skipped. [Code]
- About 49 MB of files from old versions are left in `data/processed` (`area_*`, `point_*`, `viewshed_*`, `horizon_cache`) and can be deleted by hand.
- A point view still sends its visible ground as dots, at most 50,000. An image or polygons would be easier to read. [Code]

---

## Missing features

Interface features are in [uiUX.md](uiUX.md). These need backend work first:

1. **Stored 360° skylines** (H6), the base for most interface plans.
2. **Visible area in km²**, farthest visible point and visible share per direction. The engine already checks each stretch of ground in point mode, so only the summing up is missing.
3. **Sun, moon and planet positions** for a date and place. These can be calculated offline.
4. **Names of visible peaks** from OSM (`natural=peak`). The base map contains them, but the calculation needs them in the database.
5. **Light pollution layer** for stargazing (optional).

---

## Recommended order

| Step | What | Issues |
|---|---|---|
| 2 | Import better data | H2 |
| 4 | Store 360° skylines on a fixed grid, with live direction and target | H6, M3 |
| 5 | Import a surface model, then do the field check | H1 |
| 6 | Rebuild the interface on top of this | uiUX.md |
| 7 | The rest | low |

Do steps 3 and 4 before the interface work: the heatmap and the live cone depend on them.

---

## What was checked

- **Tests:** 149 backend tests (6 of them against a temporary database), 61 frontend tests and the type check all pass.
- **Real app:** built the production setup with a copy of your data, imported both files, and ran point views, area searches, cancelling and invalid requests. Used it in Chrome at desktop and phone size.
- **Engine:** checked streets, tree rows, the far terrain and coarser rays with separate scripts.
- **Looked at and fine:** the 50 m far terrain lowers distant ridges by at most 0.06°, tree rows were always found up to 1.9 km, and cancelling and error messages work.

Your own database and `data` folder were not touched.

**Not checked:** results against real places, OSM files larger than yours, real phones, Firefox and Safari, and two heavy jobs at the same time. The speed values come from your 24-thread computer with 4 threads per job, mostly on synthetic terrain, and vary with other load.
