/**
 * Patient-facing view for a live emergency record.
 *
 * Pure function of (record, now). Reads the shared live dispatch state so the
 * patient page shows exactly what the assigned driver has confirmed: offers
 * pending, acceptance, real device GPS, route ETA, pickup and arrival. Nothing
 * here is time-simulated.
 */

import { STATUS_LABEL } from "@/lib/patient/simulation";
import type {
  EmergencyRequestRecord,
  PatientNotification,
  PatientRequestView,
  RequestStatus,
  TimelineEntry,
  TrackingStageKey,
  TrackedAmbulance,
  TrackedHospital,
} from "@/lib/patient/types";
import { DISPATCH_STATUS_LABEL } from "./types";
import type { DispatchStatus, LiveDispatch, LiveEvent } from "./types";

export function toRequestStatus(status: DispatchStatus): RequestStatus {
  switch (status) {
    case "SEARCHING":
    case "OFFER_PENDING":
      return "ASSIGNING";
    case "REQUEST_ACCEPTED":
      return "ASSIGNED";
    case "EN_ROUTE_TO_PATIENT":
      return "EN_ROUTE_TO_SCENE";
    case "ARRIVED_AT_PATIENT":
      return "ARRIVING";
    case "PATIENT_PICKED_UP":
      return "PATIENT_PICKED_UP";
    case "EN_ROUTE_TO_HOSPITAL":
      return "EN_ROUTE_TO_HOSPITAL";
    case "ARRIVED_AT_HOSPITAL":
      return "ARRIVED_AT_HOSPITAL";
    case "TRIP_COMPLETED":
      return "HANDED_OVER";
    case "CANCELLED":
      return "CANCELLED";
  }
}

export function toStage(status: DispatchStatus): TrackingStageKey {
  switch (status) {
    case "SEARCHING":
    case "OFFER_PENDING":
      return "assigning";
    case "REQUEST_ACCEPTED":
      return "assigned";
    case "EN_ROUTE_TO_PATIENT":
      return "en_route";
    case "ARRIVED_AT_PATIENT":
      return "arriving";
    case "PATIENT_PICKED_UP":
      return "picked_up";
    case "EN_ROUTE_TO_HOSPITAL":
      return "en_route_hospital";
    case "ARRIVED_AT_HOSPITAL":
      return "arrived_hospital";
    case "TRIP_COMPLETED":
      return "handed_over";
    case "CANCELLED":
      return "received";
  }
}

type NotificationCopy = { title: string; body: string; tone: PatientNotification["tone"]; label: string };

function notificationCopy(event: LiveEvent, live: LiveDispatch, ambulanceCode: string | null): NotificationCopy | null {
  const dest = live.destination.name;
  const code = ambulanceCode ?? "The ambulance";
  switch (event.action) {
    case "request_created":
      return {
        title: "Emergency request submitted",
        body: "Your request was recorded. Dispatch is offering it to nearby suitable available ambulances.",
        tone: "info",
        label: "Emergency request submitted.",
      };
    case "searching":
      return {
        title: "Finding an available ambulance",
        body: "No ambulance has accepted the request yet. The request stays open and is offered to the next suitable available ambulance.",
        tone: "info",
        label: "Searching for an available ambulance.",
      };
    case "offer_accepted":
      return {
        title: "Ambulance accepted your request",
        body: `${code} accepted your emergency request and will start navigation to your location.`,
        tone: "success",
        label: "Ambulance assigned.",
      };
    case "en_route_to_patient":
      return {
        title: "Ambulance on the way",
        body: `${code} has started navigation to the patient pickup location.`,
        tone: "success",
        label: "Ambulance started navigation to your location.",
      };
    case "arrived_at_patient":
      return {
        title: "Ambulance arrived at pickup location",
        body: `${code} has confirmed arrival at the pickup location.`,
        tone: "success",
        label: "Ambulance arrived at the pickup location.",
      };
    case "destination_confirmed":
      return {
        title: "Hospital destination confirmed",
        body: `${dest} is the confirmed receiving hospital. The driver gets the same destination and route.`,
        tone: "success",
        label: `Destination confirmed: ${dest}.`,
      };
    case "picked_up":
      return {
        title: "Patient picked up",
        body: "The driver confirmed that the patient is on board.",
        tone: "success",
        label: "Patient picked up.",
      };
    case "en_route_to_hospital":
      return {
        title: "En route to hospital",
        body: `${code} started navigation to ${dest}. A pre-alert was recorded for the hospital inbox.`,
        tone: "success",
        label: "Ambulance en route to hospital.",
      };
    case "arrived_at_hospital":
      return {
        title: "Ambulance arrived at hospital",
        body: `${code} has reached ${dest}.`,
        tone: "success",
        label: "Ambulance arrived at the hospital.",
      };
    case "completed":
      return {
        title: "Patient handed over",
        body: `The trip is complete. The patient was handed over at ${dest}.`,
        tone: "success",
        label: "Patient handed over at hospital.",
      };
    default:
      return null;
  }
}

