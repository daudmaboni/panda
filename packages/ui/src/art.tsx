import type { VehicleClass } from '@ride/domain';

const PATHS = {
  person: <><circle cx="12" cy="7" r="4" /><path d="M4 21v-2a8 6 0 0 1 16 0v2" /></>,
  wheel: <><circle cx="12" cy="12" r="9.5" /><circle cx="12" cy="12" r="2.7" /><path d="M3 10l6.4 1.7M21 10l-6.4 1.7M12 15v6" /></>,
  chart: <path d="M3 3v18h18M8 16V9m5 7V4m5 12v-5" />,
  history: <path d="M3.5 9a9 9 0 1 1 .4 7M3 4v5h5m4-2v6l3 2" />,
  down: <path d="m6 9 6 6 6-6" />,
  right: <path d="m9 6 6 6-6 6" />,
  back: <path d="M19 12H5m6-6-6 6 6 6" />,
  swap: <path d="M8 20V4m-4 4 4-4 4 4m4-4v16m-4-4 4 4 4-4" />,
  cash: <><rect x="2" y="5" width="20" height="14" rx="3" /><circle cx="12" cy="12" r="3" /><path d="M5.5 12h.1m12.8 0h.1" /></>,
  phone: <><rect x="6" y="2" width="12" height="20" rx="3" /><path d="M11 18h2" /></>,
  loc: <><circle cx="12" cy="12" r="7.7" /><circle cx="12" cy="12" r="2.5" /><path d="M12 1v3m0 16v3M1 12h3m16 0h3" /></>,
  pin: <><path d="M12 22s7-6.6 7-12a7 7 0 1 0-14 0c0 5.400 7 12 7 12z" /><circle cx="12" cy="10" r="2.6" /></>,
  help: <><circle cx="12" cy="12" r="9.4" /><path d="M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3h.01" /></>,
  close: <path d="m6 6 12 12M6 18 18 6" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
  chat: <path d="M4 5h16v11H9l-5 4z" />,
  share: <path d="M12 15V3m-4 4 4-4 4 4M5 12v8h14v-8" />,
  shield: <path d="M12 3 5 6v6c0 4.500 3 7.500 7 9 4-1.500 7-4.500 7-9V6z" />,
  doc: <><path d="M6 3h8l4 4v14H6z" /><path d="M9 12h6m-6 4h6" /></>,
  check: <path d="m5 12.500 4.500 4.500L19 7.500" />,
  alert: <><path d="M12 4 2.500 20h19z" /><path d="M12 10v4m0 3h.01" /></>,
  out: <path d="M10 4H5v16h5m4-4 4-4-4-4m4 4H9" />,
  tag: <><path d="M3 12V4h8l10 10-8 7z" /><circle cx="7.500" cy="8" r="1" /></>,
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  note: <path d="M4 20h16M5 15 15 5l3 3L8 18H5z" />,
};
export type IconName = keyof typeof PATHS;
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{PATHS[name]}</svg>
  );
}

const Moto = () => (
  <>
    <path d="M16 40 29 24l11 16H16l30-3 9-20 9 23" fill="none" stroke="#252740" strokeLinejoin="round" strokeWidth="3.500" />
    <path d="m53 20-2-9h-7M9 19l21 3" stroke="#171832" strokeWidth="4" strokeLinecap="round" />
    <path d="M6 19h23q11-9 24-1L43 32H25Z" fill="#6147ea" /><path d="m27 22 11-5 11 1-8 7H29" fill="#a997ff" /><path d="M55 10q10 0 10 9H55" fill="#ffa628" />
    <path d="M14 40h25l6-7H26" fill="none" stroke="#666886" strokeWidth="4" strokeLinecap="round" /><path d="M51 31q10-10 21-2" fill="none" stroke="#5540d9" strokeWidth="4" />
  </>
);
const Bajaji = () => (
  <>
    <path fill="#202139" d="M8 36V16Q8 6 16 6h34q6 0 11 10l8 15v10H10Z" /><path fill="#ffbd25" d="M8 23h51l9 9v8H8z" /><path fill="#FFF0B5" d="M12 26h46v3H12z" />
    <path fill="#90c9dc" d="M14 11h15v12H14zm31 0h7q3 0 9 12H45z" /><path fill="#454661" d="M32 11h10v26H32z" /><path d="M62 27h4l4 6h-8z" fill="white" /><path stroke="#202139" strokeWidth="3" d="M5 40h66" />
  </>
);
export function VehicleArt({ kind, width = 66 }: { kind: VehicleClass; width?: number }) {
  return (
    <svg width={width} height={width * 0.72} viewBox="0 0 80 56" aria-hidden="true" className="vehicle-art">
      <ellipse cx="40" cy="50" rx="37" ry="3.700" fill="#181936" opacity=".09" />
      {kind === 'BAJAJI' ? <Bajaji /> : <Moto />}
      {[17, kind === 'BAJAJI' ? 58 : 63].map((x) => (
        <g key={x}><circle cy="40" cx={x} r="10.500" fill="#171932" /><circle cy="40" cx={x} r="5.400" fill="#c0c3da" /><circle cy="40" cx={x} r="2.300" fill="#555676" /></g>
      ))}
    </svg>
  );
}

export function Brand({ suffix }: { suffix?: string }) {
  const [first, ...rest] = __BRAND__.name.split(' ');
  return (
    <div className="brand">
      <svg width="31" height="28" viewBox="0 0 39 34" aria-hidden="true">
        <path d="M5 27 16 7h17L22 27" fill="none" stroke="var(--primary)" strokeLinecap="round" strokeLinejoin="round" strokeWidth="8" /><circle cx="32" cy="7" r="7" fill="var(--primary)" /><circle cx="32" cy="7" r="3.600" fill="var(--accent)" />
      </svg>
      <span>{first}{rest.length > 0 && <b> {rest.join(' ')}</b>}</span>{suffix && <small>{suffix}</small>}
    </div>
  );
}
