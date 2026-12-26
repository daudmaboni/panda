import { useState } from 'react';
import type { AdminDriver } from '@ride/contracts';
import { DOCUMENT_LABEL_SW, VEHICLE_LABEL_SW, formatDateTime } from '@ride/domain';
import { Avatar, Badge, Button, Empty, ErrorText, Icon, Loaded, Notice, Rows, useAction, useApi, useStored, useToast } from '@ride/ui';
import type { Desk } from './app';
import { ReadOnly, ReasonSheet, useDesk, type Ask } from './shared';

type Doc = AdminDriver['documents'][number];
type Decision = 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export const DRIVER_STATUS: Record<string, readonly ['grey' | 'good' | 'warn' | 'bad', string]> = { PENDING: ['warn', 'Anasubiri uhakiki'], APPROVED: ['good', 'Imeidhinishwa'], REJECTED: ['bad', 'Imekataliwa'], SUSPENDED: ['bad', 'Imesimamishwa'] };
const CHECK: Record<string, string> = { VALID: 'Imethibitishwa na mfano', INVALID: 'Si halali', MISMATCH: 'Taarifa hazilingani', EXPIRED: 'Imeisha muda', UNAVAILABLE: 'Mfumo wa uhakiki haupatikani' };
const Status = ({ of }: { of: string }) => <Badge tone={DRIVER_STATUS[of]?.[0]}>{DRIVER_STATUS[of]?.[1] ?? of}</Badge>;

export function DriversPage({ desk }: { desk: Desk }) {
  const api = useApi();
  const toast = useToast();
  const [status, setStatus] = useStored('admin:drivers', '');
  const [find, setFind] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const list = useDesk(desk, 'drivers', () => api.get<{ items: AdminDriver[] }>('/admin/drivers'));
  const reviewer = desk.can('drivers.review');
  const decide = (subject: 'DRIVER' | 'VEHICLE' | 'DOCUMENT', subjectId: string, decision: Decision, what: string): Ask => {
    const verb = { APPROVED: 'Idhinisha', REJECTED: 'Kataa', SUSPENDED: 'Simamisha' }[decision];
    return { title: `${verb} ${what}`, confirm: verb, danger: decision !== 'APPROVED', text: decision === 'APPROVED' ? undefined : 'Dereva ataona sababu hii.', run: (key, reason) => api.post('/admin/reviews', { subject, subjectId, decision, reason }, key) };
  };
  const recheck = useAction((_k, id: string) => api.post<{ status: string; reason: string | null }>(`/admin/vehicles/${id}/check`), {
    onDone: (r) => { toast(`Matokeo ya uhakiki: ${CHECK[r.status] ?? r.status}.`, { bad: r.status !== 'VALID' }); void list.refresh(); }, onError: (e) => toast(e.message, { bad: true }),
  });

  const documents = (docs: Doc[]) => docs.map((d) => <DocumentRow key={d.id} doc={d} reviewer={reviewer} onDecide={(x) => setAsk(decide('DOCUMENT', d.id, x, DOCUMENT_LABEL_SW[d.type].toLowerCase()))} />);
  return (
    <>
      <div className="desk-head"><h1>Madereva</h1><div className="filters">
        <input type="search" aria-label="Tafuta kwa jina au namba ya chombo" placeholder="Jina au namba ya chombo" value={find} onChange={(e) => setFind(e.target.value)} />
        <select aria-label="Hali ya dereva" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Wote</option>{Object.entries(DRIVER_STATUS).map(([v, [, t]]) => <option key={v} value={v}>{t}</option>)}</select>
      </div></div>
      {!reviewer && <ReadOnly who="mhakiki" />}
      <Loaded of={list} lines={5}>{(d) => {
        const q = find.trim().toLowerCase().replace(/\s/g, '');
        const shown = d.items.filter((x) => (!status || x.status === status) && (!q || `${x.name ?? ''}${x.vehicles.map((v) => v.plate).join('')}`.toLowerCase().replace(/\s/g, '').includes(q)));
        return shown.length ? shown.map((x) => {
          const isOpen = open === x.id;
          return (
            <article className="card" key={x.id}>
              <button type="button" className="row plain-row" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : x.id)}><Avatar name={x.name ?? '?'} /><span className="grow"><b>{x.name ?? 'Hana jina'}</b><br /><small>{x.vehicles.map((v) => `${VEHICLE_LABEL_SW[v.vehicleClass]} ${v.plate}`).join(', ') || 'Hana chombo'} · safari {x.trips}{x.rating ? ` · ${x.rating} ★` : ''}</small></span><span className="row wrap end">{x.online && <Badge tone="info">Yuko hewani</Badge>}<Status of={x.status} /></span></button>
              {isOpen && <>
                {x.statusReason && <Notice tone="warn"><b>Sababu ya mwisho:</b> {x.statusReason}</Notice>}
                <div className="cols">
                  <section><h3>Dereva</h3><Rows items={[['Simu', x.phoneMasked], ['Leseni', x.licenceNo ?? 'Haijawekwa'], ['Eneo', x.zone ?? 'Halijachaguliwa']]} />{documents(x.documents)}
                    {reviewer && <div className="small-btns">{x.status !== 'APPROVED' && <Button className="fit" onClick={() => setAsk(decide('DRIVER', x.id, 'APPROVED', x.name ?? 'dereva'))}>Idhinisha dereva</Button>}{x.status === 'PENDING' && <Button className="fit" kind="danger" onClick={() => setAsk(decide('DRIVER', x.id, 'REJECTED', x.name ?? 'dereva'))}>Kataa</Button>}{x.status === 'APPROVED' && <Button className="fit" kind="danger" onClick={() => setAsk(decide('DRIVER', x.id, 'SUSPENDED', x.name ?? 'dereva'))}>Simamisha dereva</Button>}</div>}
                  </section>
                  {x.vehicles.map((v) => (
                    <section key={v.id}><div className="apart"><h3>{v.plate}</h3><Status of={v.status} /></div>
                      <Rows items={[['Chombo', `${v.colour}, ${v.model}`], ['Viti vya abiria', v.seats], v.vehicleClass === 'BODA' && ['Helmeti', v.helmets], ['Ruhusa ya mwenye chombo', v.ownerConsent ? 'Ipo' : 'Haijathibitishwa'], ['Uhakiki wa chombo', v.checkStatus ? CHECK[v.checkStatus] ?? v.checkStatus : 'Haujafanyika'], v.statusReason && ['Sababu', v.statusReason]]} />
                      {documents(v.documents)}
                      {reviewer && <div className="small-btns">{v.status !== 'APPROVED' && <Button className="fit" onClick={() => setAsk(decide('VEHICLE', v.id, 'APPROVED', v.plate))}>Idhinisha chombo</Button>}<Button className="fit" kind="secondary" busy={recheck.busy} onClick={() => void recheck.run(v.id)}>Hakiki tena</Button>{v.status === 'APPROVED' && <Button className="fit" kind="danger" onClick={() => setAsk(decide('VEHICLE', v.id, 'SUSPENDED', v.plate))}>Simamisha chombo</Button>}</div>}
                    </section>
                  ))}
                </div>
              </>}
            </article>
          );
        }) : <Empty title={find ? `Hakuna dereva anayelingana na “${find}”` : 'Hakuna dereva katika hali hii'}><Button className="fit" kind="secondary" onClick={() => { setFind(''); setStatus(''); }}>Onyesha wote</Button></Empty>;
      }}</Loaded>
      {ask && <ReasonSheet ask={ask} onClose={() => setAsk(null)} onDone={() => { toast('Uamuzi umehifadhiwa.'); void list.refresh(); }} />}
    </>
  );
}

