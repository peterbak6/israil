import type { Timetable, TService, TTrip } from "../data/timetable";
import { addDays, weekday, type Ymd } from "./time";

/** Minutes needed between arriving and departing at a change station, by default. 0 on purpose: without platform
 * data the app can't judge whether a change is feasible, so it lists every connection and shows the change time.
 * The user can raise it in the settings. */
export const MIN_CHANGE = 0;
/** Most changes in one journey: only a safety ceiling. The rounds stop by themselves once nothing improves, the
 * Pareto filter drops journeys with needless changes, and the network needs at most 3 (e.g. Hadera East to
 * Beit She'an, which has no journey within 2). */
export const MAX_CHANGES = 6;

/** Longest wait at a change, in minutes: the choices in the settings and the default. A longer wait means waiting
 * through a time without trains (night, Shabbat). Shorter limits are not offered: with them the search starts to
 * miss trips (see searchRuns). */
export const MAX_WAITS = [60, 90, 120] as const;
export const MAX_WAIT = 90;

/** Search settings. */
export interface SearchOpts { maxChanges: number; minChange: number; maxWait: number }
export const DEFAULT_SEARCH: SearchOpts = { maxChanges: MAX_CHANGES, minChange: MIN_CHANGE, maxWait: MAX_WAIT };

export function runsOn(s: TService, ymd: Ymd): boolean {
  if (s.remove.includes(ymd)) return false;
  if (s.add.includes(ymd)) return true;
  return ymd >= s.start && ymd <= s.end && s.days[weekday(ymd)] === "1";
}

/** Is the timetable valid for this date? (The feed covers a few weeks ahead.) */
export const feedCovers = (tt: Timetable, ymd: Ymd) => ymd >= tt.feed.start && ymd <= tt.feed.end;

/** One train run placed on the timeline of a service day: times are minutes after midnight of that day, so
 * yesterday's trains after midnight have small times and tomorrow's have times past 1440. */
export interface Run {
  trip: TTrip;
  st: string[];
  arr: number[];
  dep: number[];
}

/** Runs that can be part of a journey on day `ymd`: that day's trains plus the neighbouring days', shifted. */
export function dayRuns(tt: Timetable, ymd: Ymd): Run[] {
  const out: Run[] = [];
  for (const o of [-1, 0, 1]) {
    const date = addDays(ymd, o), off = o * 1440;
    for (const trip of tt.trips) {
      if (!runsOn(tt.services[trip.s], date)) continue;
      const arr = trip.st.map((x) => x[1] + off), dep = trip.st.map((x) => x[2] + off);
      if (arr[arr.length - 1] < 0) continue;
      out.push({ trip, st: trip.st.map((x) => x[0]), arr, dep });
    }
  }
  return out;
}

/** Board `run` at stop index i, get off at stop index j. */
export interface Leg { run: Run; i: number; j: number }

export interface Journey {
  legs: Leg[];
  dep: number;
  arr: number;
  changes: number;
  /** identifies the train sequence (the change stations may still vary) */
  key: string;
}

type Entry = { run: Run; p: number; dep: number };
type Label = { arr: number; run: Run; i: number; j: number; prev: Label | null };

function index(runs: Run[]): Map<string, Entry[]> {
  const by = new Map<string, Entry[]>();
  for (const run of runs)
    run.st.forEach((s, p) => {
      if (p === run.st.length - 1) return; // can't board at the last stop
      let a = by.get(s);
      if (!a) by.set(s, (a = []));
      a.push({ run, p, dep: run.dep[p] });
    });
  for (const a of by.values()) a.sort((x, y) => x.dep - y.dep);
  return by;
}

const firstAtOrAfter = (a: Entry[], t: number) => {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m].dep < t) lo = m + 1; else hi = m; }
  return lo;
};

function toJourney(l: Label): Journey {
  const legs: Leg[] = [];
  for (let x: Label | null = l; x; x = x.prev) legs.unshift({ run: x.run, i: x.i, j: x.j });
  return {
    legs, dep: legs[0].run.dep[legs[0].i], arr: l.arr, changes: legs.length - 1,
    key: legs.map((g) => g.run.trip.id + "@" + g.run.dep[0]).join(">"),
  };
}

