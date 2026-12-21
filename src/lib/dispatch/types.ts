/**
 * Shared dispatch domain types for the patient ↔ driver emergency record.
 *
 * The same EmergencyRequestRecord is read by the patient page and the driver
 * portal. `live` holds the real dispatch state (offers, acceptance, GPS,
 * route, status transitions). Nothing in here is time-simulated.
 */

import type { UrgencyLevel } from "@/lib/patient/types";

export type DispatchStatus =
  | "SEARCHING"
  | "OFFER_PENDING"
  | "REQUEST_ACCEPTED"
  | "EN_ROUTE_TO_PATIENT"
  | "ARRIVED_AT_PATIENT"
  | "PATIENT_PICKED_UP"
  | "EN_ROUTE_TO_HOSPITAL"
  | "ARRIVED_AT_HOSPITAL"
  | "TRIP_COMPLETED"
  | "CANCELLED";

export type DriverStatus =
  | "OFFLINE"
  | "AVAILABLE"
  | "OFFER_RECEIVED"
  | "REQUEST_ACCEPTED"
  | "EN_ROUTE_TO_PATIENT"
  | "ARRIVED_AT_PATIENT"
  | "PATIENT_PICKED_UP"
  | "EN_ROUTE_TO_HOSPITAL"
  | "ARRIVED_AT_HOSPITAL"
  | "TRIP_COMPLETED";

export const DRIVER_STATUS_LABEL: Record<DriverStatus, string> = {
  OFFLINE: "Offline",
  AVAILABLE: "Available",
  OFFER_RECEIVED: "Offer received",
  REQUEST_ACCEPTED: "Request accepted",
  EN_ROUTE_TO_PATIENT: "En route to patient",
  ARRIVED_AT_PATIENT: "Arrived at patient",
  PATIENT_PICKED_UP: "Patient picked up",
  EN_ROUTE_TO_HOSPITAL: "En route to hospital",
  ARRIVED_AT_HOSPITAL: "Arrived at hospital",
  TRIP_COMPLETED: "Trip completed",
};

export const DISPATCH_STATUS_LABEL: Record<DispatchStatus, string> = {
  SEARCHING: "Searching for an available ambulance",
  OFFER_PENDING: "Offering the request to nearby ambulances",
  REQUEST_ACCEPTED: "Ambulance accepted the request",
  EN_ROUTE_TO_PATIENT: "Ambulance en route to patient",
  ARRIVED_AT_PATIENT: "Ambulance arrived at patient",
  PATIENT_PICKED_UP: "Patient picked up",
  EN_ROUTE_TO_HOSPITAL: "En route to hospital",
  ARRIVED_AT_HOSPITAL: "Ambulance arrived at hospital",
  TRIP_COMPLETED: "Trip completed",
  CANCELLED: "Request cancelled by patient",
};

export type GpsSource = "device" | "simulated_test";

export type DriverGps = {
  lat: number;
  lon: number;
  speedKmh: number | null;
  heading: number | null;
  accuracyM: number | null;
  at: number;
  source: GpsSource;
};

export type LiveEvent = {
  id: string;
  at: number;
  action: string;
  actorRole: "driver" | "system" | "patient";
  actorId: string;
  detail?: string;
  /** Driver-only events (offers, reports) are not shown on the patient page. */
  patientVisible: boolean;
};

export type LiveDestination = {
  id: string;
  name: string;
  area: string;
  address: string;
  lat: number;
  lon: number;
  categoryLabel: string;
  readinessLabel: string;
  receivingStatus: string;
  icuAvailable: number | null;
  icuTotal: number | null;
  /** True when the patient chose this hospital; false when it is the nearest ready fallback. */
  selectedByPatient: boolean;
};

export type ReportKind = "destination_issue" | "road_blockage" | "incident" | "dispatcher_message";

export type DispatchReport = {
  id: string;
  at: number;
  kind: ReportKind;
  text: string;
  authorId: string;
  authorRole: "driver";
  acknowledged: false;
};

export type LiveAssignment = {
  ambulanceId: string;
  code: string;
  driverName: string;
  driverPhone: string | null;
  registration: string;
  vehicleCategory: string;
  categoryLabel: string;
  acceptedAt: number;
};

export type LiveRouteLeg = "to_patient" | "to_hospital";

export type LiveRouteSnapshot = {
  leg: LiveRouteLeg;
  targetLat: number;
  targetLon: number;
  geometry: [number, number][];
  distanceM: number;
  durationS: number;
  etaAt: number;
  provider: string;
  trafficAware: boolean;
  updatedAt: number;
};

export type OfferEtaCache = {
  ambulanceId: string;
  fromLat: number;
  fromLon: number;
  distanceM: number;
  etaSeconds: number;
  provider: string;
  trafficAware: boolean;
  at: number;
};

export type LiveOffer = {
  ambulanceId: string;
  code: string;
  offeredAt: number;
  expiresAt: number;
};

/** One nearby ambulance shown to the patient while dispatch is searching. */
export type LiveNearbyAmbulance = {
  ambulanceId: string;
  code: string;
  categoryLabel: string;
  lat: number;
  lon: number;
  distanceKm: number;
  etaMinutes: number | null;
  provider: string;
  trafficAware: boolean;
  /** `base` means no live fix exists; the marker is the ambulance base, not a live position. */
  positionSource: "device" | "simulated_test" | "base";
  gpsAt: number | null;
  status: "offered" | "available" | "assigned" | "released";
};

/** An authorised destination change, recorded so both pages show the same history. */
export type DestinationHistoryEntry = {
  at: number;
  hospitalId: string;
  hospitalName: string;
  actorRole: "patient" | "dispatcher" | "clinical" | "system";
  reason: string;
};

