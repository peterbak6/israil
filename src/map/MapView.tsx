import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { View } from "../core/session";
import type { Basemap, Lang, Network, Place, Tracks } from "../data/types";
import { NetworkMap, type MapJourney, type MapMe } from "./NetworkMap";

export type MapHandle = { zoomBy(k: number): void; resetZoom(): void; fitJourney(t?: number): void; centerOnMe(): void };

type Props = {
  network: Network;
  basemap: Basemap;
  tracks: Tracks;
  places: Place[];
  t: number;
  size: number;
  lang: Lang | "off";
  selection: string[];
  journey: MapJourney | null;
  me: MapMe | null;
  onStation(id: string): void;
  onBackground(): void;
  onView?(v: View): void;
  /** view to start from (restored session); applied once, when the map is created */
  initialView?: View | null;
};

/** React wrapper around the imperative NetworkMap; props are forwarded to it in effects. */
export const MapView = forwardRef<MapHandle, Props>(function MapView(p, ref) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<NetworkMap | null>(null);
  const cb = useRef({ onStation: p.onStation, onBackground: p.onBackground, onView: p.onView });
  cb.current = { onStation: p.onStation, onBackground: p.onBackground, onView: p.onView };
  const startView = useRef(p.initialView ?? null);

  const latest = useRef(p);
  latest.current = p;

  useEffect(() => {
    const m = new NetworkMap(host.current!, p.network, p.basemap, p.tracks, p.places, {
      onStation: (id) => cb.current.onStation(id),
      onBackground: () => cb.current.onBackground(),
      onView: (v) => cb.current.onView?.(v),
    });
    // A map created after the first render (e.g. new data) must start from the current settings,
    // not its defaults: the per-setting effects below only run when that setting changes.
    const q = latest.current;
    m.setSize(q.size); m.setLang(q.lang); m.setSelection(q.selection); m.setJourney(q.journey); m.setMe(q.me); m.setT(q.t);
    if (startView.current) { m.setView(startView.current); startView.current = null; }
    map.current = m;
    return () => { m.destroy(); map.current = null; };
  }, [p.network, p.basemap, p.tracks, p.places]);

  useEffect(() => map.current?.setT(p.t), [p.t]);
  useEffect(() => map.current?.setSize(p.size), [p.size]);
  useEffect(() => map.current?.setLang(p.lang), [p.lang]);
  useEffect(() => map.current?.setSelection(p.selection), [p.selection]);
  useEffect(() => map.current?.setJourney(p.journey), [p.journey]);
  useEffect(() => map.current?.setMe(p.me), [p.me]);

  useImperativeHandle(ref, () => ({
    zoomBy: (k) => map.current?.zoomBy(k),
    resetZoom: () => map.current?.resetZoom(),
    fitJourney: (t?: number) => map.current?.fitJourney(t),
    centerOnMe: () => map.current?.centerOnMe(),
  }));

  return <div className="map-host" ref={host} />;
});