/**
 * All journeys from `from` to `to` that leave `from` on day `ymd` (00:00 to 24:00), keeping only Pareto-optimal
 * ones (see `pareto`).
 *
 * For every train that can be boarded at `from`, a round-based search in the style of RAPTOR finds the earliest
 * arrival with 0, 1, 2, … changes: round 0 rides that train; each further round boards, at every station whose
 * arrival improved in the previous round, the trains leaving within `maxWait` minutes. Two rules are part of the
 * search: no station is passed twice (a train is followed only until it reaches a station already on the way), and
 * no change waits longer than `maxWait`.
 *
 * A station's arrival only counts if it beats the best arrival there so far. With the wait limit this pruning is
 * not exact: arriving later at a station can reach a train that arriving earlier cannot. Checked by brute force
 * on all station pairs (7 Dec 2026, up to 2 changes): with 90 min it missed 12 of 54,951 trips, all at night;
 * with 60 min and 5 min to change, none; with 30 min, 252 (so 30 is not offered). Keeping every arrival instead
 * would be exact but took up to 2.4 s for one search. tests/search-completeness.test.ts repeats the check for
 * some pairs.
 */
export function searchDay(tt: Timetable, ymd: Ymd, from: string, to: string, opt: SearchOpts = DEFAULT_SEARCH): Journey[] {
  if (from === to) return [];
  return searchRuns(dayRuns(tt, ymd), from, to, 0, 1440, opt);
}

export function searchRuns(runs: Run[], from: string, to: string, t0: number, t1: number, opt: SearchOpts = DEFAULT_SEARCH): Journey[] {
  const by = index(runs), found: Journey[] = [];
  for (const e of by.get(from) ?? []) {
    if (e.dep < t0 || e.dep >= t1) continue;
    const best = new Map<string, number>([[from, -Infinity]]);
    // no journey takes more than a day; a fixed horizon (not one relative to each arrival) keeps the pruning exact
    const horizon = e.dep + 1440;
    let marked = new Map<string, Label>(), destBest = Infinity;
    for (let q = e.p + 1; q < e.run.st.length; q++) {
      const s = e.run.st[q];
      if (best.has(s)) break; // back at a station already passed (a loop line): no further
      const l: Label = { arr: e.run.arr[q], run: e.run, i: e.p, j: q, prev: null };
      best.set(s, l.arr);
      marked.set(s, l);
    }
    if (marked.has(to)) { const l = marked.get(to)!; found.push(toJourney(l)); destBest = l.arr; }
    for (let round = 1; round <= opt.maxChanges && marked.size; round++) {
      const next = new Map<string, Label>();
      for (const [x, lab] of marked) {
        if (x === to) continue;
        const es = by.get(x) ?? [];
        const last = Math.min(destBest - 1, horizon - 1, lab.arr + opt.maxWait);
        let path: Set<string> | null = null;
        for (let k = firstAtOrAfter(es, lab.arr + opt.minChange); k < es.length && es[k].dep <= last; k++) {
          const e2 = es[k];
          if (e2.run === lab.run) continue;
          path ??= onPath(lab);
          for (let q = e2.p + 1; q < e2.run.st.length; q++) {
            const a = e2.run.arr[q];
            if (a >= destBest) break;
            const s = e2.run.st[q];
            if (path.has(s)) break; // no station twice
            if (a < (best.get(s) ?? Infinity)) {
              best.set(s, a);
              next.set(s, { arr: a, run: e2.run, i: e2.p, j: q, prev: lab });
            }
          }
        }
      }
      if (next.has(to)) { const l = next.get(to)!; found.push(toJourney(l)); destBest = l.arr; }
      marked = next;
    }
  }
  return pareto(found);
}

/** Every station the journey so far passes, from its first train's boarding stop. */
function onPath(l: Label): Set<string> {
  const s = new Set<string>();
  for (let x: Label | null = l; x; x = x.prev) for (let q = x.i; q <= x.j; q++) s.add(x.run.st[q]);
  return s;
}

/**
 * Keep a journey only if no other journey leaves at the same time or later, arrives at the same time or earlier
 * and has no more changes. This drops slow detours and trains you would only take to wait somewhere.
 * Sorted by departure, then arrival.
 */
