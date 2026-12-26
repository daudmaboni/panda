import { useState } from 'react';
import type { FinanceSummary } from '@ride/contracts';
import { LEDGER_ACCOUNT_SW } from '@ride/contracts/labels';
import { formatDateTime, formatTzs, tzDay } from '@ride/domain';
import { Badge, Button, Empty, Field, Loaded, Notice, useApi, useToast } from '@ride/ui';
import type { Desk } from './app';
import { DayPicker, REVIEW_REASON_SW, ReadOnly, ReasonSheet, useDesk, type Ask } from './shared';

type Attention = FinanceSummary['attention'][number];
type Form = { kind: 'fare'; of: Attention } | { kind: 'resolve'; of: Attention } | { kind: 'settle'; how: 'COMMISSION_PAID' | 'DRIVER_PAYOUT'; driver: FinanceSummary['drivers'][number] } | { kind: 'refund'; of: Attention } | { kind: 'decide'; approve: boolean; of: FinanceSummary['adjustments'][number] };
const ADJUST: Record<string, readonly ['warn' | 'good' | 'bad', string]> = { PROPOSED: ['warn', 'Yanasubiri mmiliki'], APPROVED: ['good', 'Yameidhinishwa'], REJECTED: ['bad', 'Yamekataliwa'] };

