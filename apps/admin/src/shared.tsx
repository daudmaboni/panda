import { useEffect, useState, type ReactNode } from 'react';
import { RIDE_STATES, STATE_LABEL_SW, tzDay, type RideState } from '@ride/domain';
import { Badge, Button, ErrorText, Icon, Notice, Sheet, useAction, useResource, type ApiError } from '@ride/ui';
import type { Desk } from './app';

/** A snapshot that reloads when the server announces a change. */
export function useDesk<T>(desk: Pick<Desk, 'beat'>, key: string | null, load: () => Promise<T>) {
  const r = useResource(key, load, 30_000);
  useEffect(() => { if (desk.beat) void r.refresh(); }, [desk.beat, r.refresh]);
  return r;
}

export function DayPicker({ day, onDay }: { day: string; onDay: (d: string) => void }) {
  return <input type="date" aria-label="Tarehe ya Tanzania" max={tzDay()} value={day} onChange={(e) => e.target.value && onDay(e.target.value)} />;
}

const TONE: Record<RideState, 'grey' | 'good' | 'warn' | 'bad' | 'info'> = { SEARCHING: 'warn', ACCEPTED: 'info', ARRIVED: 'info', IN_PROGRESS: 'info', COMPLETED: 'good', CANCELLED: 'grey', NO_DRIVER: 'bad' };
export const StateBadge = ({ state }: { state: RideState }) => <Badge tone={TONE[state]}>{STATE_LABEL_SW[state]}</Badge>;
export const STATE_OPTIONS = [['', 'Hali zote'], ...RIDE_STATES.map((s) => [s, STATE_LABEL_SW[s]] as const)] as const;

export const REVIEW_REASON_SW: Record<string, string> = {
  FARE_REVIEW: 'Nauli haikuweza kupimwa', AMOUNT_MISMATCH: 'Kiasi cha simu hakilingani', CASH_AMOUNT_DIFFERS: 'Taslimu tofauti na nauli', PARTY_DISPUTE: 'Abiria au dereva amepinga', ALREADY_PAID: 'Malipo yamerudiwa',
};

export interface Ask { title: string; text?: ReactNode; confirm: string; danger?: boolean; fields?: ReactNode; ready?: boolean; run: (key: string, reason: string) => Promise<unknown> }
/** Every change that needs a recorded reason goes through this one sheet. */
export function ReasonSheet({ ask, onClose, onDone }: { ask: Ask; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const go = useAction(async (key, why: string) => { await ask.run(key, why); return true; }, { onDone: () => { onDone(); onClose(); } });
  const short = reason.trim().length < 3;
  return (
    <Sheet title={ask.title} onClose={onClose}>
      {ask.text && <div>{ask.text}</div>}{ask.fields}
      <div className="field"><label htmlFor="reason">Sababu, itabaki kwenye kumbukumbu</label><textarea id="reason" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      <Button kind={ask.danger ? 'plain' : 'primary'} className={ask.danger ? 'danger-solid' : ''} busy={go.busy} disabled={ask.ready === false} why={short ? 'Andika sababu kwanza.' : undefined} onClick={() => void go.run(reason.trim())}>{ask.confirm}</Button>
      <Button kind="plain" onClick={onClose}>Sio sasa</Button>
      <Problem error={go.error} />
    </Sheet>
  );
}
export function Problem({ error }: { error: ApiError | null }) {
  if (!error) return null;
  const fields = Object.values(error.fields);
  const reason = typeof error.details.reason === 'string' ? error.details.reason : null;
  return <><ErrorText error={error} />{(fields.length > 0 || reason) && <p className="muted">{reason ?? [...new Set(fields)].join(' ')}</p>}</>;
}
export const ReadOnly = ({ who }: { who: string }) => <Notice><Icon name="shield" size={18} /> Unaweza kuona tu. Mabadiliko hufanywa na {who}.</Notice>;
/** Wide tables scroll inside their own box, and the box can be reached with the keyboard. */
export const Table = ({ label, children }: { label: string; children: ReactNode }) => <div className="table" role="region" aria-label={label} tabIndex={0}><table>{children}</table></div>;
