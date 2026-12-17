# Israil · the map ⇄ the track

Israel Railways' schematic map is tidy and readable, and far from where the tracks really run. Israil puts the map
and the real geography on one screen and morphs between them with a slider: plan a trip on the schematic from the
official timetable, then follow it on the real track.

**Live:** [israil.visualanalytics.dev](https://israil.visualanalytics.dev)

© 2026 Peter Bak · [VisualAnalytics](https://visualanalytics.co.il)

## Documentation

- [Data: sources and pipeline](docs/data.md)
- [Visualization and interaction](docs/visualization.md)
- [Interpolation: from the schematic to the track](docs/interpolation.md)
- [Updating the schematic map](docs/update-schematic-map.md)

## Developer

Vite, React, TypeScript, `d3-geo`, `d3-zoom`, Vitest; deployed as a Cloudflare Worker with static assets.

```
src/core/    logic with unit tests: geometry, labels, journeys (search), route (snapping), planner, session, time
src/data/    data types and loading
src/map/     NetworkMap (draws the SVG directly) + MapView (React wrapper)
src/ui/      Planner, StationInput, Favorites, JourneyPanel, SettingsMenu, PageNav
pipeline/    data scripts (docs/data.md)
tests/       Vitest
```

React owns the state; `NetworkMap` updates the SVG directly, since the slider moves about 10,000 points per frame.

```bash
npm ci            # install (Node 22)
npm run dev       # dev server
npm test          # unit and completeness tests
npm run build     # production build into dist/
```

- **Deploy:** every push to `main` deploys through Cloudflare Workers Builds; the app is public. GitHub Actions run typecheck, tests and build on every push, and refresh the timetable every night.
- **Browser storage:** `israil.settings.v1` (settings), `israil.planner.v1` (favourites, the last 5 searches, preferred change stations),
  `israil.session.v1` (where the app was, for 12 hours). The location is never stored.

## License

Code and documentation: all rights reserved ([LICENSE](LICENSE)). Data: the schematic layout (`network.json`) is
© רכבת ישראל Israel Railways, used with permission for this non-profit demonstration; `tracks.json`, `places.json`
and the closed-station coordinates are derived from OpenStreetMap (ODbL); `timetable.json` follows the Ministry of
Transport's terms; `basemap.json` is public domain. See [docs/data.md](docs/data.md).
