import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Basemap, Network, Place, Tracks } from "./data/types";
import { loadData } from "./data/load";
import { loadTimetable, type Timetable } from "./data/timetable";
import { changeCombos, comboWith, legsVia, MAX_CHANGES, planDay, preferredCombo, type Leg } from "./core/journeys";
import { NetGraph, NO_LINE_COLOR, optionsOf, pieceShape, pointAlong, routeOf, snapToRoute } from "./core/route";
import { addRecent, loadPlanner, nextOd, removeRecent, savePlanner, toggleSaved, type Od } from "./core/planner";
import { loadSession, saveSession, type View } from "./core/session";
import { daysBetween, fmtDur, fmtTime, israelNow } from "./core/time";
import { easeInOut } from "./core/geometry";
import { MapView, type MapHandle } from "./map/MapView";
import type { MapJourney, MapMe } from "./map/NetworkMap";
import { SettingsMenu } from "./ui/SettingsMenu";
import { OdFields, Planner, type Pick } from "./ui/Planner";
import { Favorites } from "./ui/Favorites";
import { PageNav, type Screen } from "./ui/PageNav";
import { JourneyPanel } from "./ui/JourneyPanel";
import { loadSettings, saveSettings, type Settings } from "./core/settings";

/** Demo: `?simulate=20` in the address makes a started trip move a fake position from start to destination in 20 s
 * (after the slider's glide), with the clock running from departure to arrival. For screen recordings only;
 * without it the app uses the real location. */
const SIMULATE = (() => { const v = new URLSearchParams(location.search).get("simulate"); return v === null ? 0 : Math.max(5, +v || 20); })();

/** Metres from the route beyond which the marker is drawn hollow. */
const FAR = 1000;