export function FinancePage({ desk }: { desk: Desk }) {
  const api = useApi();
  const toast = useToast();
  const [day, setDay] = useState(tzDay());
  const [form, setForm] = useState<Form | null>(null);
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const f = useDesk(desk, `finance:${day}`, () => api.get<FinanceSummary>(`/admin/finance?date=${day}`));
  const write = desk.can('finance.write');
  const open = (x: Form, first = '') => { setForm(x); setAmount(first); setReference(''); };
  const n = Number(amount);
  const whole = /^\d+$/.test(amount);
  const money = (label: string, hint?: string) => <Field label={label} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} hint={hint} />;

  let ask: Ask | null = null;
  if (form?.kind === 'fare') ask = { title: `Amua nauli ya ${form.of.code}`, confirm: 'Hifadhi nauli', ready: whole && n <= form.of.estimatedTzs, fields: money('Nauli ya mwisho (TSh)', `Isizidi makadirio aliyokubali abiria: ${formatTzs(form.of.estimatedTzs)}. Weka 0 kama hatakiwi kulipa.`), run: (key, reason) => api.post(`/admin/rides/${form.of.rideId}/fare`, { amountTzs: n, reason }, key) };
  if (form?.kind === 'resolve') ask = { title: `Thibitisha malipo ya ${form.of.code}`, confirm: 'Thibitisha imelipwa', text: `Hakikisha ${formatTzs(form.of.amountTzs ?? 0)} zimepokelewa kabla ya kuthibitisha. Hii inaingia kwenye leja.`, run: (key, reason) => api.post(`/admin/rides/${form.of.rideId}/payment/resolve`, { reason }, key) };
  if (form?.kind === 'refund') ask = { title: `Pendekeza marejesho, ${form.of.code}`, confirm: 'Tuma kwa mmiliki', ready: whole && n > 0, fields: money('Kiasi cha kurudisha (TSh)', 'Mmiliki ndiye atakayeidhinisha.'), run: (key, reason) => api.post('/admin/adjustments', { rideId: form.of.rideId, amountTzs: n, reason }, key) };
  if (form?.kind === 'settle') {
    const max = form.how === 'COMMISSION_PAID' ? form.driver.commissionDebtTzs : form.driver.payableTzs;
    ask = { title: form.how === 'COMMISSION_PAID' ? `Kamisheni kutoka kwa ${form.driver.name}` : `Malipo kwa ${form.driver.name}`, confirm: 'Rekodi', ready: whole && n > 0 && n <= max && reference.trim().length > 2, fields: <>{money('Kiasi (TSh)', `Kisizidi ${formatTzs(max)}. Hii ni rekodi tu, haitumi fedha.`)}<Field label="Namba ya kumbukumbu" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} hint="Rejea moja haiwezi kurekodiwa mara mbili." /></>, run: (key, reason) => api.post('/admin/settlements', { driverId: form.driver.driverId, kind: form.how, amountTzs: n, reference: reference.trim(), reason }, key) };
  }
  if (form?.kind === 'decide') ask = { title: form.approve ? 'Idhinisha marejesho' : 'Kataa marejesho', confirm: form.approve ? 'Idhinisha' : 'Kataa', danger: !form.approve, text: `${formatTzs(form.of.amountTzs)} kwa safari ${form.of.code}. ${form.of.reason}`, run: (key, reason) => api.post(`/admin/adjustments/${form.of.id}/decision`, { approve: form.approve, reason }, key) };

  return (
    <>
      <div className="desk-head"><h1>Fedha</h1><div className="filters"><DayPicker day={day} onDay={setDay} /><a className="btn secondary fit" href={`/v1/admin/finance.csv?date=${day}`} download>Pakua CSV</a></div></div>
      {!write && <ReadOnly who="mhasibu. Wewe unaidhinisha marejesho" />}
      <Loaded of={f} lines={6}>{(d) => (
        <>
          {!d.balanced && <Notice tone="bad"><b>Leja hailingani.</b> Simamisha malipo kwa madereva hadi tofauti ipatikane.</Notice>}
          <div className="tiles">{([['Nauli za siku', d.totals.grossTzs], ['Taslimu', d.totals.cashTzs], ['Kwa simu', d.totals.mobileTzs], ['Yanasubiri', d.totals.pendingTzs], ['Kamisheni', d.totals.commissionTzs], ['Tozo', d.totals.levyTzs], ['Marejesho', d.totals.refundsTzs]] as const).map(([t, v]) => <div key={t}><small>{t}</small><div className="big">{formatTzs(v)}</div></div>)}</div>
          <section className="card"><h2>Yanayohitaji uamuzi</h2>{d.attention.length ? d.attention.map((a) => (
            <div className="line" key={a.rideId}><div className="apart"><span><b>{a.code}</b><br /><small>{REVIEW_REASON_SW[a.reviewReason ?? (a.fareStatus === 'REVIEW' ? 'FARE_REVIEW' : 'PARTY_DISPUTE')] ?? a.reviewReason} · {a.method === 'CASH' ? 'Taslimu' : 'Simu'}</small></span><b>{formatTzs(a.amountTzs ?? a.estimatedTzs)}{a.amountTzs === null && ' (makadirio)'}</b></div>
              {write && <div className="small-btns">{a.fareStatus === 'REVIEW' ? <Button className="fit" onClick={() => open({ kind: 'fare', of: a }, String(a.estimatedTzs))}>Amua nauli</Button> : <><Button className="fit" onClick={() => open({ kind: 'resolve', of: a })}>Thibitisha imelipwa</Button>{a.status === 'PAID' && <Button className="fit" kind="secondary" onClick={() => open({ kind: 'refund', of: a })}>Pendekeza marejesho</Button>}</>}</div>}</div>
          )) : <Empty title="Hakuna kinachosubiri uamuzi"><p>Malipo yenye tofauti na nauli zisizopimika zitaonekana hapa.</p></Empty>}</section>
          <section className="card"><h2>Hesabu za madereva</h2>{d.drivers.length ? d.drivers.map((x) => (
            <div className="line" key={x.driverId}><div className="apart"><b>{x.name}</b><span className="right">Anadaiwa {formatTzs(x.commissionDebtTzs)}<br /><small>Tunapaswa kumlipa {formatTzs(x.payableTzs)}</small></span></div>
              {write && (x.commissionDebtTzs > 0 || x.payableTzs > 0) && <div className="small-btns">{x.commissionDebtTzs > 0 && <Button className="fit" kind="secondary" onClick={() => open({ kind: 'settle', how: 'COMMISSION_PAID', driver: x }, String(x.commissionDebtTzs))}>Rekodi kamisheni</Button>}{x.payableTzs > 0 && <Button className="fit" kind="secondary" onClick={() => open({ kind: 'settle', how: 'DRIVER_PAYOUT', driver: x }, String(x.payableTzs))}>Rekodi malipo kwa dereva</Button>}</div>}</div>
          )) : <p className="muted">Hesabu zitaanza baada ya malipo ya kwanza.</p>}</section>
          <div className="cols">
            <section className="card"><h2>Marejesho</h2>{d.adjustments.length ? d.adjustments.map((a) => (
              <div className="line" key={a.id}><div className="apart"><b>{a.code} · {formatTzs(a.amountTzs)}</b><Badge tone={ADJUST[a.status]?.[0]}>{ADJUST[a.status]?.[1] ?? a.status}</Badge></div><small>{a.reason} · {a.requestedBy} · {formatDateTime(a.createdAt)}</small>
                {a.status === 'PROPOSED' && desk.can('finance.approve') && <div className="small-btns"><Button className="fit" onClick={() => open({ kind: 'decide', approve: true, of: a })}>Idhinisha</Button><Button className="fit" kind="danger" onClick={() => open({ kind: 'decide', approve: false, of: a })}>Kataa</Button></div>}</div>
            )) : <p className="muted">Hakuna marejesho yaliyopendekezwa.</p>}</section>
            <section className="card"><div className="apart"><h2>Mizania</h2><Badge tone={d.balanced ? 'good' : 'bad'}>{d.balanced ? 'Inalingana' : 'Hailingani'}</Badge></div><div className="table"><table><thead><tr><th>Akaunti</th><th className="n">Debiti</th><th className="n">Krediti</th></tr></thead><tbody>{d.trialBalance.map((t) => <tr key={t.account}><td>{LEDGER_ACCOUNT_SW[t.account] ?? t.account}</td><td className="n">{formatTzs(t.debit)}</td><td className="n">{formatTzs(t.credit)}</td></tr>)}</tbody></table></div><p className="muted">Mizania ni ya leja yote tangu mwanzo. Kamisheni huhesabiwa siku malipo yalipothibitishwa.</p></section>
          </div>
        </>
      )}</Loaded>
      {ask && <ReasonSheet ask={ask} onClose={() => setForm(null)} onDone={() => { toast('Imehifadhiwa.'); void f.refresh(); }} />}
    </>
  );
}
