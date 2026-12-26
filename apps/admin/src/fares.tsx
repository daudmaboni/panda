import { useState, type ReactNode } from 'react';
import type { FareRuleView, ZoneMap, ZoneView } from '@ride/contracts';
import { VEHICLE_LABEL_SW, calculateFare, formatDateTime, formatKm, formatTzs, toTzIso, type VehicleClass } from '@ride/domain';
import { Badge, Button, Field, Loaded, MapView, Notice, Rows, useApi, useResource, useToast } from '@ride/ui';
import type { Desk } from './app';
import { ReasonSheet, useDesk, type Ask } from './shared';

const STATUS: Record<string, readonly ['grey' | 'warn' | 'bad', string]> = { PROPOSED: ['warn', 'Inasubiri idhini'], APPROVED: ['grey', 'Iliyoidhinishwa'], REJECTED: ['bad', 'Imekataliwa'] };
const RATES = [['minFareTzs', 'Nauli ya chini (TSh)'], ['baseTzs', 'Kuanza safari (TSh)'], ['perKmTzs', 'Kwa kilomita (TSh)'], ['perMinTzs', 'Kwa dakika (TSh)']] as const;
type RateKey = (typeof RATES)[number][0];

export function FaresPage({ desk }: { desk: Desk }) {
  const api = useApi();
  const toast = useToast();
  const fares = useDesk(desk, 'fares', () => api.get<{ items: FareRuleView[] }>('/admin/fares'));
  const zones = useDesk(desk, 'zones', () => api.get<{ items: ZoneView[] }>('/admin/zones'));
  const [ask, setAsk] = useState<Ask | null>(null);
  const [draft, setDraft] = useState<FareRuleView | null>(null);
  const [zone, setZone] = useState<ZoneView | null>(null);
  const done = () => { toast('Imehifadhiwa.'); void fares.refresh(); void zones.refresh(); };
  const zoneName = (slug: string) => zones.data?.items.find((z) => z.slug === slug)?.name ?? slug;
  return (
    <>
      <h1>Bei na mipaka</h1>
      <Notice>Viwango hivi ni vya kujaribu. Bei mpya hupendekezwa na mmiliki na kuidhinishwa na mhakiki. Mipaka ya LATRA ithibitishwe kabla ya kutoza fedha halisi.</Notice>
      <Loaded of={fares} lines={6}>{(d) => {
        const now = d.items.filter((r) => r.inForce || r.status === 'PROPOSED');
        const old = d.items.filter((r) => !now.includes(r));
        return <><div className="cols">{now.map((r) => <Rule key={r.id} r={r} zone={zoneName(r.zone)}>
          {r.status === 'PROPOSED' ? desk.can('fares.approve') && <div className="small-btns">{([true, false] as const).map((approve) => <Button key={String(approve)} className="fit" kind={approve ? 'primary' : 'danger'} onClick={() => setAsk({ title: `${approve ? 'Idhinisha' : 'Kataa'} bei toleo ${r.version}`, confirm: approve ? 'Idhinisha bei' : 'Kataa bei', danger: !approve, text: 'Safari zilizoombwa tayari zitabaki na bei ya zamani.', run: (key, reason) => api.post(`/admin/fares/${r.id}/decision`, { approve, reason }, key) })}>{approve ? 'Idhinisha' : 'Kataa'}</Button>)}</div>
            : desk.can('fares.propose') && <Button className="fit" kind="secondary" onClick={() => setDraft(r)}>Pendekeza bei mpya</Button>}
        </Rule>)}</div>{old.length > 0 && <details><summary>Matoleo ya awali ({old.length})</summary><div className="cols">{old.map((r) => <Rule key={r.id} r={r} zone={zoneName(r.zone)} />)}</div></details>}</>;
      }}</Loaded>
      <h2>Maeneo ya huduma</h2>
      <Loaded of={zones}>{(d) => <div className="cols">{d.items.map((z) => (
        <article className="card" key={z.slug}><div className="apart"><h3>{z.name}</h3><Badge tone={z.isActive ? 'good' : 'grey'}>{z.isActive ? 'Limefunguliwa' : 'Halijafunguliwa'}</Badge></div>
          <Rows items={[['Alama za mahali', z.places], ['Madereva', z.drivers], ['Umbali wa kutafuta', z.searchRadiiM.map(formatKm).join(', ')], ['Madereva kwa raundi', z.offerBatch], ['Muda wa kujibu', `Sekunde ${z.offerTtlS}`], ['Muda wa kutafuta', `Sekunde ${z.searchTtlS}`], ['Zamu iliyopangwa', z.requireShiftPlan ? 'Inahitajika' : 'Haihitajiki']]} />
          {desk.can('zones.write') && <Button className="fit" kind="secondary" onClick={() => setZone(z)}>Badilisha mipangilio</Button>}</article>
      ))}</div>}</Loaded>
      {draft && <Proposal from={draft} onClose={() => setDraft(null)} onDone={done} />}
      {zone && <ZoneForm z={zone} onClose={() => setZone(null)} onDone={done} />}
      {ask && <ReasonSheet ask={ask} onClose={() => setAsk(null)} onDone={done} />}
    </>
  );
}