export function pareto(js: Journey[]): Journey[] {
  const uniq = [...new Map(js.map((j) => [j.key, j])).values()];
  const keep = uniq.filter((j) => !uniq.some((k) => k !== j &&
    k.dep >= j.dep && k.arr <= j.arr && k.changes <= j.changes &&
    (k.dep > j.dep || k.arr < j.arr || k.changes < j.changes)));
  // identical times and changes on different trains: keep the first only
  const seen = new Set<string>();
  return keep
    .sort((a, b) => a.dep - b.dep || a.arr - b.arr || a.changes - b.changes)
    .filter((j) => { const k = `${j.dep}|${j.arr}|${j.changes}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

/** One possible change between two consecutive trains of a journey. */
export interface Change { station: string; arr: number; dep: number }

/**
 * Every combination of change stations that works for the journey's trains under the search rules: at each change
 * the first train reaches the station at least `minChange` and at most `maxWait` minutes before the next one leaves
 * it, and no station is passed twice. Combinations are in riding order, so the first one changes as early as
 * possible.
 */
export function changeCombos(j: Journey, minChange = MIN_CHANGE, maxWait = MAX_WAIT): Change[][] {
  const runs = j.legs.map((g) => g.run);
  const from = runs[0].st[j.legs[0].i], to = runs[runs.length - 1].st[j.legs[j.legs.length - 1].j];
  const out: Change[][] = [];
  const walk = (k: number, b: number, acc: Change[]) => {
    const r = runs[k];
    if (k === runs.length - 1) { if (r.st.indexOf(to, b + 1) > b) out.push(acc); return; }
    const n = runs[k + 1];
    for (let q = b + 1; q < r.st.length; q++) {
      const s = r.st[q];
      if (s === from || s === to) continue;
      const p = n.st.indexOf(s);
      if (p < 0 || p === n.st.length - 1 || r.arr[q] + minChange > n.dep[p] || n.dep[p] - r.arr[q] > maxWait) continue;
      walk(k + 1, p, [...acc, { station: s, arr: r.arr[q], dep: n.dep[p] }]);
    }
  };
  walk(0, j.legs[0].i, []);
  // No back-and-forth: a combination that passes a station twice (riding on past a station and then back through
  // it on the next train, e.g. on to Be'er Sheva Center and back through Be'er Sheva North) is dropped. The
  // search only finds journeys that have at least one combination without a loop.
  return out.filter((c) => !revisits(legsVia(j, c)));
}

/** True if the legs pass the same station twice (a change station counts once). */
export function revisits(legs: Leg[]): boolean {
  const seen = new Set<string>();
  for (let k = 0; k < legs.length; k++) {
    const g = legs[k];
    for (let q = k === 0 ? g.i : g.i + 1; q <= g.j; q++) {
      if (seen.has(g.run.st[q])) return true;
      seen.add(g.run.st[q]);
    }
  }
  return false;
}

/** The journey's legs when changing at the given stations. */
export function legsVia(j: Journey, changes: Change[]): Leg[] {
  const runs = j.legs.map((g) => g.run);
  const to = runs[runs.length - 1].st[j.legs[j.legs.length - 1].j];
  const legs: Leg[] = [];
  let i = j.legs[0].i;
  runs.forEach((r, k) => {
    const stop = k < changes.length ? changes[k].station : to;
    const jj = r.st.indexOf(stop, i + 1);
    legs.push({ run: r, i, j: jj });
    if (k < changes.length) i = runs[k + 1].st.indexOf(stop);
  });
  return legs;
}

/** Pick the combination that best matches the stations the user chose before (in any slot); else the first. */
export function preferredCombo(combos: Change[][], pref: string[] | undefined): number {
  if (!pref?.length || !combos.length) return 0;
  let bestI = 0, bestN = -1;
  combos.forEach((c, i) => {
    const n = c.filter((x, k) => pref[k] === x.station).length;
    if (n > bestN) { bestN = n; bestI = i; }
  });
  return bestI;
}

/** After picking `station` for change slot `slot`, the combination that keeps as many other choices as possible. */
export function comboWith(combos: Change[][], current: number, slot: number, station: string): number {
  const cur = combos[current] ?? [];
  let bestI = current, bestN = -1;
  combos.forEach((c, i) => {
    if (c[slot]?.station !== station) return;
    const n = c.filter((x, k) => cur[k]?.station === x.station).length;
    if (n > bestN) { bestN = n; bestI = i; }
  });
  return bestI;
}

/** The last stop of a train: its destination, as shown on station boards. */
export const destination = (r: Run) => r.st[r.st.length - 1];

export interface PlanDay { ymd: Ymd; covered: boolean; journeys: Journey[] }

/** Journeys for one day, if the timetable covers it. */
export function planDay(tt: Timetable, ymd: Ymd, from: string, to: string, opt: SearchOpts = DEFAULT_SEARCH): PlanDay {
  return feedCovers(tt, ymd) ? { ymd, covered: true, journeys: searchDay(tt, ymd, from, to, opt) } : { ymd, covered: false, journeys: [] };
}
