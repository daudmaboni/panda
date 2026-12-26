import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { unpackRoad, type LatLng, type PackedRoad, type VehicleClass } from '@ride/domain';
import { RoadLayer } from './roads';
import type { Place, ZoneMap } from '@ride/contracts';
import { Icon, VehicleArt } from './art';

export interface MapProps {
  map?: ZoneMap;
  places?: Place[];
  from?: LatLng | null;
  to?: LatLng | null;
  path?: LatLng[];
  track?: LatLng[];
  driver?: (LatLng & { stale: boolean; vehicleClass: VehicleClass }) | null;
  /** When set, a tap (or the arrow keys and Enter) moves this pin. */
  picking?: { at: LatLng | null; onMove: (at: LatLng) => void };
  children?: ReactNode;
}
interface View { x: number; y: number; scale: number }
type XY = { x: number; y: number };

const M_LAT = 110_574;
const DEFAULT_SPAN_M = 4500;

/** The invented demo map gets invented streets around it. A real map shows only what is really there. */
const SKETCH = import.meta.env.VITE_DEMO === 'true';

function SketchRoads({ roads, scale, line }: { roads: PackedRoad[]; scale: number; line: (p: LatLng[]) => string }) {
  const width = Math.max(3, Math.min(11, scale * 90));
  const paths = roads.map((r) => line(unpackRoad(r)));
  return <>{[['#d3d8e4', width + 2.5], ['#fff', width]].map(([colour, w]) => paths.map((d, i) => <path key={`${colour}${i}`} d={d} stroke={colour as string} strokeWidth={w} fill="none" strokeLinecap="round" strokeLinejoin="round" />))}</>;
}

