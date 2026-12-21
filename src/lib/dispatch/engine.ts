/**
 * Dispatch engine (pure, store-mutating).
 *
 * Owns the shared emergency record lifecycle between the patient page and the
 * driver portal: offer to the nearest suitable available ambulance, 15-second
 * acceptance countdown, expiry/rejection with automatic reassignment, duplicate
 * assignment prevention, validated status transitions, GPS relay and reports.
 */

import { haversineKm, estimateMinutes } from "@/lib/geo";
import type { EmergencyRequestRecord } from "@/lib/patient/types";
import { DRIVER_ROSTER, isSuitableFor } from "./roster";
import type {
  DestinationHistoryEntry,
  DispatchReport,
  DispatchStatus,
  DriverGps,
  DriverNotification,
  DriverRecord,
  DriverStatus,
  LiveAssignment,
  LiveDestination,
  LiveDispatch,
  LiveEvent,
  LiveNearbyAmbulance,
  LiveOffer,
  LiveRouteSnapshot,
  LiveRouteLeg,
  PatientMedical,
  ReportKind,
} from "./types";

export const OFFER_TTL_MS = 15_000;
/** Maximum ambulances that hold an offer at the same time. First acceptance wins. */
export const MAX_OFFERED = 3;
/** Search radius per round; the last round searches the whole city. */
export const SEARCH_RADII_KM = [8, 20, Number.POSITIVE_INFINITY];
/** A device fix older than this is not used for a new offer. */
export const OFFER_GPS_FRESH_MS = 60_000;

export type DispatchStore = {
  seq: number;
  requests: Record<string, EmergencyRequestRecord>;
  drivers: Record<string, DriverRecord>;
};

export function emptyDispatchStore(): DispatchStore {
  return { seq: 1000, requests: {}, drivers: {} };
}

export type EngineResult<T = undefined> = { ok: true; value: T } | { ok: false; error: string; code: string };

function ok<T>(value: T): EngineResult<T> {
  return { ok: true, value };
}
function fail(code: string, error: string): EngineResult<never> {
  return { ok: false, error, code };
}

/* ------------------------------- helpers -------------------------------- */

