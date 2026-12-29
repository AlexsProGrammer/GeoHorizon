# Field check

Tests cannot show whether the model matches the landscape. This compares the app with places
visited in person.

**Status: not done yet.** No place has been compared with what is really there.

## How to record a place

Choose 5–10 places you know: an open hill, a forest edge, a valley, a village street, inside a
forest. For each, calculate it in “One place”, then note what you see on site, ideally with a photo and the
compass direction. Compass readings are usually magnetic; the app uses true north (in Bavaria the
difference is a few degrees).

“Copy for the field check” below a result in “One place” gives a table row with position, settings and
the app's answer. Paste it below and fill in the rest.

The OpenStreetMap extract must cover the place, otherwise the app sees no trees or buildings.

A favourite of one place also records this: under the pencil next to it, “I was here” takes the date
and what you really saw. “Rows for the field check” below the favourites then gives rows with the
app's answer for all of them.

## Places

Settings unless noted: target altitude 2°, check distance 100 km, observer height 1.8 m,
tree height 25 m, building height 15 m.

| # | Type | Position | Direction (width) | What you really see | App answer | Match? | Explanation or issue |
|---|---|---|---|---|---|---|---|
| 1 | open | 47.84367, 12.65061 | 270° (40°) | | Score 1.0, horizon at most −0.57°, checked 18.3 km. **No obstacle data**, and elevation data ends early | | |
| 2 | open hill | | | | | | |
| 3 | forest edge | | | | | | |
| 4 | valley | | | | | | |
| 5 | village street | | | | | | |
| 6 | inside a forest | | | | | | |

Row 1 was calculated on 2026-12-27 with `merged_oberbayern.tif` and `traunreut.pbf`, which does not
cover the position. Import an extract that does before judging it, and add
[far terrain](../README.md#far-terrain-for-the-distant-horizon) to check the distant horizon.

## Sunset and sunrise moments

With a sun or moon goal the row also holds the calculated moment. Watch it on site and note when the
object really disappears or appears. It should match within a few minutes.

| # | Position | Day | Calculated | Seen | Difference | Explanation or issue |
|---|---|---|---|---|---|---|
| 1 | | | | | | |
| 2 | | | | | | |

## When a good place is rated badly

First compare the tree heights and forest outlines (data manager, obstacle layer), then the
elevation data. Do not adjust the score to fit single places.