export default function App() {
  const [data, setData] = useState<{ network: Network; basemap: Basemap; tracks: Tracks; places: Place[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tt, setTt] = useState<Timetable | null>(null);
  const [ttError, setTtError] = useState<string | null>(null);
  // the session kept across a reload or an accidentally closed app (stations, trip, slider, map view, page)
  const [restored] = useState(() => loadSession());
  const [t, setT] = useState(restored?.t ?? 0);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [store, setStore] = useState(loadPlanner);
  const [od, setOd] = useState<Od>(restored?.od ?? { from: null, to: null });
  const [pick, setPick] = useState<Pick | null>(restored?.pick ?? null);
  const [mode, setMode] = useState<"plan" | "go">(restored?.mode ?? "plan");
  const [now, setNow] = useState(() => israelNow());
  const [pos, setPos] = useState<{ lon: number; lat: number } | null>(null);
  // Pages. Phone: 1 map, 2 favourites, 3 trips (replaced by the trip in progress after the start button); each
  // its own screen, opened from the buttons in the header, and the map shows the current selection, options or
  // trip. Desktop: the map is always visible; the side panel shows the favourites while nothing is selected and
  // the trips once a station is picked.
  const desktop = useDesktop();
  const [screen, setScreen] = useState<Screen>(restored?.screen ?? 1);
  // counts up when trips for newly selected stations are ready, to make the timetable button pulse (phone)
  const [pulse, setPulse] = useState(0);
  // day and time the trip list is for; null = today / now
  // arrive: the time is an arrival time ("arrive by"), not a departure time
  const [whenSel, setWhenSel] = useState<{ date: string | null; min: number | null; arrive?: boolean }>(() => {
    const w = restored?.whenSel, today = israelNow().date;
    // a chosen day that has passed is dropped (with its time)
    return w && (w.date === null || w.date >= today) ? w : { date: null, min: null, arrive: false };
  });
  // the list's day; frozen during a journey so passing midnight doesn't drop the journey
  const [goDate, setGoDate] = useState<string | null>(restored?.goDate ?? null);
  const listDate = goDate ?? whenSel.date ?? now.date;
  const when = { date: listDate, min: whenSel.min ?? now.min, isNow: whenSel.date === null && whenSel.min === null, arrive: !!whenSel.arrive };
  const anim = useRef(0);
  const sim = useRef(0);
  const [simMin, setSimMin] = useState<number | null>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const asideRef = useRef<HTMLElement>(null);
  // A sideways swipe on a page must not reach the browser, which would treat it as "back" and leave the app.
  // (React's touch listeners are passive, so this one is added directly.)
  useEffect(() => {
    const a = asideRef.current;
    if (!a) return;
    const move = (e: TouchEvent) => {
      const st = swipe.current, t0 = e.touches[0];
      if (st && t0 && Math.abs(t0.clientX - st.x) > Math.abs(t0.clientY - st.y)) e.preventDefault();
    };
    a.addEventListener("touchmove", move, { passive: false });
    return () => a.removeEventListener("touchmove", move);
  });
  const mapRef = useRef<MapHandle>(null);
  const planT = useRef(restored?.planT ?? 0);
  // the slider's value for callbacks (the GPS callback below)
  const tNow = useRef(t);
  tNow.current = t;
  // a trip has started and the glide to the geographic view waits for the first position: if location is not
  // allowed, the map stays as it was (the permission prompt would otherwise hide the glide)
  const glideOnFix = useRef(false);
  const endAt = useRef<number | null>(restored?.endAt ?? null); // when a trip in progress ends by itself (minutes, the trip's day)
  const view = useRef<View | null>(restored?.view ?? null); // the map's zoom and pan, kept with the session
  const keepView = useRef(!!restored?.view); // a restored view is not replaced by the first automatic framing
  // whether the page can be seen (not in the background, screen not off)
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    const on = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  const lastPiece = useRef(0);

  // Load once; a second run of this effect (React dev mode runs effects twice) must not replace the data.
  useEffect(() => {
    let cancelled = false;
    loadData().then((d) => { if (!cancelled) setData(d); }).catch((e) => { if (!cancelled) setError(String(e)); });
    loadTimetable().then((d) => { if (!cancelled) setTt(d); }).catch((e) => { if (!cancelled) setTtError(String(e.message ?? e)); });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => saveSettings(settings), [settings]);
  useEffect(() => savePlanner(store), [store]);
  useEffect(() => { const id = setInterval(() => setNow(israelNow()), 15000); return () => clearInterval(id); }, []);

  const graph = useMemo(() => (data ? new NetGraph(data.network) : null), [data]);
  // the colour of a train's line, for the list (the map uses the same)
  const legColor = useCallback((g: Leg) => (graph ? graph.trainColor(g) : NO_LINE_COLOR), [graph]);
  const stById = useMemo(() => new Map((data?.network.stations ?? []).map((s) => [s.id, s])), [data]);
  const name = useCallback((id: string) => {
    const s = stById.get(id);
    return s ? (settings.lang === "he" ? s.name_he : s.name) : id;
  }, [stById, settings.lang]);
  // stations trains call at (the closed ones are only on the map)
  const served = useMemo(() => {
    if (!data) return [];
    const ids = tt ? new Set(tt.trips.flatMap((x) => x.st.map((s) => s[0]))) : null;
    return data.network.stations.filter((s) => (ids ? ids.has(s.id) : !s.name.includes("(closed)")));
  }, [data, tt]);

  // ----- planning -----
  // no limit on changes: the search stops by itself, and the Pareto filter and the no-loop rule drop needless ones
  const opt = useMemo(() => ({ maxChanges: MAX_CHANGES, minChange: settings.minChange, maxWait: settings.maxWait }), [settings.minChange, settings.maxWait]);
  const day = useMemo(() => (tt && od.from && od.to && od.from !== od.to ? planDay(tt, listDate, od.from, od.to, opt) : null), [tt, listDate, od.from, od.to, opt]);
  const journey = useMemo(() => (pick && day && day.ymd === pick.ymd ? day.journeys.find((j) => j.key === pick.key) ?? null : null), [pick, day]);
  const combos = useMemo(() => (journey ? changeCombos(journey, opt.minChange, opt.maxWait) : []), [journey, opt.minChange, opt.maxWait]);
  const prefKey = `${od.from}>${od.to}`;
  const combo = pick && journey ? (pick.combo >= 0 ? pick.combo : preferredCombo(combos, store.prefs[prefKey])) : 0;
  const legs = useMemo(() => (journey ? legsVia(journey, combos[combo] ?? []) : null), [journey, combos, combo]);
  const route = useMemo(() => (legs && graph ? routeOf(graph, legs) : null), [legs, graph]);
  const mapJourney = useMemo<MapJourney | null>(() => route && legs && od.from && od.to
    ? { ...route, key: [od.from, od.to, ...legs.slice(1).map((g) => g.run.st[g.i])] } : null, [route, legs, od.from, od.to]);
  // before a trip is picked: all the ways the listed journeys go, from the timetable (not from the printed lines)
  const options = useMemo<MapJourney | null>(() => {
    if (pick || !day || !graph || !od.from || !od.to) return null;
    const all = day.journeys;
    if (!all.length) return null;
    const legsOf = (j: (typeof all)[number]) => {
      const c = changeCombos(j, opt.minChange, opt.maxWait);
      return legsVia(j, c[preferredCombo(c, store.prefs[prefKey])] ?? []);
    };
    const o = optionsOf(graph, all.map(legsOf));
    return { ...o, key: [od.from, od.to, ...o.changes], colorBy: "line" };
  }, [pick, day, graph, od.from, od.to, store.prefs, prefKey, opt.minChange, opt.maxWait]);
  const shapes = useMemo(() => (route && data ? route.pieces.map((p) => pieceShape(data.network, data.tracks, p)) : null), [route, data]);

  const changeOd = (next: Od) => { setOd(next); setPick(null); };
  /** Opening a favourite: a deliberate choice of both stations, so on the phone the trips page opens. (A tap on
   *  the map does not open it: the rider stays on the map to check the choice, and the timetable button pulses.) */
  const chooseOd = (next: Od) => { changeOd(next); if (next.from && next.to && next.from !== next.to) setScreen(3); };
  const readyKey = mode === "plan" && day && od.from && od.to ? `${od.from}>${od.to}` : null;
  useEffect(() => {
    if (readyKey && !desktop && screen !== 3) setPulse((n) => n + 1);
  }, [readyKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (screen === 3) setPulse(0); }, [screen]); // seen: no pulse when coming back to another page
  /** Move the slider smoothly to `to` (used when a journey starts). */
  const glide = (from: number, to: number, ms = 2500) => {
    cancelAnimationFrame(anim.current);
    const t0 = performance.now();
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / ms);
      setT(from + (to - from) * easeInOut(u));
      if (u < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  };
  const onSlot = (slot: number, station: string) => {
    const c = comboWith(combos, combo, slot, station);
    setPick((p) => (p ? { ...p, combo: c } : p));
    setStore((s) => ({ ...s, prefs: { ...s.prefs, [prefKey]: (combos[c] ?? []).map((x) => x.station) } }));
  };

  // ----- journey mode -----
  const go = () => {
    if (!legs || !pick) return;
    // the trip ends by itself AUTO_END_MIN after its scheduled arrival (if that is still ahead), so a forgotten
    // trip does not keep the GPS running
    const lastLeg = legs[legs.length - 1], arrRel = lastLeg.run.arr[lastLeg.j];
    const nowRel0 = now.min - 1440 * daysBetween(now.date, pick.ymd);
    endAt.current = nowRel0 < arrRel + AUTO_END_MIN ? arrRel + AUTO_END_MIN : null;
    planT.current = t;
    setGoDate(listDate);
    setMode("go");
    if (!desktop) setScreen(1); // phone: the map page, where the marker moves
    lastPiece.current = 0;
    setPos(null);
    // on route, slowly to the geographic view: once the first position is in (see the GPS effect below)
    glideOnFix.current = !SIMULATE;
    if (SIMULATE) glide(t, 1);
    if (SIMULATE && shapes) {
      // demo: move along the route once the glide to 100% has finished
      const dep = legs[0].run.dep[legs[0].i], last = legs[legs.length - 1], arr = last.run.arr[last.j];
      const t0 = performance.now() + 2700, ms = SIMULATE * 1000;
      setSimMin(dep);
      const step = (nowT: number) => {
        const u = Math.max(0, Math.min(1, (nowT - t0) / ms));
        const [lon, lat] = pointAlong(shapes, u);
        setPos({ lon, lat });
        setSimMin(dep + u * (arr - dep));
        if (u < 1) sim.current = requestAnimationFrame(step);
      };
      sim.current = requestAnimationFrame(step);
      return;
    }
    // the GPS itself is started by the effect below, while the map can be seen
  };
  const end = () => {
    cancelAnimationFrame(anim.current); cancelAnimationFrame(sim.current); setSimMin(null);
    glideOnFix.current = false;
    endAt.current = null; setPos(null); setMode("plan"); setGoDate(null); setT(planT.current);
  };
  // The GPS runs only during a trip and only while the map can be seen: not with the page in the background or the
  // screen off, and on the phone not on the favourites or timetable page. The location is used on this device
  // only and never stored. When it stops, the marker goes (no stale position is shown).
  const tracking = mode === "go" && !SIMULATE && visible && (desktop || screen === 1);
  useEffect(() => {
    if (!tracking || !navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        if (glideOnFix.current) {
          // location allowed and found: now glide to the geographic view; the map keeps the whole trip framed all
          // the way, unless the user has zoomed or panned
          glideOnFix.current = false;
          glide(tNow.current, 1);
        }
        setPos({ lon: p.coords.longitude, lat: p.coords.latitude });
      },
      () => setPos(null), // no position: the timetable still works, without the marker
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 },
    );
    return () => { navigator.geolocation.clearWatch(id); setPos(null); };
  }, [tracking]);
  // a trip whose scheduled arrival is AUTO_END_MIN behind ends by itself
  useEffect(() => {
    if (mode !== "go" || SIMULATE || endAt.current === null || !pick) return;
    if (now.min - 1440 * daysBetween(now.date, pick.ymd) > endAt.current) end();
  }, [mode, now, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  // frame the journey as it will look at the end of the glide (and after the screen's new size on phones)
  useEffect(() => {
    if (keepView.current) { keepView.current = false; return; }
    if (mode !== "go") { mapRef.current?.resetZoom(); return; }
    // frame the trip for the view it is shown in now (the glide, if it comes, frames it again)
    const id = setTimeout(() => mapRef.current?.fitJourney(tNow.current), 150);
    return () => clearTimeout(id);
  }, [mode]);

  const snap = useMemo(() => {
    if (mode !== "go" || !pos || !shapes) return null;
    const s = snapToRoute(shapes, pos.lon, pos.lat, lastPiece.current);
    if (s) lastPiece.current = s.piece;
    return s;
  }, [mode, pos, shapes]);

  const live = useMemo(() => {
    if (mode !== "go" || !legs || !route || !pick) return null;
    // the journey's times count from midnight of its own day
    const nowRel = simMin ?? now.min - 1440 * daysBetween(now.date, pick.ymd); // (simMin: demo clock)
    const timeLeg = Math.max(0, legs.findIndex((g) => g.run.arr[g.j] > nowRel));
    const leg = snap ? route.pieces[snap.piece].leg : timeLeg;
    // a countdown while it is ahead; once the scheduled time has passed, just the time
    const when = (m: number) => (m - nowRel >= 1 ? `in ${fmtDur(m - nowRel)}` : `at ${fmtTime(m)}`);
    const last = legs[legs.length - 1], g = legs[leg];
    // only the next action: the next change, or else the arrival
    return leg < legs.length - 1
      ? { leg, what: `Change at ${name(g.run.st[g.j])}`, when: when(g.run.arr[g.j]) }
      : { leg, what: `Arrive at ${name(last.run.st[last.j])}`, when: when(last.run.arr[last.j]) };
  }, [mode, legs, route, pick, now, snap, name, simMin]);

  const me = useMemo<MapMe | null>(() => (snap && live
    ? { piece: snap.piece, frac: snap.frac, far: snap.dist > FAR, what: live.what, when: live.when } : null), [snap, live]);

  const selection = useMemo(() => [od.from, od.to].filter((x): x is string => !!x), [od]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !(e.target instanceof HTMLInputElement)) clear(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /** The ✕ on the map, ↺, Esc or a double tap on empty space undo the latest step: unpick the trip, else clear
   * the selected stations. A trip in progress is never ended this way, only with its Stop button. */
  function clear() {
    if (mode === "go") return;
    if (pick) setPick(null);
    else changeOd({ from: null, to: null });
  }

  // ----- keep the session (see core/session.ts) -----
  // written shortly after a change (the slider and the map move many times a second), and at once when the page
  // goes to the background, since a phone may close it there without warning
  const persist = useRef(() => {});
  persist.current = () => saveSession({ od, pick, whenSel, mode, goDate, planT: planT.current, endAt: endAt.current, t, view: view.current, screen });
  const saveTimer = useRef(0);
  const persistSoon = () => { clearTimeout(saveTimer.current); saveTimer.current = window.setTimeout(() => persist.current(), 400); };
  useEffect(persistSoon, [od, pick, whenSel, mode, goDate, t, screen]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!visible) persist.current(); }, [visible]);
  useEffect(() => {
    const out = () => persist.current();
    window.addEventListener("pagehide", out);
    return () => window.removeEventListener("pagehide", out);
  }, []);
  // a restored trip that is not in the (possibly newer) timetable any more is dropped
  useEffect(() => {
    if (!tt || !day || !pick || journey) return;
    setPick(null);
    if (mode === "go") { setMode("plan"); setGoDate(null); endAt.current = null; }
  }, [tt, day, pick, journey]); // eslint-disable-line react-hooks/exhaustive-deps

  // History: a search counts once its timetable has been shown. On the phone that is opening the timetable page;
  // on the desktop the list shows as soon as both stations are set, so it counts after 2 s on screen (a wrong
  // pick changed at once does not).
  // (before the early returns below: hooks run on every render)
  const ttPage = desktop ? mode === "go" || !!od.from || !!od.to : screen === 3;
  const shownKey = ttPage && od.from && od.to && od.from !== od.to && day ? `${od.from}>${od.to}` : null;
  useEffect(() => {
    if (!shownKey) return;
    const [from, to] = shownKey.split(">");
    const id = setTimeout(() => setStore((s) => addRecent(s, { from, to })), desktop ? 2000 : 0);
    return () => clearTimeout(id);
  }, [shownKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <div className="status">Could not load data: {error}</div>;
  if (!data) return <div className="status">Loading…</div>;

  const setSlider = (v: number) => { cancelAnimationFrame(anim.current); glideOnFix.current = false; setT(v); };
  const complete = !!od.from && !!od.to;
  const odProps = { od, onOd: chooseOd, stations: served, name, store, onToggleSaved: () => setStore((s) => toggleSaved(s, od)) };
  // desktop: favourites until a station is picked, then the trips (and the trip in progress)
  const page: Screen = desktop ? (mode === "go" || od.from || od.to ? 3 : 2) : screen;
  const favProps = {
    store, name,
    onRemove: (a: string, b: string) => setStore((s) => toggleSaved(s, { from: a, to: b })),
    onStar: (r: Od) => setStore((s) => toggleSaved(s, r)),
    onForget: (r: Od) => setStore((s) => removeRecent(s, r)),
  };
  const pages: { s: Screen; label: string }[] = [{ s: 2, label: "Favourites" }, { s: 1, label: "Map" },
    { s: 3, label: mode === "go" ? "Trip in progress" : "Timetable" }];
  // phone: swipe left/right on a page (not on the map, where dragging pans) to go to the next/previous page
  const onSwipeEnd = (x: number, y: number) => {
    const st = swipe.current; swipe.current = null;
    if (desktop || !st || Math.abs(x - st.x) < 70 || Math.abs(x - st.x) < 2 * Math.abs(y - st.y)) return;
    const order = pages.map((g) => g.s), i = order.indexOf(page);
    const next = order[i + (x < st.x ? 1 : -1)];
    if (next) setScreen(next);
  };
  const chip = mode === "go" ? "Trip in progress" : od.from || od.to ? `${od.from ? name(od.from) : "…"} → ${od.to ? name(od.to) : "…"}` : null;

  return (
    <div className={"app" + (mode === "go" ? " go" : "")} data-page={page}
      // the panels (fields, favourites, trip list, trip in progress, settings) scale their text with the label size
      // setting (10 px = 1×), within limits that keep it readable
      style={{ ["--ui-k" as string]: String(Math.max(0.8, Math.min(1.6, settings.size / 10))) }}>
      <header>
        <div className="brand"><img className="logo" src="/favicon.svg" alt="" width="28" height="28" /><b>Israil</b><span>the map ⇄ the track</span></div>
        <div className="hdr-btns">
          {/* undo the latest step: unpick the trip, else clear the stations (not during a trip) */}
          <button className="undo" onClick={clear} disabled={!chip || mode === "go"}
            aria-label={pick ? "Unpick the trip" : "Clear the selected stations"}
            title={pick ? "Unpick the trip" : "Clear the stations"}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M4 4v6h6M4.6 15a8 8 0 1 0 1.9-8.3L4 10" /></svg>
          </button>
          {!desktop && <PageNav page={page} items={pages} onPage={setScreen} pulse={pulse} />}
          <SettingsMenu settings={settings} onChange={setSettings} />
        </div>
      </header>
      <aside ref={asideRef} onTouchStart={(e) => { swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
        onTouchEnd={(e) => onSwipeEnd(e.changedTouches[0].clientX, e.changedTouches[0].clientY)}>
        {page === 2 && desktop ? (
          <>
            <OdFields {...odProps} onOd={changeOd} />
            <Favorites {...favProps} onOpen={changeOd} />
          </>
        ) : page === 2 ? (
          <Favorites {...favProps} onOpen={chooseOd} />
        ) : mode === "go" && legs && live && pick && page === 3 ? (
          <JourneyPanel ymd={pick.ymd} legs={legs} name={name} leg={live.leg} onEnd={end} color={legColor} />
        ) : page === 3 ? (
          <Planner {...odProps} onOd={changeOd}
            day={complete ? day : null} ttError={ttError} opt={opt} feedStart={tt?.feed.start ?? null} feedEnd={tt?.feed.end ?? null}
            feedPublished={tt?.feed.published ?? null} now={now} when={when}
            onWhen={(date, min, arrive = false) => { setWhenSel({ date: date === now.date ? null : date, min, arrive }); setPick(null); }}
            pick={pick && { ...pick, combo }} onPick={setPick} combos={combos} onSlot={onSlot} legs={legs} onGo={go} color={legColor} />
        ) : null}
        <div className="credit">© 2026 Peter Bak · <a href="https://visualanalytics.co.il" target="_blank" rel="noopener">VisualAnalytics</a></div>
      </aside>
      <main className={t >= 1 ? "geo" : "schem"}>
        <MapView ref={mapRef} network={data.network} basemap={data.basemap} tracks={data.tracks} places={data.places} t={t} size={settings.size} lang={settings.lang}
          selection={selection} journey={mapJourney ?? options} me={mode === "go" ? me : null}
          onStation={(id) => { if (mode === "plan") changeOd(nextOd(od, id)); }}
          onBackground={clear} initialView={restored?.view} onView={(v) => { view.current = v; persistSoon(); }} />
        <div className="morph">
          <span>Schematic</span>
          <input type="range" min={0} max={100} step={1} value={Math.round(t * 100)} aria-label="Schematic to geographic"
            style={{ ["--pct" as string]: `${Math.round(t * 100)}%` }}
            onChange={(e) => setSlider(+e.target.value / 100)} />
          <span>Geographic</span>
          <b className="pct">{Math.round(t * 100)}%</b>
        </div>
        {mode === "go" ? (
          // a trip in progress ends only with Stop (not with a double tap, ↺ or Esc)
          <div className="sel-chip go">
            <span>Trip in progress</span>
            <button className="stop" onClick={end} aria-label="Stop the trip"><i aria-hidden="true" />Stop</button>
          </div>
        ) : chip && (
          <button className="sel-chip" onClick={clear} title="Clear (or double-tap empty map space)"
            aria-label={pick ? "Unpick the trip" : "Clear the selected stations"}>
            <span>{chip}{journey ? ` · ${fmtTime(journey.dep)}` : ""}</span><b aria-hidden="true">✕</b>
          </button>
        )}
        {/* Credits for what is on screen: the Israel Railways lines map (their permission of 6 Dec 2026 asks for
            "© רכבת ישראל") whenever its layout shows, before 100%; OpenStreetMap (its licence requires it) whenever
            the real track shows, after 0% */}
        {(t < 1 || Object.keys(data.tracks.segments).length > 0) && (
          <div className="attrib">
            {t < 1 && <span>Lines map © <bdi lang="he">רכבת ישראל</bdi> Israel Railways</span>}
            {t < 1 && t > 0 && Object.keys(data.tracks.segments).length > 0 && <span> · </span>}
            {t > 0 && Object.keys(data.tracks.segments).length > 0 && (
              <span>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors</span>
            )}
          </div>
        )}
        <div className="zoom">
          {/* during a trip, while the marker is shown: centre the map on it, keeping the zoom */}
          {mode === "go" && me && (
            <button className="recenter" aria-label="Centre on my position" title="Centre on my position" onClick={() => mapRef.current?.centerOnMe()}>
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="12" cy="12" r="6.5" /><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
              </svg>
            </button>
          )}
          <button aria-label="Zoom in" onClick={() => mapRef.current?.zoomBy(2)}>+</button>
          <button aria-label="Zoom out" onClick={() => mapRef.current?.zoomBy(0.5)}>−</button>
        </div>
      </main>
    </div>
  );
}

/** Minutes after the scheduled arrival at which a trip in progress ends by itself (trains can be late). */
const AUTO_END_MIN = 30;
const DESKTOP = "(min-width: 761px)";
/** True on wide screens (the map and a side panel side by side). */
function useDesktop() {
  const [d, setD] = useState(() => window.matchMedia(DESKTOP).matches);
  useEffect(() => {
    const m = window.matchMedia(DESKTOP), on = () => setD(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return d;
}
