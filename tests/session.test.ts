import { describe, expect, it } from "vitest";
import { parseSession, SESSION_MAX_AGE } from "../src/core/session";

const now = 1_800_000_000_000;
const good = {
  od: { from: "BIN", to: "TAU" }, pick: { ymd: "20261201", key: "k1", combo: 0 }, whenSel: { date: null, min: 600 },
  mode: "go", goDate: "20261201", planT: 0.2, endAt: 700, t: 1, view: { x: -120, y: -40, k: 2 }, screen: 1, savedAt: now - 1000,
};

describe("parseSession", () => {
  it("restores a valid session", () => {
    const s = parseSession(JSON.stringify(good), now)!;
    expect(s.od).toEqual({ from: "BIN", to: "TAU" });
    expect(s.mode).toBe("go");
    expect(s.view).toEqual({ x: -120, y: -40, k: 2 });
    expect(s.endAt).toBe(700);
  });
  it("drops a session older than the limit, or garbage", () => {
    expect(parseSession(JSON.stringify({ ...good, savedAt: now - SESSION_MAX_AGE - 1 }), now)).toBeNull();
    expect(parseSession("{not json", now)).toBeNull();
    expect(parseSession(null, now)).toBeNull();
  });
  it("drops invalid parts and never restores a trip without a picked trip", () => {
    const s = parseSession(JSON.stringify({ ...good, pick: null, od: { from: "<x>", to: 3 }, t: 7, view: { x: 1 } }), now)!;
    expect(s.mode).toBe("plan");
    expect(s.goDate).toBeNull();
    expect(s.od).toEqual({ from: null, to: null });
    expect(s.t).toBe(1);
    expect(s.view).toBeNull();
  });
});
