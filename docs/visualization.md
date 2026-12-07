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
- **A picked trip:** one colour per train (blue, orange, magenta), so every change of train is a change of colour;
  the train's pill in the list has the same colour.
- **Position:** an arrow in the colour of the current train, pointing along the route, hollow when the real position
  is more than 1 km away. Above it only the next action: "Change at …, in 12 min", or "Arrive at … in 19 min".

Dots, lines and text keep their size on screen at any zoom. The label size setting also scales the panels' text.

## Layout

- **Phone:** three pages, opened from the header: ★ Favourites, Map, 🕒 Timetable (the trip, once started).
- **Desktop:** the map always visible; beside it the favourites while nothing is picked, the trips once a station
  is.

## Interaction

**Map.** Slider: schematic ⇄ geographic. Zoom 1×–8× (buttons, pinch, wheel). Pan until the outermost dot or
label reaches the screen's edge. Hovering a line or a station highlights it. A tap picks the nearest station within
reach of a finger, even on a line: the first is From, the second To.

**Undo** (↺, the chip's ✕, double tap on empty map, Esc): unpicks the trip, else clears the stations. A trip in
progress ends only with **■ Stop**, or by itself 30 minutes after its scheduled arrival.

**Planning a trip.**

1. **Choose** two stations: on the map, by typing (English or Hebrew), or from a favourite. Day and time default to
   now. On the phone the map stays open after the second tap, and the timetable button pulses when trips are ready.
2. **Pick a trip.** The list opens at the chosen time (red line), earlier trains above, departed ones greyed out.
   Each row: departure – arrival, duration, changes, and the trains as number and destination. The map shows every
   way the listed trips go.
3. **Choose where to change.** Every station where the trains meet in time is offered, with the minutes to change.
4. **▶ Start.** The map zooms to the trip and glides to 100%; the arrow follows the GPS. The target button centres
   the map on it.

**Reopening.** After a reload or an accidental close the app returns to where it was (stations, trip, day and time,
slider, view, page), for 12 hours. The location is never stored.

## How trips are found

- **Search:** a round-based search in the style of RAPTOR finds, from every train leaving the origin, the earliest
  arrival with 0, 1, 2, … changes. Neither changes nor waiting are capped: a cap on waiting makes this search lose
  journeys, and some trips need three changes (Hadera East → Beit She'an).
- **Pareto filter:** a trip is dropped if another leaves no earlier, arrives no later and has no more changes.
- **No back-and-forth:** a change that means passing a station twice (riding on to Be'er Sheva Center and back
  through Be'er Sheva North) is not offered; changing at the first visit gives the same trains and arrival.
- **Only scheduled times.** No platforms (not in the feed), no delays, no judgement whether a change is long
  enough: the change time is shown, and a minimum can be set.
- **Tests:** a brute-force search without pruning lists every trip with up to two changes on the real timetable;
  each must be matched by a listed trip at least as good.

## Position and battery

The GPS position is snapped to the trip's real shape, which also places it on the schematic
([interpolation.md](interpolation.md#5-the-position-marker)). The GPS runs only during a trip and only while the map
can be seen; each fix redraws only the arrow.