function statusDetailFor(status: DispatchStatus, etaMinutes: number | null, destinationName: string): string {
  switch (status) {
    case "SEARCHING":
      return "Dispatch is looking for an available ambulance for your request. Keep this page open.";
    case "OFFER_PENDING":
      return "Your request is being offered to available ambulances nearby. It moves to other ambulances automatically if there is no response.";
    case "REQUEST_ACCEPTED":
      return "An ambulance accepted your request and is preparing to start navigation to your location.";
    case "EN_ROUTE_TO_PATIENT":
      return `The ambulance is on the way to your location${etaMinutes !== null ? `. ETA ${etaMinutes} min` : ". ETA updates when the driver starts navigation"}.`;
    case "ARRIVED_AT_PATIENT":
      return "The ambulance has arrived at your location.";
    case "PATIENT_PICKED_UP":
      return "Patient picked up. The driver is starting navigation to the hospital.";
    case "EN_ROUTE_TO_HOSPITAL":
      return `En route to ${destinationName}${etaMinutes !== null ? `. ETA ${etaMinutes} min` : ""}.`;
    case "ARRIVED_AT_HOSPITAL":
      return `The ambulance has arrived at ${destinationName}.`;
    case "TRIP_COMPLETED":
      return `The patient has been handed over at ${destinationName}.`;
    case "CANCELLED":
      return "This emergency request was cancelled by the patient.";
  }
}

/**
 * Builds the patient view from the shared live record. Returns null for legacy
 * simulated records so the caller can fall back to the older simulation view.
 */
