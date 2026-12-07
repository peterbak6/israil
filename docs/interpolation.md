# Interpolation: from the schematic to the track

The slider blends two pictures of the same network: the official schematic and the real geography. Every element
has a schematic screen position `A` and a geographic screen position `B`, and is drawn at

```
P(t) = (1 − t) · A + t · B          t = 0: schematic, t = 1: geographic
```

Each point moves on a straight line. The work is in getting `A` and `B` into the same space, and in deciding what
"each point" is for stations and lines.

## 1. Two coordinate systems, one screen

The schematic is in pixels of the map image (`sx, sy`); the geography is in degrees (`lon, lat`). They can't be
mixed, so each is mapped onto the screen on its own, and only then blended:

```
(sx, sy)   ──────────── fit S ──► A ─┐
                                     ├─► P = (1 − t)·A + t·B ─► zoom/pan ─► drawn
(lon, lat) ─ projection ─ fit G ─► B ─┘
```

**Fit:** take the bounding box of all points, choose one scale `k` for both axes (no distortion) as large as fits
the map area minus padding, and centre it: `screen = offset + k · (point − corner)`.

**Projection:** a Transverse Mercator centred on 35.2044°E, 31.7344°N (the Israeli grid's central meridian) flattens
the globe with very little distortion over a country this size.

**Example**, Tel Aviv University in a 1000 × 700 map area:

- schematic: the dots span 225–1057 × 56–1506 px; the height limits, so `k_S = 0.405`. The dot at (503, 709.7)
  lands at **A = (444.1, 349.0)**.
- geography: (34.8045°E, 32.1035°N) projects to (−0.00591, −0.00645); the stations span about 0.0136 × 0.0338
  units, so `k_G ≈ 17 400`, and **B = (442.8, 357.6)**.

The two fits are independent, so each layout fills the screen: the tall, narrow schematic visibly reshapes into the
country during the morph. Track and basemap use the same projection and fit, so they meet the stations.

## 2. Stations: many dots, one place

The map draws a station once per line, so a station has several schematic positions (Tel Aviv University has seven
dots) and one geographic position. The blend is **many-to-one**: each dot starts at its own `A` and ends at the
shared `B`. At t = 0.5 the seven dots are halfway closed in; at t = 1 they coincide and the bar between them
vanishes.

## 3. Lines: point by point

To blend two curves, both need the same number of corresponding points. Every segment between two stops is
resampled to **64 points spaced evenly by length**, twice: along the straight schematic stroke between the line's
two dots, and along the real track (station → OSM track → station). Point *k* is the same share of the length on
both sides, so it moves from one to the other like a station.

- Lines stay attached to their dots, because each segment's end points are the dots.
- Parallel lines keep their own lanes on the schematic and converge onto the shared track.
- Even spacing makes the curve unfold evenly instead of bunching where the track has many vertices.

## 4. Labels and trips

A label has a schematic place (the official map's side) and a geographic place (the first side that overlaps no
other label or dot), and moves between them with the same line wrapping. A picked trip is cut from the same
64-point segments, so it morphs exactly with the lines.

## 5. The position marker

The GPS position has no schematic coordinates, yet the marker appears on the schematic too:

1. Project the position onto the nearest point of the trip's real shape. This gives a segment and the share of its
   length travelled, say 0.42.
2. Because both sides are spaced evenly by length, 0.42 is point 0.42 × 63 ≈ 26.5 on **both** sides.
3. Draw the marker between points 26 and 27 of the blended segment, at the current `t`.

Where a route passes the same track twice, segments before the last matched one count 300 m further away, so the
marker doesn't jump back.

## 6. Zoom

Zoom and pan apply after blending (`k_zoom · P + pan`), so they work at any slider position. Dots, lines and text
keep their screen size.

## In the code

`fitter`, `project`, `lerp`, `resample`: `src/core/geometry.ts` · fits, segments, labels, marker: `layout()`,
`render()`, `drawMe()` in `src/map/NetworkMap.ts` · snapping: `snapToRoute` in `src/core/route.ts`
