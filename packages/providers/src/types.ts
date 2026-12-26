import type { LatLng, PackedRoad, VehicleClass } from '@ride/domain';

export interface SmsProvider { send(m: { to: string; text: string; reference: string }): Promise<{ providerRef: string }> }

export interface NotificationProvider { push(m: { userId: string; title: string; body: string; eventId: string }): Promise<void> }

export interface RoadGraph { nodes: Record<string, [lng: number, lat: number]>; edges: [string, string][]; /** The lines to draw, when they come from a real map. */ roads?: PackedRoad[]; source?: string }
export type GraphSource = (zoneId: string) => Promise<RoadGraph>;

/** Supplies the base map that clients draw. */
export interface MapProvider { basemap(zoneId: string): Promise<{ attribution: string; roads: PackedRoad[] }> }

export interface Route { metres: number; seconds: number; path: LatLng[] }
export interface RoutingProvider {
  /** Road distance, never a straight line. Returns null if either end cannot be reached by road. */
  route(r: { zoneId: string; from: LatLng; to: LatLng; vehicleClass: VehicleClass }): Promise<Route | null>;
}

export interface PaymentWebhook { eventId: string; transactionRef: string; merchantRef: string; amountTzs: number; currency: string; status: 'SUCCESS' | 'FAILED' }
export interface PaymentProvider {
  readonly name: string;
  initiate(p: { merchantRef: string; amountTzs: number; phone: string }): Promise<{ transactionRef: string }>;
  /** Returns null when the signature or body is not authentic. */
  verifyWebhook(rawBody: string, signature: string | undefined): PaymentWebhook | null;
  /** Server-to-server confirmation. A webhook alone never marks a payment as paid. */
  getTransaction(transactionRef: string): Promise<Omit<PaymentWebhook, 'eventId'> | null>;
}

export type VehicleCheckResult = { status: 'VALID' | 'INVALID' | 'UNAVAILABLE'; checkedAt: Date; reason?: string };
export interface VehicleCheckProvider { check(v: { plate: string; vehicleClass: VehicleClass }): Promise<VehicleCheckResult> }

export interface TripReport {
  tripId: string;
  origin: { longitude: number; latitude: number };
  destination: { longitude: number; latitude: number };
  /** Tanzanian local time with offset. */
  startedAt: string;
  endedAt: string;
  fareTzs: number;
  driverAmountTzs: number;
  distanceMetres: number;
  /** null when the rider did not rate; the live contract must confirm how to send this. */
  rating: number | null;
  driverLicenceNo: string;
  vehiclePlate: string;
}
export interface RegulatorProvider { submitTrip(r: TripReport): Promise<{ ackRef: string }> }

export interface DocumentStore {
  signUrl(key: string, ttlSeconds: number): string;
  verify(key: string, expires: number, signature: string): boolean;
  read(key: string): Promise<{ contentType: string; body: string }>;
}

export interface Providers {
  sms: SmsProvider;
  notifications: NotificationProvider;
  maps: MapProvider;
  routing: RoutingProvider;
  payments: PaymentProvider;
  vehicleChecks: VehicleCheckProvider;
  regulator: RegulatorProvider;
  documents: DocumentStore;
}