/** Draws whatever base map the maps provider returns. The demo provider returns an invented one and says so. */
export function MapView({ map, places = [], from, to, path, track, driver, picking, children }: MapProps) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [manual, setManual] = useState<View | null>(null);
  useEffect(() => {
    const el = box.current!;
    const o = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    o.observe(el);
    return () => o.disconnect();
  }, []);

  const origin = map?.boundary[0] ?? from ?? { lat: 0, lng: 0 };
  const cos = Math.cos((origin.lat * Math.PI) / 180);
  const plane = (p: LatLng): XY => ({ x: (p.lng - origin.lng) * 111_320 * cos, y: (origin.lat - p.lat) * M_LAT });
  const back = (p: XY): LatLng => ({ lng: origin.lng + p.x / (111_320 * cos), lat: origin.lat - p.y / M_LAT });

  const small = size.h < 380;
  const focusKey = JSON.stringify([from, to, path?.length, !!driver, !!picking, map?.slug, size]);
  const fitted = useMemo<View>(() => {
    const pts = [...(path ?? []), from, to, driver].filter((p): p is LatLng => !!p).map(plane);
    let [cx, cy, spanX, spanY] = [0, 0, DEFAULT_SPAN_M, DEFAULT_SPAN_M];
    if (pts.length) {
      const [xs, ys] = [pts.map((p) => p.x), pts.map((p) => p.y)];
      const [a, b, c, d] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      [cx, cy, spanX, spanY] = [(a + b) / 2, (c + d) / 2, Math.max(900, b - a), Math.max(700, d - c)];
    } else if (places.length) {
      const c = places.map(plane);
      // Most journeys start near the middle of the known places.
      const mid = (v: number[]) => v.sort((p, q) => p - q)[Math.floor(v.length / 2)]!;
      [cx, cy] = [mid(c.map((p) => p.x)), mid(c.map((p) => p.y))];
    }
    const pad = small ? 50 : 90;
    const scale = Math.min((size.w - pad * 2) / spanX, (size.h - pad * 1.6) / spanY);
    return { x: cx, y: cy, scale: Math.max(scale, 0.004) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, places.length]);
  // A new route or a new map size brings the whole route back into view.
  useEffect(() => setManual(null), [focusKey]);
  const view = manual ?? fitted;
  const px = (p: LatLng): XY => { const m = plane(p); return { x: size.w / 2 + (m.x - view.x) * view.scale, y: size.h / 2 + (m.y - view.y) * view.scale }; };
  const line = (pts: LatLng[]) => pts.map((p, i) => { const q = px(p); return `${i ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}`; }).join('');
  const zoom = (f: number) => setManual({ ...view, scale: Math.min(0.6, Math.max(0.01, view.scale * f)) });

  const pointers = useRef(new Map<number, XY>());
  const moved = useRef(0);
  const at = (e: PointerEvent): XY => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const down = (e: PointerEvent) => { pointers.current.set(e.pointerId, at(e)); moved.current = 0; (e.currentTarget as Element).setPointerCapture(e.pointerId); };
  const move = (e: PointerEvent) => {
    const old = pointers.current.get(e.pointerId);
    if (!old) return;
    const now = at(e);
    const others = [...pointers.current].filter(([id]) => id !== e.pointerId).map(([, p]) => p);
    pointers.current.set(e.pointerId, now);
    moved.current += Math.hypot(now.x - old.x, now.y - old.y);
    if (moved.current < 6) return;
    if (others[0]) {
      const f = Math.hypot(now.x - others[0].x, now.y - others[0].y) / Math.max(1, Math.hypot(old.x - others[0].x, old.y - others[0].y));
      zoom(f);
    } else setManual({ ...view, x: view.x - (now.x - old.x) / view.scale, y: view.y - (now.y - old.y) / view.scale });
  };
  const up = (e: PointerEvent) => {
    const p = pointers.current.get(e.pointerId);
    pointers.current.delete(e.pointerId);
    if (p && picking && moved.current < 6 && e.type === 'pointerup') picking.onMove(back({ x: view.x + (p.x - size.w / 2) / view.scale, y: view.y + (p.y - size.h / 2) / view.scale }));
  };
  const keys = (e: KeyboardEvent) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    if (picking) {
      const c = picking.at ? plane(picking.at) : { x: view.x, y: view.y };
      picking.onMove(back({ x: c.x + d[0]! * 100, y: c.y + d[1]! * 100 }));
    } else setManual({ ...view, x: view.x + (d[0]! * 60) / view.scale, y: view.y + (d[1]! * 60) / view.scale });
  };

  const labels = useMemo(() => {
    const taken: { x: number; y: number; w: number }[] = [];
    const ends = [from, to].filter((p): p is LatLng => !!p);
    return places.map((p) => ({ p, q: px(p), w: p.name.length * (small ? 6.3 : 7) + 10, end: ends.some((e) => Math.abs(e.lat - p.lat) < 1e-5 && Math.abs(e.lng - p.lng) < 1e-5) }))
      .sort((a, b) => Number(b.end) - Number(a.end))
      .filter(({ q, w }) => {
        if (q.x < -40 || q.y < -20 || q.x > size.w + 40 || q.y > size.h + 20) return false;
        if (taken.some((t) => Math.abs(t.x - q.x) < (t.w + w) / 2 && Math.abs(t.y - q.y) < 30)) return false;
        taken.push({ ...q, w });
        return true;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places, view, size, from, to]);

  const [a, b, pin, car] = [from && px(from), to && px(to), picking?.at && px(picking.at), driver && px(driver)];
  const shift = { x: size.w / 2 - view.x * view.scale, y: size.h / 2 - view.y * view.scale };
  return (
    <section className={`map${picking ? ' picking' : ''}`} aria-label={picking ? 'Ramani. Gusa au tumia mishale kuweka pini.' : 'Ramani'} ref={box}>
      {!SKETCH && map && size.w > 0 && <RoadLayer roads={map.roads} plane={plane} planeKey={map.slug} size={size} view={view} />}
      <svg width="100%" height="100%" tabIndex={0} role="img" aria-label={from && to ? 'Njia ya safari' : 'Ramani ya eneo'} style={{ touchAction: picking ? 'none' : 'pan-y' }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={keys}>
        {SKETCH && <defs>
          <pattern id="blocks" width="128" height="97" patternUnits="userSpaceOnUse" patternTransform={`translate(${shift.x % 1280} ${shift.y % 970}) rotate(-9)`}>
            <rect width="128" height="97" fill="#fbfbfd" />
            {[[3, 3], [67, 3], [3, 51], [67, 51]].map(([x, y], i) => <g key={i}><rect x={x} y={y} width="58" height="43" rx="4" fill={i === 2 ? '#e4e8f0' : '#eceff5'} /><rect x={x! + 8} y={y! + 9} width="17" height="9" rx="2" fill="#e0e4ed" /><rect x={x! + 33} y={y! + 23} width="14" height="10" rx="2" fill="#e0e4ed" /></g>)}
          </pattern>
        </defs>}
        {SKETCH && <rect width="100%" height="100%" fill="url(#blocks)" />}
        {SKETCH && size.w > 0 && map && <SketchRoads roads={map.roads} scale={view.scale} line={line} />}
        {size.w > 0 && map && (
          <path d={`${line(map.boundary)}Z`} fill="none" stroke="#8f86d8" strokeWidth="2" strokeDasharray="7 7" opacity=".7" />
        )}
        {track && track.length > 1 && <path d={line(track)} stroke="#1d8a63" strokeWidth="4" fill="none" strokeDasharray="2 7" strokeLinecap="round" />}
        {path && path.length > 1 && (
          <>
            <path d={line(path)} stroke="#fff" strokeWidth={small ? 9 : 11} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            <path className="route-line" d={line(path)} stroke="var(--primary)" strokeWidth={small ? 5 : 6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </>
        )}
        {labels.map(({ p, q, end }) => (
          <g key={p.id}>
            {!end && <circle cx={q.x} cy={q.y} r="4" fill="#8a8fa8" stroke="#fff" strokeWidth="2" />}
            <text x={q.x} y={q.y - (end ? 17 : 10)} textAnchor="middle" className={end ? 'map-label end' : 'map-label'}>{p.name}</text>
          </g>
        ))}
        {a && <circle cx={a.x} cy={a.y} r="8" fill="#fff" stroke="var(--primary)" strokeWidth="5" />}
        {b && <rect x={b.x - 8} y={b.y - 8} width="16" height="16" rx="4" fill="#fff" stroke="var(--ink)" strokeWidth="5" />}
        {pin && <g transform={`translate(${pin.x} ${pin.y})`} className="map-pin"><ellipse rx="9" ry="3" fill="#191b38" opacity=".2" /><path d="M0 0s-13-12-13-22a13 13 0 1 1 26 0C13-12 0 0 0 0Z" fill="var(--primary)" stroke="#fff" strokeWidth="2" /><circle cy="-22" r="5" fill="var(--accent)" /></g>}
        {car && driver && (
          <g transform={`translate(${car.x} ${car.y})`} className="map-driver" opacity={driver.stale ? 0.55 : 1} data-stale={driver.stale}>
            <circle r="21" fill="#fff" stroke={driver.stale ? '#9a9db3' : 'var(--accent)'} strokeWidth="4" /><g transform="translate(-15 -12)"><VehicleArt kind={driver.vehicleClass} width={30} /></g>
          </g>
        )}
      </svg>
      <div className="map-tools">
        <button type="button" aria-label="Kuza ramani" onClick={() => zoom(1.5)}>+</button>
        <button type="button" aria-label="Punguza ramani" onClick={() => zoom(1 / 1.5)}>−</button>
        <button type="button" aria-label="Rudisha ramani katikati" onClick={() => setManual(null)} disabled={!manual}><Icon name="loc" size={18} /></button>
      </div>
      {map && <div className="map-foot">{map.attribution}</div>}
      {children}
    </section>
  );
}
