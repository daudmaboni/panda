import { STATE_LABEL_SW, formatTime, type RideState } from '@ride/domain';
import { Brand, Empty, Loaded, Notice, Rows, Stops, useApi, useResource } from '@ride/ui';

interface Shared { state: RideState; fromLabel: string; toLabel: string; driverName: string | null; plate: string | null; colour: string | null; position: { lat: number; lng: number; recordedAt: string; stale: boolean } | null; expiresAt: string }

export function SharedTripPage({ token }: { token: string }) {
  const api = useApi();
  const trip = useResource(`share:${token}`, () => api.get<Shared>(`/share/${token}`), 10_000);
  return (
    <main className="login"><div className="login-card">
      <Brand />
      {trip.error?.status === 404 ? <Empty title="Kiungo hiki hakifanyi kazi tena"><p>Muda wake umeisha au aliyekutumia amekizima. Mwombe kiungo kipya.</p></Empty> : (
        <Loaded of={trip}>{(t) => <>
          <div><small>Umeshirikishwa safari</small><h1>{STATE_LABEL_SW[t.state]}</h1></div>
          {t.plate && <Rows items={[['Chombo', <span className="plate" key="p">{t.plate}</span>], ['Rangi', t.colour], ['Dereva', t.driverName]]} />}
          <Stops from={t.fromLabel} to={t.toLabel} />
          {t.position && <Notice tone={t.position.stale ? 'warn' : 'info'}>{t.position.stale ? `Taarifa ya mwisho ya mahali ni ya saa ${formatTime(t.position.recordedAt)}. Hakuna mpya.` : `Chombo kilionekana saa ${formatTime(t.position.recordedAt)}.`} <a href={`https://www.openstreetmap.org/?mlat=${t.position.lat}&mlon=${t.position.lng}#map=16/${t.position.lat}/${t.position.lng}`} rel="noreferrer noopener" target="_blank">Fungua ramani</a></Notice>}
          <p className="note">Ukurasa huu unajisasisha wenyewe na utazimika saa {formatTime(t.expiresAt)}.</p>
        </>}</Loaded>
      )}
    </div></main>
  );
}
