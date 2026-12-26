import {
  FakeDocumentStore, GraphMaps, FakeNotifications, FakePayments, FakeRegulator, FakeSms, FakeVehicleChecks,
} from './fakes';
import { GraphRouting } from './routing';
import type { GraphSource, Providers } from './types';

export interface FakeProviders extends Providers {
  sms: FakeSms; notifications: FakeNotifications; payments: FakePayments; regulator: FakeRegulator;
}

/** Settings a production start must have. Names only: the live contracts have not been agreed yet. */
export const PRODUCTION_CREDENTIALS: Record<keyof Providers, readonly string[]> = {
  sms: ['SMS_PROVIDER', 'SMS_API_KEY'],
  notifications: ['PUSH_PROVIDER', 'PUSH_CREDENTIALS'],
  maps: ['MAPS_PROVIDER', 'MAPS_API_KEY'],
  routing: ['ROUTING_PROVIDER', 'ROUTING_API_KEY'],
  payments: ['PAYMENTS_PROVIDER', 'PAYMENTS_API_KEY', 'PAYMENTS_WEBHOOK_SECRET'],
  vehicleChecks: ['VEHICLE_CHECK_PROVIDER', 'VEHICLE_CHECK_CREDENTIALS'],
  regulator: ['REGULATOR_PROVIDER', 'REGULATOR_CLIENT_ID', 'REGULATOR_CLIENT_SECRET'],
  documents: ['DOCUMENT_STORE_PROVIDER', 'DOCUMENT_STORE_CREDENTIALS'],
};

export class ProviderConfigurationError extends Error {}

/** Live adapters register here once their contract, sandbox and approval exist. There are none today. */
export const LIVE_ADAPTERS: Partial<Record<keyof Providers, (env: NodeJS.ProcessEnv) => unknown>> = {};

export function createLiveProviders(env: NodeJS.ProcessEnv): Providers {
  const kinds = Object.keys(PRODUCTION_CREDENTIALS) as (keyof Providers)[];
  const missing = kinds.flatMap((k) => PRODUCTION_CREDENTIALS[k].filter((name) => !env[name]));
  if (missing.length) throw new ProviderConfigurationError(`Missing production credentials: ${missing.join(', ')}`);
  const unbuilt = kinds.filter((k) => !LIVE_ADAPTERS[k]);
  if (unbuilt.length) throw new ProviderConfigurationError(`No approved live adapter for: ${unbuilt.join(', ')}`);
  return Object.fromEntries(kinds.map((k) => [k, LIVE_ADAPTERS[k]!(env)])) as unknown as Providers;
}

export function createFakeProviders(graph: GraphSource, secret: string): FakeProviders {
  return {
    sms: new FakeSms(),
    notifications: new FakeNotifications(),
    maps: new GraphMaps(graph),
    routing: new GraphRouting(graph),
    payments: new FakePayments(`${secret}:payments`),
    vehicleChecks: new FakeVehicleChecks(),
    regulator: new FakeRegulator(),
    documents: new FakeDocumentStore(`${secret}:documents`),
  };
}