const DOC_STATUS: Record<string, readonly ['grey' | 'good' | 'warn' | 'bad', string]> = { PENDING: ['warn', 'Inasubiri'], APPROVED: ['good', 'Imekubaliwa'], REJECTED: ['bad', 'Imekataliwa'], REPLACED: ['grey', 'Imebadilishwa'] };
function DocumentRow({ doc, reviewer, onDecide }: { doc: Doc; reviewer: boolean; onDecide: (d: Decision) => void }) {
  const api = useApi();
  const expired = Date.parse(doc.expiresAt) <= Date.now();
  const [tone, text] = expired ? ['bad', 'Imeisha muda'] as const : DOC_STATUS[doc.status]!;
  const link = useAction(() => api.post<{ url: string; expiresInSeconds: number }>(`/admin/documents/${doc.id}/link`));
  const [shown, setShown] = useState<{ url: string; expiresInSeconds: number } | null>(null);
  return (
    <div className="line">
      <div className="apart"><span><b>{DOCUMENT_LABEL_SW[doc.type]}</b><br /><small>Mwisho {formatDateTime(doc.expiresAt)}</small></span><Badge tone={tone}>{text}</Badge></div>
      {doc.reason && <small>{doc.reason}</small>}
      {reviewer && <div className="small-btns"><Button className="fit" kind="plain" icon="doc" busy={link.busy} onClick={() => void link.run().then((r) => r && setShown(r))}>Fungua hati</Button>{doc.status === 'PENDING' && <><Button className="fit" kind="secondary" why={expired ? 'Hati hii imeisha muda.' : undefined} onClick={() => onDecide('APPROVED')}>Kubali</Button><Button className="fit" kind="danger" onClick={() => onDecide('REJECTED')}>Kataa</Button></>}</div>}
      {shown && <p className="muted"><Icon name="shield" size={16} /> <a href={shown.url} target="_blank" rel="noopener noreferrer">Tazama hati</a>. Kiungo kinadumu kwa sekunde {shown.expiresInSeconds}. Umerekodiwa kuwa umeifungua.</p>}
      <ErrorText error={link.error} />
    </div>
  );
}
