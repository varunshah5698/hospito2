import { describe, expect, it } from "vitest";
import {
  OFFER_TTL_MS,
  acceptOffer,
  applyDriverAction,
  createLiveRequestRecord,
  emptyDispatchStore,
  ensureDrivers,
  expireOffers,
  offerNext,
  postRouteSnapshot,
  rejectOffer,
  setDriverAvailability,
  updateDriverLocation,
  type DispatchStore,
} from "@/lib/dispatch/engine";
import { buildDriverState } from "@/lib/dispatch/driver-state";
import { computeLiveRequestView } from "@/lib/dispatch/view";
import type { EmergencyRequestRecord } from "@/lib/patient/types";
import type { LiveDestination } from "@/lib/dispatch/types";

const T0 = 1_800_000_000_000;
const KURLA = { lat: 19.0726, lon: 72.8845, label: "Kurla, Mumbai", address: "Kurla, Mumbai", locality: "Kurla" };
const DEST: LiveDestination = {
  id: "hosp-1",
  name: "Demo General Hospital",
  area: "Kurla",
  address: "Kurla, Mumbai",
  lat: 19.08,
  lon: 72.89,
  categoryLabel: "General hospital",
  readinessLabel: "Ready",
  receivingStatus: "Receiving emergencies",
  icuAvailable: 4,
  icuTotal: 10,
  selectedByPatient: false,
};

function makeStore(): DispatchStore {
  const store = emptyDispatchStore();
  ensureDrivers(store, T0);
  return store;
}

function goOnline(store: DispatchStore, driverId: string, now = T0) {
  const res = setDriverAvailability(store, driverId, { online: true }, now);
  if (!res.ok) throw new Error(res.error);
}

function createRequest(store: DispatchStore, now = T0, category: EmergencyRequestRecord["summary"]["category"] = "cardiac"): EmergencyRequestRecord {
  return createLiveRequestRecord(
    store,
    {
      clientId: "pat_test_client",
      createdAt: now,
      summary: {
        category,
        urgentHelp: true,
        urgency: "high",
        urgencyBasis: ["category_reported"],
        description: "Test chest pain",
        symptoms: ["chest pain"],
        conscious: "yes",
        breathingDifficulty: "no",
        severeBleeding: "no",
        onsetLabel: "Just now",
        redFlags: [],
        disclaimer: "Not a diagnosis",
        generatedAt: now,
      },
      location: { ...KURLA, lat: KURLA.lat, lon: KURLA.lon, accuracyM: 8, source: "gps", sharedAt: now },
      conversation: { lang: "en", messages: [] },
      dispatch: {
        ambulance: null,
        initialHospitalId: DEST.id,
        hospitals: [],
        routeToScene: [],
        routeToHospital: [],
        routeProvider: "test",
        routeSimulated: true,
        preferredCategory: null,
      },
      destination: DEST,
      contactPhone: "+91 9800000000",
    },
    now,
  );
}

