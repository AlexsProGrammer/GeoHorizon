# GeoHorizon UI/UX plan

Date: 2026-12-28, for version 0.4.1. Based on using the app in Chrome at desktop (1440 × 900) and phone (390 × 844) size. Technical issues such as H6 are described in [audit.md](audit.md).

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
| 1 | Calculate button always visible, settings under "Advanced" | High | – |
| 2 | Place names on the map | High | MapLibre 5 (audit M8) |
| 3 | Click any position to see its details | High | – |
| 4 | Live cone, width and target | High | H6 |
| 5 | Heatmap with finer colours | High | H6 |
| 6 | Clear answer at the top of each result | High | Visible area from the backend |
| 7 | Goals set the direction: sun, moon, planets | High | Sun and moon positions |
| 8 | Smaller, closable messages | Medium | – |
| 9 | Search, scale, zoom buttons, "my location" | Medium | HTTPS for location |
| 10 | Edit the search area | Medium | – |
| 11 | Better skyline chart | Medium | – |
| 12 | Phone layout | Medium | 1 |
| 13 | Red night mode | Medium | – |
| 14 | Compare spots | Low | 3 |

---

## 1. Layout: essentials first

**Today:** the sidebar shows about 12 settings with equal weight. It is 1,629 px high, and the Calculate button sits 1,459 px down. You have to scroll for every calculation, on desktop and phone.

**New:**

```text
┌──────────────────────────┐
│ [ One place | Find places ]
│                          │
│ What do you want to see? │
│ (Sunset) (Moon) (Planet) │
│ (Stars)  (Far view)      │
│                          │
│ Direction     270° W     │
│ [ 360° ]  N NE E SE S ...│
│ Width          40°       │
│ Free above      2°       │
│                          │
│ ▸ Advanced               │
│ ▸ Data                   │
│ ▸ Share and favourites   │
├──────────────────────────┤
│ ≈ 830 positions, ~10 s   │  always visible
│ [      Calculate       ] │
└──────────────────────────┘
```

- **Advanced:** check distance, landscape radius, grid step, tree, building and observer height, dot spacing, 3D terrain, elevation dataset.
- Show a dot next to "Advanced" when a value there differs from the default, with a "Reset to default" link.
- Hide "Elevation dataset" while there is only one.
- Rename settings to what they do:

| Today | New |
|---|---|
| Point / Area | One place / Find places |
| Azimuth | Direction |
| Field of View | Width of view |
| Target altitude | Free above |
| Grid Step | Distance between positions |
| Landscape radius | How far to show the ground |
| Check distance | How far to look for mountains |

- Move "Reset" away from Calculate. It deletes both results at once, so ask first or offer "Undo".

## 2. One connected workflow

**Today:** area, point, 360° and cone are separate calculations. The only way from an area to a point is the "Check this spot" button in the list of 10. Clicking any other dot does nothing.

**New:**

```text
Find places ──▶ click any position ──▶ details ──▶ skyline and visible ground
     ▲                                                        │
     └──────────────── back, everything is kept ◀─────────────┘

Turning the cone, its width or "free above" updates all of them at once.
```

- **Live filters:** dragging the cone recolours the heatmap, reorders the top spots and moves the marked section in the chart, without calculating.
- **360° is simply the widest cone.** One control replaces the two modes. The full skyline is always there, and the cone marks the part that is rated.
- **"Best direction here":** as all directions are known, suggest the widest open section for a spot, with a button to turn the cone there.
- **Details card** when clicking a position: score, small skyline, highest obstacle, visible area, path distance and "Check this spot".
- **A running search continues** when you look at the other tab, and the old result stays visible until the new one is ready (audit M6, M7).
- **Edit the area:** drag corners, add or remove one, move the whole shape, undo the last corner. Today you have to clear it and start again. Also offer "Use the visible map" and "Circle around this point".

## 3. Area results: heatmap plus top spots

**Today:** single dots in three colours. In a 2.2 × 3.7 km test area almost all were red, so the slightly better places did not stand out.

**New:**

- **Coloured surface:** one coloured cell per position, with a transparency slider. Do not use MapLibre's `heatmap` layer: it shows how *many* points there are, not how good they are.
- **At least 7 colour steps** from 0 to 100%, with a palette that also works for colour-blind people. Keep grey hatching for "not enough data".
- **Fixed scale by default,** so green always means good. Add a switch "Compare within this area", clearly marked, for regions where everything is mediocre.
- **Explain a bad result:** "87% of the positions are blocked, mostly by forest less than 800 m away. Try: free above 5°, or a larger area." This needs the type of obstacle from the backend.
- **Top spots:** numbered markers stay. Clearly label weak ones, because today a spot with 14% also appears under "Best spots".
- **Hide the preview cone** once results are shown. It covers the middle of the area. Show it at the selected spot instead.

## 4. One place: the answer first

**Today:** the panel says "91% open" and shows a chart. The rest has to be read from the dots.

**New:** a header that answers the question directly:

