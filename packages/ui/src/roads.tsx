import { useEffect, useMemo, useRef } from 'react';
import { unpackRoad, type LatLng, type PackedRoad } from '@ride/domain';

type XY = { x: number; y: number };
interface Tile { x: number; y: number; roads: (Path2D | undefined)[] }
interface Props { roads: PackedRoad[]; plane: (p: LatLng) => XY; planeKey: string; size: { w: number; h: number }; view: { x: number; y: number; scale: number } }

const TILE_M = 1000;
/** How wide each class is drawn next to a residential street, and from which scale (pixels per metre) it appears. */
const CLASSES = [{ width: 1.7, from: 0 }, { width: 1.25, from: 0 }, { width: 1, from: 0.035 }, { width: 0.7, from: 0.08 }];

/** A town has thousands of streets. They are cut into square tiles, and only the tiles in view are drawn. */
export function RoadLayer({ roads, plane, planeKey, size, view }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const tiles = useMemo(() => {
    const all = new Map<string, Tile>();
    for (const road of roads) {
      const pts = unpackRoad(road).map(plane);
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1]!, pts[i]!];
        const [tx, ty] = [Math.floor((a.x + b.x) / 2 / TILE_M), Math.floor((a.y + b.y) / 2 / TILE_M)];
        const key = `${tx},${ty}`;
        let tile = all.get(key);
        if (!tile) all.set(key, tile = { x: tx * TILE_M, y: ty * TILE_M, roads: [] });
        const path = tile.roads[road[0]!] ??= new Path2D();
        path.moveTo(a.x, a.y); path.lineTo(b.x, b.y);
      }
    }
    return [...all.values()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roads, planeKey]);

  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    el.width = Math.round(size.w * dpr); el.height = Math.round(size.h * dpr);
    const k = view.scale;
    const [halfW, halfH] = [size.w / 2 / k + TILE_M / 2, size.h / 2 / k + TILE_M / 2];
    const seen = tiles.filter((t) => t.x + TILE_M > view.x - halfW && t.x < view.x + halfW && t.y + TILE_M > view.y - halfH && t.y < view.y + halfH);
    ctx.setTransform(k * dpr, 0, 0, k * dpr, (size.w / 2 - view.x * k) * dpr, (size.h / 2 - view.y * k) * dpr);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const base = Math.max(1.6, Math.min(11, k * 55));
    for (const edge of [true, false]) {
      for (let c = CLASSES.length - 1; c >= 0; c--) {
        const { width, from } = CLASSES[c]!;
        if (k < from) continue;
        ctx.strokeStyle = edge ? (c === 0 ? '#c9b98a' : '#cdd2de') : c === 0 ? '#ffe9b0' : '#fff';
        ctx.lineWidth = (base * width + (edge ? 1.8 : 0)) / k;
        for (const t of seen) { const p = t.roads[c]; if (p) ctx.stroke(p); }
      }
    }
  }, [tiles, size, view.x, view.y, view.scale]);
  return <canvas ref={canvas} className="map-roads" aria-hidden="true" />;
}