describe("dispatch offers", () => {
  it("offers a new request to the nearest suitable online available ambulance", () => {
    const store = makeStore();
    // No driver online: request stays searching, no assignment is fabricated.
    const waiting = createRequest(store);
    expect(waiting.live?.status).toBe("SEARCHING");
    expect(waiting.live?.offer).toBeNull();
    const waitingView = computeLiveRequestView(waiting, T0);
    expect(waitingView?.status).toBe("ASSIGNING");
    expect(waitingView?.ambulance).toBeNull();

    // Going online picks up the waiting request.
    goOnline(store, "amb-02", T0 + 1000); // Kurla base — nearest to the pickup
    expect(waiting.live?.status).toBe("OFFER_PENDING");
    expect(waiting.live?.offer?.ambulanceId).toBe("amb-02");
    expect(waiting.live?.offer?.expiresAt).toBe(T0 + 1000 + OFFER_TTL_MS);

    const driverState = buildDriverState(store, store.drivers["amb-02"], T0 + 2000);
    expect(driverState.offer?.requestId).toBe(waiting.id);
    expect(driverState.offer?.pickup.lat).toBe(KURLA.lat);
    expect(driverState.offer?.pickup.lon).toBe(KURLA.lon);
    expect(driverState.offer?.emergencyId).toBe(waiting.emergencyId);
    // The offer does not expose the patient's phone or clinical description.
    expect(JSON.stringify(driverState.offer)).not.toContain("9800000000");
    expect(driverState.trip).toBeNull();
  });

  it("offers all available online ambulances at once and reports searching when nobody is available", () => {
    const store = makeStore();
    goOnline(store, "amb-02");
    goOnline(store, "amb-01");
    const request = createRequest(store);
    expect(request.live?.status).toBe("OFFER_PENDING");
    const offeredIds = (request.live?.offers ?? []).map((o) => o.ambulanceId).sort();
    expect(offeredIds).toEqual(["amb-01", "amb-02"]);
    expect(request.live?.offer?.ambulanceId).toBe("amb-02");
    const stateFor1 = buildDriverState(store, store.drivers["amb-01"], T0 + 1000);
    expect(stateFor1.offer?.requestId).toBe(request.id);

    // Before the deadline nothing changes.
    expireOffers(store, T0 + OFFER_TTL_MS - 1);
    expect(request.live?.offers?.length).toBe(2);

    // After the deadline every non-responder is excluded and the request waits again.
    expireOffers(store, T0 + OFFER_TTL_MS + 1);
    expect(request.live?.rejectedBy).toEqual(expect.arrayContaining(["amb-01", "amb-02"]));
    expect(request.live?.status).toBe("SEARCHING");
    expect(request.live?.offer).toBeNull();
    expect(request.live?.offers).toEqual([]);
    for (const id of ["amb-01", "amb-02"]) {
      expect(store.drivers[id].status).toBe("AVAILABLE");
      expect(store.drivers[id].activeRequestId).toBeNull();
    }
    expect(request.live?.assignment).toBeNull();

    // A late acceptance from an expired driver is rejected.
    const late = acceptOffer(store, "amb-02", request.id, T0 + OFFER_TTL_MS + 2);
    expect(late.ok).toBe(false);
  });

  it("keeps the offer alive for other drivers on rejection, never re-offers the same ambulance, and picks up a newly online driver", () => {
    const store = makeStore();
    goOnline(store, "amb-02");
    goOnline(store, "amb-01");
    const request = createRequest(store);
    expect((request.live?.offers ?? []).length).toBe(2);

    // One driver rejects: the other driver still holds the offer.
    const rejected = rejectOffer(store, "amb-02", request.id, T0 + 1000);
    expect(rejected.ok).toBe(true);
    expect(request.live?.status).toBe("OFFER_PENDING");
    expect(request.live?.offer?.ambulanceId).toBe("amb-01");
    expect((request.live?.offers ?? []).map((o) => o.ambulanceId)).toEqual(["amb-01"]);

    const rejectedAgain = rejectOffer(store, "amb-01", request.id, T0 + 2000);
    expect(rejectedAgain.ok).toBe(true);
    expect(request.live?.status).toBe("SEARCHING");
    expect(request.live?.offer).toBeNull();

    // The same drivers cannot be offered this request again.
    offerNext(store, request, T0 + 3000);
    expect(request.live?.offer).toBeNull();

    // A newly online ambulance receives the waiting request.
    goOnline(store, "amb-03", T0 + 4000);
    expect(request.live?.offer?.ambulanceId).toBe("amb-03");
  });

  it("prevents duplicate assignment when two responses arrive", () => {
    const store = makeStore();
    goOnline(store, "amb-02");
    goOnline(store, "amb-03");
    const request = createRequest(store);

    const first = acceptOffer(store, "amb-02", request.id, T0 + 1000);
    expect(first.ok).toBe(true);
    const second = acceptOffer(store, "amb-03", request.id, T0 + 1100);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe("already_assigned");
    expect(request.live?.assignment?.ambulanceId).toBe("amb-02");

    // The losing driver is still free for other requests.
    expect(store.drivers["amb-03"].status).toBe("AVAILABLE");
    expect(store.drivers["amb-03"].activeRequestId).toBeNull();
  });

  it("does not allow accepting after the 15-second window even before the sweeper runs", () => {
    const store = makeStore();
    goOnline(store, "amb-02");
    const request = createRequest(store);
    const res = acceptOffer(store, "amb-02", request.id, T0 + OFFER_TTL_MS);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("offer_expired");
  });
});

