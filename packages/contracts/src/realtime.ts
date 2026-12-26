export const REALTIME_EVENTS = [
  'offer.created', 'offer.closed', 'ride.updated', 'position.updated', 'payment.updated', 'receipt.ready', 'incident.acknowledged',
  'driver.updated', 'case.created',
] as const;
export type RealtimeEventType = (typeof REALTIME_EVENTS)[number];

/**
 * Events announce a change and carry no personal data. Clients re-read the snapshot over HTTP, so a missed,
 * repeated or reordered event can never leave a screen in a state the server does not hold.
 */
export interface RealtimeEvent {
  eventId: string;
  type: RealtimeEventType;
  rideId?: string;
  seq?: number;
  occurredAt: string;
}
