import type { Handlers } from './core/http';
import { financeHandlers } from './admin/finance';
import { operationsHandlers } from './admin/operations';
import { peopleHandlers } from './admin/people';
import { trialHandlers } from './admin/trial';
import { authHandlers } from './modules/auth';
import { caseHandlers } from './modules/cases';
import { dispatchHandlers } from './modules/dispatch';
import { driverHandlers } from './modules/driver';
import { paymentHandlers } from './modules/payments';
import { placeHandlers } from './modules/places';
import { quoteHandlers } from './modules/quotes';
import { rideHandlers } from './modules/rides';

/** Typed as complete: an endpoint in the contract without a handler does not compile. */
export const handlers: Handlers = {
  ...authHandlers, ...placeHandlers, ...quoteHandlers, ...rideHandlers, ...dispatchHandlers, ...driverHandlers, ...paymentHandlers, ...caseHandlers,
  ...peopleHandlers, ...trialHandlers, ...operationsHandlers, ...financeHandlers,
};
