import { useEffect, useState } from 'react';
import type { AdminRide, AdminRideRow, ZoneMap } from '@ride/contracts';
import { CANCEL_REASON_SW, CASE_LABEL_SW, LEDGER_ACCOUNT_SW } from '@ride/contracts/labels';
import { STATE_LABEL_SW, VEHICLE_LABEL_SW, formatDateTime, formatKm, formatMinutes, formatTzs, type RideState } from '@ride/domain';
import { Badge, Button, Empty, ErrorText, IconButton, Loaded, MapView, Notice, Rows, Stops, go, useAction, useApi, useResource } from '@ride/ui';
import type { Desk } from './app';
import { REVIEW_REASON_SW, ReasonSheet, STATE_OPTIONS, StateBadge, useDesk, type Ask, Table } from './shared';

const GPS = { FRESH: ['good', 'GPS hai'], STALE: ['bad', 'GPS imechelewa'], NONE: ['bad', 'Hakuna GPS'] } as const;
const PAY: Record<string, string> = { PENDING: 'Inasubiri', PAID: 'Imelipwa', DISPUTED: 'Inachunguzwa', WAIVED: 'Bure, jaribio' };
const secondsTime = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Dar_es_Salaam', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(iso));

export function RidesPage({ desk, id }: { desk: Desk; id?: string }) {
  // The list stays mounted, so its search and place are kept while a ride is open.
  return <><div hidden={!!id} className="desk-main" style={{ padding: 0, display: id ? 'none' : undefined }}><RideList desk={desk} /></div>{id && <RideDetail key={id} desk={desk} id={id} />}</>;
}

type Page = { items: AdminRideRow[]; nextCursor: string | null };
function RideList({ desk }: { desk: Desk }) {
  const api = useApi();
  const [text, setText] = useState('');
  const [f, setF] = useState({ q: '', date: '', state: '', review: false });
  useEffect(() => { const t = setTimeout(() => setF((o) => ({ ...o, q: text.trim() })), 300); return () => clearTimeout(t); }, [text]);
  const query = new URLSearchParams({ limit: '25', ...(f.q && { q: f.q }), ...(f.date && { date: f.date }), ...(f.state && { state: f.state }), ...(f.review && { review: 'true' }) }).toString();
  const list = useDesk(desk, `rides:${query}`, () => api.get<Page>(`/admin/rides?${query}`));
  const [more, setMore] = useState<Page | null>(null);
  useEffect(() => setMore(null), [query]);
  const cursor = more ? more.nextCursor : list.data?.nextCursor;
  const next = useAction(() => api.get<Page>(`/admin/rides?${query}&cursor=${encodeURIComponent(cursor!)}`), { onDone: (p) => setMore((m) => ({ items: [...(m?.items ?? []), ...p.items], nextCursor: p.nextCursor })) });
  const clear = () => { setText(''); setF({ q: '', date: '', state: '', review: false }); };
  const filtered = f.q || f.date || f.state || f.review;
  return (
    <>
      <div className="desk-head"><h1>Safari</h1><div className="filters">
        <input type="search" aria-label="Tafuta kwa namba ya safari au chombo" placeholder="Namba ya safari au chombo" value={text} onChange={(e) => setText(e.target.value)} />
        <input type="date" aria-label="Tarehe" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        <select aria-label="Hali" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })}>{STATE_OPTIONS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
        <label className="check"><input type="checkbox" checked={f.review} onChange={(e) => setF({ ...f, review: e.target.checked })} />Zinazokaguliwa</label>
      </div></div>
      <Loaded of={list} lines={6}>{(d) => (d.items.length ? (
        <Table label="Orodha ya safari"><thead><tr><th>Safari</th><th>Hali</th><th>Njia</th><th>Dereva</th><th className="n">Nauli</th><th>Malipo</th></tr></thead><tbody>
          {[...d.items, ...(more?.items ?? [])].map((r) => (
            <tr key={r.id}><td><a className="row-link" href={`#/safari/${r.id}`}>{r.code}</a><br /><small>{formatDateTime(r.requestedAt)}</small></td><td><StateBadge state={r.state} />{r.gps && r.gps !== 'FRESH' && <><br /><Badge tone={GPS[r.gps][0]}>{GPS[r.gps][1]}</Badge></>}</td><td>{r.fromLabel} – {r.toLabel}<br /><small>{VEHICLE_LABEL_SW[r.vehicleClass]}</small></td><td>{r.driverName ?? 'Hajapatikana'}<br /><small>{r.plate}</small></td><td className="n">{r.fareStatus === 'REVIEW' ? 'Inahakikiwa' : r.fareTzs === null ? '' : formatTzs(r.fareTzs)}</td><td>{r.paymentStatus ? PAY[r.paymentStatus] : ''}</td></tr>
          ))}
        </tbody></Table>
      ) : <Empty title={f.q ? `Hakuna safari inayolingana na “${f.q}”` : 'Hakuna safari hapa'}>{filtered ? <Button className="fit" kind="secondary" onClick={clear}>Ondoa vichujio vyote</Button> : <p>Safari ya kwanza ikiombwa itaonekana hapa yenyewe.</p>}</Empty>)}</Loaded>
      {cursor && <Button className="fit" kind="secondary" busy={next.busy} onClick={() => void next.run()}>Onyesha zaidi</Button>}<ErrorText error={next.error} />
    </>
  );
}

