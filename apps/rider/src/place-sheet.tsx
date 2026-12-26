import { useMemo, useState } from 'react';
import type { Place } from '@ride/contracts';
import type { LatLng } from '@ride/domain';
import { Button, Empty, Icon, Loaded, Notice, Sheet, type useResource } from '@ride/ui';

export interface Stop extends LatLng { placeId?: string; label: string }
interface Props { which: 'from' | 'to'; places: ReturnType<typeof useResource<Place[]>>; onPick: (s: Stop) => void; onPin: () => void; onClose: () => void }

export function PlaceSheet({ which, places, onPick, onPin, onClose }: Props) {
  const [q, setQ] = useState('');
  const [gps, setGps] = useState<'idle' | 'asking' | 'denied' | 'failed'>('idle');
  const found = useFiltered(places.data ?? [], q);
  // The permission prompt appears only after this button is pressed.
  const locate = () => {
    if (!navigator.geolocation) return setGps('failed');
    setGps('asking');
    navigator.geolocation.getCurrentPosition(
      (p) => onPick({ lat: p.coords.latitude, lng: p.coords.longitude, label: 'Mahali nilipo sasa' }),
      (e) => setGps(e.code === e.PERMISSION_DENIED ? 'denied' : 'failed'), { enableHighAccuracy: true, timeout: 12_000, maximumAge: 15_000 },
    );
  };
  return (
    <Sheet title={which === 'from' ? 'Unatoka wapi?' : 'Unaenda wapi?'} onClose={onClose}>
      <input type="search" aria-label="Tafuta mahali" placeholder="Tafuta soko, stendi, mtaa" value={q} onChange={(e) => setQ(e.target.value)} />
      <div>
        {which === 'from' && <button type="button" className="place" onClick={locate} disabled={gps === 'asking'}><Icon name="loc" /><span><b>{gps === 'asking' ? 'Inatafuta ulipo' : 'Tumia mahali nilipo'}</b><small>Simu itaomba ruhusa ya eneo</small></span></button>}
        <button type="button" className="place" onClick={onPin}><Icon name="pin" /><span><b>Weka pini kwenye ramani</b><small>Kwa sehemu isiyo kwenye orodha</small></span></button>
      </div>
      {gps === 'denied' && <Notice tone="warn">Ruhusa ya eneo imekataliwa. Si tatizo: chagua mahali kwenye orodha au weka pini.</Notice>}
      {gps === 'failed' && <Notice tone="warn">Simu haijaweza kusoma mahali ulipo. Chagua mahali kwenye orodha au weka pini.</Notice>}
      <Loaded of={places}>{() => (found.length ? (
        <div>{found.map((p) => (
          <button type="button" key={p.id} className="place" onClick={() => onPick({ placeId: p.id, lat: p.lat, lng: p.lng, label: p.name })}><Icon name="pin" /><span><b>{p.name}</b>{(p.pickupHint || p.aliases.length > 0) && <small>{p.pickupHint ?? p.aliases.join(', ')}</small>}</span></button>
        ))}</div>
      ) : <Empty title={`Hatukupata “${q}”`}><p>Jaribu jina jingine la mtaa, au weka pini mahali hasa.</p><Button kind="secondary" onClick={() => setQ('')}>Onyesha maeneo yote</Button></Empty>)}</Loaded>
    </Sheet>
  );
}

const useFiltered = (places: Place[], q: string) => useMemo(() => {
  const s = q.trim().toLowerCase();
  return s ? places.filter((p) => [p.name, ...p.aliases].some((n) => n.toLowerCase().includes(s))) : places;
}, [places, q]);
