export const TZ = 'Africa/Dar_es_Salaam';

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
/** Calendar day (YYYY-MM-DD) in Tanzania for an instant. */
export const tzDay = (at: Date = new Date()) => dayFmt.format(at);

/** Tanzania has no daylight saving time, so the offset is always +03:00. */
export const toTzIso = (at: Date) => new Date(at.getTime() + 3 * 3_600_000).toISOString().replace(/\.\d{3}Z$/, '+03:00');

export const formatTime = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
export const formatDateTime = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
export const formatTzs = (n: number) => `TSh ${n.toLocaleString('en-US')}`;
export const formatKm = (m: number) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`);
export const formatMinutes = (s: number) => `Dak ${Math.max(1, Math.round(s / 60))}`;
