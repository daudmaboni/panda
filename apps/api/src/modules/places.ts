import type { LatLng } from '@ride/domain';
import { graphFromRoads, type RoadGraph } from '@ride/providers';
import type { Db } from '../core/db';
import { all, one } from '../core/db';
import { must } from '../core/errors';
import type { Handlers } from '../core/http';

export const POINT = (col: string, as: string) =>
  `json_build_object('lat', ST_Y(${col}::geometry), 'lng', ST_X(${col}::geometry)) AS ${as}`;
/** Builds a geography point from two parameters given in lng, lat order. */
export const MAKE_POINT = (lng: string, lat: string) => `ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography`;

export const boundaryPoints = (geojson: string): LatLng[] =>
  (JSON.parse(geojson).coordinates[0] as [number, number][]).map(([lng, lat]) => ({ lat, lng }));

const graphs = new Map<string, { version: string; graph: RoadGraph }>();
/** A town has tens of thousands of points, so the network is read again only after an import changed it. */
export async function graphSource(db: Db, zoneId: string): Promise<RoadGraph> {
  const { version } = must(await one(db, 'SELECT xmin::text AS version FROM road_networks WHERE zone_id = $1', [zoneId]));
  const known = graphs.get(zoneId);
  if (known && known.version === version) return known.graph;
  const r = must(await one(db, 'SELECT graph, source FROM road_networks WHERE zone_id = $1', [zoneId]));
  const graph = r.graph.roads ? graphFromRoads(r.graph.roads, r.source) : r.graph as RoadGraph;
  graphs.set(zoneId, { version, graph });
  return graph;
}

export const placeHandlers = {
  async meta(c) {
    return {
      brand: c.app.config.brand, mode: c.app.config.mode, serverTime: new Date().toISOString(),
      zones: await all<{ slug: string; name: string; city: string }>(c.db, 'SELECT slug, name, city FROM zones WHERE is_active ORDER BY city, name'),
    };
  },

  async places(c) {
    const rows = await all(c.db, `
      SELECT p.id, p.name, p.aliases, p.pickup_hint, p.verified_at, ${POINT('p.point', 'at')}
        FROM places p JOIN zones z ON z.id = p.zone_id
       WHERE z.slug = $1 AND z.is_active
         AND ($2 = '' OR strpos(lower(p.name), lower($2)) > 0 OR EXISTS (SELECT 1 FROM unnest(p.aliases) a WHERE strpos(lower(a), lower($2)) > 0))
       ORDER BY p.name LIMIT 50`, [c.query.zone, c.query.q]);
    return { items: rows.map((p) => ({ id: p.id, name: p.name, aliases: p.aliases, ...p.at, pickupHint: p.pickup_hint, verified: p.verified_at !== null })) };
  },

  async zoneMap(c) {
    const z = must(await one(c.db, 'SELECT id, slug, name, ST_AsGeoJSON(boundary) AS boundary FROM zones WHERE slug = $1', [c.params.slug]));
    const base = await c.app.providers.maps.basemap(z.id);
    return { slug: z.slug, name: z.name, boundary: boundaryPoints(z.boundary), ...base };
  },
} satisfies Partial<Handlers>;