const EVENT: Record<string, string> = {
  'ride.requested': 'Abiria ameomba safari', 'offers.sent': 'Ombi limetumwa kwa madereva', 'offer.declined': 'Dereva amekataa', 'ride.accepted': 'Dereva amekubali', 'ride.arrived': 'Dereva amefika', 'ride.in_progress': 'PIN imehakikiwa, safari imeanza', 'ride.completed': 'Safari imekamilika', 'ride.cancelled': 'Safari imeghairiwa', 'ride.no_driver': 'Hakuna dereva aliyepatikana',
  'pin.wrong': 'PIN imekosewa', 'pin.locked': 'PIN imefungwa', 'pin.unlocked': 'PIN imefunguliwa', 'payment.paid': 'Malipo yamethibitishwa', 'payment.disputed': 'Malipo yamepingwa', 'payment.review': 'Malipo yamepelekwa kukaguliwa', 'payment.refunded': 'Marejesho yameidhinishwa', 'fare.decided': 'Nauli imeamuliwa', 'case.opened': 'Taarifa imefunguliwa', 'share.created': 'Abiria ameshiriki safari', 'ride.rated': 'Tathmini imetolewa',
};
const ACTOR: Record<string, string> = { RIDER: 'Abiria', DRIVER: 'Dereva', OPS: 'Mhudumu', SYSTEM: 'Mfumo' };
const END: Record<string, string> = { DESTINATION: 'mwisho wa njia', RIDER_REQUEST: 'abiria ameomba kushuka', SAFETY: 'kwa usalama' };
function detail(d: Record<string, unknown>): string {
  const out: string[] = [];
  if (typeof d.drivers === 'number') out.push(`Madereva ${d.drivers}, umbali hadi ${formatKm(Number(d.radiusM))}, raundi ${d.round}`);
  if (typeof d.metres === 'number') out.push(`Alikuwa mita ${d.metres} kutoka kwa abiria`);
  if (typeof d.attemptsLeft === 'number') out.push(`Majaribio ${d.attemptsLeft} yamebaki`);
  if (typeof d.stars === 'number') out.push(`Nyota ${d.stars}`);
  if (typeof d.amountTzs === 'number') out.push(formatTzs(d.amountTzs));
  if (typeof d.category === 'string') out.push(CASE_LABEL_SW[d.category] ?? d.category);
  if (typeof d.endReason === 'string') out.push(`Sababu ya kumaliza: ${END[d.endReason] ?? d.endReason}`);
  if (typeof d.reason === 'string') out.push(CANCEL_REASON_SW[d.reason] ?? REVIEW_REASON_SW[d.reason] ?? d.reason);
  if (d.override) out.push('Hatua ya mhudumu, si ya dereva');
  return out.join(' · ');
}
const AUDIT: Record<string, string> = { 'ride.viewed': 'Aliangalia safari hii', 'ride.override.arrive': 'Alithibitisha kufika', 'ride.override.cancel': 'Alighairi', 'ride.override.complete': 'Alimaliza safari', 'ride.override.unlock_pin': 'Alifungua PIN', 'fare.decided': 'Aliamua nauli', 'payment.resolved': 'Alithibitisha malipo', 'refund.proposed': 'Alipendekeza marejesho', 'refund.approved': 'Aliidhinisha marejesho', 'refund.rejected': 'Alikataa marejesho' };
const LEDGER_KIND: Record<string, string> = { RIDE_SETTLEMENT: 'Malipo ya safari', REFUND: 'Marejesho' };

