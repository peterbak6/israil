import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, parseSettings } from "../src/core/settings";

describe("parseSettings", () => {
  it("reads valid stored settings", () => {
    expect(parseSettings('{"size":14,"lang":"he","maxChanges":1,"minChange":5,"maxWait":60}')).toEqual({ size: 14, lang: "he", minChange: 5, maxWait: 60 });
  });
  it("falls back to defaults for missing, corrupt or out-of-range values", () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings("not json")).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{"size":99,"lang":"fr","minChange":11}')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{"minChange":2.5}')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{"maxWait":30}')).toEqual(DEFAULT_SETTINGS); // only the offered choices
    expect(parseSettings('{"lang":"off"}')).toEqual({ ...DEFAULT_SETTINGS, lang: "off" });
  });
});

import { addRecent, DEFAULT_PLANNER, isSaved, nextOd, parsePlanner, recentShown, removeRecent, RECENT_MAX, toggleSaved } from "../src/core/planner";

describe("planner store", () => {
  it("falls back to defaults for missing or invalid values", () => {
    expect(parsePlanner(null)).toEqual(DEFAULT_PLANNER);
    expect(parsePlanner("{oops")).toEqual(DEFAULT_PLANNER);
    expect(parsePlanner(JSON.stringify({ saved: [{ a: "BIN", b: 3 }], journeyT: 7, prefs: { "A>B": ["TAU"], x: [1] } })))
      .toEqual({ saved: [], recent: [], prefs: { "A>B": ["TAU"] } });
    expect(parsePlanner(JSON.stringify({ recent: [{ from: "BIN", to: "ASK" }, { from: "BIN", to: "BIN" }, { from: 1 }] })).recent)
      .toEqual([{ from: "BIN", to: "ASK" }]);
  });
  it("keeps the latest searches, newest first, each direction on its own", () => {
    let s = DEFAULT_PLANNER;
    for (const [a, b] of [["BIN", "ASK"], ["ASK", "BIN"], ["TAU", "HAI"], ["BIN", "ASK"]]) s = addRecent(s, { from: a, to: b });
    expect(s.recent).toEqual([{ from: "BIN", to: "ASK" }, { from: "TAU", to: "HAI" }, { from: "ASK", to: "BIN" }]);
    for (let i = 0; i < 10; i++) s = addRecent(s, { from: "S" + i, to: "T" + i });
    expect(s.recent).toHaveLength(RECENT_MAX);
    expect(s.recent[0]).toEqual({ from: "S9", to: "T9" });
    expect(addRecent(s, { from: "S9", to: "T9" })).toBe(s); // already on top: unchanged
    expect(removeRecent(s, { from: "S9", to: "T9" }).recent).toHaveLength(RECENT_MAX - 1);
  });
  it("leaves favourites out of the history as listed", () => {
    let s = addRecent(addRecent(DEFAULT_PLANNER, { from: "BIN", to: "ASK" }), { from: "TAU", to: "HAI" });
    s = toggleSaved(s, { from: "ASK", to: "BIN" });
    expect(recentShown(s)).toEqual([{ from: "TAU", to: "HAI" }]);
  });
  it("saves a search once for both directions", () => {
    const s = toggleSaved(DEFAULT_PLANNER, { from: "BIN", to: "ASK" });
    expect(isSaved(s, { from: "ASK", to: "BIN" })).toBe(true);
    expect(toggleSaved(s, { from: "ASK", to: "BIN" }).saved).toEqual([]);
  });
  it("fills From, then To, then starts again", () => {
    let od = nextOd({ from: null, to: null }, "BIN");
    expect(od).toEqual({ from: "BIN", to: null });
    od = nextOd(od, "TAU");
    expect(od).toEqual({ from: "BIN", to: "TAU" });
    expect(nextOd(od, "LOD")).toEqual({ from: "LOD", to: null });
    expect(nextOd({ from: null, to: "TAU" }, "BIN")).toEqual({ from: "BIN", to: "TAU" });
  });
});
