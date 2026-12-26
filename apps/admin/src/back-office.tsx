import { useState } from 'react';
import type { AdminDriver, AuditRow, Reconciliation } from '@ride/contracts';
import { ROLE_LABEL_SW, breakEven, formatDateTime, formatTime, formatTzs, tzDay, type Role } from '@ride/domain';
import { Badge, Button, Empty, Field, Loaded, Notice, Rows, Select, useAction, useApi, useResource, useStored, useToast } from '@ride/ui';
import type { Desk } from './app';
import { DayPicker, Problem, useDesk } from './shared';

interface Plan { id: string; driverId: string; driverName: string | null; startsAt: string; endsAt: string }
export function ShiftsPage({ desk }: { desk: Desk }) {
  const api = useApi();
  const toast = useToast();
  const plans = useDesk(desk, 'shifts', () => api.get<{ items: Plan[] }>('/admin/shift-plans'));
  const drivers = useResource('drivers', () => api.get<{ items: AdminDriver[] }>('/admin/drivers'));
  const [f, setF] = useState({ driverId: '', day: tzDay(), from: '06:00', to: '14:00' });
  const approved = (drivers.data?.items ?? []).filter((d) => d.status === 'APPROVED');
  const driverId = f.driverId || approved[0]?.id || '';
  const add = useAction((key) => {
    const start = `${f.day}T${f.from}:00+03:00`;
    let end = `${f.day}T${f.to}:00+03:00`;
    // A shift that ends "earlier" than it starts runs past midnight.
    if (f.to <= f.from) end = `${tzDay(new Date(Date.parse(end) + 86_400_000))}T${f.to}:00+03:00`;
    return api.post('/admin/shift-plans', { driverId, startsAt: start, endsAt: end }, key);
  }, { onDone: () => { toast('Zamu imeongezwa.'); void plans.refresh(); } });
  const byDay = new Map<string, Plan[]>();
  for (const p of plans.data?.items ?? []) { const day = tzDay(new Date(p.startsAt)); byDay.set(day, [...(byDay.get(day) ?? []), p]); }
  return (
    <>
      <h1>Zamu za madereva</h1>
      {desk.can('shifts.write') && <section className="card"><h2>Ongeza zamu</h2><div className="grid2">
        <Select label="Dereva" value={driverId} onChange={(e) => setF({ ...f, driverId: e.target.value })} options={approved.map((d) => [d.id, d.name ?? 'Hana jina'] as const)} />
        <Field label="Siku" type="date" min={tzDay()} value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} /><Field label="Kuanzia" type="time" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /><Field label="Hadi" type="time" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
      </div>{f.to <= f.from && <p className="muted">Zamu hii itaisha siku inayofuata.</p>}<Button className="fit" busy={add.busy} disabled={!driverId} onClick={() => void add.run()}>Ongeza zamu</Button><Problem error={add.error} /></section>}
      <Loaded of={plans}>{(d) => (d.items.length ? <div className="cols">{[...byDay].map(([day, items]) => <section className="card" key={day}><h3>{new Intl.DateTimeFormat('sw-TZ', { timeZone: 'Africa/Dar_es_Salaam', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${day}T12:00:00+03:00`))}</h3>{items.map((p) => <div className="line" key={p.id}><div className="apart"><b>{p.driverName}</b><span>{formatTime(p.startsAt)} hadi {formatTime(p.endsAt)}</span></div></div>)}</section>)}</div> : <Empty title="Hakuna zamu iliyopangwa"><p>Mfumo unakataa zamu mbili za dereva mmoja zinazogongana.</p></Empty>)}</Loaded>
    </>
  );
}

const ACTION: Record<string, string> = {
  'admin.login': 'Ameingia kwenye dawati', 'ride.viewed': 'Ameangalia safari', 'ride.override.arrive': 'Amethibitisha dereva kufika', 'ride.override.cancel': 'Ameghairi safari', 'ride.override.complete': 'Amemaliza safari', 'ride.override.unlock_pin': 'Amefungua PIN',
  'fare.decided': 'Ameamua nauli', 'payment.resolved': 'Amethibitisha malipo', 'refund.proposed': 'Amependekeza marejesho', 'refund.approved': 'Ameidhinisha marejesho', 'refund.rejected': 'Amekataa marejesho', 'commission.received': 'Amerekodi kamisheni', 'driver.paid_out': 'Amerekodi malipo kwa dereva', 'finance.exported': 'Amepakua CSV ya fedha',
  'fare.proposed': 'Amependekeza bei', 'fare.approved': 'Ameidhinisha bei', 'fare.rejected': 'Amekataa bei', 'zone.updated': 'Amebadilisha eneo', 'driver.applied': 'Ametuma maombi ya udereva', 'driver.approved': 'Ameidhinisha dereva', 'driver.rejected': 'Amekataa dereva', 'driver.suspended': 'Amesimamisha dereva',
  'vehicle.approved': 'Ameidhinisha chombo', 'vehicle.rejected': 'Amekataa chombo', 'vehicle.suspended': 'Amesimamisha chombo', 'vehicle.checked': 'Amehakiki chombo', 'document.approved': 'Amekubali hati', 'document.rejected': 'Amekataa hati', 'document.viewed': 'Amefungua hati', 'shift.planned': 'Amepanga zamu', 'case.acknowledge': 'Amepokea tukio', 'case.note': 'Ameandika kwenye tukio', 'case.close': 'Amefunga tukio',
};
const GROUPS = [['', 'Vitendo vyote'], ['ride.', 'Safari'], ['fare.', 'Bei'], ['payment.', 'Malipo'], ['refund.', 'Marejesho'], ['driver.', 'Madereva'], ['document.', 'Hati'], ['case.', 'Matukio'], ['zone.', 'Maeneo'], ['admin.login', 'Kuingia']] as const;
type AuditPageData = { items: AuditRow[]; nextCursor: string | null };
export function AuditPage() {
  const api = useApi();
  const [subject, setSubject] = useState('');
  const query = subject ? `?subject=${encodeURIComponent(subject)}` : '';
  const list = useResource(`audit:${subject}`, () => api.get<AuditPageData>(`/admin/audit${query}`));
  const [more, setMore] = useState<AuditPageData | null>(null);
  const cursor = more ? more.nextCursor : list.data?.nextCursor;
  const next = useAction(() => api.get<AuditPageData>(`/admin/audit${query || '?'}${query && '&'}cursor=${cursor}`), { onDone: (p) => setMore((m) => ({ items: [...(m?.items ?? []), ...p.items], nextCursor: p.nextCursor })) });
  return (
    <>
      <div className="desk-head"><h1>Kumbukumbu za usimamizi</h1><select aria-label="Aina ya kitendo" value={subject} onChange={(e) => { setSubject(e.target.value); setMore(null); }}>{GROUPS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></div>
      <p className="muted">Kumbukumbu hizi haziwezi kubadilishwa wala kufutwa kupitia mfumo.</p>
      <Loaded of={list} lines={8}>{(d) => (d.items.length ? <div className="table"><table><thead><tr><th>Muda</th><th>Mtu</th><th>Kitendo</th><th>Sababu</th></tr></thead><tbody>{[...d.items, ...(more?.items ?? [])].map((a) => (
        <tr key={a.id}><td>{formatDateTime(a.at)}</td><td><b>{a.actorName ?? 'Mfumo'}</b><br /><small>{ROLE_LABEL_SW[a.actorRole as Role] ?? a.actorRole}</small></td><td>{ACTION[a.action] ?? a.action}{a.after || a.before ? <details><summary>Mabadiliko</summary><pre>{JSON.stringify({ kabla: a.before ?? undefined, baada: a.after ?? undefined }, null, 1)}</pre></details> : null}</td><td>{a.reason}</td></tr>
      ))}</tbody></table></div> : <Empty title="Hakuna kitendo cha aina hii"><Button className="fit" kind="secondary" onClick={() => setSubject('')}>Onyesha vyote</Button></Empty>)}</Loaded>
      {cursor && <Button className="fit" kind="secondary" busy={next.busy} onClick={() => void next.run()}>Onyesha zaidi</Button>}<Problem error={next.error} />
    </>
  );
}

export function RegulatorPage() {
  const api = useApi();
  const [day, setDay] = useState(tzDay());
  const r = useResource(`latra:${day}`, () => api.get<Reconciliation>(`/admin/regulator?date=${day}`), 15_000);
  return (
    <>
      <div className="desk-head"><h1>Taarifa za LATRA</h1><DayPicker day={day} onDay={setDay} /></div>
      <Loaded of={r}>{(d) => (
        <>
          {d.sandbox && <Notice tone="warn"><b>Huu ni mfano wa ndani.</b> Hakuna taarifa inayotumwa LATRA. Njia halisi itaunganishwa baada ya kupewa nyaraka na ufunguo.</Notice>}
          <div className="tiles"><div><small>Safari zilizokamilika</small><div className="big">{d.completed}</div></div><div><small>Zilizoripotiwa</small><div className="big">{d.reported}</div></div><div><small>Hazijaripotiwa</small><div className="big">{d.missing.length}</div></div></div>
          {d.missing.length ? <div className="table"><table><thead><tr><th>Safari</th><th className="n">Majaribio</th><th>Sababu</th></tr></thead><tbody>{d.missing.map((m) => <tr key={m.rideId}><td><a className="row-link" href={`#/safari/${m.rideId}`}>{m.code}</a></td><td className="n">{m.attempts}</td><td>{m.lastError ?? 'Iko kwenye foleni'}</td></tr>)}</tbody></table></div> : <p><Badge tone="good">Hesabu inalingana</Badge></p>}
        </>
      )}</Loaded>
    </>
  );
}

const DEFAULTS = { tripsPerDay: '100', averageFareTzs: '4000', commission: '12', levy: '1', variableTzs: '90', fixedMonthlyTzs: '1050000', days: '30' };
const INPUTS = [['tripsPerDay', 'Safari kwa siku'], ['averageFareTzs', 'Nauli ya wastani (TSh)'], ['commission', 'Kamisheni (%)'], ['levy', 'Tozo (%)'], ['variableTzs', 'Gharama kwa safari (TSh)'], ['fixedMonthlyTzs', 'Gharama za mwezi (TSh)'], ['days', 'Siku kwa mwezi']] as const;
export function CalculatorPage() {
  const [v, setV] = useStored('admin:calculator', DEFAULTS);
  const n = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x) || 0])) as Record<keyof typeof DEFAULTS, number>;
  const r = breakEven({ averageFareTzs: n.averageFareTzs, commissionBps: Math.round(n.commission * 100), levyBps: Math.round(n.levy * 100), variableTzs: n.variableTzs, fixedMonthlyTzs: n.fixedMonthlyTzs, days: Math.max(1, n.days), tripsPerDay: n.tripsPerDay });
  return (
    <>
      <h1>Kikokotoo cha biashara</h1>
      <div className="cols">
        <section className="card"><div className="grid2">{INPUTS.map(([k, t]) => <Field key={k} label={t} inputMode="decimal" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/[^\d.]/g, '') })} />)}</div><Button className="fit" kind="plain" onClick={() => setV(DEFAULTS)}>Rudisha namba za mwanzo</Button></section>
        <section className="card" aria-live="polite"><h2>Matokeo</h2><Rows items={[['Kinachobaki kwa safari moja', formatTzs(r.contributionTzs)], ['Faida au hasara kwa mwezi', <b key="m">{r.monthlyTzs < 0 ? `Hasara ${formatTzs(-r.monthlyTzs)}` : `Faida ${formatTzs(r.monthlyTzs)}`}</b>], ['Safari za kufikia gharama', r.breakEvenTripsPerDay === null ? 'Haiwezekani kwa namba hizi' : `${r.breakEvenTripsPerDay} kwa siku`]]} /><p className="muted">Haya ni makadirio ya kupanga. Hayatokani na safari halisi.</p></section>
      </div>
    </>
  );
}