function RideDetail({ desk, id }: { desk: Desk; id: string }) {
  const api = useApi();
  const ride = useDesk(desk, `ride:${id}`, () => api.get<AdminRide>(`/admin/rides/${id}`));
  const [ask, setAsk] = useState<Ask | null>(null);
  const zones = useResource('meta', () => api.get<{ zones: { slug: string }[] }>('/meta'));
  const slug = zones.data?.zones[0]?.slug;
  const map = useResource(slug ? `map:${slug}` : null, () => api.get<ZoneMap>(`/zones/${slug}/map`));
  const act = (action: string, title: string, confirm: string, text: string, danger = false): Ask => ({ title, confirm, text, danger, run: (key, reason) => api.post(`/admin/rides/${id}/override`, { action, reason }, key) });
  return (
    <Loaded of={ride} lines={8}>{(r) => {
      const live = ['SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(r.state);
      return (
        <>
          <div className="row wrap"><IconButton name="back" label="Rudi kwenye orodha" onClick={() => go('safari')} /><h1>{r.code}</h1><StateBadge state={r.state} />{r.gps && <Badge tone={GPS[r.gps][0]}>{GPS[r.gps][1]}</Badge>}</div>
          {r.pinLocked && r.state === 'ARRIVED' && <Notice tone="bad"><b>PIN imefungwa.</b> Hakikisha dereva na abiria wako pamoja kabla ya kuifungua.</Notice>}
          {desk.can('rides.intervene') && live && <div className="small-btns">
            {r.pinLocked && r.state === 'ARRIVED' && <Button className="fit" onClick={() => setAsk(act('UNLOCK_PIN', 'Fungua PIN', 'Fungua PIN', 'Dereva atapata majaribio mapya. Hutaona PIN yenyewe.'))}>Fungua PIN</Button>}
            {r.state === 'ACCEPTED' && <Button className="fit" kind="secondary" onClick={() => setAsk(act('ARRIVE', 'Thibitisha dereva amefika', 'Thibitisha amefika', 'Tumia pale GPS ya dereva inaposhindwa na abiria amethibitisha kwa simu.'))}>Thibitisha amefika</Button>}
            {r.state === 'IN_PROGRESS' && <Button className="fit" kind="secondary" onClick={() => setAsk(act('COMPLETE', 'Maliza safari kwa niaba ya dereva', 'Maliza safari', 'Nauli itaenda kwa mhasibu kuamuliwa.', true))}>Maliza safari</Button>}
            {r.state !== 'IN_PROGRESS' && <Button className="fit" kind="danger" onClick={() => setAsk(act('CANCEL', 'Ghairi safari', 'Ghairi safari', 'Abiria hatatozwa. Pande zote zitajulishwa.', true))}>Ghairi safari</Button>}
          </div>}
          <div className="cols">
            <section className="card"><h2>Mfululizo wa matukio</h2><ol className="timeline" data-testid="timeline">{r.events.map((e) => {
              const extra = detail(e.data);
              return <li key={e.seq} className={/cancel|wrong|locked|no_driver|disputed/.test(e.type) ? 'bad' : ''}><time dateTime={e.at}>{secondsTime(e.at)}</time><i aria-hidden="true" /><div><b>{EVENT[e.type] ?? e.type}</b><p>{ACTOR[e.actorRole] ?? e.actorRole}{e.fromState && e.toState ? ` · ${STATE_LABEL_SW[e.fromState as RideState]} hadi ${STATE_LABEL_SW[e.toState as RideState].toLowerCase()}` : ''}{extra ? ` · ${extra}` : ''}</p></div></li>;
            })}</ol></section>
            <div className="stack">
              <div className="ride-map"><MapView map={map.data} from={r.path[0]} to={r.path.at(-1)} path={r.path} track={r.track} /></div>
              {r.track.length > 1 && <p className="muted">Mstari mzima ni njia iliyopangwa. Nukta za kijani ni njia iliyorekodiwa na GPS.</p>}
              <section className="card"><h2>Safari</h2><Stops from={r.fromLabel} to={r.toLabel} /><Rows items={[
                ['Abiria', `${r.riderName ?? 'Hana jina'} · ${r.riderPhoneMasked}`], ['Dereva', r.driverName ? `${r.driverName} · ${r.plate}` : 'Hajapatikana'], ['Chombo', `${VEHICLE_LABEL_SW[r.vehicleClass]}, abiria ${r.seats}`], !!r.pickupNote && ['Maelezo', r.pickupNote],
                ['Iliyopangwa', `${formatKm(r.metres)} · ${formatMinutes(r.seconds)}`], r.measuredMetres !== null && ['Iliyopimwa', `${formatKm(r.measuredMetres)} · ${formatMinutes(r.measuredSeconds ?? 0)}`], r.closeReason && r.state === 'CANCELLED' ? ['Sababu ya kughairi', CANCEL_REASON_SW[r.closeReason] ?? (r.closeReason === 'OPS' ? 'Mhudumu' : r.closeReason)] : null,
                r.rating && ['Tathmini ya abiria', `${r.rating.stars} ★${r.rating.comment ? ` “${r.rating.comment}”` : ''}`],
              ]} /></section>
              <section className="card"><h2>Fedha</h2><Rows items={[
                ['Makadirio', `${formatTzs(r.estimatedFareTzs)}, kanuni toleo ${r.ruleVersion}`], ['Nauli ya mwisho', r.finalFareTzs === null ? (r.fareStatus === 'REVIEW' ? 'Inahakikiwa' : 'Bado') : formatTzs(r.finalFareTzs)], [`Kamisheni ${r.commissionBps / 100}%`, r.commissionTzs === null ? 'Bado' : formatTzs(r.commissionTzs)],
                r.payment && ['Malipo', `${r.payment.method === 'CASH' ? 'Taslimu' : 'Simu'} · ${PAY[r.payment.status]}`], r.reviewReason && ['Inakaguliwa kwa', REVIEW_REASON_SW[r.reviewReason] ?? r.reviewReason], r.state === 'COMPLETED' && r.payment?.status !== 'WAIVED' && ['Taarifa kwa LATRA', r.reportedToRegulator ? 'Imetumwa kwenye mfano' : 'Bado haijatumwa'],
              ]} />
                {r.ledger.length > 0 && <details><summary>Leja</summary><Table label="Leja ya safari"><thead><tr><th>Akaunti</th><th className="n">Debiti</th><th className="n">Krediti</th></tr></thead><tbody>{r.ledger.map((l, i) => <tr key={i}><td>{LEDGER_ACCOUNT_SW[l.account] ?? l.account}<br /><small>{LEDGER_KIND[l.kind] ?? l.kind}</small></td><td className="n">{l.debit ? formatTzs(l.debit) : ''}</td><td className="n">{l.credit ? formatTzs(l.credit) : ''}</td></tr>)}</tbody></Table></details>}
              </section>
              <section className="card"><details><summary>Maombi kwa madereva ({r.offers.length})</summary><div>{r.offers.map((o, i) => <div className="line" key={i}><div className="apart"><b>{o.driverName}</b><small>{({ PENDING: 'Linasubiri', ACCEPTED: 'Amekubali', DECLINED: 'Amekataa', EXPIRED: 'Muda uliisha', CLOSED: 'Lilifungwa' } as Record<string, string>)[o.status] ?? o.status}</small></div><small>Raundi {o.round} · {formatKm(o.pickupMetres)} kutoka kwa abiria</small></div>)}</div></details>
                <details><summary>Nani ameigusa safari hii</summary><div>{r.audit.map((a, i) => <div className="line" key={i}><b>{AUDIT[a.action] ?? a.action}</b><small>{a.actorName} · {formatDateTime(a.at)}{a.reason ? ` · ${a.reason}` : ''}</small></div>)}</div></details></section>
            </div>
          </div>
          {ask && <ReasonSheet ask={ask} onClose={() => setAsk(null)} onDone={() => void ride.refresh()} />}
        </>
      );
    }}</Loaded>
  );
}