let idCounter = 0;
export function newId(prefix: string, now: number): string {
  idCounter = (idCounter + 1) % 46656;
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}_${now.toString(36)}_${idCounter.toString(36)}${rand}`;
}

export function isFree(driver: DriverRecord): boolean {
  return driver.online && driver.status === "AVAILABLE" && driver.activeRequestId === null;
}

export function driverLastKnown(driver: DriverRecord): { lat: number; lon: number } {
  return driver.gps ? { lat: driver.gps.lat, lon: driver.gps.lon } : { lat: driver.baseLat, lon: driver.baseLon };
}

export function ensureDrivers(store: DispatchStore, now: number): void {
  for (const roster of DRIVER_ROSTER) {
    if (store.drivers[roster.id]) continue;
    const checklist: Record<string, boolean> = {};
    for (const item of roster.equipment) checklist[item.id] = item.defaultPresent;
    store.drivers[roster.id] = {
      ...roster,
      capabilities: [...roster.capabilities],
      equipment: roster.equipment.map((e) => ({ ...e })),
      completedTrips: [],
      notifications: [],
      checklist,
      updatedAt: now,
    };
  }
}

export function getDriver(store: DispatchStore, driverId: string): DriverRecord | null {
  return store.drivers[driverId] ?? null;
}

function pushNotification(driver: DriverRecord, input: Omit<DriverNotification, "id" | "at">, now: number) {
  driver.notifications.unshift({ id: newId("ntf", now), at: now, ...input });
  if (driver.notifications.length > 30) driver.notifications.length = 30;
}

function pushEvent(
  request: EmergencyRequestRecord,
  input: {
    action: string;
    actorRole: LiveEvent["actorRole"];
    actorId: string;
    detail?: string;
    patientVisible?: boolean;
  },
  now: number,
): void {
  const live = request.live as LiveDispatch;
  live.events.push({
    id: newId("evt", now),
    at: now,
    action: input.action,
    actorRole: input.actorRole,
    actorId: input.actorId,
    detail: input.detail,
    patientVisible: input.patientVisible ?? false,
  });
  recordUpdated(request, now);
}

function recordUpdated(request: EmergencyRequestRecord, now: number) {
  request.updatedAt = now;
}

export function pushReport(
  request: EmergencyRequestRecord,
  input: { kind: ReportKind; text: string; authorId: string },
  now: number,
): DispatchReport {
  const live = request.live as LiveDispatch;
  const report: DispatchReport = {
    id: newId("rpt", now),
    at: now,
    kind: input.kind,
    text: input.text,
    authorId: input.authorId,
    authorRole: "driver",
    acknowledged: false,
  };
  live.reports.push(report);
  recordUpdated(request, now);
  return report;
}

/* ------------------------------- offers --------------------------------- */

function releaseOfferDriver(driver: DriverRecord | null, requestId: string, now: number) {
  if (!driver) return;
  if (driver.activeRequestId === requestId && driver.status === "OFFER_RECEIVED") {
    driver.activeRequestId = null;
    driver.status = driver.online ? "AVAILABLE" : "OFFLINE";
    driver.updatedAt = now;
  }
}

/** All currently open offers on a request (tolerates records stored before fan-out). */
export function liveOffers(live: LiveDispatch): LiveOffer[] {
  if (Array.isArray(live.offers)) return live.offers;
  return live.offer ? [live.offer] : [];
}

function setOffers(live: LiveDispatch, offers: LiveOffer[]): void {
  live.offers = offers;
  live.offer = offers[0] ?? null;
}

/** The open offer held by one driver on this emergency request, if any. */
export function pendingOfferFor(live: LiveDispatch | null | undefined, driverId: string): LiveOffer | null {
  if (!live || live.status !== "OFFER_PENDING") return null;
  return liveOffers(live).find((o) => o.ambulanceId === driverId) ?? null;
}

/** A driver can receive a new offer only with a fresh status and a usable position. */
function driverFreshForOffer(driver: DriverRecord, now: number): boolean {
  if (!isFree(driver)) return false;
  if (!driver.gps) return true; // Base location is used and labelled as such.
  return now - driver.gps.at <= OFFER_GPS_FRESH_MS;
}

export type NearbyCandidate = { driver: DriverRecord; km: number };

/** Nearby suitable ambulances for the current search round. */
export function discoverNearby(
  store: DispatchStore,
  request: EmergencyRequestRecord,
  now: number,
  round = 0,
): NearbyCandidate[] {
  const live = request.live;
  if (!live) return [];
  const pickup = { lat: request.location.lat, lon: request.location.lon };
  const all = Object.values(store.drivers)
    .filter((d) => driverFreshForOffer(d, now) && !live.rejectedBy.includes(d.id))
    .map((driver) => ({ driver, km: haversineKm(driverLastKnown(driver), pickup) }))
    .filter((c) => Number.isFinite(c.km))
    .sort((a, b) => a.km - b.km);
  const suitable = all.filter((c) => isSuitableFor(request.summary.category, c.driver.vehicleCategory));
  const pool = suitable.length ? suitable : all;
  const radius = SEARCH_RADII_KM[Math.min(Math.max(round, 0), SEARCH_RADII_KM.length - 1)];
  const inRadius = pool.filter((c) => c.km <= radius);
  const chosen = (inRadius.length ? inRadius : pool).slice(0, MAX_OFFERED);
  return chosen;
}

function nearbySnapshot(candidates: NearbyCandidate[], status: LiveNearbyAmbulance["status"]): LiveNearbyAmbulance[] {
  return candidates.map(({ driver, km }) => ({
    ambulanceId: driver.id,
    code: driver.code,
    categoryLabel: driver.categoryLabel,
    lat: driverLastKnown(driver).lat,
    lon: driverLastKnown(driver).lon,
    distanceKm: Math.round(km * 10) / 10,
    etaMinutes: Math.max(1, estimateMinutes(km)),
    provider: "estimate",
    trafficAware: false,
    positionSource: driver.gps ? (driver.gps.source === "simulated_test" ? "simulated_test" : "device") : "base",
    gpsAt: driver.gps?.at ?? null,
    status,
  }));
}

/** Overwrites road ETA and position details for the current nearby list. */
export function updateNearbySnapshot(
  store: DispatchStore,
  requestId: string,
  updates: Array<Pick<LiveNearbyAmbulance, "ambulanceId" | "distanceKm" | "etaMinutes" | "provider" | "trafficAware">>,
): void {
  const request = store.requests[requestId];
  const live = request?.live;
  if (!live || !live.nearby?.length) return;
  const byId = new Map(updates.map((u) => [u.ambulanceId, u]));
  live.nearby = live.nearby.map((n) => {
    const u = byId.get(n.ambulanceId);
    return u ? { ...n, ...u } : n;
  });
  recordUpdated(request, Date.now());
}

/**
 * Offers the request to the 2-3 nearest suitable, available, online
 * ambulances that have not already rejected it. The first driver to accept
 * wins. Returns the nearest offered driver or null when nobody is available.
 */
export function offerNext(store: DispatchStore, request: EmergencyRequestRecord, now: number): DriverRecord | null {
  const live = request.live;
  if (!live) return null;
  if (live.status !== "SEARCHING" && live.status !== "OFFER_PENDING") return null;
  const existing = liveOffers(live).filter((o) => o.expiresAt > now);
  if (existing.length) {
    const primary = existing[0];
    return store.drivers[primary.ambulanceId] ?? null;
  }
  if (liveOffers(live).length) setOffers(live, []);

  const pool = discoverNearby(store, request, now, live.searchRound ?? 0);

  if (!pool.length) {
    live.nearby = [];
    if (live.status !== "SEARCHING") {
      live.status = "SEARCHING";
      pushEvent(request, { action: "searching", actorRole: "system", actorId: "dispatch", patientVisible: true }, now);
    }
    recordUpdated(request, now);
    return null;
  }

  const offers: LiveOffer[] = pool.map(({ driver }) => ({
    ambulanceId: driver.id,
    code: driver.code,
    offeredAt: now,
    expiresAt: now + OFFER_TTL_MS,
  }));
  setOffers(live, offers);
  live.nearby = nearbySnapshot(pool, "offered");
  live.status = "OFFER_PENDING";
  live.offerEta = null;
  for (const { driver } of pool) {
    driver.activeRequestId = request.id;
    driver.status = "OFFER_RECEIVED";
    driver.updatedAt = now;
    pushNotification(
      driver,
      {
        tone: "critical",
        title: `Incoming emergency · ${request.emergencyId}`,
        body: `${request.location.label} · ${request.summary.category.replace(/_/g, " ")} · respond within 15 s`,
      },
      now,
    );
  }
  pushEvent(
    request,
    {
      action: "offer_sent",
      actorRole: "system",
      actorId: "dispatch",
      detail: `${offers.map((o) => o.code).join(", ")} offered · expires in 15 s`,
    },
    now,
  );
  recordUpdated(request, now);
  return pool[0].driver;
}

/** Expires offers past their 15-second deadline and re-offers to the next available ambulances. */
export function expireOffers(store: DispatchStore, now: number): void {
  for (const request of Object.values(store.requests)) {
    const live = request.live;
    if (!live || live.status !== "OFFER_PENDING") continue;
    const offers = liveOffers(live);
    if (!offers.length) continue;
    const expired = offers.filter((o) => now >= o.expiresAt);
    if (!expired.length) continue;
    const remaining = offers.filter((o) => now < o.expiresAt);
    for (const offer of expired) {
      const driver = store.drivers[offer.ambulanceId] ?? null;
      if (!live.rejectedBy.includes(offer.ambulanceId)) live.rejectedBy.push(offer.ambulanceId);
      if (driver) {
        pushNotification(
          driver,
          {
            tone: "warning",
            title: "Offer expired",
            body: `${request.emergencyId} was not accepted in 15 s and moved to other available ambulances.`,
          },
          now,
        );
      }
      releaseOfferDriver(driver, request.id, now);
    }
    pushEvent(
      request,
      {
        action: "offer_expired",
        actorRole: "system",
        actorId: "dispatch",
        detail: `${expired.map((o) => o.code).join(", ")} did not respond`,
      },
      now,
    );
    live.offerEta = null;
    if (remaining.length) {
      setOffers(live, remaining);
      live.nearby = (live.nearby ?? []).map((n) =>
        expired.some((o) => o.ambulanceId === n.ambulanceId) ? { ...n, status: "released" } : n,
      );
      recordUpdated(request, now);
      continue;
    }
    setOffers(live, []);
    live.nearby = [];
    live.searchRound = Math.min((live.searchRound ?? 0) + 1, SEARCH_RADII_KM.length - 1);
    live.status = "SEARCHING";
    offerNext(store, request, now);
  }
}

/* ----------------------------- driver actions --------------------------- */

export type DriverAction =
  | "start_patient_navigation"
  | "arrived_at_patient"
  | "picked_up"
  | "start_hospital_navigation"
  | "arrived_at_hospital"
  | "complete_trip";

type TransitionSpec = {
  from: DispatchStatus;
  to: DispatchStatus;
  label: string;
  timestampKey: string;
  /** Event visible to the patient page. */
  patientAction: string;
};

export const DRIVER_ACTIONS: Record<DriverAction, TransitionSpec> = {
  start_patient_navigation: {
    from: "REQUEST_ACCEPTED",
    to: "EN_ROUTE_TO_PATIENT",
    label: "Started navigation to patient",
    timestampKey: "enRouteToPatientAt",
    patientAction: "en_route_to_patient",
  },
  arrived_at_patient: {
    from: "EN_ROUTE_TO_PATIENT",
    to: "ARRIVED_AT_PATIENT",
    label: "Arrived at patient",
    timestampKey: "arrivedAtPatientAt",
    patientAction: "arrived_at_patient",
  },
  picked_up: {
    from: "ARRIVED_AT_PATIENT",
    to: "PATIENT_PICKED_UP",
    label: "Patient picked up",
    timestampKey: "pickedUpAt",
    patientAction: "picked_up",
  },
  start_hospital_navigation: {
    from: "PATIENT_PICKED_UP",
    to: "EN_ROUTE_TO_HOSPITAL",
    label: "Started navigation to hospital",
    timestampKey: "enRouteToHospitalAt",
    patientAction: "en_route_to_hospital",
  },
  arrived_at_hospital: {
    from: "EN_ROUTE_TO_HOSPITAL",
    to: "ARRIVED_AT_HOSPITAL",
    label: "Arrived at hospital",
    timestampKey: "arrivedAtHospitalAt",
    patientAction: "arrived_at_hospital",
  },
  complete_trip: {
    from: "ARRIVED_AT_HOSPITAL",
    to: "TRIP_COMPLETED",
    label: "Trip completed",
    timestampKey: "completedAt",
    patientAction: "completed",
  },
};

export function acceptOffer(
  store: DispatchStore,
  driverId: string,
  requestId: string,
  now: number,
): EngineResult<{ request: EmergencyRequestRecord }> {
  const driver = store.drivers[driverId];
  if (!driver) return fail("driver_not_found", "Driver profile not found.");
  const request = store.requests[requestId];
  const live = request?.live;
  if (!request || !live) return fail("request_not_found", "Emergency request not found.");
  if (live.assignment) return fail("already_assigned", "This emergency already has an assigned ambulance.");
  const offers = liveOffers(live);
  if (live.status !== "OFFER_PENDING" || !offers.length) return fail("no_offer", "There is no active offer for this emergency.");
  const own = offers.find((o) => o.ambulanceId === driverId);
  if (!own) return fail("not_offered", "This request is not offered to your ambulance.");
  if (now >= own.expiresAt) return fail("offer_expired", "The 15-second acceptance window has expired.");
  if (!driver.online) return fail("driver_offline", "Go online before accepting a request.");
  if (driver.activeRequestId !== requestId || driver.status !== "OFFER_RECEIVED") {
    return fail("driver_busy", "Your ambulance is not free to accept this request.");
  }

  // First acceptance wins: release every other driver who held an open offer.
  for (const offer of offers) {
    if (offer.ambulanceId === driverId) continue;
    const other = store.drivers[offer.ambulanceId] ?? null;
    releaseOfferDriver(other, request.id, now);
    if (other) {
      pushNotification(
        other,
        {
          tone: "info",
          title: "Request taken by another ambulance",
          body: `${request.emergencyId} was accepted by ${driver.code}. You are available for the next emergency.`,
        },
        now,
      );
    }
  }
  setOffers(live, []);
  live.nearby = (live.nearby ?? []).map((n) => ({
    ...n,
    status: n.ambulanceId === driverId ? "assigned" : "released",
  }));
  live.offerEta = null;

  const assignment: LiveAssignment = {
    ambulanceId: driver.id,
    code: driver.code,
    driverName: driver.name,
    driverPhone: driver.phone,
    registration: driver.registration,
    vehicleCategory: driver.vehicleCategory,
    categoryLabel: driver.categoryLabel,
    acceptedAt: now,
  };
  live.assignment = assignment;
  live.status = "REQUEST_ACCEPTED";
  live.timestamps.acceptedAt = now;
  driver.status = "REQUEST_ACCEPTED";
  driver.activeRequestId = requestId;
  driver.updatedAt = now;
  pushNotification(
    driver,
    {
      tone: "success",
      title: `Trip accepted · ${request.emergencyId}`,
      body: `${request.location.label} · open navigation to the patient.`,
    },
    now,
  );
  pushEvent(
    request,
    {
      action: "offer_accepted",
      actorRole: "driver",
      actorId: driver.id,
      detail: `${driver.code} accepted`,
      patientVisible: true,
    },
    now,
  );
  return ok({ request });
}

export function rejectOffer(
  store: DispatchStore,
  driverId: string,
  requestId: string,
  now: number,
): EngineResult<{ reassignedTo: string | null }> {
  const driver = store.drivers[driverId];
  if (!driver) return fail("driver_not_found", "Driver profile not found.");
  const request = store.requests[requestId];
  const live = request?.live;
  if (!request || !live) return fail("request_not_found", "Emergency request not found.");
  if (live.assignment) return fail("already_assigned", "This emergency already has an assigned ambulance.");
  const offers = liveOffers(live);
  if (live.status !== "OFFER_PENDING" || !offers.length) return fail("no_offer", "There is no active offer for this emergency.");
  if (!offers.some((o) => o.ambulanceId === driverId)) {
    return fail("not_offered", "This request is not offered to your ambulance.");
  }

  if (!live.rejectedBy.includes(driverId)) live.rejectedBy.push(driverId);
  const remaining = offers.filter((o) => o.ambulanceId !== driverId);
  pushEvent(
    request,
    { action: "offer_rejected", actorRole: "driver", actorId: driverId, detail: `${driver.code} rejected` },
    now,
  );
  pushNotification(driver, { tone: "info", title: "Request rejected", body: `${request.emergencyId} stays open for other available ambulances.` }, now);
  releaseOfferDriver(driver, request.id, now);
  live.offerEta = null;
  if (remaining.length) {
    setOffers(live, remaining);
    recordUpdated(request, now);
    return ok({ reassignedTo: remaining[0].code });
  }
  setOffers(live, []);
  live.nearby = (live.nearby ?? []).map((n) =>
    n.ambulanceId === driverId ? { ...n, status: "released" } : n,
  );
  live.searchRound = Math.min((live.searchRound ?? 0) + 1, SEARCH_RADII_KM.length - 1);
  live.status = "SEARCHING";
  const next = offerNext(store, request, now);
  return ok({ reassignedTo: next ? next.code : null });
}

export function applyDriverAction(
  store: DispatchStore,
  driverId: string,
  requestId: string,
  action: DriverAction,
  now: number,
): EngineResult<{ request: EmergencyRequestRecord }> {
  const driver = store.drivers[driverId];
  if (!driver) return fail("driver_not_found", "Driver profile not found.");
  const request = store.requests[requestId];
  const live = request?.live;
  if (!request || !live) return fail("request_not_found", "Emergency request not found.");
  const spec = DRIVER_ACTIONS[action];
  if (!spec) return fail("bad_action", "Unknown driver action.");
  if (!live.assignment) return fail("not_assigned", "No ambulance is assigned to this emergency.");
  if (live.assignment.ambulanceId !== driverId) return fail("not_assigned_driver", "This emergency is assigned to another ambulance.");
  if (live.status !== spec.from) {
    return fail("invalid_transition", `Cannot apply ${action} from status ${live.status}.`);
  }

  live.status = spec.to;
  live.timestamps[spec.timestampKey] = now;
  driver.status = spec.to as DriverStatus;
  driver.updatedAt = now;

  if (action === "picked_up") {
    // The pickup leg is finished; the hospital leg route is recomputed by the driver client.
    live.route = null;
  }
  if (action === "start_hospital_navigation") {
    pushEvent(
      request,
      {
        action: "prealert_recorded",
        actorRole: "system",
        actorId: "dispatch",
        detail: `${live.destination.name} · demo hospital inbox only (external delivery not configured)`,
      },
      now,
    );
  }

  pushEvent(
    request,
    {
      action: spec.patientAction,
      actorRole: "driver",
      actorId: driverId,
      detail:
        action === "start_hospital_navigation" || action === "arrived_at_hospital" || action === "complete_trip"
          ? live.destination.name
          : `${driver.code} · ${driver.name}`,
      patientVisible: true,
    },
    now,
  );

  if (action === "complete_trip") {
    live.route = null;
    if (!driver.completedTrips.includes(requestId)) driver.completedTrips.push(requestId);
    driver.activeRequestId = null;
    driver.status = driver.online ? "AVAILABLE" : "OFFLINE";
    driver.updatedAt = now;
    pushNotification(
      driver,
      {
        tone: "success",
        title: `Trip completed · ${request.emergencyId}`,
        body: `Patient handed over at ${live.destination.name}. You are ${driver.online ? "available for the next trip" : "offline"}.`,
      },
      now,
    );
  } else {
    driver.status = spec.to as DriverStatus;
  }

  return ok({ request });
}

/* ----------------------------- availability ----------------------------- */

export function cancelRequest(
  store: DispatchStore,
  requestId: string,
  now: number,
): EmergencyRequestRecord {
  const request = store.requests[requestId];
  if (!request) throw new Error("Request not found");
  const live = request.live;
  if (!live) throw new Error("Live dispatch not found");

  // Release the assigned driver if any  if (live.assignment) {
    const driver = store.drivers[live.assignment.ambulanceId];
    if (driver) {
      driver.activeRequestId = null;
      driver.status = driver.online ? "AVAILABLE" : "OFFLINE";
      driver.updatedAt = now;
      pushNotification(driver, {
        tone: "info",
        title: "Request cancelled",
        body: `${request.emergencyId} was cancelled by the patient.`,
      }, now);
    }
    live.assignment = null;
  }
  // Release any open offers  const offers = liveOffers(live);  for (const offer of offers) {
    const driver = store.drivers[offer.ambulanceId] ?? null;    if (driver) {      pushNotification(driver, {
        tone: "info",
        title: "Request cancelled",
        body: `${request.emergencyId} was cancelled by the patient.`,
      }, now);      releaseOfferDriver(driver, request.id, now);    }  }  setOffers(live, []);  live.status = "CANCELLED";  live.timestamps.cancelledAt = now;  pushEvent(request, {
    action: "request_cancelled",
    actorRole: "patient",
    actorId: "patient",
    detail: "Patient cancelled the emergency request.",
    patientVisible: true,
  }, now);  recordUpdated(request, now);    return request;}

export function setDriverAvailability(
  store: DispatchStore,
  driverId: string,
  input: { online: boolean; available?: boolean },
  now: number,
): EngineResult<{ driver: DriverRecord; offeredRequestId: string | null }> {
  const driver = store.drivers[driverId];
  if (!driver) return fail("driver_not_found", "Driver profile not found.");
  if (driver.activeRequestId) {
    const active = store.requests[driver.activeRequestId];
    const live = active?.live;
    if (live && live.assignment && live.assignment.ambulanceId === driverId) {
      return fail("active_emergency", "You have an active emergency. Complete the trip before changing availability.");
    }
  }

  if (!input.online) {
    // Going offline withdraws this driver's pending offer so the request can move on.
    if (driver.activeRequestId) {
      const request = store.requests[driver.activeRequestId];
      const live = request?.live;
      if (request && live && live.status === "OFFER_PENDING" && liveOffers(live).some((o) => o.ambulanceId === driverId)) {
        if (!live.rejectedBy.includes(driverId)) live.rejectedBy.push(driverId);
        pushEvent(request, { action: "offer_withdrawn", actorRole: "driver", actorId: driverId, detail: `${driver.code} went offline` }, now);
        const remaining = liveOffers(live).filter((o) => o.ambulanceId !== driverId);
        driver.activeRequestId = null;
        live.offerEta = null;
        if (remaining.length) {
          setOffers(live, remaining);
          recordUpdated(request, now);
        } else {
          setOffers(live, []);
          live.status = "SEARCHING";
          offerNext(store, request, now);
        }
      }
    }
    driver.online = false;
    driver.status = "OFFLINE";
    driver.updatedAt = now;
    return ok({ driver, offeredRequestId: null });
  }

  driver.online = true;
  if (!driver.activeRequestId) {
    driver.status = input.available === false ? "OFFLINE" : "AVAILABLE";
  }
  driver.updatedAt = now;

  let offeredRequestId: string | null = null;
  if (driver.status === "AVAILABLE") {
    // Pick up the oldest request still searching for an ambulance.
    const waiting = Object.values(store.requests)
      .filter((r) => r.live && r.live.status === "SEARCHING" && !r.live.assignment)
      .sort((a, b) => a.createdAt - b.createdAt);
    for (const request of waiting) {
      offerNext(store, request, now);
      if (pendingOfferFor(request.live, driverId)) {
        offeredRequestId = request.id;
        break;
      }
    }
  }
  return ok({ driver, offeredRequestId });
}

/* --------------------------------- GPS ---------------------------------- */

function validCoord(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180 &&
    !(lat === 0 && lon === 0)
  );
}

export function updateDriverLocation(
  store: DispatchStore,
  driverId: string,
  input: {
    lat: number;
    lon: number;
    speedKmh?: number | null;
    heading?: number | null;
    accuracyM?: number | null;
    source?: "device" | "simulated_test";
  },
  now: number,
): EngineResult<{ gps: DriverGps }> {
  const driver = store.drivers[driverId];
  if (!driver) return fail("driver_not_found", "Driver profile not found.");
  if (!validCoord(input.lat, input.lon)) return fail("bad_coordinates", "Invalid GPS coordinates.");
  if (!driver.online) return fail("driver_offline", "Go online before sending GPS updates.");

  const clampNum = (v: number | null | undefined, min: number, max: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : null;

  const gps: DriverGps = {
    lat: input.lat,
    lon: input.lon,
    speedKmh: clampNum(input.speedKmh, 0, 250),
    heading: clampNum(input.heading, 0, 360),
    accuracyM: clampNum(input.accuracyM, 0, 100000),
    at: now,
    source: input.source === "simulated_test" ? "simulated_test" : "device",
  };
  driver.gps = gps;
  driver.updatedAt = now;

  // Relay to the shared emergency record only when this driver is on the trip.
  const request = driver.activeRequestId ? store.requests[driver.activeRequestId] : null;
  const live = request?.live;
  if (request && live && live.assignment?.ambulanceId === driverId) {
    live.driverGps = gps;
    recordUpdated(request, now);
  }
  return ok({ gps });
}

/* -------------------------------- route --------------------------------- */

export function validLegForStatus(status: DispatchStatus, leg: LiveRouteLeg): boolean {
  if (leg === "to_patient") {
    return (
      status === "REQUEST_ACCEPTED" ||
      status === "EN_ROUTE_TO_PATIENT" ||
      status === "ARRIVED_AT_PATIENT"
    );
  }
  return (
    status === "PATIENT_PICKED_UP" ||
    status === "EN_ROUTE_TO_HOSPITAL" ||
    status === "ARRIVED_AT_HOSPITAL"
  );
}

export function postRouteSnapshot(
  store: DispatchStore,
  driverId: string,
  requestId: string,
  input: {
    leg: LiveRouteLeg;
    geometry: [number, number][];
    distanceM: number;
    durationS: number;
    provider: string;
    trafficAware: boolean;
  },
  now: number,
): EngineResult<{ route: LiveRouteSnapshot }> {
  const driver = store.drivers[driverId];
  if (!driver) return fail("driver_not_found", "Driver profile not found.");
  const request = store.requests[requestId];
  const live = request?.live;
  if (!request || !live) return fail("request_not_found", "Emergency request not found.");
  if (!live.assignment || live.assignment.ambulanceId !== driverId) {
    return fail("not_assigned_driver", "This emergency is assigned to another ambulance.");
  }
  if (!validLegForStatus(live.status, input.leg)) {
    return fail("invalid_leg", `Route leg ${input.leg} does not match status ${live.status}.`);
  }
  const geometry = Array.isArray(input.geometry)
    ? input.geometry
        .slice(0, 20000)
        .filter(
          (p): p is [number, number] =>
            Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90,
        )
    : [];
  const distanceM = Math.max(0, Math.min(500_000, Math.round(input.distanceM)));
  const durationS = Math.max(0, Math.min(86_400, Math.round(input.durationS)));
  const target =
    input.leg === "to_patient"
      ? { lat: request.location.lat, lon: request.location.lon }
      : { lat: live.destination.lat, lon: live.destination.lon };
  const route: LiveRouteSnapshot = {
    leg: input.leg,
    targetLat: target.lat,
    targetLon: target.lon,
    geometry,
    distanceM,
    durationS,
    etaAt: now + durationS * 1000,
    provider: String(input.provider).slice(0, 40) || "unknown",
    trafficAware: Boolean(input.trafficAware),
    updatedAt: now,
  };
  live.route = route;
  pushEvent(
    request,
    {
      action: "route_updated",
      actorRole: "driver",
      actorId: driverId,
      detail: `${input.leg === "to_patient" ? "Pickup" : "Hospital"} route · ${Math.max(1, Math.round(durationS / 60))} min · ${route.provider}${route.trafficAware ? " (traffic-aware)" : ""}`,
    },
    now,
  );
  return ok({ route });
}

/* ----------------------------- request create --------------------------- */

export type CreateLiveRequestInput = {
  clientId: string;
  createdAt: number;
  summary: EmergencyRequestRecord["summary"];
  location: EmergencyRequestRecord["location"];
  conversation: EmergencyRequestRecord["conversation"];
  dispatch: EmergencyRequestRecord["dispatch"];
  destination: LiveDestination;
  contactPhone: string | null;
};

export function buildLiveDispatch(destination: LiveDestination, contactPhone: string | null): LiveDispatch {
  return {
    status: "SEARCHING",
    destination,
    offer: null,
    offers: [],
    nearby: [],
    searchRound: 0,
    destinationConfirmedAt: null,
    destinationReason: null,
    destinationHistory: [],
    rejectedBy: [],
    assignment: null,
    driverGps: null,
    route: null,
    events: [],
    timestamps: {},
    reports: [],
    contactPhone,
    offerEta: null,
  };
}

export function createLiveRequestRecord(
  store: DispatchStore,
  input: CreateLiveRequestInput,
  now: number,
): EmergencyRequestRecord {
  store.seq += 1;
  const randomSuffix = newId("s", now).slice(-4);
  const id = `req_${now.toString(36)}_${randomSuffix}`;
  const emergencyId = `GH-${new Date(now).getUTCFullYear()}-${String(store.seq).padStart(4, "0")}`;
  const record: EmergencyRequestRecord = {
    id,
    emergencyId,
    createdAt: now,
    updatedAt: now,
    clientId: input.clientId.slice(0, 80),
    isSimulated: true,
    serviceMode: "simulated_dispatch",
    summary: input.summary,
    location: input.location,
    conversation: input.conversation,
    dispatch: input.dispatch,
    contactPhone: input.contactPhone,
    medical: null,
    live: buildLiveDispatch(input.destination, input.contactPhone),
  };
  store.requests[id] = record;
  pushEvent(
    record,
    { action: "request_created", actorRole: "patient", actorId: input.clientId, patientVisible: true },
    now,
  );
  offerNext(store, record, now);
  if (record.live && record.live.status === "SEARCHING" && !record.live.offer) {
    pushEvent(record, { action: "searching", actorRole: "system", actorId: "dispatch", patientVisible: true }, now);
  }
  return record;
}

/* --------------------------- medical + destination ---------------------- */

export function savePatientMedical(
  store: DispatchStore,
  requestId: string,
  medical: Omit<PatientMedical, "submittedAt">,
  now: number,
): EngineResult<{ request: EmergencyRequestRecord }> {
  const request = store.requests[requestId];
  const live = request?.live;
  if (!request || !live) return fail("request_not_found", "Emergency request not found.");
  if (!live.assignment) return fail("not_assigned", "No ambulance is assigned to this emergency yet.");
  if (live.status === "TRIP_COMPLETED") return fail("trip_completed", "This trip is already complete.");
  request.medical = { ...medical, submittedAt: now };
  live.timestamps.medicalSubmittedAt = now;
  pushEvent(
    request,
    {
      action: "medical_recorded",
      actorRole: "patient",
      actorId: "patient",
      detail: "Medical details recorded for hospital matching",
    },
    now,
  );
  return ok({ request });
}

export type DestinationActorRole = "patient" | "dispatcher" | "clinical";

export function setDestination(
  store: DispatchStore,
  requestId: string,
  hospital: LiveDestination,
  actorRole: DestinationActorRole,
  reason: string,
  now: number,
): EngineResult<{ request: EmergencyRequestRecord }> {
  const request = store.requests[requestId];
  const live = request?.live;
  if (!request || !live) return fail("request_not_found", "Emergency request not found.");
  if (!live.assignment) return fail("not_assigned", "No ambulance is assigned to this emergency yet.");
  if (!hospital.id || !hospital.name || !validCoord(hospital.lat, hospital.lon)) {
    return fail("bad_destination", "Invalid hospital destination.");
  }
  const cleanReason = reason.trim().slice(0, 240) || "Destination confirmed";
  const entry: DestinationHistoryEntry = {
    at: now,
    hospitalId: hospital.id,
    hospitalName: hospital.name,
    actorRole,
    reason: cleanReason,
  };
  live.destination = { ...hospital, selectedByPatient: actorRole === "patient" };
  live.destinationConfirmedAt = now;
  live.destinationReason = cleanReason;
  live.destinationHistory = [...(live.destinationHistory ?? []), entry].slice(-10);
  live.timestamps.destinationConfirmedAt = now;
  if (live.route?.leg === "to_hospital") live.route = null;
  pushEvent(
    request,
    {
      action: "destination_confirmed",
      actorRole: actorRole === "patient" ? "patient" : "system",
      actorId: actorRole,
      detail: `${hospital.name} · ${cleanReason}`,
      patientVisible: true,
    },
    now,
  );
  return ok({ request });
}

export function estimateOfferDistanceKm(store: DispatchStore, request: EmergencyRequestRecord): number | null {
  const live = request.live;
  if (!live || !live.offer) return null;
  const driver = store.drivers[live.offer.ambulanceId];
  if (!driver) return null;
  const km = haversineKm(driverLastKnown(driver), { lat: request.location.lat, lon: request.location.lon });
  return Math.round(km * 10) / 10;
}

export function estimateOfferEtaMinutes(store: DispatchStore, request: EmergencyRequestRecord): number | null {
  const km = estimateOfferDistanceKm(store, request);
  if (km === null) return null;
  return estimateMinutes(km);
}