function Rule({ r, zone, children }: { r: FareRuleView; zone: string; children?: ReactNode }) {
  return (
    <article className="card"><div className="apart"><h3>{VEHICLE_LABEL_SW[r.vehicleClass]}, {zone}</h3><Badge tone={r.inForce ? 'good' : STATUS[r.status]?.[0]}>{r.inForce ? 'Inatumika' : STATUS[r.status]?.[1]}</Badge></div>
      <Rows items={[...RATES.map(([k, t]) => [t.replace(' (TSh)', ''), formatTzs(r[k])] as const), ['Kamisheni', `${r.commissionBps / 100}%`], ['Tozo', `${r.levyBps / 100}%`], ['Inaanza', formatDateTime(r.validFrom)], ['Toleo', r.version], ['Aliyependekeza', r.proposedBy ?? ''], r.decidedBy && ['Aliyeamua', r.decidedBy]]} />
      <Examples list={r.examples} /><small>{r.reason}</small>{children}</article>
  );
}
const Examples = ({ list }: { list: FareRuleView['examples'] }) => <div className="tiles three">{list.map((e) => <div key={e.metres}><small>{formatKm(e.metres)}, dak {Math.round(e.seconds / 60)}</small><div><b>{formatTzs(e.totalTzs)}</b></div></div>)}</div>;

function Proposal({ from, onClose, onDone }: { from: FareRuleView; onClose: () => void; onDone: () => void }) {
  const api = useApi();
  const [v, setV] = useState<Record<RateKey | 'commission' | 'levy', string>>({ minFareTzs: String(from.minFareTzs), baseTzs: String(from.baseTzs), perKmTzs: String(from.perKmTzs), perMinTzs: String(from.perMinTzs), commission: String(from.commissionBps / 100), levy: String(from.levyBps / 100) });
  const [start, setStart] = useState('');
  const n = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x)])) as Record<keyof typeof v, number>;
  const ok = Object.values(v).every((x) => x !== '' && Number(x) >= 0);
  const rates = { minFareTzs: n.minFareTzs, baseTzs: n.baseTzs, perKmTzs: n.perKmTzs, perMinTzs: n.perMinTzs };
  const fields = (
    <>
      <div className="grid2">{RATES.map(([k, t]) => <Field key={k} label={t} inputMode="numeric" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/\D/g, '') })} />)}
        <Field label="Kamisheni (%)" inputMode="decimal" value={v.commission} onChange={(e) => setV({ ...v, commission: e.target.value.replace(/[^\d.]/g, '') })} /><Field label="Tozo (%)" inputMode="decimal" value={v.levy} onChange={(e) => setV({ ...v, levy: e.target.value.replace(/[^\d.]/g, '') })} /></div>
      {ok && <><b>Mifano mitatu ya safari</b><Examples list={from.examples.map((e) => ({ ...e, totalTzs: calculateFare({ ...rates, shortTripMetres: from.shortTripMetres }, e.metres, e.seconds).totalTzs }))} /></>}
      <Field type="datetime-local" label="Inaanza kutumika, saa za Tanzania" value={start} onChange={(e) => setStart(e.target.value)} hint="Ukiacha wazi itaanza mara tu ikiidhinishwa." />
    </>
  );
  const ask: Ask = {
    title: `Bei mpya ya ${VEHICLE_LABEL_SW[from.vehicleClass as VehicleClass].toLowerCase()}`, confirm: 'Tuma kwa mhakiki', ready: ok, fields,
    run: (key, reason) => api.post('/admin/fares', { ...rates, zone: from.zone, vehicleClass: from.vehicleClass, commissionBps: Math.round(n.commission * 100), levyBps: Math.round(n.levy * 100), validFrom: start ? `${start}:00+03:00` : toTzIso(new Date()), reason }, key),
  };
  return <ReasonSheet ask={ask} onClose={onClose} onDone={onDone} />;
}

