/**
 * Builds the driver portal state from the shared dispatch store. Pure function
 * of (store, driver, now); expires offers are handled before this runs.
 */

import { estimateMinutes } from "@/lib/geo";
import type { EmergencyRequestRecord } from "@/lib/patient/types";
import {
  DRIVER_ACTIONS,
  estimateOfferDistanceKm,
  pendingOfferFor,
  type DispatchStore,
} from "./engine";
import { CATEGORY_SHORT_LABEL, EVENT_LABEL, URGENCY_DRIVER_LABEL } from "./labels";
import {
  DISPATCH_STATUS_LABEL,
  DRIVER_STATUS_LABEL,
  gpsStatusFor,
  type DriverHistoryItem,
  type DriverOfferView,
  type DriverRecord,
  type DriverStateResponse,
  type DriverTripView,
  type LiveDispatch,
} from "./types";

function pickupOf(request: EmergencyRequestRecord) {
  return {
    label: request.location.label,
    address: request.location.address,
    locality: request.location.locality,
    lat: request.location.lat,
    lon: request.location.lon,
  };
}

export function buildDriverState(store: DispatchStore, driver: DriverRecord, now: number): DriverStateResponse {
  const active = driver.activeRequestId ? store.requests[driver.activeRequestId] ?? null : null;
  const activeLive = active?.live ?? null;

  let offer: DriverOfferView | null = null;
  const ownOffer = activeLive ? pendingOfferFor(activeLive, driver.id) : null;
  if (active && activeLive && ownOffer) {
    const cached = activeLive.offerEta && activeLive.offerEta.ambulanceId === driver.id ? activeLive.offerEta : null;
    const fallbackKm = estimateOfferDistanceKm(store, active);
    offer = {
      requestId: active.id,
      emergencyId: active.emergencyId,
      category: active.summary.category,
      categoryLabel: CATEGORY_SHORT_LABEL[active.summary.category] ?? active.summary.category,
      urgency: active.summary.urgency,
      pickup: pickupOf(active),
      distanceKm: cached ? Math.round((cached.distanceM / 1000) * 10) / 10 : fallbackKm,
      etaMinutes: cached ? Math.max(1, Math.ceil(cached.etaSeconds / 60)) : fallbackKm !== null ? estimateMinutes(fallbackKm) : null,
      etaSeconds: cached ? cached.etaSeconds : null,
      etaProvider: cached ? cached.provider : "estimate",
      trafficAware: cached ? cached.trafficAware : false,
      preferredHospital: activeLive.destination
        ? { name: activeLive.destination.name, area: activeLive.destination.area }
        : null,
      offeredAt: ownOffer.offeredAt,
      expiresAt: ownOffer.expiresAt,
    };
  }

  let trip: DriverTripView | null = null;
  if (active && activeLive && activeLive.assignment?.ambulanceId === driver.id && activeLive.status !== "OFFER_PENDING") {
    trip = {
      requestId: active.id,
      emergencyId: active.emergencyId,
      status: activeLive.status,
      statusLabel: DISPATCH_STATUS_LABEL[activeLive.status],
      category: active.summary.category,
      categoryLabel: CATEGORY_SHORT_LABEL[active.summary.category] ?? active.summary.category,
      urgency: active.summary.urgency,
      description: active.summary.description,
      symptoms: active.summary.symptoms,
      receivedAt: active.createdAt,
      pickup: pickupOf(active),
      patientPhone: active.contactPhone ?? activeLive.contactPhone ?? null,
      destination: activeLive.destination,
      assignment: activeLive.assignment,
      route: activeLive.route,
      reports: activeLive.reports,
      timestamps: activeLive.timestamps,
      prealertRecorded: activeLive.events.some((e) => e.action === "prealert_recorded"),
      timeline: activeLive.events
        .filter((e) => e.patientVisible || e.action.startsWith("offer_") || e.action.startsWith("route_") || e.action.startsWith("driver_"))
        .slice(-40)
        .map((e) => ({
          at: e.at,
          label: EVENT_LABEL[e.action] ?? e.action.replace(/_/g, " "),
        })),
    };
  }

  const history: DriverHistoryItem[] = driver.completedTrips
    .map((id) => store.requests[id])
    .filter((r): r is EmergencyRequestRecord => Boolean(r))
    .map((r) => {
      const live = r.live as LiveDispatch;
      const started = live.timestamps.acceptedAt ?? r.createdAt;
      const completedAt = live.timestamps.completedAt ?? r.updatedAt;
      return {
        requestId: r.id,
        emergencyId: r.emergencyId,
        categoryLabel: CATEGORY_SHORT_LABEL[r.summary.category] ?? r.summary.category,
        pickupLabel: r.location.label,
        hospitalName: live.destination.name,
        completedAt,
        durationMin: completedAt > started ? Math.round((completedAt - started) / 60_000) : null,
      };
    })
    .sort((a, b) => b.completedAt - a.completedAt)
    .slice(0, 25);

  const gpsStatus = gpsStatusFor(driver.gps, now);
  const checklist = driver.equipment.map((item) => ({
    id: item.id,
    label: item.label,
    required: item.required,
    present: driver.checklist[item.id] ?? item.defaultPresent,
  }));

  return {
    serverTime: now,
    driver: {
      id: driver.id,
      code: driver.code,
      name: driver.name,
      phone: driver.phone,
      registration: driver.registration,
      vehicleCategory: driver.vehicleCategory,
      categoryLabel: driver.categoryLabel,
      capabilities: driver.capabilities,
      baseArea: driver.baseArea,
      baseLat: driver.baseLat,
      baseLon: driver.baseLon,
      online: driver.online,
      status: driver.status,
      statusLabel: DRIVER_STATUS_LABEL[driver.status] ?? driver.status,
      isFree: driver.online && driver.status === "AVAILABLE" && driver.activeRequestId === null,
      activeRequestId: driver.activeRequestId,
      gps: driver.gps,
      gpsStatus,
      gpsAgeSec: driver.gps ? Math.max(0, Math.round((now - driver.gps.at) / 1000)) : null,
    },
    offer,
    trip,
    notifications: driver.notifications.slice(0, 20),
    history,
    checklist,
  };
}

export { URGENCY_DRIVER_LABEL };
export const DRIVER_ACTION_LIST = Object.keys(DRIVER_ACTIONS);
