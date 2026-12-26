import { FakeDocumentStore, GraphMaps } from './fakes';
import { GraphRouting } from './routing';
import type { GraphSource, Providers } from './types';

const off = (what: string) => async (): Promise<never> => { throw new Error(`${what} is switched off in the private trial`); };

/**
 * The private trial: a real map and real people, with nothing that sends messages, moves money or reports trips.
 * A call to one of those is a bug, so it fails loudly instead of pretending to work.
 */
export function createPilotProviders(graph: GraphSource, secret: string): Providers {
  return {
    maps: new GraphMaps(graph),
    routing: new GraphRouting(graph),
    sms: { send: off('SMS') },
    // The apps already show every event on screen.
    notifications: { push: async () => {} },
    payments: { name: 'none', initiate: off('Mobile money'), verifyWebhook: () => null, getTransaction: async () => null },
    vehicleChecks: { check: async () => ({ status: 'UNAVAILABLE', checkedAt: new Date(), reason: 'Jaribio halina uhakiki wa mtandaoni. Kagua hati kwa macho.' }) },
    regulator: { submitTrip: off('The regulator report') },
    documents: new SightedDocuments(`${secret}:documents`),
  };
}

/** No copy of a paper is ever kept. The owner looks at it and records only its expiry date. */
class SightedDocuments extends FakeDocumentStore {
  override async read() {
    return { contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 200"><rect width="640" height="200" fill="#fff"/><text x="320" y="95" text-anchor="middle" font-family="sans-serif" font-size="26" font-weight="700" fill="#191b38">Hati ilikaguliwa kwa macho</text><text x="320" y="130" text-anchor="middle" font-family="sans-serif" font-size="17" fill="#60647a">Hakuna nakala iliyohifadhiwa.</text></svg>' };
  }
}
