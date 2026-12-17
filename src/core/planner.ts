/** Trip-planner state kept in the browser: saved searches (favourites), the latest searches and preferred change
 * stations. Only station ids: no dates, times or the user's location. */
export type Od = { from: string | null; to: string | null };

export interface PlannerStore {
  /** saved searches; each covers both directions */
  saved: { a: string; b: string }[];
  /** the latest searches whose timetable was shown, newest first; each one direction */
  recent: { from: string; to: string }[];
  /** preferred change stations per direction, key "FROM>TO" */
  prefs: Record<string, string[]>;
}

/** How many searches the history keeps. */
export const RECENT_MAX = 5;
export const DEFAULT_PLANNER: PlannerStore = { saved: [], recent: [], prefs: {} };
const KEY = "israil.planner.v1";
const isId = (v: unknown): v is string => typeof v === "string" && /^[A-Z0-9]{2,8}$/.test(v);

export function parsePlanner(raw: string | null): PlannerStore {
  let v: Partial<PlannerStore> = {};
  try { v = raw ? JSON.parse(raw) : {}; } catch { /* corrupt value: use defaults */ }
  const saved = Array.isArray(v.saved) ? v.saved.filter((s) => s && isId(s.a) && isId(s.b)).slice(0, 20) : [];
  const recent = Array.isArray(v.recent) ? v.recent.filter((r) => r && isId(r.from) && isId(r.to) && r.from !== r.to).slice(0, RECENT_MAX) : [];
  const prefs: Record<string, string[]> = {};
  if (v.prefs && typeof v.prefs === "object")
    for (const [k, p] of Object.entries(v.prefs)) if (Array.isArray(p) && p.every(isId)) prefs[k] = p;
  return { saved, recent, prefs };
}

export function loadPlanner(): PlannerStore {
  try { return parsePlanner(localStorage.getItem(KEY)); } catch { return DEFAULT_PLANNER; }
}
export function savePlanner(s: PlannerStore) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* not persisted */ }
}

export const isSaved = (s: PlannerStore, od: Od) =>
  !!od.from && !!od.to && s.saved.some((x) => (x.a === od.from && x.b === od.to) || (x.a === od.to && x.b === od.from));

export function toggleSaved(s: PlannerStore, od: Od): PlannerStore {
  if (!od.from || !od.to) return s;
  const saved = isSaved(s, od)
    ? s.saved.filter((x) => !((x.a === od.from && x.b === od.to) || (x.a === od.to && x.b === od.from)))
    : [...s.saved, { a: od.from, b: od.to }];
  return { ...s, saved };
}

/** Put a search at the top of the history (a search already there moves up; the oldest beyond RECENT_MAX goes). */
export function addRecent(s: PlannerStore, od: Od): PlannerStore {
  const { from, to } = od;
  if (!from || !to || from === to) return s;
  if (s.recent[0]?.from === from && s.recent[0]?.to === to) return s;
  const recent = [{ from, to }, ...s.recent.filter((r) => !(r.from === from && r.to === to))].slice(0, RECENT_MAX);
  return { ...s, recent };
}
export function removeRecent(s: PlannerStore, od: Od): PlannerStore {
  return { ...s, recent: s.recent.filter((r) => !(r.from === od.from && r.to === od.to)) };
}
/** The history as listed: searches already in the favourites are left out (a favourite covers both directions). */
export const recentShown = (s: PlannerStore) => s.recent.filter((r) => !isSaved(s, r));

/** Tapping stations on the map: the first fills From, the second To, the next starts again from From. */
export function nextOd(od: Od, id: string): Od {
  if (!od.from) return { from: id, to: od.to === id ? null : od.to };
  if (!od.to) return od.from === id ? od : { from: od.from, to: id };
  return { from: id, to: null };
}
