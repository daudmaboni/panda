import { useState } from 'react';
import type { DriverReport } from '@ride/contracts';
import { formatTime, formatTzs, tzDay } from '@ride/domain';
import { Empty, HelpSheet, IconButton, Loaded, Notice, Rows, useApi, useResource, PILOT } from '@ride/ui';

const shift = (day: string, by: number) => new Date(Date.parse(`${day}T12:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);

export function ReportPage() {
  const api = useApi();
  const today = tzDay();
  const [day, setDay] = useState(today);
  const [dispute, setDispute] = useState<DriverReport['trips'][number] | null>(null);
  const report = useResource(`report:${day}`, () => api.get<DriverReport>(`/driver/report?date=${day}`));
  return (
    <main className="page">
      <h1>Ripoti ya siku</h1>
      <div className="row"><IconButton name="back" label="Siku iliyopita" onClick={() => setDay(shift(day, -1))} /><input className="grow" type="date" aria-label="Tarehe" max={today} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} /><IconButton name="right" label="Siku inayofuata" disabled={day >= today} onClick={() => setDay(shift(day, 1))} /></div>
      <Loaded of={report} lines={6}>{(r) => (
        <>
          <div className="tiles"><div><small>Nauli zote</small><div className="big">{formatTzs(r.grossTzs)}</div></div><div><small>Safari</small><div className="big">{r.trips.length}</div></div></div>
          {PILOT ? <Notice>Nauli hizi ni za kulinganisha tu. Safari za jaribio ni bure.</Notice> : <><section className="card"><h2>Taslimu na kamisheni</h2><Rows items={[
            ['Taslimu uliyopokea', formatTzs(r.cashReceivedTzs)], ['Deni la kuanzia siku', formatTzs(r.openingDebtTzs)], ['Kamisheni mpya', `+${formatTzs(r.newCommissionTzs)}`], r.commissionReversedTzs > 0 && ['Kamisheni iliyorudishwa', `−${formatTzs(r.commissionReversedTzs)}`], ['Kamisheni uliyolipa', `−${formatTzs(r.commissionPaidTzs)}`], ['Unachodaiwa sasa', <b key="d" data-testid="closing-debt">{formatTzs(r.closingDebtTzs)}</b>],
          ]} /></section>
          <section className="card"><h2>Malipo ya simu</h2><Rows items={[['Yanasubiri uthibitisho', formatTzs(r.mobilePendingTzs)], ['Uliyolipwa siku hii', formatTzs(r.paidOutTzs)], ['Unachotudai', formatTzs(r.payableTzs)]]} /></section></>}
          <section className="card"><h2>Safari za siku hii</h2>
            {r.trips.length ? <div>{r.trips.map((t) => (
              <div className="line" key={t.rideId}><div className="apart"><b>{t.code}</b><b className="nums">{t.fareTzs === null ? PILOT ? 'Haikupimwa' : 'Inahakikiwa' : formatTzs(t.fareTzs)}</b></div><div className="apart"><small>Saa {formatTime(t.completedAt)} · {t.paymentStatus !== 'WAIVED' && `${t.method === 'CASH' ? 'Taslimu' : 'Simu'} · `}{t.paymentStatus === 'WAIVED' ? 'Bure' : t.paymentStatus === 'PAID' ? 'Imelipwa' : t.paymentStatus === 'DISPUTED' ? 'Inachunguzwa' : 'Inasubiri'}{!PILOT && t.commissionTzs !== null && ` · kamisheni ${formatTzs(t.commissionTzs)}`}</small>{!PILOT && <button type="button" className="link" onClick={() => setDispute(t)}>Pinga hesabu</button>}</div></div>
            ))}</div> : <Empty title="Hakuna safari siku hii"><p>Chagua tarehe nyingine hapo juu.</p></Empty>}
          </section>
          <Notice>Siku inahesabiwa kwa saa za Tanzania, kuanzia saa sita usiku.</Notice>
        </>
      )}</Loaded>
      {dispute && <HelpSheet ride={{ id: dispute.rideId, code: dispute.code, state: 'COMPLETED' }} start="PAYMENT" onClose={() => setDispute(null)} />}
    </main>
  );
}
