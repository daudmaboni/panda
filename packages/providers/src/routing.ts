import { haversineMetres, type LatLng } from '@ride/domain';
import type { GraphSource, RoadGraph, Route, RoutingProvider } from './types';

const SPEED_KMH = 20;
const MAX_SNAP_METRES = 700;

interface Snap { a: string; b: string; point: LatLng; metres: number }

function snap(graph: RoadGraph, p: LatLng): Snap | null {
  const kx = 111_320 * Math.cos((p.lat * Math.PI) / 180);
  const ky = 110_574;
  let best: Snap | null = null;
  for (const [a, b] of graph.edges) {
    const [alng, alat] = graph.nodes[a]!;
    const [blng, blat] = graph.nodes[b]!;
    const ax = (alng - p.lng) * kx, ay = (alat - p.lat) * ky;
    const dx = (blng - alng) * kx, dy = (blat - alat) * ky;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    const metres = Math.hypot(ax + t * dx, ay + t * dy);
    if (!best || metres < best.metres) {
      best = { a, b, point: { lng: alng + t * (blng - alng), lat: alat + t * (blat - alat) }, metres };
    }
  }
  return best && best.metres <= MAX_SNAP_METRES ? best : null;
}

/** Shortest path over a road graph. Deterministic, offline, and only as true as the graph it is given. */
export function shortestPath(graph: RoadGraph, from: LatLng, to: LatLng): Route | null {
  const s = snap(graph, from);
  const e = snap(graph, to);
  if (!s || !e) return null;
  const at = (id: string): LatLng => ({ lng: graph.nodes[id]![0], lat: graph.nodes[id]![1] });
  const adj = new Map<string, [string, number][]>();
  const points = new Map<string, LatLng>([['@s', s.point], ['@e', e.point]]);
  const link = (a: string, b: string) => {
    const d = haversineMetres(points.get(a) ?? at(a), points.get(b) ?? at(b));
    for (const [x, y] of [[a, b], [b, a]] as const) adj.set(x, [...(adj.get(x) ?? []), [y, d]]);
  };
  for (const [a, b] of graph.edges) link(a, b);
  for (const [id, n] of [['@s', s], ['@e', e]] as const) { link(id, n.a); link(id, n.b); }
  if ((s.a === e.a && s.b === e.b) || (s.a === e.b && s.b === e.a)) link('@s', '@e');

  const dist = new Map<string, number>([['@s', 0]]);
  const prev = new Map<string, string>();
  const done = new Set<string>();
  for (;;) {
    let cur: string | null = null;
    for (const [id, d] of dist) if (!done.has(id) && (cur === null || d < dist.get(cur)!)) cur = id;
    if (cur === null) return null;
    if (cur === '@e') break;
    done.add(cur);
    for (const [next, d] of adj.get(cur) ?? []) {
      const total = dist.get(cur)! + d;
      if (total < (dist.get(next) ?? Infinity)) { dist.set(next, total); prev.set(next, cur); }
    }
  }
  const path: LatLng[] = [];
  for (let id: string | undefined = '@e'; id; id = prev.get(id)) path.unshift(points.get(id) ?? at(id));
  const metres = Math.round(dist.get('@e')!);
  return { metres, seconds: Math.round((metres / (SPEED_KMH * 1000)) * 3600), path };
}

export class FakeRouting implements RoutingProvider {
  constructor(private graph: GraphSource) {}
  async route(r: { zoneId: string; from: LatLng; to: LatLng }) {
    return shortestPath(await this.graph(r.zoneId), r.from, r.to);
  }
}
