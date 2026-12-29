# GeoHorizon UI/UX plan

Date: 2026-12-28, for version 0.4.1. Based on using the app in Chrome at desktop (1440 × 900) and phone (390 × 844) size. Technical issues such as H6 are described in [audit.md](audit.md).

Done since then (0.5.0) and removed: the layout with a fixed Calculate button, place names, scale bar,
zoom buttons, hill shading, coordinate search, the phone panel and the message changes, and in 0.6.0
the search for place names, and in 0.8.0
the heatmap, the live filters for areas, the position card and editing the area, and in 0.9.0 the
live view, the answer and the skyline chart of “One place”, and in 0.10.0 the goals for sun, moon,
planets and stars, and night mode, and in 0.11.0 comparing spots, favourites on the server, peak
names, “See a target”, and location and compass over HTTPS. The remaining numbers are unchanged.

## Your decisions

| Question | Decision |
|---|---|
| How do area, 360° and cone connect? | Calculate 360° once; direction, width and target are live filters |
| How do area results look? | Heatmap plus numbered top spots |
| Layout | Essentials visible, the rest under "Advanced" |
| Main use | Sun and moon, stars and planets, and far landscape views, all equally |

## 5. Goals that do the work

### Far view

- Rate by visible area and distance, not only by the average distance.

## 6. Map basics

- **Contour lines** from your elevation data (not planned, they need another library).

## 7. Messages and waiting

- **Show a preview first:** a coarse grid after a few seconds, then finer.

## 9. Compare and keep

- Add a photo to a favourite.

---

Optional later: light pollution.

## Open questions

1. **Tree heights:** would you download a measured surface model for your region if the app supported it? It improves the results more than any other change, but the files are large.
2. **Waiting time:** is up to a minute fine for a detailed search, if a coarse preview appears after a few seconds?
3. **What is "good" for you?** Is a 360° view with one forest blocking 20% still green? Today green starts at 70% open.
4. **Reachability:** should spots on paths be preferred in the ranking, or only filtered as today?
5. **Language:** should the interface also be available in German?
