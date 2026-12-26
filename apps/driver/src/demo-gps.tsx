import { useEffect, useRef, useState } from 'react';
import type { Ride } from '@ride/contracts';
import { haversineMetres, type LatLng } from '@ride/domain';
import { writeStored } from '@ride/ui';
import type { Gps } from './gps';

/** A pretend GPS for the demo build: the driver is wherever the demo last put them. */
const STEP_MS = 350;
const MAX_STEPS = 16;
const rest = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Points along the road, close enough together to look like driving. */
function along(path: LatLng[]): LatLng[] {
  const total = path.slice(1).reduce((s, p, i) => s + haversineMetres(path[i]!, p), 0);
  const gap = Math.max(60, total / MAX_STEPS);
  const out: LatLng[] = [];
  path.forEach((p, i) => {
    const a = path[i - 1];
    if (a) { const n = Math.max(1, Math.round(haversineMetres(a, p) / gap)); for (let k = 1; k < n; k++) out.push({ lat: a.lat + ((p.lat - a.lat) * k) / n, lng: a.lng + ((p.lng - a.lng) * k) / n }); }
    out.push(p);
  });
  return out;
}

interface Props { ride: Ride | null; at: LatLng; gps: Gps; storeKey: string; onMove: (at: LatLng) => void }
export function DemoDrive({ ride, at, gps, storeKey, onMove }: Props) {
  const [moving, setMoving] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const drive = async (points: LatLng[]) => {
    setMoving(true);
    for (const p of points) {
      if (!alive.current) return;
      writeStored(storeKey, p); onMove(p);
      await gps.record().catch(() => {});
      void gps.flush().catch(() => { /* kept on the phone until the network is back */ });
      await rest(STEP_MS);
    }
    if (alive.current) setMoving(false);
  };
  const job = ride?.state === 'ACCEPTED' ? { label: 'Sogea hadi kwa abiria', points: () => along([at, ride.from]) }
    : ride?.state === 'IN_PROGRESS' ? { label: 'Endesha hadi mwisho wa njia', points: () => along(ride.path) } : null;
  if (!job) return null;
  return (
    <section className="demo-box"><div className="apart"><h3>GPS ya mfano</h3><span className="demo-tag">Demo</span></div>
      <div className="demo-list"><button type="button" disabled={moving} onClick={() => void drive(job.points())}><b>{moving ? 'Inaendesha' : job.label}</b><small>Hutuma nafasi za kubuni kama simu iliyo barabarani</small></button></div>
    </section>
  );
}
