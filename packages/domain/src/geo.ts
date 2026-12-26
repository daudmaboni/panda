export interface LatLng { lat: number; lng: number }
export interface TrackPoint extends LatLng { recordedAt: Date; accuracyM: number }

const R = 6_371_008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineMetres(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface TrackLimits { maxSpeedKmh: number; maxGapSeconds: number; maxAccuracyM: number; maxStartDriftM: number }

/**
 * Measures a trip from its GPS trace. Implausible jumps are dropped. Long holes make the result unreliable:
 * the missing path is never guessed.
 */
export function measureTrack(points: TrackPoint[], start: LatLng, startedAt: Date, endedAt: Date, l: TrackLimits) {
  const sorted = points
    .filter((p) => p.accuracyM <= l.maxAccuracyM)
    .sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  let metres = 0;
  let dropped = points.length - sorted.length;
  let gap = false;
  let prev: TrackPoint | undefined;
  for (const p of sorted) {
    if (prev) {
      const d = haversineMetres(prev, p);
      const s = (p.recordedAt.getTime() - prev.recordedAt.getTime()) / 1000;
      if (s <= 0 || (d / s) * 3.6 > l.maxSpeedKmh) { dropped++; continue; }
      if (s > l.maxGapSeconds) gap = true;
      metres += d;
    } else {
      if ((p.recordedAt.getTime() - startedAt.getTime()) / 1000 > l.maxGapSeconds) gap = true;
      if (haversineMetres(p, start) > l.maxStartDriftM) gap = true;
    }
    prev = p;
  }
  if (!prev || (endedAt.getTime() - prev.recordedAt.getTime()) / 1000 > l.maxGapSeconds) gap = true;
  const used = sorted.length === 0 ? 0 : points.length - dropped;
  return {
    metres: Math.round(metres),
    seconds: Math.max(0, Math.round((endedAt.getTime() - startedAt.getTime()) / 1000)),
    reliable: !gap && used >= 2 && dropped <= points.length / 2,
    usedPoints: used,
    droppedPoints: dropped,
    last: prev ? { lat: prev.lat, lng: prev.lng } : null,
  };
}

/** [class, lat, lng, dlat, dlng, ...] in units of 0.00001 degrees, about one metre. Class 0 is a main road and 3 a track. */
export type PackedRoad = number[];
export const ROAD_UNIT = 1e5;

/** Reads a packed road as points, first to last. */
export function unpackRoad(road: PackedRoad): LatLng[] {
  let [lat, lng] = [road[1]!, road[2]!];
  const out = [{ lat: lat / ROAD_UNIT, lng: lng / ROAD_UNIT }];
  for (let i = 3; i < road.length; i += 2) { lat += road[i]!; lng += road[i + 1]!; out.push({ lat: lat / ROAD_UNIT, lng: lng / ROAD_UNIT }); }
  return out;
}

export function packRoad(kind: number, points: LatLng[]): PackedRoad {
  const at = points.map((p) => [Math.round(p.lat * ROAD_UNIT), Math.round(p.lng * ROAD_UNIT)] as const);
  return [kind, ...at[0]!, ...at.slice(1).flatMap((p, i) => [p[0] - at[i]![0], p[1] - at[i]![1]])];
}
