# GeoHorizon UI/UX plan

Date: 2026-12-28, for version 0.4.1. Based on using the app in Chrome at desktop (1440 × 900) and phone (390 × 844) size. Technical issues such as H6 are described in [audit.md](audit.md).

Done since then (0.5.0) and removed: the layout with a fixed Calculate button, place names, scale bar,
zoom buttons, hill shading, coordinate search, the phone panel and the message changes, and in 0.6.0
the search for place names, and in 0.8.0
the heatmap, the live filters for areas, the position card and editing the area, and in 0.9.0 the
live view, the answer and the skyline chart of “One place”. The remaining numbers are unchanged.

## Your decisions

| Question | Decision |
|---|---|
| How do area, 360° and cone connect? | Calculate 360° once; direction, width and target are live filters |
| How do area results look? | Heatmap plus numbered top spots |
| Layout | Essentials visible, the rest under "Advanced" |
| Main use | Sun and moon, stars and planets, and far landscape views, all equally |

## Overview

| # | Change | Priority | Needs |
|---|---|---|---|
| 7 | Goals set the direction: sun, moon, planets | High | Sun and moon positions |
| 9 | "My location" | Medium | HTTPS |
| 13 | Red night mode | Medium | – |
| 14 | Compare spots | Low | 3 |

---

## 5. Goals that do the work

**Today:** the "Sunset / sunrise" button sets width and altitude, but not the direction. You have to know where the sun sets.

### Sun and moon

- Choose sunset, sunrise, moonrise or moonset and a date. The app sets the direction for that place.
- Draw the path of the sun or moon into the skyline chart, with times.
- Show the real moment: "The sun disappears behind the forest at 20:41, 12 minutes before the official sunset."
- Show the direction for the longest and shortest day, to judge a place for the whole year.

### Stars and planets

- Choose a planet and time to set direction and altitude.
- "Stars" rates the whole circle above 10°, and shows which directions are free.
- **Night mode:** dark map and red interface, to keep your eyes adapted to the dark.
- Optional later: light pollution.

### Far view

- Rate by visible area and distance, not only by the average distance.
- Name visible peaks in the chart and on the map.
- Look the other way too: "From where can I see this mountain?" Pick a target and find places with a free line to it.

## 6. Map basics

- **Contour lines** from your elevation data (not planned, they need another library).
- **"My location".** Browsers only allow it over HTTPS or on `localhost`, so from a phone in your network it needs an HTTPS setup.

## 7. Messages and waiting

- **Show a preview first:** a coarse grid after a few seconds, then finer.

## 8. Phone

- Outdoors: "Point the phone" uses the compass of the phone to set the direction. This also needs HTTPS.

## 9. Compare and keep

- Compare 2 or 3 spots side by side, with their skylines on top of each other.
- Add a note and photo to a favourite, and mark it as "visited" with what you really saw. This would also fill the [field check](docs/field-check.md).
- Favourites are stored in one browser only. Store them on the server, so your phone and computer share them.

---

## Suggested order

1. **Goals:** sun and moon, planets, night mode (7, 13).
2. **Later:** comparing spots (14), peaks and the reverse search.

## Open questions

1. **Phone outdoors:** will you use the app on the way, or only plan at home? Location and compass need HTTPS and a way to reach your computer.
2. **Tree heights:** would you download a measured surface model for your region if the app supported it? It improves the results more than any other change, but the files are large.
3. **Waiting time:** is up to a minute fine for a detailed search, if a coarse preview appears after a few seconds?
4. **What is "good" for you?** Is a 360° view with one forest blocking 20% still green? Today green starts at 70% open.
5. **Reachability:** should spots on paths be preferred in the ranking, or only filtered as today?
6. **Language:** should the interface also be available in German?
