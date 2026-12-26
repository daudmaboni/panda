import { tzDay } from '@ride/domain';

/** Start and end instants of a Tanzanian calendar day. */
export function dayRange(date: string | undefined) {
  const day = date ?? tzDay();
  const from = new Date(`${day}T00:00:00+03:00`);
  return { day, from, to: new Date(from.getTime() + 86_400_000) };
}
