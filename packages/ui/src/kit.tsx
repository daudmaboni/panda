import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { formatTime } from '@ride/domain';
import { Icon, type IconName } from './art';
import { network, type ApiError } from './client';
import { useOnline } from './hooks';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'secondary' | 'danger' | 'plain'; busy?: boolean; icon?: IconName; why?: string };
/** `why` explains a disabled button right under it, and to screen readers. */
export function Button({ kind = 'primary', busy, icon, why, children, disabled, className = '', ...rest }: ButtonProps) {
  const id = useId();
  const off = disabled || !!why;
  return (
    <>
      <button type="button" className={`btn ${kind} ${className}`} disabled={off || busy} aria-busy={busy || undefined} aria-describedby={why ? id : undefined} {...rest}>
        {busy ? <span className="spinner" aria-hidden="true" /> : icon && <Icon name={icon} size={19} />}<span>{children}</span>
      </button>
      {why && <p className="why" id={id}>{why}</p>}
    </>
  );
}
export const IconButton = ({ name, label, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { name: IconName; label: string }) => (
  <button type="button" className="icon-btn" aria-label={label} title={label} {...rest}><Icon name={name} /></button>
);

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string };
export function Field({ label, error, hint, className = '', ...rest }: FieldProps) {
  const id = useId();
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}</label>
      <input id={id} aria-invalid={!!error} aria-describedby={error || hint ? `${id}-d` : undefined} {...rest} />
      {(error || hint) && <p id={`${id}-d`} className={error ? 'error' : 'hint-text'} role={error ? 'alert' : undefined}>{error ?? hint}</p>}
    </div>
  );
}
export function Select({ label, options, hint, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; options: readonly (readonly [string, string])[]; hint?: string }) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{label}</label><select id={id} {...rest}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>{hint && <p className="hint-text">{hint}</p>}</div>;
}

export const ErrorText = ({ error }: { error: ApiError | null | undefined }) => (error ? <p className="error" role="alert">{error.message}</p> : null);

/** Rises from the bottom on phones. Closes with the x, a tap outside, or Esc. */
export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [closing, setClosing] = useState(false);
  const id = useId();
  const close = useCallback(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return onClose();
    setClosing(true);
    setTimeout(onClose, 160);
  }, [onClose]);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); return () => d?.close(); }, []);
  return (
    <dialog ref={ref} className={`sheet${wide ? ' wide' : ''}${closing ? ' closing' : ''}`} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); close(); }} onClick={(e) => { if (e.target === ref.current) close(); }}>
      <div className="sheet-body">
        <div className="apart sheet-head"><h2 id={id}>{title}</h2><IconButton name="close" label="Funga" onClick={close} /></div>
        {children}
      </div>
    </dialog>
  );
}

interface Toast { id: number; text: string; bad?: boolean; undo?: () => void }
const ToastContext = createContext<(text: string, o?: { bad?: boolean; undo?: () => void }) => void>(() => {});
export const useToast = () => useContext(ToastContext);
export function Toasts({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const next = useRef(0);
  const drop = (id: number) => setItems((l) => l.filter((t) => t.id !== id));
  const show = useCallback((text: string, o: { bad?: boolean; undo?: () => void } = {}) => {
    const id = ++next.current;
    setItems((l) => [...l.slice(-2), { id, text, ...o }]);
    setTimeout(() => drop(id), 6000);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => <div key={t.id} className={`toast${t.bad ? ' bad' : ''}`}><span>{t.text}</span>{t.undo && <button type="button" onClick={() => { t.undo!(); drop(t.id); }}>Rudisha</button>}<button type="button" aria-label="Funga ujumbe" onClick={() => drop(t.id)}><Icon name="close" size={16} /></button></div>)}
      </div>
    </ToastContext.Provider>
  );
}

export function OfflineBar() {
  const online = useOnline();
  const [since, setSince] = useState('');
  useEffect(() => { if (!online) setSince(formatTime(new Date(network.lastSeen).toISOString())); }, [online]);
  return online ? null : <div className="offline" role="status"><Icon name="alert" size={17} /> Huna mtandao. Unaona taarifa za saa {since || formatTime(new Date(network.lastSeen).toISOString())}.</div>;
}

export function Rows({ items }: { items: (readonly [ReactNode, ReactNode] | null | false | '')[] }) {
  return <dl className="rows">{items.map((r, i) => r && <div key={i}><dt>{r[0]}</dt><dd>{r[1]}</dd></div>)}</dl>;
}
export const Badge = ({ tone = 'grey', children }: { tone?: 'grey' | 'good' | 'warn' | 'bad' | 'info'; children: ReactNode }) => <span className={`badge ${tone}`}>{children}</span>;
export const Notice = ({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'bad' | 'good'; children: ReactNode }) => <div className={`notice ${tone}`}>{children}</div>;
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><h3>{title}</h3>{children}</div>;
export const Skeleton = ({ lines = 3 }: { lines?: number }) => <div className="skeleton" role="status" aria-label="Inapakia">{Array.from({ length: lines }, (_, i) => <i key={i} />)}</div>;

/** Loading, failed and ready states of one snapshot. Older data stays on screen while a refresh fails. */
export function Loaded<T>({ of, children, lines }: { of: { data?: T; error?: ApiError; loading: boolean; refresh: () => void }; children: (d: T) => ReactNode; lines?: number }) {
  if (of.data !== undefined) return <>{children(of.data)}</>;
  if (of.error) return <Empty title="Imeshindikana kupakia"><p>{of.error.message}</p><Button kind="secondary" onClick={of.refresh}>Jaribu tena</Button></Empty>;
  return <Skeleton lines={lines} />;
}

export function Stops({ from, to }: { from: string; to: string }) {
  return <div className="stops"><i className="dot from" aria-hidden="true" /><div><small>Kutoka</small><b>{from}</b></div><i className="dot to" aria-hidden="true" /><div><small>Kwenda</small><b>{to}</b></div></div>;
}
export const initials = (name: string) => name.split(' ').slice(0, 2).map((w) => w[0]?.toUpperCase()).join('');
export const Avatar = ({ name }: { name: string }) => <div className="avatar" aria-hidden="true">{initials(name)}</div>;
export function Stars({ value, onPick, disabled }: { value: number; onPick: (n: number) => void; disabled?: boolean }) {
  return <div className="stars" role="group" aria-label="Nyota 1 hadi 5">{[1, 2, 3, 4, 5].map((n) => <button type="button" key={n} aria-label={`Nyota ${n}`} aria-pressed={n === value} className={n <= value ? 'on' : ''} disabled={disabled} onClick={() => onPick(n)}>★</button>)}</div>;
}
export function Stepper({ value, min, max, onChange, less, more }: { value: number; min: number; max: number; onChange: (n: number) => void; less: string; more: string }) {
  return <div className="stepper"><button type="button" aria-label={less} disabled={value <= min} onClick={() => onChange(value - 1)}>−</button><output aria-live="polite">{value}</output><button type="button" aria-label={more} disabled={value >= max} onClick={() => onChange(value + 1)}>+</button></div>;
}
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState('done'); } catch { setState('failed'); }
    setTimeout(() => setState('idle'), 2000);
  };
  return <button type="button" className={`btn secondary ${state}`} onClick={copy}>{state === 'done' ? 'Imenakiliwa ✓' : state === 'failed' ? 'Imeshindikana kunakili' : label}</button>;
}
