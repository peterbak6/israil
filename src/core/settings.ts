import type { Lang } from "../data/types";
import { MAX_WAIT, MAX_WAITS } from "./journeys";

/** User preferences kept in the browser between visits. minChange and maxWait steer the trip planner. */
export type Settings = { size: number; lang: Lang | "off"; minChange: number; maxWait: number };

export const DEFAULT_SETTINGS: Settings = { size: 10, lang: "en", minChange: 0, maxWait: MAX_WAIT };
export const SIZE_MIN = 6, SIZE_MAX = 18;
export const MIN_CHANGE_MAX = 10;
const KEY = "israil.settings.v1";

/** Read settings from stored JSON, falling back to defaults for anything missing or invalid. */
export function parseSettings(raw: string | null): Settings {
  let v: Partial<Settings> = {};
  try { v = raw ? JSON.parse(raw) : {}; } catch { /* corrupt value: use defaults */ }
  const size = typeof v.size === "number" && v.size >= SIZE_MIN && v.size <= SIZE_MAX ? Math.round(v.size) : DEFAULT_SETTINGS.size;
  const lang = v.lang === "en" || v.lang === "he" || v.lang === "off" ? v.lang : DEFAULT_SETTINGS.lang;
  const minChange = Number.isInteger(v.minChange) && v.minChange! >= 0 && v.minChange! <= MIN_CHANGE_MAX ? v.minChange! : DEFAULT_SETTINGS.minChange;
  const maxWait = (MAX_WAITS as readonly number[]).includes(v.maxWait as number) ? v.maxWait! : DEFAULT_SETTINGS.maxWait;
  return { size, lang, minChange, maxWait };
}

// localStorage can be missing or throw (private mode, blocked storage); the app works without it.
export function loadSettings(): Settings {
  try { return parseSettings(localStorage.getItem(KEY)); } catch { return DEFAULT_SETTINGS; }
}
export function saveSettings(s: Settings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* not persisted */ }
}
