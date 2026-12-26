import { useState } from 'react';
import type { AdminCase } from '@ride/contracts';
import { CASE_LABEL_SW } from '@ride/contracts/labels';
import { formatDateTime } from '@ride/domain';
import { Badge, Button, Empty, ErrorText, Loaded, useAction, useApi, useStored, useToast } from '@ride/ui';
import type { Desk } from './app';
import { ReasonSheet, useDesk, type Ask } from './shared';

const STATUS: Record<AdminCase['status'], readonly ['bad' | 'info' | 'grey', string]> = { OPEN: ['bad', 'Haijapokelewa'], ACKNOWLEDGED: ['info', 'Inashughulikiwa'], CLOSED: ['grey', 'Imefungwa'] };
const FILTERS = [['LIVE', 'Zilizo wazi'], ['CLOSED', 'Zilizofungwa'], ['ALL', 'Zote']] as const;

export function CasesPage({ desk }: { desk: Desk }) {
  const api = useApi();
  const toast = useToast();
  const [filter, setFilter] = useStored<string>('admin:cases', 'LIVE');
  const [category, setCategory] = useStored('admin:cases:category', '');
  const [ask, setAsk] = useState<Ask | null>(null);
  const list = useDesk(desk, 'cases', () => api.get<{ items: AdminCase[] }>('/admin/cases'));
  return (
    <>
      <div className="desk-head"><h1>Matukio</h1><div className="filters">
        <select aria-label="Hali ya matukio" value={filter} onChange={(e) => setFilter(e.target.value)}>{FILTERS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
        <select aria-label="Aina ya tukio" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">Aina zote</option>{Object.entries(CASE_LABEL_SW).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
      </div></div>
      <Loaded of={list}>{(d) => {
        const shown = d.items.filter((c) => (filter === 'ALL' || (filter === 'CLOSED') === (c.status === 'CLOSED')) && (!category || c.category === category));
        return shown.length ? shown.map((c) => <CaseCard key={c.id} c={c} desk={desk} onChanged={() => void list.refresh()} onClose={() => setAsk({ title: `Funga tukio: ${CASE_LABEL_SW[c.category] ?? c.category}`, confirm: 'Funga tukio', text: 'Eleza lilivyotatuliwa. Aliyeripoti ataona maelezo haya, kwa hiyo usiweke siri za mtu mwingine.', run: (key, reason) => api.post(`/admin/cases/${c.id}`, { action: 'CLOSE', resolution: reason }, key) })} />)
          : <Empty title={filter === 'LIVE' && !category ? 'Hakuna tukio lililo wazi' : 'Hakuna tukio linalolingana'}>{filter === 'LIVE' && !category ? <p>Dharura na malalamiko mapya yataonekana hapa yenyewe.</p> : <Button className="fit" kind="secondary" onClick={() => { setFilter('ALL'); setCategory(''); }}>Onyesha yote</Button>}</Empty>;
      }}</Loaded>
      {ask && <ReasonSheet ask={ask} onClose={() => setAsk(null)} onDone={() => { toast('Tukio limefungwa.'); void list.refresh(); }} />}
    </>
  );
}

function CaseCard({ c, desk, onChanged, onClose }: { c: AdminCase; desk: Desk; onChanged: () => void; onClose: () => void }) {
  const api = useApi();
  const [note, setNote] = useState('');
  const act = useAction((key, body: object) => api.post(`/admin/cases/${c.id}`, body, key), { onDone: onChanged });
  const [tone, text] = STATUS[c.status];
  const urgent = c.severity === 'CRITICAL' && c.status !== 'CLOSED';
  return (
    <article className={`card${urgent ? ' urgent' : ''}`}>
      <div className="apart"><h2>{CASE_LABEL_SW[c.category] ?? c.category}</h2><Badge tone={tone}>{text}</Badge></div>
      <p>{c.description || 'Bila maelezo.'}</p>
      <small>{c.reporterName ?? 'Mfumo'} · {formatDateTime(c.createdAt)}{c.assignee ? ` · anashughulikia ${c.assignee}` : ''}{c.escalatedAt ? ' · imepandishwa ngazi kwa kuchelewa' : ''}</small>
      {c.notes.map((n, i) => <div className="line" key={i}><span>{n.body}</span><small>{n.author ?? 'Mfumo'} · {formatDateTime(n.at)}</small></div>)}
      {c.resolution && <p><b>Uamuzi:</b> {c.resolution}</p>}
      {c.status !== 'CLOSED' && <form className="row" onSubmit={(e) => { e.preventDefault(); void act.run({ action: 'NOTE', body: note.trim() }).then((r) => r !== undefined && setNote('')); }}><input className="grow" aria-label="Andika hatua uliyochukua" placeholder="Hatua uliyochukua" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /><Button type="submit" className="fit" kind="secondary" disabled={note.trim().length < 2 || act.busy}>Hifadhi</Button></form>}
      <div className="small-btns">
        {c.status === 'OPEN' && <Button className="fit" busy={act.busy} onClick={() => void act.run({ action: 'ACKNOWLEDGE' })}>Pokea tukio</Button>}
        {c.rideId && desk.can('rides.read') && <a className="btn secondary fit" href={`#/safari/${c.rideId}`}>Fungua safari {c.rideCode}</a>}
        {c.status !== 'CLOSED' && <Button className="fit" kind="plain" onClick={onClose}>Funga tukio</Button>}
      </div>
      <ErrorText error={act.error} />
    </article>
  );
}
