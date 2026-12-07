# Data: sources and pipeline

The app calls no service at runtime. Python scripts in `pipeline/` turn four sources into static JSON files in
`public/data/`, which the app loads once.

## Sources

- **Israel Railways [lines & stations map](https://rail.co.il/?page=linesmap)** (valid from 14 Nov 2026): station
  positions on the schematic, line membership and order, label sides. © רכבת ישראל, used with permission (below).
- **Ministry of Transport [GTFS feed](https://www.gov.il/he/pages/gtfs_general_transit_feed_specifications):**
  trips, stops, scheduled times, service calendar, station coordinates. gov.il terms of use.
- **OpenStreetMap** via the [Overpass API](https://overpass-api.de): real track between stations, city and town
  names, the two closed Jerusalem stations. ODbL, © OpenStreetMap contributors.
- **[Natural Earth](https://www.naturalearthdata.com) 10m:** basemap (land, lakes, urban areas, rivers, main
  roads). Public domain.

**Permission.** Israel Railways approved the use of the map for this educational project, including showing its
lines and stations in the web app, for demonstration and not for profit (reply of 6 Dec 2026 to a request of
28 Nov 2026), with the credit "© רכבת ישראל". The map shows it whenever the schematic layout is on screen. The map
image is not in the repository, only the digitised layout.

**Why Natural Earth for the basemap:** it is already generalised to country scale and fits in one small file
(26 KB). The same layers from OpenStreetMap would be megabytes of detail to simplify first.

## Pipeline

```
map image ──► detect_circles.py ─► circles.json ──┐
              (+ assignment by hand)              ├─► build_network.py ─► network.json
GTFS ───────► gtfs_rail.py ──────► gtfs_stations ─┘
GTFS ───────► gtfs_timetable.py ────────────────────────────────────────► timetable.json
OSM rail ───► osm_tracks.py (needs network.json) ───────────────────────► tracks.json
OSM places ─► osm_places.py ────────────────────────────────────────────► places.json
Natural Earth ► build_basemap.py ───────────────────────────────────────► basemap.json
```

Coordinates are WGS84 `[lon, lat]`; schematic positions are pixels of the 1115 × 1600 map image, y down.

### `network.json`: the schematic

- **Digitising (scripted).** `detect_circles.py` finds the white station circles: near-white pixels, eroded to cut
  the bars between interchange circles, kept if a dark ring surrounds them. It finds 165 circles.
- **Assignment (by hand).** Which circle is which station on which line, each line's order, and each label's side
  are written into `build_network.py` while reading the map. The build fails unless every circle is used exactly
  once. For a new map, see [update-schematic-map.md](update-schematic-map.md).
- **Result:** 71 stations, 16 lines, 165 dots.

```ts
stations: { id: "TAU", name, name_he, lon, lat, label }[]   // one real position per station
lines:    { id, name, color, stops: string[] }[]            // station ids in drawing order
copies:   { id: "TAU.orchid", station, line, sx, sy }[]     // one dot per station per line, in map pixels
```

A station's real position and its schematic positions sit on different records: one station, one dot per line.
[interpolation.md](interpolation.md) explains how the two are joined.

### `tracks.json`: the real track

`osm_tracks.py` builds a graph from OSM rail (`railway=rail`, no service track; parallel tracks within 15 m are
joined), snaps each station to it (≤ 600 m), and routes every pair of consecutive stops with Dijkstra, rejecting
detours longer than 2.2 × the straight distance + 2 km. Paths are simplified to 8 m. 87 of 89 segments are found;
the other two, on the closed Jerusalem line, are drawn straight.

### `timetable.json`: the trips

`gtfs_timetable.py` keeps rail only and writes only what the feed says; a missing field is `null`, never guessed.
Each trip has its stations with scheduled arrival and departure in minutes after midnight of the service day
(above 1440 after midnight) and the train number. Services carry weekdays, a date range, and added and removed
dates. The feed has no platforms, delays or cancellations, so the app shows none.

### `basemap.json`, `places.json`

Natural Earth clipped to Israel and simplified; OSM cities and towns with English and Hebrew names and population.

## Keeping it current

- **Timetable:** a GitHub Action downloads the feed every night and commits `timetable.json` when the Ministry has
  published a new one, after the tests pass; the push deploys it. Run by hand: `python pipeline/gtfs_timetable.py
  --refresh`.
- **Schematic:** `gtfs_rail.py` reports stations that moved, new stations, and map lines whose stop order no train
  runs any more: the signal to redo the map ([update-schematic-map.md](update-schematic-map.md)).
- **Track, places, basemap:** rarely change; rerun the scripts when needed.