```text
Good place for a sunset                              91% open
Free above 2° from 253° to 290° · blocked from 250° to 253°
Highest obstacle: 11.0° at 250°, 40 m away (forest)

Visible ground   Farthest point   Widest open section   Data checked
12.4 km²         18.3 km (W)      37°                   9–18 km
```

*(Example values.)*

### Information to add

| Value | Meaning | Available today? |
|---|---|---|
| Visible area | km² of ground you can see within the radius | No, simple to add |
| Visible share | Share of the ground in the cone that is visible | No, simple to add |
| Farthest visible point | Distance and direction, marked on the map | Partly, only the average distance |
| Widest open section | Largest free angle without interruption | No, only the widest blocked one |
| Height above surroundings | How much higher you are than the land within 1 km | No |
| Main obstacle | Forest, building or terrain, with distance | Only the distance |
| Data checked | Distance per direction | Yes, but only as one shortest value |
| Certainty | Share of directions with enough data, and whether other tree heights change the result | First part yes, but never shown |

### Visible ground

- Show visible ground as a shaded area instead of thousands of dots (audit H5). Dots can stay as an option.
- The green dots on treetops are confusing: they mean that the treetops are visible. Use a separate shade or explain it in the legend.

### Skyline chart

- Show terrain, forest and buildings in different colours, so you see *what* blocks.
- Always show 360° and highlight the cone. Drag in the chart to turn it.
- Mark the direction on the map *and* the obstacle itself. Click to keep it selected.
- Show how far each direction was checked. "Open" with 10 km of data is less certain than with 100 km.
- Fix the overlapping labels at 0° and −1°.
- Let keyboard users move through the directions with the arrow keys.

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

- **Place names are missing.** The map has no town, road or peak names, so it is hard to know where you are. This is the biggest gap in daily use. Your base map file already contains them, so it only needs label layers in [style.json](frontend/public/style.json). With MapLibre 5 this works offline without extra font files (tested).
- **Search** for coordinates first, then place names from the imported OSM data.
- **Scale bar and zoom buttons.** Neither exists today.
- **Hill shading and contour lines** from your elevation data. They show at once where the hills are.
- **"My location".** Browsers only allow it over HTTPS or on `localhost`, so from a phone in your network it needs an HTTPS setup.
- **A label on the rotate handle.** The blue dot looks like a second position marker. An arrow at the end of the cone is clearer.
- **"Open in maps"** should offer OpenStreetMap or another map website on desktop, as `geo:` links usually only work on phones. Make clear that this opens an outside service.

## 7. Messages and waiting

- **"Complete" stays until you close it.** Hide it after 3 seconds.
- **Warnings cover the map and cannot be closed.** Show one small "Data notes (1)" button instead, and open it once for a new warning.
- **Say what a warning means.** Instead of "Elevation data ends before the horizon distance in some directions": "Checked only 9 km towards the west. Mountains farther away may block the view. Add far terrain."
- **Show the expected time** before a large search, and the remaining time while it runs.
- **Show a preview first:** a coarse grid after a few seconds, then finer.
- **Missing obstacle data must be obvious:** hatch the affected area on the map instead of only showing a text, because the scores there are too good.

## 8. Phone

- Use a panel from the bottom with three heights: closed, answer only, full. Today settings cover nearly the whole map.
- Keep Calculate reachable with the thumb.
- Stack the table of best spots as cards. Its 7 columns need sideways scrolling.
- Tapping a result shows only its details, which is good. Add a long press to place a new position.
- Make the slider handles and compass buttons larger (at least 44 px).
- Outdoors: "Point the phone" uses the compass of the phone to set the direction. This also needs HTTPS.

## 9. Compare and keep

- Compare 2 or 3 spots side by side, with their skylines on top of each other.
- Add a note and photo to a favourite, and mark it as "visited" with what you really saw. This would also fill the [field check](docs/field-check.md).
- Favourites are stored in one browser only. Store them on the server, so your phone and computer share them.

---

## Suggested order

1. **Small steps, possible now:** layout and fixed Calculate button (1), place names (2), details on click (3), messages (8), scale and zoom (9).
2. **After stored skylines (audit H6):** live cone (4), heatmap (5), full skyline chart (11).
3. **Goals:** answer header with visible area (6), then sun and moon, planets, night mode (7, 13).
4. **Later:** editing the area (10), phone layout (12), comparing spots (14), peaks and the reverse search.

## Open questions

1. **Phone outdoors:** will you use the app on the way, or only plan at home? Location and compass need HTTPS and a way to reach your computer.
2. **Tree heights:** would you download a measured surface model for your region if the app supported it? It improves the results more than any other change, but the files are large.
3. **Waiting time:** is up to a minute fine for a detailed search, if a coarse preview appears after a few seconds?
4. **What is "good" for you?** Is a 360° view with one forest blocking 20% still green? Today green starts at 70% open.
5. **Reachability:** should spots on paths be preferred in the ranking, or only filtered as today?
6. **Language:** should the interface also be available in German?
