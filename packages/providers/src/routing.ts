import { ROAD_UNIT, haversineMetres, unpackRoad, type LatLng, type PackedRoad } from '@ride/domain';
import type { GraphSource, RoadGraph, Route, RoutingProvider } from './types';

const SPEED_KMH = 20;
const MAX_SNAP_METRES = 700;
/** Roads join wherever they share a point. */
export function graphFromRoads(roads: PackedRoad[], source: string): RoadGraph {
  const graph: RoadGraph = { nodes: {}, edges: [], roads, source };
  for (const road of roads) {
    let before: string | null = null;
    for (const p of unpackRoad(road)) {
      const id = `${Math.round(p.lat * ROAD_UNIT)},${Math.round(p.lng * ROAD_UNIT)}`;
      graph.nodes[id] = [p.lng, p.lat];
      if (before) graph.edges.push([before, id]);
      before = id;
    }
  }
  return graph;
}

type Links = Map<string, [string, number][]>;
const linksOf = new WeakMap<RoadGraph, Links>();
function links(graph: RoadGraph): Links {
  let found = linksOf.get(graph);
  if (!found) {
    found = new Map();
    const at = (id: string): LatLng => ({ lng: graph.nodes[id]![0], lat: graph.nodes[id]![1] });
    for (const [a, b] of graph.edges) {
      const d = haversineMetres(at(a), at(b));
      for (const [x, y] of [[a, b], [b, a]] as const) { const l = found.get(x); if (l) l.push([y, d]); else found.set(x, [[y, d]]); }
    }
    linksOf.set(graph, found);
  }
  return found;
}

/** Smallest distance first. */
class Queue {
  private items: [number, string][] = [];
  push(d: number, id: string) {
    const q = this.items;
    let i = q.push([d, id]) - 1;
    while (i > 0) { const up = (i - 1) >> 1; if (q[up]![0] <= q[i]![0]) break; [q[up], q[i]] = [q[i]!, q[up]!]; i = up; }
  }
  pop(): [number, string] | undefined {
    const q = this.items;
    const top = q[0];
    const last = q.pop();
    if (q.length && last) {
      q[0] = last;
      for (let i = 0; ;) {
        let next = i;
        for (const k of [2 * i + 1, 2 * i + 2]) if (k < q.length && q[k]![0] < q[next]![0]) next = k;
        if (next === i) break;
        [q[next], q[i]] = [q[i]!, q[next]!]; i = next;
      }
    }
    return top;
  }
}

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
  const points = new Map<string, LatLng>([['@s', s.point], ['@e', e.point]]);
  const where = (id: string) => points.get(id) ?? at(id);
  // The two ends sit part-way along a road, so their links are added for this trip only.
  const extra: Links = new Map();
  const link = (a: string, b: string) => {
    const d = haversineMetres(where(a), where(b));
    for (const [x, y] of [[a, b], [b, a]] as const) extra.set(x, [...(extra.get(x) ?? []), [y, d]]);
  };
  for (const [id, n] of [['@s', s], ['@e', e]] as const) { link(id, n.a); link(id, n.b); }
  if ((s.a === e.a && s.b === e.b) || (s.a === e.b && s.b === e.a)) link('@s', '@e');

  const roads = links(graph);
  const dist = new Map<string, number>([['@s', 0]]);
  const prev = new Map<string, string>();
  const done = new Set<string>();
  const queue = new Queue();
  queue.push(0, '@s');
  for (;;) {
    const top = queue.pop();
    if (!top) return null;
    const cur = top[1];
    if (cur === '@e') break;
    if (done.has(cur)) continue;
    done.add(cur);
    for (const [next, d] of [...(roads.get(cur) ?? []), ...(extra.get(cur) ?? [])]) {
      const total = top[0] + d;
      if (total < (dist.get(next) ?? Infinity)) { dist.set(next, total); prev.set(next, cur); queue.push(total, next); }
    }
  }
  const path: LatLng[] = [];
  for (let id: string | undefined = '@e'; id; id = prev.get(id)) path.unshift(where(id));
  const metres = Math.round(dist.get('@e')!);
  return { metres, seconds: Math.round((metres / (SPEED_KMH * 1000)) * 3600), path };
}

/** Routes over the road network stored with the zone. */
export class GraphRouting implements RoutingProvider {
  constructor(private graph: GraphSource) {}
  async route(r: { zoneId: string; from: LatLng; to: LatLng }) {
    return shortestPath(await this.graph(r.zoneId), r.from, r.to);
  }
}
