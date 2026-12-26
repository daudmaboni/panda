export const RIDE_STATES = ['SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_DRIVER'] as const;
export type RideState = (typeof RIDE_STATES)[number];
export type RideActor = 'RIDER' | 'DRIVER' | 'OPS' | 'SYSTEM';

type Rule = { from: RideState; to: RideState; actors: readonly RideActor[] };

export const RIDE_TRANSITIONS: readonly Rule[] = [
  { from: 'SEARCHING', to: 'ACCEPTED', actors: ['DRIVER'] },
  { from: 'SEARCHING', to: 'NO_DRIVER', actors: ['SYSTEM'] },
  { from: 'SEARCHING', to: 'CANCELLED', actors: ['RIDER', 'OPS'] },
  { from: 'ACCEPTED', to: 'ARRIVED', actors: ['DRIVER', 'OPS'] },
  { from: 'ACCEPTED', to: 'CANCELLED', actors: ['RIDER', 'DRIVER', 'OPS'] },
  { from: 'ARRIVED', to: 'IN_PROGRESS', actors: ['DRIVER'] },
  { from: 'ARRIVED', to: 'CANCELLED', actors: ['RIDER', 'DRIVER', 'OPS'] },
  { from: 'IN_PROGRESS', to: 'COMPLETED', actors: ['DRIVER', 'OPS'] },
];

export const canTransition = (from: RideState, to: RideState, actor: RideActor) =>
  RIDE_TRANSITIONS.some((r) => r.from === from && r.to === to && r.actors.includes(actor));

export const TERMINAL_STATES: readonly RideState[] = ['COMPLETED', 'CANCELLED', 'NO_DRIVER'];
export const isTerminal = (s: RideState) => TERMINAL_STATES.includes(s);
export const DRIVER_ACTIVE_STATES: readonly RideState[] = ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'];

export const STATE_LABEL_SW: Record<RideState, string> = {
  SEARCHING: 'Inatafuta dereva', ACCEPTED: 'Dereva anakuja', ARRIVED: 'Dereva amefika', IN_PROGRESS: 'Safarini',
  COMPLETED: 'Imekamilika', CANCELLED: 'Imeghairiwa', NO_DRIVER: 'Dereva hakupatikana',
};