function ZoneForm({ z, onClose, onDone }: { z: ZoneView; onClose: () => void; onDone: () => void }) {
  const api = useApi();
  const [v, setV] = useState({ searchRadiiM: z.searchRadiiM.join(', '), offerBatch: String(z.offerBatch), offerTtlS: String(z.offerTtlS), searchTtlS: String(z.searchTtlS), gpsStaleS: String(z.gpsStaleS), arriveRadiusM: String(z.arriveRadiusM), boundary: z.boundary.map((p) => `${p.lat}, ${p.lng}`).join('\n') });
  const map = useResource(`map:${z.slug}`, () => api.get<ZoneMap>(`/zones/${z.slug}/map`));
  const [flags, setFlags] = useState({ requireShiftPlan: z.requireShiftPlan, isActive: z.isActive });
  const text = (k: keyof typeof v, label: string, hint?: string) => <Field label={label} inputMode="numeric" hint={hint} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />;
  const points = v.boundary.trim().split('\n').map((l) => { const [lat, lng] = l.split(',').map(Number); return { lat: lat!, lng: lng! }; });
  const good = points.length >= 3 && points.every((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  const radii = v.searchRadiiM.split(',').map(Number);
  const moved = v.boundary.trim() !== z.boundary.map((p) => `${p.lat}, ${p.lng}`).join('\n');
  const ask: Ask = {
    title: z.name, confirm: 'Hifadhi mipangilio', ready: good && radii.every((r) => r > 0), text: 'Mabadiliko yanahusu maombi mapya tu.',
    fields: (
      <>
        <div className="grid2">{text('searchRadiiM', 'Umbali wa kutafuta (mita)', 'Tenganisha kwa koma')}{text('offerBatch', 'Madereva kwa raundi')}{text('offerTtlS', 'Muda wa kujibu (sekunde)')}{text('searchTtlS', 'Muda wa kutafuta (sekunde)')}{text('gpsStaleS', 'GPS huhesabika mbovu baada ya (sekunde)')}{text('arriveRadiusM', 'Umbali wa kufika (mita)')}</div>
        <label className="check"><input type="checkbox" checked={flags.requireShiftPlan} onChange={(e) => setFlags({ ...flags, requireShiftPlan: e.target.checked })} />Dereva lazima awe na zamu iliyopangwa</label>
        <label className="check"><input type="checkbox" checked={flags.isActive} onChange={(e) => setFlags({ ...flags, isActive: e.target.checked })} />Eneo limefunguliwa kwa abiria</label>
        <details><summary>Mipaka ya eneo</summary><div className="ride-map"><MapView map={map.data && { ...map.data, boundary: good ? points : z.boundary }} /></div><div className="field"><label htmlFor="edge">Pointi za mpaka, moja kwa mstari (latitudo, longitudo)</label><textarea id="edge" rows={6} value={v.boundary} onChange={(e) => setV({ ...v, boundary: e.target.value })} /></div></details>
      </>
    ),
    run: (key, reason) => api.put(`/admin/zones/${z.slug}`, { searchRadiiM: radii, offerBatch: Number(v.offerBatch), offerTtlS: Number(v.offerTtlS), searchTtlS: Number(v.searchTtlS), gpsStaleS: Number(v.gpsStaleS), arriveRadiusM: Number(v.arriveRadiusM), ...flags, ...(moved ? { boundary: points } : {}), reason }, key),
  };
  return <ReasonSheet ask={ask} onClose={onClose} onDone={onDone} />;
}
