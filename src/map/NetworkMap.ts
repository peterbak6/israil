import { select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import type { Basemap, Lang, Line, Network, Place, Ring, Station, Tracks } from "../data/types";
import { fitter, lerp, project, resample, type Box, type Pt } from "../core/geometry";
import { blockAt, labelLines, placeCities, placeGeographic, placementOrder, schematicLabelRefs, type LabelBlock, type LabelStyle } from "../core/labels";
import { NO_LINE_COLOR, type Piece } from "../core/route";

const NS = "http://www.w3.org/2000/svg";
/** Most zoom: three doubling steps from the full view (1x, 2x, 4x, 8x). */
export const ZOOM_MAX = 8;
const el = <K extends keyof SVGElementTagNameMap>(tag: K, cls?: string, parent?: Element) => {
  const e = document.createElementNS(NS, tag);
  if (cls) e.setAttribute("class", cls);
  parent?.appendChild(e);
  return e;
};
const pts = (ps: Pt[]) => ps.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ");

/** Points per station-to-station segment, on both the schematic and the geographic side. */
export const SEGMENT_POINTS = 64;
/** A stretch of a line between two of its stops (indices into line.stops). */
type Span = { line: string; i0: number; i1: number };

/** A journey to draw: map pieces in riding order, the stations the trains stop at, and the stations to stress
 * (origin, destination, changes). */
export type MapJourney = {
  pieces: Piece[]; stops: string[]; legColor: string[]; key: string[];
  /** "train": one picked journey, each train in its line's colour. "line": all connection options, each map
   *  segment in its line's colour. */
  colorBy?: "train" | "line";
};
/** The user's position snapped to the journey (piece index, share of that piece's length), with the text shown
 * under the marker. `far`: the real position is far from the route, so the marker is drawn hollow. */
export type MapMe = { piece: number; frac: number; far: boolean; what: string; when: string };
type RouteSpan = { line: string | null; i0: number; i1: number; a?: string; b?: string };

/** What is highlighted. Selected stations always stay visible on top of this. */
type Focus = { segs: Set<string>; dots: Set<string>; labels: Set<string>; links: Set<string>; route?: boolean } | null;

export interface MapCallbacks {
  /** a station dot was clicked/tapped */
  onStation(id: string): void;
  /** empty map was clicked/tapped */
  onBackground(): void;
  /** the map was zoomed or panned (to keep the view across a reload) */
  onView?(v: { x: number; y: number; k: number }): void;
}

/**
 * Imperative SVG controller for the network. React owns the controls; this class owns the map so
 * the slider can update ~240 elements per frame without React re-rendering.
 *
 * Positions: every dot has a schematic position A and a geographic position B (both fitted to the
 * viewport). At slider value t it is drawn at lerp(A, B, t), then the zoom transform is applied to
 * the position only, so dots, lines and labels keep their pixel size when zooming.
 *
 * Lines: each segment between two consecutive stops is resampled to SEGMENT_POINTS points twice:
 * along the schematic straight line, and along the real track (or a straight line where no track
 * geometry exists). Point k moves linearly from its schematic to its geographic position.
 */
export class NetworkMap {
  private svg: SVGSVGElement;
  private g: Record<string, SVGGElement> = {};
  private tip: HTMLDivElement;
  private zoomer: ZoomBehavior<SVGSVGElement, unknown>;
  private view: ZoomTransform = zoomIdentity;
  /** What the view is framed on while the user has not zoomed or panned: the whole network ("all", also when
   *  the map opens) or the journey ("journey", see fitJourney). While set, every change of the slider or of the
   *  map's size frames it again for the new layout; a zoom or pan by the user clears it. */
  private autoFit: "all" | "journey" | null = "all";
  private A = new Map<string, Pt>();
  private B = new Map<string, Pt>();
  private t = 0;
  private fs = 10;
  private lang: Lang = "en";
  private labelsOn = true;
  private sel: string[] = [];
  private hoverFocus: Focus = null;
  private st: Map<string, Station>;
  private refs: ReturnType<typeof schematicLabelRefs>;
  private order: string[];
  private dotEls = new Map<string, SVGCircleElement>();
  private segEls: [SVGPolylineElement, Span][] = [];
  private hitEls: [SVGPolylineElement, Span][] = [];
  /** per line, per segment: resampled schematic and geographic points */
  private segGeom = new Map<string, { sch: Pt[]; geo: Pt[] }[]>();
  private linkEls: [SVGPolylineElement[], string[], string][] = [];
  private lblEls = new Map<string, SVGTextElement>();
  private routeEls: [SVGPolylineElement, RouteSpan][] = [];
  /** short bars joining the two dots used where a journey moves between map lines (e.g. at a change) */
  private xferEls: [SVGPolylineElement[], string, string][] = [];
  private journey: MapJourney | null = null;
  private me: MapMe | null = null;
  private meEl!: SVGPathElement;
  private meLbl: HTMLDivElement;
  /** one dot per station, for placing chords */
  private stationCopy = new Map<string, string>();
  private geoCache: { key: string; blocks: Map<string, LabelBlock> } = { key: "", blocks: new Map() };
  /** label widths measured with the real SVG text (canvas measurement can differ slightly) */
  private textW = new Map<string, number>();
  /** city/town points in fitted geographic coordinates (pre-zoom) */
  private placeXY: Pt[] = [];
  private cityKey = "";
  /** centre of the drawn network at the current slider value (pre-zoom): panning keeps it on screen */
  // each label's box relative to its station's dot, in screen pixels (labels keep their size when zooming); from the
  // last drawing, used by the pan limit
  private lblExt = new Map<string, { copy: string; l: number; r: number; t: number; b: number }>();
  private lastBgTap = { t: 0, x: 0, y: 0 };
  private dotXY = new Map<string, Pt>(); // each dot's screen position, as last drawn
  private panAnim = 0; // the glide of centerOnMe()
  private pillG!: SVGGElement; // black pills behind the selected stations' names
  private probe: SVGTextElement | null = null;
  private ro: ResizeObserver;

  constructor(private host: HTMLElement, private net: Network, private base: Basemap, private tracks: Tracks,
    private places: Place[], private cb: MapCallbacks) {
    this.st = new Map(net.stations.map((s) => [s.id, s]));
    this.refs = schematicLabelRefs(net);
    this.order = placementOrder(net);
    this.svg = el("svg", "map");
    host.appendChild(this.svg);
    for (const name of ["land", "cities", "net", "labels"]) this.g[name] = el("g", name, this.svg);
    for (const name of ["segs", "hits", "route", "links", "dots", "me"]) this.g[name] = el("g", name, this.g.net);
    for (const c of net.copies) if (!this.stationCopy.has(c.station)) this.stationCopy.set(c.station, c.id);
    // position marker: a triangle with a concave base, pointing up before rotation
    this.meEl = el("path", "me-arrow", this.g.me);
    this.meEl.setAttribute("d", "M0,-12 L9,10 L0,5 L-9,10 Z");
    this.tip = document.createElement("div");
    this.tip.className = "tip";
    host.appendChild(this.tip);
    this.meLbl = document.createElement("div");
    this.meLbl.className = "me-lbl";
    host.appendChild(this.meLbl);
    this.build();

    // Zoom: three steps (1x, 2x, 4x, 8x). Panning stops where the network's edge reaches the screen's edge (see constrain()).
    this.zoomer = zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, ZOOM_MAX])
      .clickDistance(5)
      .constrain((tr) => this.constrain(tr))
      .on("zoom", (ev) => { if (ev.sourceEvent) this.autoFit = null; this.view = ev.transform; this.render(); this.cb.onView?.({ x: ev.transform.x, y: ev.transform.y, k: ev.transform.k }); });
    select(this.svg).call(this.zoomer).on("dblclick.zoom", null); // double click/tap is used to clear, not to zoom
    // A tap picks the nearest station within reach of a finger (a dot, or the bar joining a station's dots), even
    // when it lands on a line; only a tap with no station near reaches the lines and the empty map. Labels pick
    // their own station. (Dragging to pan does not get here: d3-zoom swallows the click after a drag.)
    this.svg.addEventListener("click", (ev) => {
      if ((ev.target as Element).closest?.(".lbl")) return;
      const id = this.stationAt(ev);
      if (!id) return;
      ev.stopPropagation(); // the station wins over the line or dot under the pointer
      if ((ev as PointerEvent).pointerType !== "mouse") this.hoverStation(id, ev);
      this.cb.onStation(id);
    }, true);
    // A single tap on empty map space does nothing (it was too easy to clear a selection by accident);
    // a double tap or double click there clears it.
    this.svg.addEventListener("click", (ev) => {
      const c = (ev.target as Element).classList;
      const onStation = c.contains("dot") || c.contains("hit") || !!(ev.target as Element).closest?.(".lbl");
      if (onStation) return;
      this.hideTip();
      const last = this.lastBgTap, now = performance.now();
      if (now - last.t < 400 && Math.hypot(ev.clientX - last.x, ev.clientY - last.y) < 30) {
        this.lastBgTap = { t: 0, x: 0, y: 0 };
        this.cb.onBackground();
      } else this.lastBgTap = { t: now, x: ev.clientX, y: ev.clientY };
    });

    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(host);
    this.layout();
    // the labels' sizes are known after the first drawing: frame again with them
    requestAnimationFrame(() => this.refit());
  }

  destroy() { this.ro.disconnect(); this.svg.remove(); this.tip.remove(); this.meLbl.remove(); }

  // ---------- public API ----------
  setT(t: number) {
    this.t = t;
    // keep the network or the journey framed as the layout morphs; otherwise keep the user's view, re-applying
    // the pan limit for the new box (both render)
    if (!this.refit()) select(this.svg).call(this.zoomer.transform, this.view);
  }
  setSize(fs: number) {
    if (fs !== this.fs) this.textW.clear();
    this.fs = fs;
    const r = this.r();
    this.host.style.setProperty("--fs", fs + "px");
    this.host.style.setProperty("--lo", r * 1.7 + "px");
    this.host.style.setProperty("--li", r + "px");
    this.render();
  }
  setLang(lang: Lang | "off") {
    this.labelsOn = lang !== "off";
    if (lang !== "off") this.lang = lang;
    this.g.labels.style.display = this.labelsOn ? "" : "none";
    for (const s of this.net.stations) this.setLabelText(s);
    this.render();
  }
  setSelection(sel: string[]) {
    this.sel = sel;
    this.hideTip(); // a tap's tooltip should not stay up once the station is picked (phones)
    this.applyFocus();
    this.render();
  }
  /** Show one journey or the connection options; null goes back to the normal map. */
  setJourney(j: MapJourney | null) {
    this.journey = j;
    this.hideTip();
    this.buildRoute();
    this.applyFocus();
    this.render();
  }
  /** The position marker changes often (each GPS fix): only the marker and its label are redrawn. */
  setMe(m: MapMe | null) { this.me = m; this.drawMe(); }
  /** Zoom so the whole journey fills the free part of the view, as drawn at slider value `t`. The free part is
   *  below the bars over the top of the map (slider, trip bar) and above the credits line, both measured. */
  fitJourney(t = this.t) {
    const j = this.journey, w = this.host.clientWidth, h = this.host.clientHeight;
    if (!j || !this.A.size || !w || !h) return;
    const S = SEGMENT_POINTS - 1, ps: Pt[] = [];
    j.pieces.forEach((_, pi) => { for (const idx of [0, S / 2, S]) ps.push(this.routePoint(pi, idx, t)); });
    const xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const { top, bottom } = this.insets();
    // room around the route for the end stations' name labels
    const pad = 16 + 2.2 * this.fs;
    const k = Math.max(this.zoomer.scaleExtent()[0], Math.min(ZOOM_MAX, (w - 2 * pad) / (x1 - x0 || 1), (h - top - bottom - 2 * pad) / (y1 - y0 || 1)));
    const x = w / 2 - k * (x0 + x1) / 2, y = top + (h - top - bottom) / 2 - k * (y0 + y1) / 2;
    select(this.svg).call(this.zoomer.transform, zoomIdentity.translate(x, y).scale(k));
    this.autoFit = "journey";
  }
  /** Zoom so the whole network fills the free part of the view, as drawn at slider value `t`: all dots and
   *  labels in its height, all dots in its width. Names that stick out at the sides can be reached by panning
   *  (the pan limit includes the labels); fitting them in too would shrink a tall map on a narrow screen. */
  fitAll(t = this.t) {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!this.A.size || !w || !h) return;
    const { top, bottom } = this.insets(), m = 6, r = this.r() + 2;
    // every dot and label: a point of the layout plus its extent on the screen (labels keep their size when zooming)
    const items: [Pt, number, number, number, number][] = [];
    for (const c of this.net.copies) items.push([lerp(this.A.get(c.id)!, this.B.get(c.id)!, t), -r, r, -r, r]);
    if (this.labelsOn) for (const e of this.lblExt.values()) items.push([lerp(this.A.get(e.copy)!, this.B.get(e.copy)!, t), e.l, e.r, e.t, e.b]);
    const dots = this.net.copies.length; // the first items are the dots
    const span = (k: number, n = items.length) => {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let i = 0; i < n; i++) {
        const [p, l, rr, tt, b] = items[i];
        x0 = Math.min(x0, k * p[0] + l); x1 = Math.max(x1, k * p[0] + rr);
        y0 = Math.min(y0, k * p[1] + tt); y1 = Math.max(y1, k * p[1] + b);
      }
      return { x0, x1, y0, y1 };
    };
    const W = w - 2 * m, H = h - top - bottom - 2 * m;
    const fits = (k: number) => { const a = span(k), d = span(k, dots); return d.x1 - d.x0 <= W && a.y1 - a.y0 <= H; };
    // the largest zoom at which everything fits (the span grows with the zoom)
    let lo = 0.2, hi = ZOOM_MAX;
    if (fits(hi)) lo = hi;
    else for (let i = 0; i < 30; i++) { const k = (lo + hi) / 2; if (fits(k)) lo = k; else hi = k; }
    const k = lo, b = span(k);
    this.zoomer.scaleExtent([Math.min(1, k), ZOOM_MAX]);
    // centred: with labels sticking out at both sides, they stick out evenly
    const x = m + (W - (b.x1 - b.x0)) / 2 - b.x0, y = top + m + (H - (b.y1 - b.y0)) / 2 - b.y0;
    select(this.svg).call(this.zoomer.transform, zoomIdentity.translate(x, y).scale(k));
    this.autoFit = "all";
  }
  /** Frame again what the view is framed on, if the user has not taken over; true if it did. */
  private refit(): boolean {
    if (this.autoFit === "all") { this.fitAll(); return true; }
    if (this.autoFit === "journey" && this.journey) { this.fitJourney(); return true; }
    return false;
  }
  /** The bars over the top of the map (slider, trip bar) and the credits line at its foot, measured. */
  private insets() {
    const box = this.host.getBoundingClientRect(), wrap = this.host.parentElement;
    const edge = (sel: string, f: (r: DOMRect) => number) =>
      Array.from(wrap?.querySelectorAll(sel) ?? []).map((e) => f(e.getBoundingClientRect())).reduce((a, b) => Math.max(a, b), 0);
    return { top: Math.max(56, edge(".morph, .sel-chip", (r) => r.bottom - box.top)), bottom: edge(".attrib", (r) => box.bottom - r.top) };
  }
  zoomBy(k: number) { this.autoFit = null; select(this.svg).call(this.zoomer.scaleBy, k); }
  /** Back to the whole network, framed (and kept framed while the slider moves). */
  resetZoom() { this.fitAll(); }
  /** Restore a view (zoom and pan); the pan limit applies, so a view saved on another screen size is clamped. */
  setView(v: { x: number; y: number; k: number }) {
    this.autoFit = null; // a view the user left: kept, not framed again
    select(this.svg).call(this.zoomer.transform, zoomIdentity.translate(v.x, v.y).scale(Math.max(this.zoomer.scaleExtent()[0], Math.min(ZOOM_MAX, v.k))));
  }
  /** Pan so the position marker is in the middle of the map (below the slider bar), keeping the zoom; a short
   *  glide. The pan limit still applies, so near the network's edge the marker may stay off centre. */
  centerOnMe() {
    const m = this.me, w = this.host.clientWidth, h = this.host.clientHeight;
    if (!m || !this.journey?.pieces[m.piece] || !w || !h) return;
    this.autoFit = null;
    const q = this.routePoint(m.piece, m.frac * (SEGMENT_POINTS - 1)), k = this.view.k, TOP = 56;
    const x1 = w / 2 - k * q[0], y1 = TOP + (h - TOP) / 2 - k * q[1], x0 = this.view.x, y0 = this.view.y;
    const t0 = performance.now(), ms = 300;
    cancelAnimationFrame(this.panAnim);
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / ms), e = u * (2 - u); // ease out
      select(this.svg).call(this.zoomer.transform, zoomIdentity.translate(x0 + (x1 - x0) * e, y0 + (y1 - y0) * e).scale(k));
      if (u < 1) this.panAnim = requestAnimationFrame(step);
    };
    this.panAnim = requestAnimationFrame(step);
  }

  // ---------- construction ----------
  private r() { return this.fs * 0.43; }

  private build() {
    const { net } = this;
    for (const l of net.lines) {
      const span: Span = { line: l.id, i0: 0, i1: l.stops.length - 1 };
      const seg = el("polyline", "seg" + (l.inactive ? " inactive" : ""), this.g.segs);
      seg.setAttribute("stroke", l.color);
      seg.dataset.line = l.id;
      this.segEls.push([seg, span]);
      const hit = el("polyline", "hit", this.g.hits); // wide invisible copy, easy to hover or tap
      hit.addEventListener("pointerenter", (ev) => { if (ev.pointerType === "mouse") this.hoverLine(l, ev); });
      hit.addEventListener("pointermove", (ev) => this.moveTip(ev));
      hit.addEventListener("pointerleave", (ev) => { if (ev.pointerType === "mouse") this.unhover(); });
      hit.addEventListener("click", (ev) => this.hoverLine(l, ev));
      this.hitEls.push([hit, span]);
    }
    // Bars joining the dots of one station, ordered along their main axis.
    for (const s of net.stations) {
      const cs = net.copies.filter((c) => c.station === s.id);
      if (cs.length < 2) continue;
      const xs = cs.map((c) => c.sx), ys = cs.map((c) => c.sy);
      const byX = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys);
      const ids = [...cs].sort((a, b) => (byX ? a.sx - b.sx : a.sy - b.sy)).map((c) => c.id);
      const pair = ["link-o", "link-i"].map((cls) => { const e = el("polyline", cls, this.g.links); e.dataset.station = s.id; return e; });
      this.linkEls.push([pair, ids, s.id]);
    }
    for (const c of net.copies) {
      const d = el("circle", "dot", this.g.dots);
      Object.assign(d.dataset, { line: c.line, station: c.station, id: c.id });
      d.addEventListener("pointerenter", (ev) => { if (ev.pointerType === "mouse") this.hoverStation(c.station, ev); });
      d.addEventListener("pointerleave", (ev) => { if (ev.pointerType === "mouse") this.unhover(); });
      d.addEventListener("click", (ev) => {
        if ((ev as PointerEvent).pointerType !== "mouse") this.hoverStation(c.station, ev);
        this.cb.onStation(c.station);
      });
      this.dotEls.set(c.id, d);
    }
    this.pillG = el("g", "pills", this.g.labels) as SVGGElement; // first in the group, so below the names
    for (const s of net.stations) {
      const t = el("text", "lbl", this.g.labels);
      t.setAttribute("direction", "ltr");
      // a label selects and hovers its station, like the station's dots
      t.addEventListener("pointerenter", (ev) => { if (ev.pointerType === "mouse") this.hoverStation(s.id, ev); });
      t.addEventListener("pointerleave", (ev) => { if (ev.pointerType === "mouse") this.unhover(); });
      t.addEventListener("click", (ev) => {
        if ((ev as PointerEvent).pointerType !== "mouse") this.hoverStation(s.id, ev);
        this.cb.onStation(s.id);
      });
      this.lblEls.set(s.id, t);
      this.setLabelText(s);
    }
  }

  private setLabelText(s: Station) {
    const t = this.lblEls.get(s.id)!;
    t.textContent = "";
    for (const line of labelLines(s, this.lang)) el("tspan", undefined, t).textContent = line;
  }

  /** Fit schematic and geography into the current viewport; draw the basemap. */
  private layout() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.zoomer.extent([[0, 0], [w, h]]);
    this.textW.clear();
    const TOP = 56; // room for the slider bar drawn over the top of the map
    const fS = fitter(this.net.copies.map((c) => [c.sx, c.sy] as Pt), w, h, 28, TOP);
    const fG = fitter(this.net.stations.map((s) => project(s.lon, s.lat)), w, h, 28, TOP);
    for (const c of this.net.copies) {
      this.A.set(c.id, fS([c.sx, c.sy]));
      const s = this.st.get(c.station)!;
      this.B.set(c.id, fG(project(s.lon, s.lat)));
    }
    // Segment geometry: schematic straight line vs real track (straight where none is known).
    this.segGeom.clear();
    for (const l of this.net.lines) {
      const segs = [];
      for (let i = 1; i < l.stops.length; i++) {
        const a = l.stops[i - 1], b = l.stops[i];
        const ca = `${a}.${l.id}`, cb = `${b}.${l.id}`;
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        const tr = this.tracks.segments[key];
        const mid = tr ? (a < b ? tr.c : [...tr.c].reverse()).map(([lo, la]) => fG(project(lo, la))) : [];
        segs.push({
          sch: resample([this.A.get(ca)!, this.A.get(cb)!], SEGMENT_POINTS),
          geo: resample([this.B.get(ca)!, ...mid, this.B.get(cb)!], SEGMENT_POINTS),
        });
      }
      this.segGeom.set(l.id, segs);
    }
    this.placeXY = this.places.map((p) => fG(project(p.lon, p.lat)));
    this.cityKey = "";
    // frame again for the new size, or re-clamp the user's view to it
    if (!this.refit()) select(this.svg).call(this.zoomer.transform, this.view);
    const path = (r: Ring) => "M" + r.map(([lo, la]) => fG(project(lo, la)).map((v) => v.toFixed(1)).join(",")).join("L");
    const b = this.base;
    this.g.land.innerHTML =
      `<path class="landmass" d="${b.land.map((r) => path(r) + "Z").join("")}"/>` +
      `<path class="urban" d="${b.urban.map((r) => path(r) + "Z").join("")}"/>` +
      `<path class="river" d="${b.rivers.map(path).join("")}"/>` +
      `<path class="road minor" d="${b.roads.filter((r) => r.k !== "Major Highway").map((r) => path(r.c)).join("")}"/>` +
      `<path class="road" d="${b.roads.filter((r) => r.k === "Major Highway").map((r) => path(r.c)).join("")}"/>` +
      `<path class="lake" d="${b.lakes.map((r) => path(r) + "Z").join("")}"/>`;
    this.geoCache.key = "";
    this.render();
  }

  private buildRoute() {
    this.g.route.innerHTML = "";
    this.routeEls = [];
    this.xferEls = [];
    if (this.journey) {
      const j = this.journey, lineColor = new Map(this.net.lines.map((l) => [l.id, l.color]));
      if (j.colorBy === "line") {
        for (const p of j.pieces) {
          const e = el("polyline", "rt" + (p.line ? "" : " chord"), this.g.route);
          e.setAttribute("stroke", p.line ? lineColor.get(p.line)! : "#555");
          this.routeEls.push([e, p.line ? { line: p.line, i0: p.seg, i1: p.seg + 1 } : { line: null, i0: 0, i1: 0, a: p.from, b: p.to }]);
        }
        return;
      }
      const color = (leg: number) => j.legColor[leg] ?? NO_LINE_COLOR;
      // each train in its line's colour, whichever map lines its track runs along
      for (const p of j.pieces) {
        const e = el("polyline", "rt" + (p.line ? "" : " chord"), this.g.route);
        e.setAttribute("stroke", color(p.leg));
        this.routeEls.push([e, p.line ? { line: p.line, i0: p.seg, i1: p.seg + 1 } : { line: null, i0: 0, i1: 0, a: p.from, b: p.to }]);
      }
      // where the track moves between map lines: within one train, the train's colour continues across;
      // at a change of train, the station's bar joins the two dots used
      j.pieces.forEach((p, i) => {
        const q = j.pieces[i + 1];
        if (!q || !p.line || !q.line || p.line === q.line) return;
        const els = p.leg === q.leg
          ? [el("polyline", "rt", this.g.route)]
          : ["link-o hl", "link-i hl"].map((cls) => el("polyline", cls, this.g.route));
        if (p.leg === q.leg) els[0].setAttribute("stroke", color(p.leg));
        this.xferEls.push([els, `${p.to}.${p.line}`, `${q.from}.${q.line}`]);
      });
    }
  }

  // ---------- drawing ----------
  private V = (p: Pt): Pt => [p[0] * this.view.k + this.view.x, p[1] * this.view.k + this.view.y];

  private style(): LabelStyle {
    return { fs: this.fs, r: this.r(), lang: this.lang, measure: (s) => this.measure(s) };
  }

  private measure(text: string): number {
    const key = this.fs + "|" + text;
    let w = this.textW.get(key);
    if (w === undefined) {
      if (!this.probe) { this.probe = el("text", "lbl probe", this.svg); this.probe.setAttribute("direction", "ltr"); }
      this.probe.textContent = text;
      w = this.probe.getComputedTextLength();
      this.textW.set(key, w);
    }
    return w;
  }

  /** Geographic label positions for the final (100%) dot positions at the current zoom; cached. */
  private geoLabels(): Map<string, LabelBlock> {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const key = [this.view.k, this.view.x, this.view.y, this.fs, this.lang, w, h].join();
    if (key === this.geoCache.key) return this.geoCache.blocks;
    const p = new Map<string, Pt>();
    for (const c of this.net.copies) p.set(c.station, this.V(this.B.get(c.id)!));
    const blocks = placeGeographic(this.st, p, this.order, w, h, this.style());
    this.geoCache = { key, blocks };
    return blocks;
  }

  private render() {
    if (!this.A.size) return;
    const P = new Map<string, Pt>();
    for (const c of this.net.copies) P.set(c.id, this.V(lerp(this.A.get(c.id)!, this.B.get(c.id)!, this.t)));
    const r = this.r();
    for (const [id, d] of this.dotEls) { const p = P.get(id)!; d.setAttribute("cx", String(p[0])); d.setAttribute("cy", String(p[1])); d.setAttribute("r", String(r)); }
    this.dotXY = P;
    for (const [pair, ids] of this.linkEls) { const s = pts(ids.map((i) => P.get(i)!)); pair.forEach((e) => e.setAttribute("points", s)); }
    // Lines: interpolate every resampled point, then cut spans (whole lines, trip legs) out of it.
    const S = SEGMENT_POINTS - 1, full = new Map<string, Pt[]>();
    for (const [line, segs] of this.segGeom) {
      const out: Pt[] = [];
      segs.forEach((g, k) => { for (let i = k ? 1 : 0; i < SEGMENT_POINTS; i++) out.push(this.V(lerp(g.sch[i], g.geo[i], this.t))); });
      full.set(line, out);
    }
    for (const [e, sp] of [...this.segEls, ...this.hitEls, ...this.routeEls])
      e.setAttribute("points", pts(sp.line === null
        ? [P.get(this.stationCopy.get((sp as RouteSpan).a!)!)!, P.get(this.stationCopy.get((sp as RouteSpan).b!)!)!]
        : (full.get(sp.line) ?? []).slice(sp.i0 * S, sp.i1 * S + 1)));
    for (const [pair, a, b] of this.xferEls) { const s = pts([P.get(a)!, P.get(b)!]); pair.forEach((e) => e.setAttribute("points", s)); }
    this.drawMe();

    // Labels move like the dots: a straight line from the map position to the geographic position.
    if (this.labelsOn) {
      const style = this.style(), geo = this.geoLabels();
      for (const [id, ref] of this.refs) {
        const s = this.st.get(id)!, a = this.V(this.A.get(ref.copy)!);
        const S = blockAt(s, a[0], a[1], ref.mode, style), G = geo.get(id)!;
        this.lblEls.get(id)!.childNodes.forEach((n, i) => {
          const p = lerp(S.pos[i], G.pos[i], this.t);
          (n as SVGTSpanElement).setAttribute("x", String(p[0]));
          (n as SVGTSpanElement).setAttribute("y", String(p[1]));
        });
      }
      this.lblExt.clear();
      for (const [id, ref] of this.refs) {
        const el = this.lblEls.get(id)!;
        if (!el.textContent) continue;
        const b = el.getBBox(), q = this.V(lerp(this.A.get(ref.copy)!, this.B.get(ref.copy)!, this.t));
        this.lblExt.set(id, { copy: ref.copy, l: b.x - q[0], r: b.x + b.width - q[0], t: b.y - q[1], b: b.y + b.height - q[1] });
      }
    } else this.lblExt.clear();
    this.drawPills();
    this.g.land.setAttribute("transform", `translate(${this.view.x},${this.view.y}) scale(${this.view.k})`);
    this.g.land.style.opacity = this.t >= 1 ? "1" : "0";
    this.drawCities();
  }

  /** A black pill behind the names of the picked stations, From and To (the name turns white, see .lbl.picked). */
  private drawPills() {
    this.pillG.textContent = "";
    if (!this.labelsOn) return;
    for (const t of this.lblEls.values()) {
      if (!t.classList.contains("picked") || !t.textContent) continue;
      const b = t.getBBox(), px = 4, py = 1.5, h = b.height + 2 * py;
      const rc = el("rect", "pill", this.pillG);
      for (const [k, v] of Object.entries({ x: b.x - px, y: b.y - py, width: b.width + 2 * px, height: h, rx: Math.min(h / 2, 7) }))
        rc.setAttribute(k, String(v));
    }
  }

  /** The station nearest to a click or tap, if one is within reach: about a fingertip on touch, a few pixels
   *  around the dot with a mouse. Distance is to the station's dots and to the bar joining them. */
  private stationAt(ev: MouseEvent): string | null {
    if (!this.dotXY.size) return null;
    const box = this.svg.getBoundingClientRect(), x = ev.clientX - box.left, y = ev.clientY - box.top;
    const reach = (ev as PointerEvent).pointerType === "mouse" ? this.r() + 6 : 24;
    let best: string | null = null, bd = reach;
    const near = (id: string, d: number) => { if (d <= bd) { bd = d; best = id; } };
    for (const [cid, p] of this.dotXY) near(cid.split(".")[0], Math.hypot(p[0] - x, p[1] - y));
    for (const [, ids, sid] of this.linkEls)
      for (let i = 1; i < ids.length; i++) near(sid, segDist([x, y], this.dotXY.get(ids[i - 1])!, this.dotXY.get(ids[i])!));
    return best;
  }


  /** Pan limit, per axis, on everything drawn: the dots and the labels' real boxes. Dots move with the zoom, labels
   *  keep their size on screen, so each item's edge on screen is k · (its dot) + (its fixed offset in pixels). When
   *  the content is bigger than the screen it can be panned until its outermost dot or label reaches the screen's
   *  edge, so every label can be reached and the network never leaves the screen; when it is smaller, it stays
   *  fully inside. The area under the slider bar does not count as screen. */
  private constrain(tr: ZoomTransform): ZoomTransform {
    const w = this.host.clientWidth, h = this.host.clientHeight, TOP = 56, m = 6;
    if (!w || !h || !this.A.size) return tr;
    const k = tr.k, r = this.r() + 2;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (p: Pt, l: number, rr: number, t: number, b: number) => {
      x0 = Math.min(x0, k * p[0] + l); x1 = Math.max(x1, k * p[0] + rr);
      y0 = Math.min(y0, k * p[1] + t); y1 = Math.max(y1, k * p[1] + b);
    };
    for (const c of this.net.copies) add(lerp(this.A.get(c.id)!, this.B.get(c.id)!, this.t), -r, r, -r, r);
    if (this.labelsOn) for (const e of this.lblExt.values()) add(lerp(this.A.get(e.copy)!, this.B.get(e.copy)!, this.t), e.l, e.r, e.t, e.b);
    const clamp = (v: number, a: number, b: number) => Math.min(Math.max(a, b), Math.max(Math.min(a, b), v));
    // a: the content's near edge on the screen's near edge; b: its far edge on the far edge
    const x = clamp(tr.x, m - x0, w - m - x1);
    const y = clamp(tr.y, TOP + m - y0, h - m - y1);
    return x === tr.x && y === tr.y ? tr : zoomIdentity.translate(x, y).scale(k);
  }

  /** City and town names on the geographic map: placed around station labels and dots, bigger places first. */
  private drawCities() {
    const show = this.t >= 1 && this.places.length > 0;
    this.g.cities.style.display = show ? "" : "none";
    if (!show) return;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const key = [this.view.k, this.view.x, this.view.y, this.fs, this.lang, this.labelsOn, w, h].join();
    if (key === this.cityKey) return;
    this.cityKey = key;
    const r = this.r() + 2, avoid: Box[] = [];
    for (const c of this.net.copies) { const p = this.V(this.B.get(c.id)!); avoid.push([p[0] - r, p[1] - r, p[0] + r, p[1] + r]); }
    if (this.labelsOn) for (const b of this.geoLabels().values()) avoid.push(b.box);
    const fs = Math.round(this.fs * 0.9);
    const name = (p: Place) => (this.lang === "he" ? p.he ?? p.en : p.en ?? p.he) ?? "";
    const cities = this.places.map((p, i) => {
      const [x, y] = this.V(this.placeXY[i]);
      return { x, y, text: name(p), city: p.city, pop: p.pop };
    });
    const out = placeCities(cities, avoid, w, h, fs, (s) => this.measure(s) * 0.9, 56);
    this.g.cities.innerHTML = out.map((o) =>
      `<circle class="city-dot" cx="${o.x.toFixed(1)}" cy="${o.y.toFixed(1)}" r="${this.places[o.i].city ? 2.6 : 1.8}"/>` +
      `<text class="city${this.places[o.i].city ? " big" : ""}" x="${o.lx.toFixed(1)}" y="${o.ly.toFixed(1)}" style="font-size:${fs}px">${esc(cities[o.i].text)}</text>`).join("");
  }

  /** A point on the journey: piece `pi`, `idx` samples (0..SEGMENT_POINTS-1) along it in riding order. Pre-zoom. */
  private routePoint(pi: number, idx: number, t = this.t): Pt {
    const S = SEGMENT_POINTS - 1, p = this.journey!.pieces[pi];
    const at = (k: string) => { const c = this.stationCopy.get(k)!; return lerp(this.A.get(c)!, this.B.get(c)!, t); };
    if (!p.line) return lerp(at(p.from), at(p.to), idx / S);
    const g = this.segGeom.get(p.line)![p.seg], k = p.rev ? S - idx : idx;
    const i0 = Math.max(0, Math.min(S - 1, Math.floor(k))), u = k - i0;
    return lerp(lerp(g.sch[i0], g.geo[i0], t), lerp(g.sch[i0 + 1], g.geo[i0 + 1], t), u);
  }

  /** The position marker: on the route, pointing towards the next point of the route. */
  private drawMe() {
    const m = this.me, j = this.journey;
    if (!m || !j || !j.pieces[m.piece]) { this.meEl.style.display = "none"; this.meLbl.style.display = "none"; return; }
    const S = SEGMENT_POINTS - 1, idx = m.frac * S, cl = (v: number) => Math.max(0, Math.min(S, v));
    const p = this.V(this.routePoint(m.piece, idx));
    let a = this.V(this.routePoint(m.piece, cl(idx - 2))), b = this.V(this.routePoint(m.piece, cl(idx + 2)));
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.5) { a = this.V(this.routePoint(m.piece, 0)); b = this.V(this.routePoint(m.piece, S)); }
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    this.meEl.style.display = "";
    this.meEl.classList.toggle("far", m.far);
    // the marker has the colour of the train the user is on
    const col = j.legColor[j.pieces[m.piece].leg] ?? NO_LINE_COLOR;
    this.meEl.style.fill = m.far ? "#fff" : col;
    this.meEl.style.stroke = m.far ? col : "#fff";
    this.meEl.setAttribute("transform", `translate(${p[0].toFixed(1)},${p[1].toFixed(1)}) rotate(${deg.toFixed(1)})`);
    // the label sits behind the arrow (on the stretch already travelled), so it never hides the route ahead
    this.meLbl.style.display = "block";
    this.meLbl.style.transform = "none";
    this.meLbl.innerHTML = `<div>${esc(m.what)}</div><b>${esc(m.when)}</b>`;
    // always above the arrow, centred on it, 15 px clear of the arrow's tip (the arrow reaches 12 px from its
    // centre whichever way it points); moved sideways only as far as needed to stay inside the map
    const ARROW = 12, GAP = 15, lw = this.meLbl.offsetWidth, lh = this.meLbl.offsetHeight;
    const W = this.host.clientWidth, pad = 6, TOP = 56;
    const x = Math.max(pad, Math.min(W - pad - lw, p[0] - lw / 2));
    const y = Math.max(TOP, p[1] - ARROW - GAP - lh);
    this.meLbl.style.left = x + "px";
    this.meLbl.style.top = y + "px";
  }

  // ---------- highlighting ----------
  private linesFocus(lineIds: Set<string>, links: string[] = []): Focus {
    const ls = this.net.lines.filter((l) => lineIds.has(l.id));
    return {
      segs: lineIds,
      dots: new Set(this.net.copies.filter((c) => lineIds.has(c.line)).map((c) => c.id)),
      labels: new Set(ls.flatMap((l) => l.stops)),
      links: new Set(links),
    };
  }

  private journeyFocus(): Focus {
    const j = this.journey!, stops = new Set(j.stops);
    // picked journey: one dot per stop; at a change of train, the two dots used, joined by a short bar (see
    // buildRoute). The stations' full bars stay faded.
    const f = { segs: new Set<string>(), dots: new Set<string>(), labels: stops, links: new Set<string>(), route: true };
    const has = new Set<string>(), changes = new Set(j.key);
    if (j.colorBy === "line") {
      // options: every used dot of every stop, and the station bars where options change train or switch lines
      const lines = new Map<string, Set<string>>();
      for (const p of j.pieces)
        if (p.line) for (const k of [p.from, p.to]) {
          if (stops.has(k)) f.dots.add(`${k}.${p.line}`);
          let s = lines.get(k); if (!s) lines.set(k, (s = new Set())); s.add(p.line);
        }
      for (const [k, s] of lines) if (s.size > 1 || changes.has(k)) f.links.add(k);
      return f;
    }
    for (const p of j.pieces)
      if (p.line)
        for (const k of [p.from, p.to])
          if (stops.has(k) && (!has.has(k) || changes.has(k))) { f.dots.add(`${k}.${p.line}`); has.add(k); }
    return f;
  }

  private applyFocus() {
    const f = this.journey ? this.journeyFocus() : this.hoverFocus;
    const sel = new Set(this.journey ? this.journey.key : this.sel);
    // in a journey only the used dots of the key stations are stressed, not every dot of those stations
    for (const [id, e] of this.dotEls) e.classList.toggle("sel", sel.has(id.split(".")[0]) && (!this.journey || !!f?.dots.has(id)));
    const net = this.g.net;
    net.classList.toggle("dim", !!f && !f.route);
    net.classList.toggle("route", !!f?.route);
    this.g.labels.classList.toggle("dim", !!f);
    this.g.labels.classList.toggle("journey", !!this.journey);
    for (const [e] of this.segEls) e.classList.toggle("hl", !!f?.segs.has(e.dataset.line!));
    for (const [id, d] of this.dotEls) d.classList.toggle("hl", !!f?.dots.has(id));
    for (const [pair, , s] of this.linkEls) pair.forEach((e) => e.classList.toggle("hl", !!f?.links.has(s)));
    for (const [id, t] of this.lblEls) {
      t.classList.toggle("hl", !!f?.labels.has(id));
      t.classList.toggle("sel", sel.has(id));
      t.classList.toggle("picked", this.sel.includes(id)); // the picked From and To: name on a black pill
    }
  }

  private hoverLine(l: Line, ev: MouseEvent) {
    this.hoverFocus = this.linesFocus(new Set([l.id]));
    this.applyFocus();
    const extra = [l.night && "night service", l.inactive && "not in service"].filter(Boolean).join(" · ");
    this.showTip(`<b>${esc(l.name)}</b><br><span class="m">${l.stops.length} stations${extra ? " · " + extra : ""}</span>`, ev);
  }

  private hoverStation(id: string, ev: MouseEvent) {
    const through = this.net.lines.filter((l) => l.stops.includes(id));
    this.hoverFocus = this.linesFocus(new Set(through.map((l) => l.id)), [id]);
    this.applyFocus();
    const s = this.st.get(id)!;
    const rows = through.map((l) => `<span style="color:${l.color}">■</span> ${esc(l.name)}`).join("<br>");
    this.showTip(`<b>${esc(s.name)}</b> <span class="m" dir="rtl">${esc(s.name_he)}</span><br>${rows}<br><span class="m">GTFS ${s.gtfs_stop_id ?? "–"} · click to plan a trip</span>`, ev);
  }

  private unhover() { this.hoverFocus = null; this.applyFocus(); this.hideTip(); }

  private showTip(html: string, ev: MouseEvent) { this.tip.innerHTML = html; this.tip.style.display = "block"; this.moveTip(ev); }
  private hideTip() { this.tip.style.display = "none"; if (this.hoverFocus) { this.hoverFocus = null; this.applyFocus(); } }
  private moveTip(ev: MouseEvent) {
    const r = this.host.getBoundingClientRect();
    this.tip.style.left = Math.min(ev.clientX - r.left + 12, r.width - 250) + "px";
    this.tip.style.top = ev.clientY - r.top + 12 + "px";
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Distance from point p to the segment a–b. */
function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  const u = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
  return Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy);
}
