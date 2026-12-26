import { readFileSync } from 'node:fs';
import pg from 'pg';
import type { Db } from '../apps/api/src/core/db';
import { MAKE_POINT } from '../apps/api/src/modules/places';

try { process.loadEnvFile(new URL('../.env', import.meta.url)); } catch { /* the environment may already be set */ }

export const databaseUrl = () => {
  if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is not set. Run: cp .env.example .env'); process.exit(1); }
  return process.env.DATABASE_URL;
};
export async function withClient(fn: (db: Db & pg.Client) => Promise<void>, url = databaseUrl()) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try { await fn(client as unknown as Db & pg.Client); } finally { await client.end(); }
}

/** A zone drawn by hand gives its points in kilometres from an origin; one from a real map gives coordinates and packed roads. */
export interface DrawnZone { origin: { lat: number; lng: number }; boundaryKm: [number, number][]; nodesKm: Record<string, [number, number]>; edges: [string, string][]; places: { node: string; name: string; aliases: string[]; pickupHint: string | null }[] }
interface MappedZone { boundary: [lng: number, lat: number][]; roads: number[][]; freeTrial?: boolean; places: { lat: number; lng: number; name: string; aliases: string[]; pickupHint: string | null }[] }
interface Rates { minFareTzs: number; baseTzs: number; perKmTzs: number; perMinTzs: number; commissionBps: number; levyBps: number }
export type ZoneFile = (DrawnZone | MappedZone) & {
  slug: string; name: string; city: string; source: string; capsSource: string; fareCaps: Record<string, unknown>; fareRules: Record<string, Rates>;
  /** Dispatch settings that differ from the database defaults. Only used when the zone is first created. */
  dispatch?: { offerTtlS: number; searchTtlS: number };
}
export const readZone = (path: string | URL) => JSON.parse(readFileSync(path, 'utf8')) as ZoneFile;

/** Loads a zone, its roads and its places. It stays inactive until the owner switches it on. */
export async function importZone(db: Db, z: ZoneFile) {
  const plan = 'roads' in z ? { boundary: z.boundary, places: z.places, graph: { roads: z.roads }, freeTrial: z.freeTrial ?? false } : drawn(z);
  const ring = [...plan.boundary, plan.boundary[0]!].map((p) => p.join(' ')).join(', ');
  const zone = (await db.query(`
    INSERT INTO zones (slug, name, city, boundary, offer_ttl_s, search_ttl_s, free_trial) VALUES ($1, $2, $3, ST_GeogFromText($4), $5, $6, $7)
    ON CONFLICT (slug) DO UPDATE SET name = excluded.name, city = excluded.city, boundary = excluded.boundary RETURNING id`, [z.slug, z.name, z.city, `SRID=4326;POLYGON((${ring}))`, z.dispatch?.offerTtlS ?? 15, z.dispatch?.searchTtlS ?? 60, plan.freeTrial])).rows[0]!;
  await db.query('INSERT INTO road_networks VALUES ($1, $2, $3) ON CONFLICT (zone_id) DO UPDATE SET graph = excluded.graph, source = excluded.source', [zone.id, JSON.stringify(plan.graph), z.source]);
  for (const p of plan.places) {
    await db.query(`
      INSERT INTO places (zone_id, name, aliases, point, pickup_hint) VALUES ($1, $2, $3, ${MAKE_POINT('$4', '$5')}, $6)
      ON CONFLICT (zone_id, name) DO UPDATE SET aliases = excluded.aliases, point = excluded.point, pickup_hint = excluded.pickup_hint`, [zone.id, p.name, p.aliases, p.lng, p.lat, p.pickupHint]);
  }
  for (const [cls, caps] of Object.entries(z.fareCaps)) {
    await db.query('INSERT INTO fare_caps VALUES ($1, $2, $3, $4) ON CONFLICT (zone_id, class) DO UPDATE SET caps = excluded.caps, source = excluded.source', [zone.id, cls, JSON.stringify(caps), z.capsSource]);
  }
  return { id: zone.id as string };
}

function drawn(z: DrawnZone) {
  const toLngLat = ([e, n]: [number, number]): [number, number] => [
    Number((z.origin.lng + e / (111.32 * Math.cos((z.origin.lat * Math.PI) / 180))).toFixed(6)), Number((z.origin.lat + n / 110.574).toFixed(6)),
  ];
  const nodes = Object.fromEntries(Object.entries(z.nodesKm).map(([k, v]) => [k, toLngLat(v)]));
  const places = z.places.map((p) => {
    const at = nodes[p.node];
    if (!at) throw new Error(`Place ${p.name} uses unknown node ${p.node}`);
    return { ...p, lng: at[0], lat: at[1] };
  });
  return { boundary: z.boundaryKm.map(toLngLat), places, graph: { nodes, edges: z.edges }, freeTrial: false };
}