export type PatientMedical = {
  fullName: string | null;
  age: string | null;
  gender: string | null;
  phone: string | null;
  emergencyContact: string | null;
  emergencyType:
    | "cardiac"
    | "stroke"
    | "accident_trauma"
    | "breathing"
    | "pregnancy"
    | "bleeding"
    | "unconscious"
    | "other";
  symptoms: string | null;
  conditions: string | null;
  allergies: string | null;
  medications: string | null;
  bloodGroup: string | null;
  history: string | null;
  desiredDoctor: string | null;
  desiredSpecialty: string | null;
  hospitalRequirements: string | null;
  submittedAt: number;
};

export type LiveDispatch = {
  status: DispatchStatus;
  destination: LiveDestination;
  /** Legacy mirror of the first entry in `offers`. Use `offers` for the full fan-out. */
  offer: LiveOffer | null;
  /** All currently open offers (one per notified available driver). First to accept wins. */
  offers?: LiveOffer[];
  rejectedBy: string[];
  /** Nearby ambulances discovered for this request (shown to the patient). */
  nearby?: LiveNearbyAmbulance[];
  /** Widened search round after all offers expire or are rejected. */
  searchRound?: number;
  /** Set when an authorised actor confirms the hospital destination. */
  destinationConfirmedAt?: number | null;
  destinationReason?: string | null;
  destinationHistory?: DestinationHistoryEntry[];
  assignment: LiveAssignment | null;
  /** Real position reported by the assigned driver's device. Never synthetic. */
  driverGps: DriverGps | null;
  route: LiveRouteSnapshot | null;
  events: LiveEvent[];
  timestamps: Record<string, number>;
  reports: DispatchReport[];
  contactPhone: string | null;
  offerEta: OfferEtaCache | null;
};

export type EquipmentItem = {
  id: string;
  label: string;
  required: boolean;
  defaultPresent: boolean;
};

export type DriverNotification = {
  id: string;
  at: number;
  tone: "info" | "success" | "warning" | "critical";
  title: string;
  body: string;
};

export type DriverRecord = {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  registration: string;
  vehicleCategory: string;
  categoryLabel: string;
  capabilities: string[];
  equipment: EquipmentItem[];
  baseArea: string;
  baseLat: number;
  baseLon: number;
  online: boolean;
  gps: DriverGps | null;
  activeRequestId: string | null;
  status: DriverStatus;
  completedTrips: string[];
  notifications: DriverNotification[];
  checklist: Record<string, boolean>;
  updatedAt: number;
};

export type GpsStatus = "ok" | "stale" | "lost" | "none";

export const GPS_FRESH_MS = 15_000;
export const GPS_STALE_MS = 60_000;

export function gpsStatusFor(gps: DriverGps | null, now: number): GpsStatus {
  if (!gps) return "none";
  const age = now - gps.at;
  if (age <= GPS_FRESH_MS) return "ok";
  if (age <= GPS_STALE_MS) return "stale";
  return "lost";
}

/* --------------------------- driver API views --------------------------- */

export type DriverSummary = {
  id: string;
  code: string;
  name: string;
  registration: string;
  categoryLabel: string;
  capabilities: string[];
  baseArea: string;
};

export type DriverOfferView = {
  requestId: string;
  emergencyId: string;
  category: string;
  categoryLabel: string;
  urgency: UrgencyLevel;
  pickup: { label: string; address: string | null; locality: string | null; lat: number; lon: number };
  distanceKm: number | null;
  etaMinutes: number | null;
  etaSeconds: number | null;
  etaProvider: string;
  trafficAware: boolean;
  preferredHospital: { name: string; area: string } | null;
  offeredAt: number;
  expiresAt: number;
};

export type DriverTripView = {
  requestId: string;
  emergencyId: string;
  status: DispatchStatus;
  statusLabel: string;
  category: string;
  categoryLabel: string;
  urgency: UrgencyLevel;
  description: string;
  symptoms: string[];
  receivedAt: number;
  pickup: { label: string; address: string | null; locality: string | null; lat: number; lon: number };
  patientPhone: string | null;
  destination: LiveDestination;
  assignment: LiveAssignment;
  route: LiveRouteSnapshot | null;
  reports: DispatchReport[];
  timestamps: Record<string, number>;
  prealertRecorded: boolean;
  timeline: Array<{ at: number; label: string }>;
};

export type DriverHistoryItem = {
  requestId: string;
  emergencyId: string;
  categoryLabel: string;
  pickupLabel: string;
  hospitalName: string;
  completedAt: number;
  durationMin: number | null;
};

export type DriverStateResponse = {
  serverTime: number;
  driver: {
    id: string;
    code: string;
    name: string;
    phone: string | null;
    registration: string;
    vehicleCategory: string;
    categoryLabel: string;
    capabilities: string[];
    baseArea: string;
    baseLat: number;
    baseLon: number;
    online: boolean;
    status: DriverStatus;
    statusLabel: string;
    isFree: boolean;
    activeRequestId: string | null;
    gps: DriverGps | null;
    gpsStatus: GpsStatus;
    gpsAgeSec: number | null;
  };
  offer: DriverOfferView | null;
  trip: DriverTripView | null;
  notifications: DriverNotification[];
  history: DriverHistoryItem[];
  checklist: Array<{ id: string; label: string; required: boolean; present: boolean }>;
};

/* ----------------------------- route API ------------------------------- */

export type RouteAlternativeView = {
  distanceM: number;
  durationS: number;
  etaMinutes: number;
  geometry: [number, number][];
  summary: string;
};

export type RouteResponse = {
  provider: string;
  trafficAware: boolean;
  degraded: boolean;
  error?: string;
  alternatives: RouteAlternativeView[];
};
