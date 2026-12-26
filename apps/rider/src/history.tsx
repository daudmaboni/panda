import { useState } from 'react';
import type { Receipt, Ride, RideSummary } from '@ride/contracts';
import { STATE_LABEL_SW, formatDateTime, formatTzs } from '@ride/domain';
import { Button, Empty, ErrorText, HelpSheet, Loaded, Sheet, useAction, useApi, useResource } from '@ride/ui';
import { Rating, ReceiptCard } from './ride-end';

export function HistorySheet({ onClose }: { onClose: () => void }) {
  const api = useApi();
  const [id, setId] = useState<string | null>(null);
  const first = useResource('history', () => api.get<{ items: RideSummary[]; nextCursor: string | null }>('/rides?limit=20'));
  const [more, setMore] = useState<{ items: RideSummary[]; nextCursor: string | null } | null>(null);
  const cursor = more ? more.nextCursor : first.data?.nextCursor;
  const next = useAction(() => api.get<{ items: RideSummary[]; nextCursor: string | null }>(`/rides?limit=20&cursor=${encodeURIComponent(cursor!)}`), { onDone: (r) => setMore((m) => ({ items: [...(m?.items ?? []), ...r.items], nextCursor: r.nextCursor })) });
  if (id) return <Detail id={id} onBack={() => { setId(null); void first.refresh(); }} />;
  return (
    <Sheet title="Historia ya safari" onClose={onClose}>
      <Loaded of={first}>{(d) => (d.items.length ? (
        <div>{[...d.items, ...(more?.items ?? [])].map((r) => (
          <button type="button" className="line" key={r.id} onClick={() => setId(r.id)}><span className="apart"><b>{r.fromLabel} – {r.toLabel}</b><b className="nums">{r.fareTzs !== null ? formatTzs(r.fareTzs) : ''}</b></span><small>{formatDateTime(r.requestedAt)} · {STATE_LABEL_SW[r.state]}{r.myRating ? ` · ${r.myRating} ★` : ''}</small></button>
        ))}</div>
      ) : <Empty title="Bado huna safari"><p>Safari zako na risiti zitaonekana hapa.</p><Button onClick={onClose}>Omba safari</Button></Empty>)}</Loaded>
      {cursor && <Button kind="secondary" busy={next.busy} onClick={() => void next.run()}>Onyesha za zamani zaidi</Button>}
      <ErrorText error={next.error} />
    </Sheet>
  );
}

function Detail({ id, onBack }: { id: string; onBack: () => void }) {
  const api = useApi();
  const [help, setHelp] = useState(false);
  const ride = useResource(`ride:${id}`, () => api.get<Ride>(`/rides/${id}`));
  const receipt = useResource(ride.data?.receiptId ? `receipt:${ride.data.receiptId}` : null, () => api.get<Receipt>(`/receipts/${ride.data!.receiptId}`));
  if (help && ride.data) return <HelpSheet ride={ride.data} supportPhone={ride.data.supportPhone} onClose={() => setHelp(false)} />;
  return (
    <Sheet title="Safari" onClose={onBack}>
      <Loaded of={ride}>{(r) => <>
        {r.receiptId ? <Loaded of={receipt}>{(x) => <ReceiptCard r={x} />}</Loaded> : <Empty title={STATE_LABEL_SW[r.state]}><p>{r.from.label} – {r.to.label}. {r.state === 'COMPLETED' ? '' : 'Hukutozwa.'}</p></Empty>}
        {r.state === 'COMPLETED' && <Rating ride={r} onRide={ride.set} />}
        <Button kind="secondary" onClick={() => setHelp(true)}>Toa taarifa kuhusu safari hii</Button>
      </>}</Loaded>
    </Sheet>
  );
}