describe("driver availability and trip lifecycle", () => {
  it("blocks going offline during an active emergency", () => {
    const store = makeStore();
    goOnline(store, "amb-02");
    const request = createRequest(store);
    expect(acceptOffer(store, "amb-02", request.id, T0 + 1000).ok).toBe(true);

    const res = setDriverAvailability(store, "amb-02", { online: false }, T0 + 2000);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("active_emergency");
    expect(store.drivers["amb-02"].online).toBe(true);
  });

  it("validates transitions, records timestamps and keeps the patient view in sync", () => {
    const store = makeStore();
    goOnline(store, "amb-02");
    const request = createRequest(store);
    expect(acceptOffer(store, "amb-02", request.id, T0 + 1000).ok).toBe(true);

    // Illegal jump: accepted straight to picked up.
    const bad = applyDriverAction(store, "amb-02", request.id, "picked_up", T0 + 1500);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.code).toBe("invalid_transition");

    // Another driver cannot act on this trip.
    const other = applyDriverAction(store, "amb-03", request.id, "start_patient_navigation", T0 + 1600);
    expect(other.ok).toBe(false);

    let view = computeLiveRequestView(request, T0 + 1600);
    expect(view?.status).toBe("ASSIGNED");
    expect(view?.ambulance?.code).toBe("MH-02");

    expect(applyDriverAction(store, "amb-02", request.id, "start_patient_navigation", T0 + 2000).ok).toBe(true);
    view = computeLiveRequestView(request, T0 + 2100);
    expect(view?.status).toBe("EN_ROUTE_TO_SCENE");

    // Real GPS is relayed to the patient view; nothing is fabricated before that.
    expect(view?.ambulance?.positionAvailable).toBe(false);
    const gps = updateDriverLocation(store, "amb-02", { lat: 19.075, lon: 72.88, speedKmh: 36, heading: 90, accuracyM: 7, source: "device" }, T0 + 2500);
    expect(gps.ok).toBe(true);
    view = computeLiveRequestView(request, T0 + 2600);
    expect(view?.ambulance?.positionAvailable).toBe(true);
    expect(view?.ambulance?.lat).toBe(19.075);
    expect(view?.ambulance?.lon).toBe(72.88);
    expect(view?.ambulance?.source).toBe("live_gps");
    expect(view?.ambulancePosition).toEqual({ lat: 19.075, lon: 72.88, heading: 90 });

    // Route snapshot for the wrong leg is rejected.
    const wrongLeg = postRouteSnapshot(
      store,
      "amb-02",
      request.id,
      { leg: "to_hospital", geometry: [[72.88, 19.075], [72.89, 19.08]], distanceM: 1200, durationS: 240, provider: "osrm_public", trafficAware: false },
      T0 + 2700,
    );
    expect(wrongLeg.ok).toBe(false);

    const routeOk = postRouteSnapshot(
      store,
      "amb-02",
      request.id,
      { leg: "to_patient", geometry: [[72.88, 19.075], [72.8845, 19.0726]], distanceM: 600, durationS: 180, provider: "osrm_public", trafficAware: false },
      T0 + 2800,
    );
    expect(routeOk.ok).toBe(true);
    view = computeLiveRequestView(request, T0 + 2900);
    expect(view?.route.leg).toBe("to_scene");
    expect(view?.route.geometry.length).toBe(2);
    expect(view?.ambulance?.etaMinutes).toBe(3);

    expect(applyDriverAction(store, "amb-02", request.id, "arrived_at_patient", T0 + 3000).ok).toBe(true);
    view = computeLiveRequestView(request, T0 + 3100);
    expect(view?.status).toBe("ARRIVING");
    expect(view?.activeStage).toBe("arriving");

    expect(applyDriverAction(store, "amb-02", request.id, "picked_up", T0 + 4000).ok).toBe(true);
    view = computeLiveRequestView(request, T0 + 4100);
    expect(view?.status).toBe("PATIENT_PICKED_UP");
    expect(request.live?.route).toBeNull();

    expect(applyDriverAction(store, "amb-02", request.id, "start_hospital_navigation", T0 + 5000).ok).toBe(true);
    view = computeLiveRequestView(request, T0 + 5100);
    expect(view?.status).toBe("EN_ROUTE_TO_HOSPITAL");
    expect(view?.ambulance?.etaMinutes).toBeNull();
    expect(applyDriverAction(store, "amb-02", request.id, "complete_trip", T0 + 5200).ok).toBe(false);

    const hospRoute = postRouteSnapshot(
      store,
      "amb-02",
      request.id,
      { leg: "to_hospital", geometry: [[72.8845, 19.0726], [72.89, 19.08]], distanceM: 900, durationS: 240, provider: "osrm_public", trafficAware: false },
      T0 + 5300,
    );
    expect(hospRoute.ok).toBe(true);
    view = computeLiveRequestView(request, T0 + 5400);
    expect(view?.status).toBe("EN_ROUTE_TO_HOSPITAL");
    expect(view?.ambulance?.etaMinutes).toBe(4);
    expect(view?.hospital?.name).toBe(DEST.name);

    expect(applyDriverAction(store, "amb-02", request.id, "arrived_at_hospital", T0 + 6000).ok).toBe(true);
    view = computeLiveRequestView(request, T0 + 6100);
    expect(view?.status).toBe("ARRIVED_AT_HOSPITAL");
    expect(view?.activeStage).toBe("arrived_hospital");

    expect(applyDriverAction(store, "amb-02", request.id, "complete_trip", T0 + 7000).ok).toBe(true);
    view = computeLiveRequestView(request, T0 + 7100);
    expect(view?.status).toBe("HANDED_OVER");
    expect(view?.activeStage).toBe("handed_over");
    expect(view?.timeline.map((t) => t.key).length).toBeGreaterThanOrEqual(8);
    expect(view?.timeline.every((t) => typeof t.at === "number")).toBe(true);

    // Timestamps and responsible driver ID recorded on the shared record.
    expect(request.live?.timestamps.acceptedAt).toBe(T0 + 1000);
    expect(request.live?.timestamps.pickedUpAt).toBe(T0 + 4000);
    expect(request.live?.timestamps.completedAt).toBe(T0 + 7000);
    const acceptedEvent = request.live?.events.find((e) => e.action === "offer_accepted");
    expect(acceptedEvent?.actorId).toBe("amb-02");
    expect(acceptedEvent?.actorRole).toBe("driver");

    // Trip completion frees the driver and records history.
    expect(store.drivers["amb-02"].status).toBe("AVAILABLE");
    expect(store.drivers["amb-02"].activeRequestId).toBeNull();
    expect(store.drivers["amb-02"].completedTrips).toContain(request.id);
    const driverState = buildDriverState(store, store.drivers["amb-02"], T0 + 7200);
    expect(driverState.trip).toBeNull();
    expect(driverState.history[0].requestId).toBe(request.id);
    expect(driverState.history[0].hospitalName).toBe(DEST.name);
  });

  it("rejects invalid GPS coordinates and GPS from offline drivers", () => {
    const store = makeStore();
    const bad = updateDriverLocation(store, "amb-02", { lat: 999, lon: 72.8 }, T0);
    expect(bad.ok).toBe(false);
    const offline = updateDriverLocation(store, "amb-02", { lat: 19.07, lon: 72.88 }, T0);
    expect(offline.ok).toBe(false);
    if (!offline.ok) expect(offline.code).toBe("driver_offline");
    expect(store.drivers["amb-02"].gps).toBeNull();
  });

  it("labels the simulated test GPS clearly so it is never mistaken for a real fix", () => {
    const store = makeStore();
    goOnline(store, "amb-02");
    const request = createRequest(store);
    expect(acceptOffer(store, "amb-02", request.id, T0 + 1000).ok).toBe(true);
    const res = updateDriverLocation(store, "amb-02", { lat: 19.08, lon: 72.89, source: "simulated_test" }, T0 + 2000);
    expect(res.ok).toBe(true);
    const view = computeLiveRequestView(request, T0 + 2100);
    expect(view?.ambulance?.source).toBe("simulated_test");
    expect(view?.ambulance?.gpsSource).toBe("simulated_test");
  });

  it("withdraws a pending offer when the driver goes offline and reassigns it", () => {
    const store = makeStore();
    goOnline(store, "amb-02");
    goOnline(store, "amb-01");
    const request = createRequest(store);
    expect(request.live?.offer?.ambulanceId).toBe("amb-02");
    const res = setDriverAvailability(store, "amb-02", { online: false }, T0 + 1000);
    expect(res.ok).toBe(true);
    expect(request.live?.offer?.ambulanceId).toBe("amb-01");
    expect(store.drivers["amb-02"].online).toBe(false);
  });
});
