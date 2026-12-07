/** The current session kept in the browser, so an accidentally closed or reloaded app reopens where it was:
 *  the stations, the picked trip, the chosen day and time, a trip in progress, the slider, the map view and the
 *  open page. Kept for 12 hours. The user's location is never stored (it is asked for again). */
import type { Od } from "./planner";

export type View = { x: number; y: number; k: number };
export interface Session {
  od: Od;
  pick: { ymd: string; key: string; combo: number } | null;
  whenSel: { date: string | null; min: number | null; arrive?: boolean };
  mode: "plan" | "go";
  goDate: string | null;
  /** slider value before the trip started (restored when it ends) */
  planT: number;
  /** when a trip in progress ends by itself (minutes, the trip's day) */
  endAt: number | null;
  t: number;
  view: View | null;
  screen: 1 | 2 | 3;
  savedAt: number;
}

const KEY = "israil.session.v1";
export const SESSION_MAX_AGE = 12 * 3600 * 1000;
const isId = (v: unknown): v is string => typeof v === "string" && /^[A-Z0-9]{2,8}$/.test(v);
const isYmd = (v: unknown): v is string => typeof v === "string" && /^\d{8}$/.test(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The stored session, if it is valid and younger than SESSION_MAX_AGE; anything malformed is dropped. */
export function parseSession(raw: string | null, nowMs: number): Session | null {
  let v: Record<string, any>;
  try { v = raw ? JSON.parse(raw) : null; } catch { return null; }
  if (!v || typeof v !== "object" || !isNum(v.savedAt) || nowMs - v.savedAt > SESSION_MAX_AGE || v.savedAt > nowMs + 60000) return null;
  const od: Od = { from: isId(v.od?.from) ? v.od.from : null, to: isId(v.od?.to) ? v.od.to : null };
  const p = v.pick;
  const pick = p && isYmd(p.ymd) && typeof p.key === "string" && Number.isInteger(p.combo) ? { ymd: p.ymd, key: p.key, combo: p.combo } : null;
  const w = v.whenSel ?? {};
  const min = isNum(w.min) && w.min >= 0 && w.min < 1440 ? w.min : null;
  const whenSel = { date: isYmd(w.date) ? w.date : null, min, arrive: w.arrive === true && min !== null };
  const mode = v.mode === "go" && pick ? "go" : "plan";
  const vw = v.view;
  const view = vw && isNum(vw.x) && isNum(vw.y) && isNum(vw.k) && vw.k > 0 ? { x: vw.x, y: vw.y, k: vw.k } : null;
  const t = isNum(v.t) ? Math.max(0, Math.min(1, v.t)) : 0;
  return {
    od, pick, whenSel, mode,
    goDate: mode === "go" && isYmd(v.goDate) ? v.goDate : null,
    planT: isNum(v.planT) ? Math.max(0, Math.min(1, v.planT)) : 0,
    endAt: mode === "go" && isNum(v.endAt) ? v.endAt : null,
    t, view, screen: v.screen === 2 || v.screen === 3 ? v.screen : 1, savedAt: v.savedAt,
  };
}

export function loadSession(nowMs = Date.now()): Session | null {
  try { return parseSession(localStorage.getItem(KEY), nowMs); } catch { return null; }
}
export function saveSession(s: Omit<Session, "savedAt">, nowMs = Date.now()) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...s, savedAt: nowMs })); } catch { /* not persisted */ }
}