export function computeLiveRequestView(record: EmergencyRequestRecord, now: number): PatientRequestView | null {
  const live = record.live;
  if (!live) return null;

  const status = toRequestStatus(live.status);
  const activeStage = toStage(live.status);
  const assignment = live.assignment;
  const gps = live.driverGps;

  const wantsHospital = live.status === "PATIENT_PICKED_UP" || live.status === "EN_ROUTE_TO_HOSPITAL" || live.status === "ARRIVED_AT_HOSPITAL" || live.status === "TRIP_COMPLETED";
  const wantsPickup = live.status === "REQUEST_ACCEPTED" || live.status === "EN_ROUTE_TO_PATIENT" || live.status === "ARRIVED_AT_PATIENT";
  const expectedLeg = wantsHospital ? "to_hospital" : wantsPickup ? "to_patient" : null;

  const routeMatches =
    live.route &&
    expectedLeg &&
    live.route.leg === expectedLeg &&
    (expectedLeg === "to_patient" ||
      (Math.abs(live.route.targetLat - live.destination.lat) < 1e-4 && Math.abs(live.route.targetLon - live.destination.lon) < 1e-4));

  let etaMinutes: number | null = null;
  let etaAt: number | null = null;
  if (routeMatches && live.route) {
    etaAt = live.route.etaAt;
    etaMinutes = Math.max(0, Math.ceil((live.route.etaAt - now) / 60_000));
  }
  if (live.status === "ARRIVED_AT_PATIENT" || live.status === "PATIENT_PICKED_UP" || live.status === "ARRIVED_AT_HOSPITAL" || live.status === "TRIP_COMPLETED") {
    etaMinutes = live.status === "ARRIVED_AT_PATIENT" || live.status === "ARRIVED_AT_HOSPITAL" || live.status === "TRIP_COMPLETED" ? 0 : null;
    if (live.status === "PATIENT_PICKED_UP") etaAt = null;
  }

  const statusLabel =
    live.status === "SEARCHING" || live.status === "OFFER_PENDING"
      ? "Finding an available ambulance"
      : live.status === "REQUEST_ACCEPTED"
        ? STATUS_LABEL.ASSIGNED
        : STATUS_LABEL[status];
  const statusDetail = statusDetailFor(live.status, etaMinutes, live.destination.name);

  const patientVisibleEvents = live.events.filter((e) => e.patientVisible);
  const timeline: TimelineEntry[] = patientVisibleEvents.map((e, index) => {
    const copy = notificationCopy(e, live, assignment?.code ?? null);
    return {
      key: e.id,
      label: copy?.label ?? e.action,
      detail: e.detail,
      at: e.at,
      done: true,
      active: index === patientVisibleEvents.length - 1,
    };
  });
  const notifications: PatientNotification[] = patientVisibleEvents.flatMap((e) => {
    const copy = notificationCopy(e, live, assignment?.code ?? null);
    if (!copy) return [];
    return [{ id: e.id, at: e.at, tone: copy.tone, title: copy.title, body: copy.body }];
  });

  let ambulance: TrackedAmbulance | null = null;
  if (assignment) {
    const hasGps = Boolean(gps);
    ambulance = {
      id: assignment.ambulanceId,
      code: assignment.code,
      registration: assignment.registration,
      category: assignment.vehicleCategory,
      categoryLabel: assignment.categoryLabel,
      status: live.status,
      statusLabel: DISPATCH_STATUS_LABEL[live.status] ?? live.status,
      crew: `Driver on duty · ${assignment.driverName} (demo profile)`,
      lat: gps ? gps.lat : null,
      lon: gps ? gps.lon : null,
      heading: gps?.heading ?? 0,
      etaMinutes,
      etaAt,
      lastUpdateAt: gps ? gps.at : (live.timestamps.acceptedAt ?? assignment.acceptedAt),
      source: hasGps ? (gps?.source === "simulated_test" ? "simulated_test" : "live_gps") : "no_gps",
      gpsSource: gps?.source ?? null,
      gpsAccuracyM: gps?.accuracyM ?? null,
      positionAvailable: hasGps,
    };
  }

  const destination = live.destination;
  const destinationConfirmed = Boolean(live.destinationConfirmedAt);
  const hospital: TrackedHospital = {
    id: destination.id,
    name: destination.name,
    area: destination.area,
    categoryLabel: destination.categoryLabel,
    readinessLabel: destination.readinessLabel,
    lat: destination.lat,
    lon: destination.lon,
    travelMinutes: wantsHospital && etaMinutes !== null ? etaMinutes : null,
    confirmed: destinationConfirmed,
    confirmedAt: live.destinationConfirmedAt ?? live.timestamps.acceptedAt ?? record.createdAt,
    updatedAt: null,
    updated: false,
  };

  const geometry = routeMatches && live.route ? live.route.geometry : [];
  const routeLeg: "to_scene" | "to_hospital" | null = routeMatches && live.route ? (live.route.leg === "to_patient" ? "to_scene" : "to_hospital") : null;

  const view: PatientRequestView = {
    id: record.id,
    emergencyId: record.emergencyId,
    createdAt: record.createdAt,
    now,
    isSimulated: true,
    simulatedNotice:
      "Demonstration dispatch: your request is offered to demo drivers on the Golden Hour driver portal. No real ambulance is sent. If this is a real emergency, call 112 or 108 now.",
    status,
    statusLabel,
    statusDetail,
    activeStage,
    urgency: record.summary.urgency,
    summary: record.summary,
    location: record.location,
    ambulance,
    hospital,
    route: {
      leg: routeLeg,
      geometry,
      simulatedGeometry: false,
      provider: live.route?.provider ?? "none",
    },
    ambulancePosition: gps ? { lat: gps.lat, lon: gps.lon, heading: gps.heading ?? 0 } : null,
    nearby: live.nearby ?? [],
    driverPhone: assignment?.driverPhone ?? null,
    medical: {
      required: Boolean(assignment) && live.status !== "TRIP_COMPLETED",
      submitted: Boolean(record.medical),
      submittedAt: record.medical?.submittedAt ?? null,
    },
    destination: {
      confirmed: destinationConfirmed,
      reason: live.destinationReason ?? null,
      selectedByPatient: Boolean(destination.selectedByPatient),
    },
    timeline,
    notifications,
    latestNotification: notifications.length ? notifications[notifications.length - 1] : null,
  };
  return view;
}
