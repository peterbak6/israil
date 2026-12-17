# Visualization and interaction

One map, two layouts: the official schematic and the real geography. A slider morphs between them
([interpolation.md](interpolation.md)). The schematic is for choosing stations and planning; the geography is for
following the trip.

## Encoding

- **Stations:** white dots with a dark outline, one per line serving the station, joined by a bar, so an
  interchange reads as one station. At 100% the dots of a station merge into one.
- **Lines:** in the colours sampled from the official map; a line out of service is dashed.
- **Labels:** English, Hebrew or none; on the official map's side on the schematic, placed to avoid each other on
  the geography. The picked From and To show white on a black pill.
- **Basemap and places** (at 100% only): land, water, urban areas, roads; city and town names, bigger places first.
- **Focus:** whatever is not part of the current selection, options or trip fades to a faint trace.
- **Connection options** (two stations picked): drawn in the lines' colours.
- **A picked trip:** each train in its line's colour, also on its pill in the list. A train belongs to the line
  whose stops hold all its stops in order (the line with the fewest stops if several fit); grey if no single line
  fits. Two trains on the same line share a colour, so changes are marked by the stations instead: stops on the
  way are black dots with a thin white ring, origin, changes and destination white dots with a thick black ring.
- **Position:** an arrow in the colour of the current train, pointing along the route, hollow when the real position
  is more than 1 km away. Above it only the next action: "Change at …, in 12 min", or "Arrive at … in 19 min".

Dots, lines and text keep their size on screen at any zoom. The label size setting also scales the panels' text.

## Layout

- **Phone:** three pages, opened from the header: ★ Favourites (with the recent searches), Map, 🚆 Timetable (the trip, once started).
- **Desktop:** the map always visible; beside it the favourites and recent searches while nothing is picked, the trips once a station
  is.

## Interaction

**Map.** Slider: schematic ⇄ geographic. Zoom 1×–8× (buttons, pinch, wheel). Pan until the outermost dot or
label reaches the screen's edge. Hovering a line or a station highlights it. A tap picks the nearest station within
reach of a finger, even on a line: the first is From, the second To.

**Undo** (↺, the chip's ✕, double tap on empty map, Esc): unpicks the trip, else clears the stations. A trip in
progress ends only with **■ Stop**, or by itself 30 minutes after its scheduled arrival.

**Planning a trip.**

1. **Choose** two stations: on the map, by typing (English or Hebrew), or from a favourite or a recent search. Day and time default to
   now; the time is a departure time unless switched to "Arrive by". On the phone the map stays open after the second tap, and the timetable button pulses when trips are ready.
2. **Pick a trip.** The list shows the chosen day only and opens at the chosen time (red line): with "Leave at",
   earlier trains above and departed ones greyed out; with "Arrive by", the trips arriving in time above the line.
   Each row: departure – arrival, duration, changes, and the trains as number and destination. The map shows every
   way the listed trips go.
3. **Choose where to change.** Every station where the trains meet in time is offered, with the minutes to change.
4. **▶ Start.** The map zooms to the trip; once the first position is in, it glides to 100% and the arrow
   follows the GPS. Without location the map stays as it was. While the slider moves, the trip stays
   framed for the current layout, until you zoom or pan yourself. The target button centres
   the map on the arrow.

**Reopening.** After a reload or an accidental close the app returns to where it was (stations, trip, day and time,
slider, view, page), for 12 hours. The location is never stored.

## How trips are found

- **Search:** a round-based search in the style of RAPTOR finds, from every train leaving the origin on the chosen
  day, the earliest arrival with 0, 1, 2, … changes. Changes are not capped (Hadera East → Beit She'an needs 3).
- **Rules inside the search:** no station is passed twice (no riding on and coming back, no loops), and no change
  waits longer than the limit in the settings (60, 90 or 120 min, default 90). A longer wait means waiting through
  a time without trains, at night or on Shabbat. A minimum change time can be set too.
- **Pareto filter:** a trip is dropped if another leaves no earlier, arrives no later and has no more changes.
- **Only scheduled times.** No platforms (not in the feed), no delays, no judgement whether a change is long
  enough: the change time is shown.
- **What it can miss:** with the wait limit, keeping only the earliest arrival at each station is not exact.
  Compared with a brute-force search on all station pairs (up to two changes, 7 Dec 2026), it missed 12 of 54,951
  trips with 90 min, all at night, and none with 60 min. A 30 min limit would miss 252, so it is not offered. An
  exact search took up to 2.4 s per search, too slow for a phone.
- **Tests:** the brute-force comparison runs for a few station pairs on the current timetable.

## Position and battery

The GPS position is snapped to the trip's real shape, which also places it on the schematic
([interpolation.md](interpolation.md#5-the-position-marker)). The GPS runs only during a trip and only while the map
can be seen; each fix redraws only the arrow.
