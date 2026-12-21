"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  AlertTriangle,
  Ambulance,
  ArrowLeft,
  Bell,
  Building2,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cross,
  Fuel,
  History,
  Info,
  ListChecks,
  Loader2,
  MapPin,
  Navigation,
  PhoneCall,
  Radio,
  RefreshCw,
  Route as RouteIcon,
  Send,
  ShieldAlert,
  Siren,
  TriangleAlert,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { haversineKm } from "@/lib/geo";
import { pointAlong } from "@/lib/patient/simulation";
import { DriverMap } from "./driver-map";
import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { TrafficWeatherHazardBar } from "@/components/patient/traffic-weather-hazard-bar";
import type {
  DispatchStatus,
  DriverHistoryItem,
  DriverOfferView,
  DriverStateResponse,
  DriverSummary,
  DriverTripView,
  ReportKind,
  RouteAlternativeView,
  RouteResponse,
} from "@/lib/dispatch/types";

const DRIVER_KEY = "gh_driver_id";
const VOICE_KEY = "gh_driver_voice";
const GPS_POST_MS = 4000;
const POLL_MS = 1500;
const ROUTE_REFRESH_MS = 30_000;
const DEVIATION_ALERT_M = 80;

type LatLon = { lat: number; lon: number };
type Leg = "to_patient" | "to_hospital";
type DriverActionName =
  | "start_patient_navigation"
  | "arrived_at_patient"
  | "picked_up"
  | "start_hospital_navigation"
  | "arrived_at_hospital"
  | "complete_trip";

type RouteState = {
  leg: Leg;
  requestId: string;
  alternatives: RouteAlternativeView[];
  selectedIndex: number;
  provider: string;
  trafficAware: boolean;
  fetchedAt: number;
  error: string | null;
};

type Sheet = null | "destination" | "report" | "dispatcher" | "history" | "checklist";

/* ------------------------------ geo helpers ------------------------------ */

function legForStatus(status: DispatchStatus): Leg | null {
  if (status === "REQUEST_ACCEPTED" || status === "EN_ROUTE_TO_PATIENT") return "to_patient";
  if (status === "PATIENT_PICKED_UP" || status === "EN_ROUTE_TO_HOSPITAL") return "to_hospital";
  return null;
}

function polylineLengthM(points: [number, number][]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += haversineKm({ lat: points[i - 1][1], lon: points[i - 1][0] }, { lat: points[i][1], lon: points[i][0] }) * 1000;
  }
  return total;
}

/** Distance in metres from a point to the nearest segment of a [lon,lat] polyline. */
function distanceToPolylineM(p: LatLon, points: [number, number][]): number {
  if (points.length < 2) return 0;
  const mPerLat = 110_540;
  const mPerLon = 111_320 * Math.cos((p.lat * Math.PI) / 180);
  const px = 0;
  const py = 0;
  let best = Infinity;
  for (let i = 1; i < points.length; i += 1) {
    const ax = (points[i - 1][0] - p.lon) * mPerLon;
    const ay = (points[i - 1][1] - p.lat) * mPerLat;
    const bx = (points[i][0] - p.lon) * mPerLon;
    const by = (points[i][1] - p.lat) * mPerLat;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
    const cx = ax + dx * t;
    const cy = ay + dy * t;
    const d = Math.hypot(px - cx, py - cy);
    if (d < best) best = d;
  }
  return best;
}

function timeIST(ms: number): string {
  try {
    return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
  } catch {
    return "--:--";
  }
}

function relativeAge(ms: number, now: number): string {
  const sec = Math.max(0, Math.round((now - ms) / 1000));
  if (sec < 5) return "just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min ago`;
  return `${Math.round(min / 60)} h ago`;
}

function formatDistanceM(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}

const STATUS_ACCENT: Partial<Record<DispatchStatus, string>> = {
  REQUEST_ACCEPTED: "border-blue-400/40 bg-blue-500/10 text-blue-200",
  EN_ROUTE_TO_PATIENT: "border-blue-400/40 bg-blue-500/10 text-blue-200",
  ARRIVED_AT_PATIENT: "border-amber-400/40 bg-amber-500/10 text-amber-200",
  PATIENT_PICKED_UP: "border-cyan-400/40 bg-cyan-500/10 text-cyan-200",
  EN_ROUTE_TO_HOSPITAL: "border-cyan-400/40 bg-cyan-500/10 text-cyan-200",
  ARRIVED_AT_HOSPITAL: "border-emerald-400/40 bg-emerald-500/10 text-emerald-200",
  TRIP_COMPLETED: "border-emerald-400/40 bg-emerald-500/10 text-emerald-200",
};

const NEXT_ACTION: Record<DispatchStatus, { action: DriverActionName; label: string; tone: "primary" | "danger" | "success" } | null> = {
  SEARCHING: null,
  OFFER_PENDING: null,
  REQUEST_ACCEPTED: { action: "start_patient_navigation", label: "Start Navigation", tone: "primary" },
  EN_ROUTE_TO_PATIENT: { action: "arrived_at_patient", label: "Arrived at Patient", tone: "primary" },
  ARRIVED_AT_PATIENT: { action: "picked_up", label: "Patient Picked Up", tone: "danger" },
  PATIENT_PICKED_UP: { action: "start_hospital_navigation", label: "Start Hospital Navigation", tone: "primary" },
  EN_ROUTE_TO_HOSPITAL: { action: "arrived_at_hospital", label: "Arrived at Hospital", tone: "primary" },
  ARRIVED_AT_HOSPITAL: { action: "complete_trip", label: "Complete Trip", tone: "success" },
  TRIP_COMPLETED: null,
  CANCELLED: null,
};

const REPORT_LABEL: Record<ReportKind, string> = {
  road_blockage: "Report Road Blockage",
  incident: "Report Incident",
  destination_issue: "Report Destination Issue",
  dispatcher_message: "Contact Dispatcher",
};

const QUICK_TEXT: Record<ReportKind, string[]> = {
  road_blockage: ["Road fully blocked", "Waterlogging on route", "Heavy traffic jam", "Construction / diversion", "Road closed by police"],
  incident: ["Vehicle breakdown", "Minor collision", "Patient condition changed", "Crowd / unsafe scene", "Need police support"],
  destination_issue: ["Hospital not accepting patient", "Emergency department not ready", "Patient requested another hospital", "Hospital route inaccessible"],
  dispatcher_message: ["Request clinical guidance", "Destination issue — need review", "Traffic police support needed", "Patient condition changed", "Need backup ambulance"],
};

/* ------------------------------- main portal ----------------------------- */

export function DriverPortal() {
  const [roster, setRoster] = useState<DriverSummary[] | null>(null);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [driverId, setDriverId] = useState<string | null>(null);
  const [state, setState] = useState<DriverStateResponse | null>(null);
  const [pollNonce, setPollNonce] = useState(0);
  const [clockOffset, setClockOffset] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [netError, setNetError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [stateMissing, setStateMissing] = useState(false);

  const [gpsMode, setGpsMode] = useState<"device" | "test">("device");
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsPostError, setGpsPostError] = useState<string | null>(null);
  const [voiceOn, setVoiceOn] = useState(true);

  const [route, setRoute] = useState<RouteState | null>(null);
  const hazards = useQuery(api.hazardMutations.listActiveHazards, {});
  const [routeNonce, setRouteNonce] = useState(0);
  const [routeBusy, setRouteBusy] = useState(false);
  const [deviation, setDeviation] = useState(false);

  const [sheet, setSheet] = useState<Sheet>(null);
  const [reportKind, setReportKind] = useState<ReportKind>("road_blockage");
  const [reportText, setReportText] = useState("");

  const stateRef = useRef<DriverStateResponse | null>(null);
  const routeRef = useRef<RouteState | null>(null);
  const voiceRef = useRef(voiceOn);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    routeRef.current = route;
  }, [route]);
  useEffect(() => {
    voiceRef.current = voiceOn;
  }, [voiceOn]);
  const posRef = useRef<{
    lat: number;
    lon: number;
    speedKmh: number | null;
    heading: number | null;
    accuracyM: number | null;
    source: "device" | "simulated_test";
  } | null>(null);
  const simRef = useRef<{ progress: number; legKey: string; pos: { lat: number; lon: number; heading: number } | null }>({
    progress: 0,
    legKey: "",
    pos: null,
  });
  const deviationCount = useRef(0);

  /* -------------------------------- clock -------------------------------- */
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  /* ------------------------------- toast-safe ---------------------------- */
  const notify = useCallback((tone: "error" | "info" | "success", message: string) => {
    if (tone === "error") toast.error(message);
    else if (tone === "success") toast.success(message);
    else toast(message);
  }, []);

  const speak = useCallback((text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !voiceRef.current) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "en-IN";
      utter.rate = 1;
      window.speechSynthesis.speak(utter);
    } catch {
      // Voice guidance is optional.
    }
  }, []);

  /* --------------------------- roster + session --------------------------- */
  useEffect(() => {
    let cancelled = false;
    fetch("/api/driver/roster", { cache: "no-store" })
      .then((res) => {
        if (!res.ok) throw new Error("roster");
        return res.json() as Promise<{ drivers?: DriverSummary[] }>;
      })
      .then((json) => {
        if (cancelled) return;
        try {
          if (window.localStorage.getItem(VOICE_KEY) === "off") setVoiceOn(false);
        } catch {
          // storage unavailable
        }
        const list = json.drivers ?? [];
        setRoster(list);
        let saved: string | null = null;
        try {
          saved = window.localStorage.getItem(DRIVER_KEY);
        } catch {
          saved = null;
        }
        if (saved && list.some((d) => d.id === saved)) setDriverId(saved);
      })
      .catch(() => {
        if (!cancelled) setRosterError("Could not load driver profiles. Check your connection and retry.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const signIn = useCallback((id: string) => {
    try {
      window.localStorage.setItem(DRIVER_KEY, id);
    } catch {
      // storage unavailable: session stays in memory only
    }
    setDriverId(id);
    setState(null);
    setStateMissing(false);
    setRoute(null);
    setNetError(null);
  }, []);

  const signOut = useCallback(() => {
    try {
      window.localStorage.removeItem(DRIVER_KEY);
    } catch {
      // ignore
    }
    setDriverId(null);
    setState(null);
    setRoute(null);
    setSheet(null);
    setDeviation(false);
    posRef.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }, []);

  /* ----------------------------- poll driver state ------------------------ */
  useEffect(() => {
    if (!driverId) return;
    let stopped = false;
    const fetchState = async () => {
      try {
        const res = await fetch(`/api/driver/${driverId}/state`, { cache: "no-store" });
        if (res.status === 404) {
          if (!stopped) signOut();
          return;
        }
        if (!res.ok) throw new Error("state");
        const json = (await res.json()) as DriverStateResponse;
        if (stopped) return;
        setState(json);
        setClockOffset(json.serverTime - Date.now());
        setNowMs(Date.now());
        setNetError(null);
        setStateMissing(false);
      } catch {
        if (!stopped) setNetError("Connection problem — showing the last known state and retrying.");
      }
    };
    void fetchState();
    const timer = window.setInterval(() => void fetchState(), POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [driverId, pollNonce, signOut]);

  /* ------------------------------ device GPS ------------------------------ */
  useEffect(() => {
    if (!driverId || gpsMode !== "device") return;
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      const unsupported = window.setTimeout(() => {
        setGpsError("This browser does not support device GPS. Use the labelled simulated test GPS for testing.");
      }, 0);
      return () => window.clearTimeout(unsupported);
    }
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        posRef.current = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          speedKmh: typeof pos.coords.speed === "number" && pos.coords.speed >= 0 ? pos.coords.speed * 3.6 : null,
          heading: typeof pos.coords.heading === "number" && Number.isFinite(pos.coords.heading) ? pos.coords.heading : null,
          accuracyM: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null,
          source: "device",
        };
        setGpsError(null);
      },
      (err) => {
        setGpsError(
          err.code === 1
            ? "Location permission denied. Allow location access for this page, or switch to simulated test GPS."
            : "GPS fix unavailable. Move to an open area, or switch to simulated test GPS.",
        );
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [driverId, gpsMode]);

  /* --------------------- simulated test GPS (clearly labelled) ------------- */
  useEffect(() => {
    if (!driverId || gpsMode !== "test") return;
    const tick = () => {
      const st = stateRef.current;
      if (!st) return;
      const trip = st.trip;
      const rt = routeRef.current;
      const alt = rt?.alternatives[rt.selectedIndex] ?? rt?.alternatives[0] ?? null;
      let pos = simRef.current.pos;
      const status = trip?.status;
      const canMove =
        trip &&
        rt &&
        alt &&
        alt.geometry.length > 1 &&
        ((rt.leg === "to_patient" && (status === "REQUEST_ACCEPTED" || status === "EN_ROUTE_TO_PATIENT")) ||
          (rt.leg === "to_hospital" && (status === "PATIENT_PICKED_UP" || status === "EN_ROUTE_TO_HOSPITAL")));
      if (trip && canMove && rt && alt) {
        const key = `${trip.requestId}:${rt.leg}`;
        if (simRef.current.legKey !== key) {
          simRef.current.legKey = key;
          simRef.current.progress = 0;
        }
        const totalM = Math.max(1, polylineLengthM(alt.geometry));
        const step = Math.max(33 / totalM, 0.025);
        simRef.current.progress = Math.min(1, simRef.current.progress + step);
        const p = pointAlong(alt.geometry, simRef.current.progress);
        pos = { lat: p.lat, lon: p.lon, heading: p.heading };
        simRef.current.pos = pos;
      } else if (!pos) {
        const base = st.driver.gps ?? { lat: st.driver.baseLat, lon: st.driver.baseLon };
        pos = { lat: base.lat, lon: base.lon, heading: 0 };
        simRef.current.pos = pos;
      }
      posRef.current = { lat: pos.lat, lon: pos.lon, speedKmh: 40, heading: pos.heading, accuracyM: 15, source: "simulated_test" };
    };
    tick();
    const timer = window.setInterval(tick, 3000);
    return () => {
      window.clearInterval(timer);
      posRef.current = null;
      simRef.current = { progress: 0, legKey: "", pos: null };
    };
  }, [driverId, gpsMode]);

  /* ------------------------------- GPS sender ------------------------------ */
  useEffect(() => {
    if (!driverId) return;
    const send = async () => {
      const pos = posRef.current;
      const st = stateRef.current;
      if (!pos || !st || !st.driver.online) return;
      try {
        const res = await fetch(`/api/driver/${driverId}/location`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            lat: pos.lat,
            lon: pos.lon,
            speedKmh: pos.speedKmh,
            heading: pos.heading,
            accuracyM: pos.accuracyM,
            at: Date.now(),
            requestId: st.driver.activeRequestId,
            ambulanceId: driverId,
            source: pos.source,
          }),
        });
        setGpsPostError(res.ok ? null : "GPS update was not accepted. Retrying.");
      } catch {
        setGpsPostError("GPS update failed. It retries automatically when the connection returns.");
      }
    };
    const timer = window.setInterval(() => void send(), GPS_POST_MS);
    return () => window.clearInterval(timer);
  }, [driverId]);

  /* --------------------------- route computation --------------------------- */
  const publishRoute = useCallback(
    async (requestId: string, leg: Leg, alt: RouteAlternativeView, provider: string, trafficAware: boolean) => {
      if (!driverId) return;
      try {
        await fetch(`/api/driver/${driverId}/route`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requestId,
            leg,
            geometry: alt.geometry,
            distanceM: alt.distanceM,
            durationS: alt.durationS,
            provider,
            trafficAware,
          }),
        });
      } catch {
        // The route stays on the driver device; the next refresh retries the publish.
      }
    },
    [driverId],
  );

  const tripForRoute = state?.trip ?? null;
  const neededLeg = tripForRoute ? legForStatus(tripForRoute.status) : null;
  const routeRequestId = tripForRoute?.requestId ?? null;
  const routeTargetLat = tripForRoute
    ? neededLeg === "to_patient"
      ? tripForRoute.pickup.lat
      : neededLeg === "to_hospital"
        ? tripForRoute.destination.lat
        : null
    : null;
  const routeTargetLon = tripForRoute
    ? neededLeg === "to_patient"
      ? tripForRoute.pickup.lon
      : neededLeg === "to_hospital"
        ? tripForRoute.destination.lon
        : null
    : null;

  useEffect(() => {
    if (!neededLeg) return;
    const timer = window.setInterval(() => setRouteNonce((n) => n + 1), ROUTE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [neededLeg, routeRequestId]);

  useEffect(() => {
    if (!driverId || !routeRequestId || !neededLeg || routeTargetLat === null || routeTargetLon === null) return;
    const requestId = routeRequestId;
    const leg = neededLeg;
    const target = { lat: routeTargetLat, lon: routeTargetLon };
    let cancelled = false;
    const run = async () => {
      setRouteBusy(true);
      const st = stateRef.current;
      const origin = posRef.current ?? st?.driver.gps ?? { lat: st?.driver.baseLat ?? 19.076, lon: st?.driver.baseLon ?? 72.8777 };
      const previous = routeRef.current;
      const isNewLeg = !previous || previous.requestId !== requestId || previous.leg !== leg;
      try {
        const res = await fetch("/api/route", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ from: { lat: origin.lat, lon: origin.lon }, to: target, alternatives: 2 }),
        });
        const json = (await res.json()) as RouteResponse;
        if (cancelled) return;
        if (!res.ok || !json.alternatives?.length) throw new Error(json.error ?? "No route available right now.");
        const next: RouteState = {
          leg,
          requestId,
          alternatives: json.alternatives,
          selectedIndex: 0,
          provider: json.provider,
          trafficAware: json.trafficAware,
          fetchedAt: Date.now(),
          error: null,
        };
        setRoute(next);
        setDeviation(false);
        deviationCount.current = 0;
        await publishRoute(requestId, leg, json.alternatives[0], json.provider, json.trafficAware);
        if (!cancelled) {
          const best = json.alternatives[0];
          const mins = Math.max(1, Math.ceil(best.durationS / 60));
          if (isNewLeg) {
            speak(
              leg === "to_patient"
                ? `Route ready to patient pickup. ${mins} minutes, ${(best.distanceM / 1000).toFixed(1)} kilometres.`
                : `Route ready to hospital. ${mins} minutes, ${(best.distanceM / 1000).toFixed(1)} kilometres.`,
            );
          }
        }
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Route unavailable right now.";
        setRoute((prev) =>
          prev && prev.requestId === requestId && prev.leg === leg
            ? { ...prev, error: message }
            : { leg, requestId, alternatives: [], selectedIndex: 0, provider: "none", trafficAware: false, fetchedAt: 0, error: message },
        );
      } finally {
        if (!cancelled) setRouteBusy(false);
      }
    };
    const startTimer = window.setTimeout(() => void run(), 0);
    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driverId, routeRequestId, neededLeg, routeTargetLat, routeTargetLon, routeNonce]);

  // Drop a route that belongs to a previous leg/trip once the status changes.
  useEffect(() => {
    const rt = routeRef.current;
    if (!rt) return;
    if (rt.requestId !== routeRequestId || (neededLeg && rt.leg !== neededLeg)) {
      setRoute(null);
      setDeviation(false);
      deviationCount.current = 0;
    }
  }, [routeRequestId, neededLeg]);

  const chooseAlternative = useCallback(
    async (index: number) => {
      const rt = routeRef.current;
      const t = stateRef.current?.trip;
      if (!rt || !t || !rt.alternatives[index]) return;
      setRoute({ ...rt, selectedIndex: index });
      await publishRoute(t.requestId, rt.leg, rt.alternatives[index], rt.provider, rt.trafficAware);
      speak("Alternative route selected.");
    },
    [publishRoute, speak],
  );

  /* --------------------------- deviation detection ------------------------- */
  const gpsAt = state?.driver.gps?.at ?? null;
  const liveStatus = state?.trip?.status ?? null;
  useEffect(() => {
    const gps = stateRef.current?.driver.gps;
    const rt = routeRef.current;
    const trip = stateRef.current?.trip;
    if (!gps || !rt || !trip || gps.source !== "device") {
      deviationCount.current = 0;
      return;
    }
    const leg = legForStatus(trip.status);
    const navigating = trip.status === "EN_ROUTE_TO_PATIENT" || trip.status === "EN_ROUTE_TO_HOSPITAL";
    const alt = rt.alternatives[rt.selectedIndex];
    if (!navigating || !leg || !alt || rt.leg !== leg || alt.geometry.length < 2) {
      deviationCount.current = 0;
      return;
    }
    const off = distanceToPolylineM({ lat: gps.lat, lon: gps.lon }, alt.geometry);
    if (off > DEVIATION_ALERT_M) {
      deviationCount.current += 1;
      if (deviationCount.current >= 2) {
        setDeviation(true);
        setRouteNonce((n) => n + 1);
        speak("Route deviation detected. Recalculating the route.");
      }
    } else {
      deviationCount.current = 0;
      setDeviation(false);
    }
  }, [gpsAt, liveStatus, speak]);

  /* -------------------------------- actions -------------------------------- */
  const toggleAvailability = useCallback(async () => {
    const st = stateRef.current;
    if (!st || !driverId || busy) return;
    setBusy("availability");
    try {
      const res = await fetch(`/api/driver/${driverId}/availability`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ online: !st.driver.online }),
      });
      const json = (await res.json()) as { error?: string; online?: boolean };
      if (!res.ok) notify("error", json.error ?? "Could not change availability.");
      else notify("info", json.online ? "You are online. Emergency offers are on." : "You are offline. No offers will be sent.");
      setPollNonce((n) => n + 1);
    } catch {
      notify("error", "No connection. Availability was not changed.");
    } finally {
      setBusy(null);
    }
  }, [busy, driverId, notify]);

  const respondOffer = useCallback(
    async (action: "accept" | "reject") => {
      const offer = stateRef.current?.offer;
      if (!offer || !driverId || busy) return;
      setBusy(action);
      try {
        const res = await fetch(`/api/driver/${driverId}/offer`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ requestId: offer.requestId, action }),
        });
        const json = (await res.json()) as { error?: string };
        if (!res.ok) {
          notify("error", json.error ?? "Could not respond to the offer.");
        } else if (action === "accept") {
          notify("success", `Trip accepted · ${offer.emergencyId}`);
          speak(`Trip accepted. Navigate to the patient at ${offer.pickup.label}.`);
          setRouteNonce((n) => n + 1);
        } else {
          notify("info", "Request rejected. It moves to the next available ambulance.");
        }
        setPollNonce((n) => n + 1);
      } catch {
        notify("error", "No connection. The response was not recorded — try again.");
      } finally {
        setBusy(null);
      }
    },
    [busy, driverId, notify, speak],
  );

  const doAction = useCallback(
    async (action: DriverActionName) => {
      const trip = stateRef.current?.trip;
      if (!trip || !driverId || busy) return;
      setBusy(action);
      try {
        const res = await fetch(`/api/driver/${driverId}/action`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ requestId: trip.requestId, action }),
        });
        const json = (await res.json()) as { error?: string };
        if (!res.ok) {
          notify("error", json.error ?? "The status change was not accepted.");
        } else {
          if (action === "start_patient_navigation") speak("Navigation started to the patient pickup location.");
          else if (action === "arrived_at_patient") speak("Arrived at the patient. Confirm pickup when the patient is on board.");
          else if (action === "picked_up") speak("Patient picked up. Start hospital navigation.");
          else if (action === "start_hospital_navigation") speak(`Navigation started to ${trip.destination.name}.`);
          else if (action === "arrived_at_hospital") speak(`Arrived at ${trip.destination.name}. Complete the trip after handover.`);
          else if (action === "complete_trip") speak("Trip completed. Thank you.");
          setRouteNonce((n) => n + 1);
        }
        setPollNonce((n) => n + 1);
      } catch {
        notify("error", "No connection. The status change was not recorded — retry when online.");
      } finally {
        setBusy(null);
      }
    },
    [busy, driverId, notify, speak],
  );

  const toggleChecklist = useCallback(
    async (itemId: string, present: boolean) => {
      if (!driverId) return;
      try {
        const res = await fetch(`/api/driver/${driverId}/checklist`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ itemId, present }),
        });
        if (!res.ok) notify("error", "Checklist item was not saved.");
        setPollNonce((n) => n + 1);
      } catch {
        notify("error", "No connection. Checklist was not saved.");
      }
    },
    [driverId, notify],
  );

  const submitReport = useCallback(async () => {
    const trip = stateRef.current?.trip;
    const text = reportText.trim();
    if (!trip || !driverId) return;
    if (text.length < 2) {
      notify("error", "Choose a quick option or type a short message.");
      return;
    }
    setBusy("report");
    try {
      const res = await fetch(`/api/driver/${driverId}/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: trip.requestId, kind: reportKind, text }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        notify("error", json.error ?? "Report could not be recorded.");
      } else {
        notify("success", `${REPORT_LABEL[reportKind]} recorded for ${trip.emergencyId}`);
        setReportText("");
        setSheet(null);
        setPollNonce((n) => n + 1);
      }
    } catch {
      notify("error", "No connection. Report was not sent — try again.");
    } finally {
      setBusy(null);
    }
  }, [driverId, notify, reportKind, reportText]);

  const toggleVoice = useCallback(() => {
    setVoiceOn((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(VOICE_KEY, next ? "on" : "off");
      } catch {
        // ignore
      }
      if (!next && typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
      return next;
    });
  }, []);

  const openReport = useCallback((kind: ReportKind) => {
    setReportKind(kind);
    setReportText("");
    setSheet("report");
  }, []);

  const retryRoute = useCallback(() => setRouteNonce((n) => n + 1), []);

  /* -------------------------------- derived -------------------------------- */
  const trip: DriverTripView | null = state?.trip ?? null;
  const offer: DriverOfferView | null = state?.offer ?? null;
  const offerRemainingMs = offer ? Math.max(0, offer.expiresAt - (nowMs + clockOffset)) : 0;
  const offerRemainingSec = Math.ceil(offerRemainingMs / 1000);
  const selectedAlt = route?.alternatives[route.selectedIndex] ?? null;
  const remainingEtaMin = (() => {
    if (!selectedAlt || !trip) return null;
    if (trip.status === "EN_ROUTE_TO_PATIENT" || trip.status === "EN_ROUTE_TO_HOSPITAL") {
      const elapsed = route ? Math.max(0, (nowMs - route.fetchedAt) / 1000) : 0;
      return Math.max(1, Math.ceil(Math.max(30, selectedAlt.durationS - elapsed) / 60));
    }
    if (route) return selectedAlt.etaMinutes;
    return null;
  })();
  const gpsFix = state?.driver.gps ?? null;
  const driverPos = gpsFix
    ? { lat: gpsFix.lat, lon: gpsFix.lon, heading: gpsFix.heading, simulated: gpsFix.source === "simulated_test" }
    : null;

  /* --------------------------------- render -------------------------------- */
  if (!driverId) {
    return (
      <LoginScreen
        roster={roster}
        error={rosterError}
        onRetry={() => window.location.reload()}
        onSelect={signIn}
      />
    );
  }

  if (stateMissing && !state) {
    return (
      <div className="grid min-h-[100dvh] place-items-center bg-[#050c1a] px-6 text-center text-slate-200">
        <div>
          <p className="text-sm font-semibold">Driver profile not found.</p>
          <button type="button" onClick={signOut} className="mt-4 h-11 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white">
            Choose a driver
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#050c1a] text-slate-100 selection:bg-blue-600 selection:text-white">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(70%_50%_at_75%_0%,rgba(29,78,216,0.16),transparent_60%),radial-gradient(50%_40%_at_0%_100%,rgba(14,116,144,0.12),transparent_60%)]"
      />

      {netError && (
        <div role="status" className="fixed inset-x-0 top-0 z-[80] flex items-center justify-center gap-2 bg-amber-500/95 px-3 py-2 text-[12px] font-semibold text-amber-950">
          <WifiOff className="size-4" /> {netError}
        </div>
      )}

      {!state ? (
        <div className="relative grid min-h-[100dvh] place-items-center">
          <div className="flex items-center gap-2 text-[13px] text-slate-400">
            <Loader2 className="size-4 animate-spin" /> Loading driver dashboard…
          </div>
        </div>
      ) : trip ? (
        /* --------------------------- ACTIVE TRIP --------------------------- */
        <div className="relative flex h-[100dvh] flex-col lg:flex-row">
          {/* Map-first layout: map fills the screen on mobile, panel docks below/right */}
          <div className="relative min-h-0 flex-1">
            <DriverMap
              className="absolute inset-0 h-full w-full"
              driver={driverPos}
              driverFallback={{ lat: state.driver.baseLat, lon: state.driver.baseLon }}
              pickup={legForStatus(trip.status) === "to_patient" || trip.status === "ARRIVED_AT_PATIENT" ? { lat: trip.pickup.lat, lon: trip.pickup.lon } : null}
              hospital={legForStatus(trip.status) === "to_hospital" || trip.status === "ARRIVED_AT_HOSPITAL" ? { lat: trip.destination.lat, lon: trip.destination.lon } : null}
              route={selectedAlt?.geometry ?? []}
              alternatives={(route?.alternatives ?? []).map((a, i) => (i === route?.selectedIndex ? [] : a.geometry)).filter((g) => g.length > 1)}
              follow={trip.status === "EN_ROUTE_TO_PATIENT" || trip.status === "EN_ROUTE_TO_HOSPITAL" ? "all" : "all"}
              hazards={hazards?.map((h) => ({ lat: h.lat, lon: h.lon, title: h.title, severity: h.severity }))}
            />

            {/* Top overlay bar */}
            <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-wrap items-center gap-2 p-3">
              <div className="pointer-events-auto flex flex-1 items-center gap-2 rounded-2xl border border-white/10 bg-[#06142b]/90 px-3 py-2 backdrop-blur">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[linear-gradient(160deg,#3b82f6,#1d4ed8)] text-white">
                  <Ambulance className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] font-semibold text-white">{state.driver.code} · {state.driver.name.replace("Demo Driver ", "Driver ")}</p>
                  <p className="truncate text-[10px] text-slate-400">{trip.emergencyId} · {trip.categoryLabel}</p>
                </div>
                <GpsPill state={state} gpsMode={gpsMode} now={nowMs} />
              </div>
              <button
                type="button"
                onClick={toggleVoice}
                aria-label={voiceOn ? "Turn voice navigation off" : "Turn voice navigation on"}
                className={cn(
                  "pointer-events-auto grid size-10 place-items-center rounded-xl border backdrop-blur",
                  voiceOn ? "border-blue-400/40 bg-blue-500/20 text-blue-200" : "border-white/10 bg-[#06142b]/90 text-slate-400",
                )}
              >
                {voiceOn ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
              </button>
            </div>
          </div>

          {/* Bottom sheet / side panel */}
          <section className="relative z-30 flex max-h-[58dvh] w-full shrink-0 flex-col overflow-y-auto rounded-t-3xl border-t border-white/10 bg-[#06142b]/95 shadow-[0_-18px_40px_-20px_rgba(0,0,0,0.9)] backdrop-blur-md lg:max-h-none lg:w-[430px] lg:rounded-none lg:border-l lg:border-t-0">
            <div className="mx-auto mt-2 h-1.5 w-12 shrink-0 rounded-full bg-white/15 lg:hidden" />

            <div className="space-y-3 p-4 pb-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold", STATUS_ACCENT[trip.status] ?? "border-white/10 bg-white/5 text-slate-200")}>
                  <span className="size-1.5 rounded-full bg-current" />
                  {trip.statusLabel}
                </span>
                <span className="text-[10.5px] text-slate-400">Started {timeIST(trip.receivedAt)} IST</span>
              </div>

              {deviation && (
                <div role="alert" className="flex items-start gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2.5 text-[11.5px] text-amber-200">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                  <div>
                    <p className="font-semibold">Route deviation detected</p>
                    <p className="opacity-90">The vehicle is off the planned route. Recalculating from the current GPS position.</p>
                  </div>
                </div>
              )}

              {/* Live traffic, weather and hazard badges */}
              <TrafficWeatherHazardBar lat={trip.pickup.lat} lon={trip.pickup.lon} />

              {/* Target / ETA card */}
              <div className="rounded-2xl border border-[#1c3a63]/70 bg-[#081a33]/80 p-3.5">
                <div className="flex items-start gap-3">
                  <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", legForStatus(trip.status) === "to_hospital" ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300")}>
                    {legForStatus(trip.status) === "to_hospital" ? <Building2 className="size-5" /> : <MapPin className="size-5" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">
                      {legForStatus(trip.status) === "to_hospital" || trip.status === "ARRIVED_AT_HOSPITAL"
                        ? trip.destination.selectedByPatient
                          ? "Hospital chosen by patient"
                          : "Receiving hospital (nearest ready)"
                        : trip.status === "ARRIVED_AT_PATIENT"
                          ? "At patient pickup"
                          : "Patient pickup location"}
                    </p>
                    <p className="mt-0.5 text-[14px] font-semibold leading-snug text-white">
                      {trip.status === "PATIENT_PICKED_UP" || legForStatus(trip.status) === "to_hospital" || trip.status === "ARRIVED_AT_HOSPITAL" || trip.status === "TRIP_COMPLETED"
                        ? trip.destination.name
                        : trip.pickup.label}
                    </p>
                    <p className="text-[11px] leading-snug text-slate-400">
                      {(legForStatus(trip.status) === "to_hospital" || trip.status === "ARRIVED_AT_HOSPITAL" || trip.status === "TRIP_COMPLETED")
                        ? trip.destination.address
                        : trip.pickup.address ?? trip.pickup.locality ?? "Patient-selected location"}
                    </p>
                    {(legForStatus(trip.status) === "to_patient" || trip.status === "ARRIVED_AT_PATIENT") && (
                      <p className="mt-1 text-[10px] text-slate-500 tnum">
                        Pin {trip.pickup.lat.toFixed(5)}, {trip.pickup.lon.toFixed(5)}
                      </p>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-400">ETA</p>
                    <p className="text-[26px] font-semibold leading-none text-emerald-400 tnum">{remainingEtaMin !== null ? `${remainingEtaMin} min` : "—"}</p>
                    {selectedAlt && <p className="mt-1 text-[10px] text-slate-500 tnum">{formatDistanceM(selectedAlt.distanceM)}</p>}
                  </div>
                </div>

                {/* Route provider + alternatives */}
                <div className="mt-3 border-t border-white/[0.06] pt-2.5">
                  {route?.error ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-2 text-[10.5px] text-amber-200">
                      <span>Route unavailable: {route.error}. Use local road signs and the map marker.</span>
                      <button type="button" onClick={retryRoute} className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-amber-400/20 px-2.5 text-[10.5px] font-semibold text-amber-100">
                        <RefreshCw className={cn("size-3", routeBusy && "animate-spin")} /> Retry
                      </button>
                    </div>
                  ) : routeBusy && !route?.alternatives.length ? (
                    <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
                      <Loader2 className="size-3.5 animate-spin" /> Calculating road route…
                    </p>
                  ) : route ? (
                    <>
                      <p className="text-[10px] text-slate-400">
                        {route.provider === "tomtom"
                          ? "TomTom routing · traffic-aware ETA"
                          : route.provider === "osrm_public"
                            ? "OSRM road route · not traffic-aware (no TomTom key configured)"
                            : `Route provider: ${route.provider}`}
                        {route.fetchedAt > 0 && ` · updated ${relativeAge(route.fetchedAt, nowMs)}`}
                      </p>
                      {route.alternatives.length > 1 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {route.alternatives.map((alt, index) => (
                            <button
                              key={index}
                              type="button"
                              onClick={() => void chooseAlternative(index)}
                              className={cn(
                                "min-h-9 rounded-lg border px-2.5 text-[10.5px] font-semibold",
                                index === route.selectedIndex
                                  ? "border-blue-400/60 bg-blue-500/25 text-white"
                                  : "border-white/10 bg-white/[0.04] text-slate-300",
                              )}
                            >
                              {index === 0 ? "Fastest" : `Alt ${index}`} · {Math.max(1, Math.ceil(alt.durationS / 60))} min · {formatDistanceM(alt.distanceM)}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <button type="button" onClick={retryRoute} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[11px] font-semibold text-slate-200">
                      <RouteIcon className="size-3.5" /> Calculate route
                    </button>
                  )}
                  {route?.trafficAware && route.fetchedAt > 0 && (
                    <p className="mt-1.5 flex items-center gap-1 text-[10px] text-cyan-300/90">
                      <Fuel className="size-3" /> Live congestion factor included in this ETA
                    </p>
                  )}
                </div>
              </div>

              {/* GPS warning */}
              {(state.driver.gpsStatus === "stale" || state.driver.gpsStatus === "lost" || state.driver.gpsStatus === "none") && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-2.5 text-[11px] text-amber-200">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    {state.driver.gpsStatus === "none" && "Waiting for the first GPS fix. The patient map shows no ambulance movement until a real fix is sent."}
                    {state.driver.gpsStatus === "stale" && `GPS is stale (last fix ${state.driver.gpsAgeSec ?? "—"}s ago). The patient sees the last real position with a stale warning.`}
                    {state.driver.gpsStatus === "lost" && `GPS signal lost (last fix ${state.driver.gpsAgeSec ?? "—"}s ago). Patient position updates are paused.`}
                    {" "}
                    {gpsMode === "device" ? "Move to an open area." : "Simulated test GPS is active and labelled on both pages."}
                  </span>
                </div>
              )}
              {gpsError && gpsMode === "device" && (
                <div className="rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 py-2.5 text-[11px] leading-relaxed text-rose-200">
                  <p className="font-semibold">GPS permission problem</p>
                  <p className="mt-0.5">{gpsError}</p>
                  <button
                    type="button"
                    onClick={() => setGpsMode("test")}
                    className="mt-2 inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-400/15 px-3 text-[11px] font-semibold text-amber-100"
                  >
                    <TriangleAlert className="size-3.5" /> Use simulated test GPS (labelled)
                  </button>
                </div>
              )}
              {gpsPostError && <p className="text-[10px] text-amber-300/90">{gpsPostError}</p>}

              {/* Destination details quick view */}
              <div className="rounded-2xl border border-[#1c3a63]/70 bg-[#081a33]/80 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-400">Hospital destination</p>
                    <p className="mt-0.5 text-[12.5px] font-semibold text-white">{trip.destination.name}</p>
                    <p className="text-[10.5px] text-slate-400">{trip.destination.address} · {trip.destination.categoryLabel}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">{trip.destination.readinessLabel}</span>
                      <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] font-semibold text-blue-200">
                        {trip.destination.selectedByPatient ? "Chosen by patient" : "Nearest ready hospital"}
                      </span>
                      <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", trip.prealertRecorded ? "bg-emerald-500/15 text-emerald-300" : "bg-white/5 text-slate-300")}>
                        {trip.prealertRecorded ? "Pre-alert recorded" : "Pre-alert not sent yet"}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[10px] leading-snug text-slate-400">
                      ICU beds: {trip.destination.icuAvailable !== null && trip.destination.icuTotal !== null ? `${trip.destination.icuAvailable} of ${trip.destination.icuTotal} reported` : "Not published in the public snapshot"} · Receiving: {trip.destination.receivingStatus}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSheet("destination")}
                    className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-[10.5px] font-semibold text-slate-200"
                  >
                    Details <ChevronRight className="size-3.5" />
                  </button>
                </div>
                <p className="mt-2 text-[9.5px] leading-snug text-slate-500">
                  The patient&rsquo;s destination cannot be changed silently. Report a destination issue to the dispatcher for an authorised change.
                </p>
              </div>

              {/* Patient summary */}
              <div className="rounded-2xl border border-[#1c3a63]/70 bg-[#081a33]/80 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-400">Emergency · {trip.categoryLabel}</p>
                {trip.description && <p className="mt-1 text-[11.5px] leading-relaxed text-slate-200">{trip.description}</p>}
                {trip.symptoms.length > 0 && (
                  <p className="mt-1 text-[10.5px] text-slate-400">Reported: {trip.symptoms.join(", ")}</p>
                )}
                <p className="mt-1 text-[10px] text-slate-500">
                  Urgency band: {trip.urgency.toUpperCase()} (patient intake assessment, not a diagnosis) · Emergency {trip.emergencyId}
                </p>
              </div>

              {/* Primary action */}
              {(() => {
                const next = NEXT_ACTION[trip.status];
                if (!next) return null;
                return (
                  <button
                    type="button"
                    onClick={() => void doAction(next.action)}
                    disabled={busy !== null}
                    className={cn(
                      "flex min-h-16 w-full items-center justify-center gap-2.5 rounded-2xl px-5 text-[15px] font-bold uppercase tracking-[0.04em] text-white shadow-[0_18px_36px_-16px_rgba(0,0,0,0.9)] transition-all active:scale-[0.99] disabled:cursor-wait disabled:opacity-70",
                      next.tone === "danger" && "bg-[linear-gradient(90deg,#e11d48,#be123c)]",
                      next.tone === "primary" && "bg-[linear-gradient(90deg,#2563eb,#1d4ed8)]",
                      next.tone === "success" && "bg-[linear-gradient(90deg,#059669,#047857)]",
                    )}
                  >
                    {busy === next.action ? <Loader2 className="size-5 animate-spin" /> : next.tone === "danger" ? <Siren className="size-5" /> : <Navigation className="size-5" />}
                    {next.label}
                  </button>
                );
              })()}

              {/* Secondary controls: large, no typing needed while moving */}
              <div className="grid grid-cols-2 gap-2">
                {trip.patientPhone ? (
                  <a
                    href={`tel:${trip.patientPhone.replace(/[^+\d]/g, "")}`}
                    className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-3 text-[12px] font-semibold text-emerald-100"
                  >
                    <PhoneCall className="size-4" /> Call Patient
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => notify("info", "The patient did not share a phone number. Use dispatcher relay or call 108.")}
                    className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-[12px] font-semibold text-slate-300"
                  >
                    <PhoneCall className="size-4" /> Call Patient
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setReportKind("dispatcher_message");
                    setReportText("");
                    setSheet("dispatcher");
                  }}
                  className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-blue-400/35 bg-blue-500/10 px-3 text-[12px] font-semibold text-blue-100"
                >
                  <Radio className="size-4" /> Contact Dispatcher
                </button>
                <button
                  type="button"
                  onClick={() => openReport("road_blockage")}
                  className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 text-[12px] font-semibold text-amber-100"
                >
                  <TriangleAlert className="size-4" /> Report Road Blockage
                </button>
                <button
                  type="button"
                  onClick={() => openReport("incident")}
                  className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 text-[12px] font-semibold text-rose-100"
                >
                  <ShieldAlert className="size-4" /> Report Incident
                </button>
                <button
                  type="button"
                  onClick={() => openReport("destination_issue")}
                  className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-[12px] font-semibold text-slate-200"
                >
                  <Building2 className="size-4" /> Destination Issue
                </button>
                <button
                  type="button"
                  onClick={toggleVoice}
                  className={cn(
                    "flex min-h-12 items-center justify-center gap-2 rounded-xl border px-3 text-[12px] font-semibold",
                    voiceOn ? "border-blue-400/40 bg-blue-500/15 text-blue-100" : "border-white/10 bg-white/[0.04] text-slate-300",
                  )}
                >
                  {voiceOn ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />} Voice {voiceOn ? "On" : "Off"}
                </button>
              </div>

              {/* Recent reports ack */}
              {trip.reports.length > 0 && (
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-400">Your reports on this emergency</p>
                  <ul className="mt-1.5 space-y-1.5">
                    {trip.reports.slice(-3).reverse().map((r) => (
                      <li key={r.id} className="text-[10.5px] leading-snug text-slate-300">
                        <span className="font-semibold text-slate-200">{REPORT_LABEL[r.kind]}</span> · {relativeAge(r.at, nowMs)} · {r.text}
                        <span className="ml-1 text-slate-500">(recorded; awaiting dispatcher review)</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Timeline */}
              <details className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                <summary className="cursor-pointer text-[11px] font-semibold text-slate-200">Trip timeline ({trip.timeline.length})</summary>
                <ul className="mt-2 space-y-1.5">
                  {trip.timeline.slice(-8).reverse().map((e, i) => (
                    <li key={i} className="flex items-baseline gap-2 text-[10.5px] text-slate-300">
                      <span className="tnum text-slate-500">{timeIST(e.at)}</span>
                      <span>{e.label}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </div>
          </section>
        </div>
      ) : (
        /* ----------------------------- DASHBOARD ---------------------------- */
        <div className="relative mx-auto max-w-[1240px] space-y-4 px-4 py-5 lg:px-6">
          <header className="flex flex-wrap items-center gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[linear-gradient(160deg,#3b82f6,#1d4ed8)] shadow-[0_10px_24px_-8px_rgba(59,130,246,0.8)]">
              <Cross className="size-5 text-white" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold uppercase tracking-[0.09em] text-blue-300">Golden Hour · Driver Portal</p>
              <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.02em] text-white sm:text-[26px]">
                Ambulance {state.driver.code}
              </h1>
            </div>
            <div className="flex items-center gap-2">
              <Link href="/patient" className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-[11.5px] font-medium text-slate-200 hover:bg-white/[0.08]">
                <ArrowLeft className="size-3.5" /> Patient portal
              </Link>
              <button type="button" onClick={signOut} className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-[11.5px] font-medium text-slate-200 hover:bg-white/[0.08]">
                Sign out
              </button>
            </div>
          </header>

          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-400/25 bg-amber-400/10 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-200">
            <Info className="size-3.5 shrink-0" />
            <span>
              <strong className="font-semibold">Demonstration driver portal.</strong> Driver profiles, ambulance equipment and hospital data are demo values. Live GPS comes from this device when permitted. No real ambulance is dispatched — for a real emergency call 112 or 108.
            </span>
          </div>

          {/* Availability */}
          <section className="rounded-2xl border border-[#1c3a63]/70 bg-[linear-gradient(180deg,rgba(14,34,64,0.85),rgba(9,23,46,0.94))] p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-4">
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">Availability</p>
                <p className="mt-1 text-[17px] font-semibold text-white">
                  {state.driver.online ? "You are ONLINE and available" : "You are OFFLINE"}
                </p>
                <p className="mt-1 max-w-[620px] text-[11.5px] leading-relaxed text-slate-400">
                  {state.driver.online
                    ? "The nearest suitable available ambulance receives each new emergency request for 15 seconds. Accept within the countdown to take the trip."
                    : "Go online to receive incoming emergency requests. Your GPS is only sent while online."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void toggleAvailability()}
                disabled={busy !== null}
                role="switch"
                aria-checked={state.driver.online}
                className={cn(
                  "flex h-14 min-w-[190px] items-center justify-center gap-2.5 rounded-2xl px-5 text-[13px] font-bold uppercase tracking-[0.05em] transition-all active:scale-[0.99] disabled:opacity-60",
                  state.driver.online
                    ? "bg-[linear-gradient(90deg,#059669,#047857)] text-white shadow-[0_16px_34px_-16px_rgba(5,150,105,0.95)]"
                    : "bg-[linear-gradient(90deg,#334155,#1e293b)] text-slate-100",
                )}
              >
                {busy === "availability" ? <Loader2 className="size-4 animate-spin" /> : state.driver.online ? <Wifi className="size-4" /> : <WifiOff className="size-4" />}
                {state.driver.online ? "Go Offline" : "Go Online"}
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
              <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px] font-semibold", state.driver.status === "AVAILABLE" ? "border-emerald-400/35 bg-emerald-500/10 text-emerald-300" : "border-white/10 bg-white/[0.04] text-slate-300")}>
                <span className={cn("size-1.5 rounded-full", state.driver.status === "AVAILABLE" ? "bg-emerald-400" : "bg-slate-500")} />
                {state.driver.statusLabel}
              </span>
              <GpsPill state={state} gpsMode={gpsMode} now={nowMs} />
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10.5px] text-slate-300">
                <Clock className="size-3" /> Completed trips: {state.history.length}
              </span>
            </div>

            {/* GPS mode controls */}
            <div className="mt-3 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
              <p className="text-[11px] font-semibold text-slate-200">GPS tracking</p>
              <p className="mt-0.5 text-[10.5px] leading-relaxed text-slate-400">
                {gpsMode === "device"
                  ? "Device GPS is used: every ~4 seconds your latitude, longitude, speed, heading and accuracy are sent to the shared emergency record while you are online."
                  : "SIMULATED TEST GPS is active. A clearly labelled test position moves along the route so the full journey can be tested without a real device. Both pages show it as simulated test data."}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setGpsMode("device")}
                  className={cn("min-h-10 rounded-lg border px-3 text-[11px] font-semibold", gpsMode === "device" ? "border-blue-400/60 bg-blue-500/20 text-white" : "border-white/10 bg-white/[0.04] text-slate-300")}
                >
                  Device GPS
                </button>
                <button
                  type="button"
                  onClick={() => setGpsMode("test")}
                  className={cn("min-h-10 rounded-lg border px-3 text-[11px] font-semibold", gpsMode === "test" ? "border-amber-400/60 bg-amber-500/20 text-amber-100" : "border-white/10 bg-white/[0.04] text-slate-300")}
                >
                  Simulated test GPS · labelled
                </button>
                <button
                  type="button"
                  onClick={toggleVoice}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[11px] font-semibold text-slate-200"
                >
                  {voiceOn ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />} Voice {voiceOn ? "On" : "Off"}
                </button>
              </div>
              {gpsError && (
                <p className="mt-2 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2.5 py-2 text-[10.5px] leading-snug text-rose-200">{gpsError}</p>
              )}
              {gpsPostError && <p className="mt-2 text-[10.5px] text-amber-300/90">{gpsPostError}</p>}
            </div>
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Profile */}
            <section className="rounded-2xl border border-[#1c3a63]/70 bg-[linear-gradient(180deg,rgba(14,34,64,0.85),rgba(9,23,46,0.94))] p-4 sm:p-5">
              <p className="flex items-center gap-2 text-[12px] font-semibold text-white">
                <Ambulance className="size-4 text-blue-300" /> Driver profile & ambulance
              </p>
              <dl className="mt-3 grid gap-2 text-[11.5px] sm:grid-cols-2">
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2">
                  <dt className="text-[9.5px] font-semibold uppercase tracking-[0.07em] text-slate-400">Driver</dt>
                  <dd className="mt-0.5 font-medium text-white">{state.driver.name}</dd>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2">
                  <dt className="text-[9.5px] font-semibold uppercase tracking-[0.07em] text-slate-400">Ambulance ID</dt>
                  <dd className="mt-0.5 font-medium text-white">{state.driver.code}</dd>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2">
                  <dt className="text-[9.5px] font-semibold uppercase tracking-[0.07em] text-slate-400">Registration number</dt>
                  <dd className="mt-0.5 font-medium text-white tnum">{state.driver.registration}</dd>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2">
                  <dt className="text-[9.5px] font-semibold uppercase tracking-[0.07em] text-slate-400">Ambulance type</dt>
                  <dd className="mt-0.5 font-medium text-white">{state.driver.categoryLabel}</dd>
                </div>
              </dl>
              <p className="mt-3 text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-400">Medical capabilities</p>
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {state.driver.capabilities.map((c) => (
                  <li key={c} className="rounded-full border border-blue-400/25 bg-blue-500/10 px-2.5 py-1 text-[10.5px] font-medium text-blue-100">
                    {c}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[10px] text-slate-500">
                Base location: {state.driver.baseArea} (demo position used for offers until a device GPS fix is sent).
              </p>
            </section>

            {/* Equipment checklist */}
            <section className="rounded-2xl border border-[#1c3a63]/70 bg-[linear-gradient(180deg,rgba(14,34,64,0.85),rgba(9,23,46,0.94))] p-4 sm:p-5">
              <p className="flex items-center gap-2 text-[12px] font-semibold text-white">
                <ListChecks className="size-4 text-emerald-300" /> Equipment checklist
              </p>
              <p className="mt-1 text-[10.5px] text-slate-400">Tap to mark an item present or missing. Saved to your driver record.</p>
              <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
                {state.checklist.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => void toggleChecklist(item.id, !item.present)}
                      aria-pressed={item.present}
                      className={cn(
                        "flex min-h-11 w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-[11.5px] font-medium transition-colors",
                        item.present
                          ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-100"
                          : "border-amber-400/35 bg-amber-500/10 text-amber-100",
                      )}
                    >
                      <span className={cn("grid size-5 shrink-0 place-items-center rounded-md border", item.present ? "border-emerald-400/60 bg-emerald-500/30" : "border-amber-400/50 bg-amber-500/20")}>
                        {item.present ? <Check className="size-3" /> : <X className="size-3" />}
                      </span>
                      <span className="min-w-0 flex-1">{item.label}</span>
                      {item.required && <span className="shrink-0 text-[9px] uppercase tracking-[0.06em] text-slate-400">Required</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Notifications */}
            <section className="rounded-2xl border border-[#1c3a63]/70 bg-[linear-gradient(180deg,rgba(14,34,64,0.85),rgba(9,23,46,0.94))] p-4 sm:p-5">
              <p className="flex items-center gap-2 text-[12px] font-semibold text-white">
                <Bell className="size-4 text-amber-300" /> Notifications
              </p>
              {state.notifications.length === 0 ? (
                <p className="mt-3 rounded-xl border border-dashed border-white/10 px-3 py-4 text-center text-[11.5px] text-slate-400">No notifications yet.</p>
              ) : (
                <ul className="mt-3 space-y-1.5">
                  {state.notifications.slice(0, 8).map((n) => (
                    <li key={n.id} className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-[11.5px] font-semibold text-slate-100">{n.title}</p>
                        <span className="shrink-0 text-[9.5px] text-slate-500 tnum">{relativeAge(n.at, nowMs)}</span>
                      </div>
                      <p className="mt-0.5 text-[10.5px] leading-snug text-slate-400">{n.body}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Trip history */}
            <section className="rounded-2xl border border-[#1c3a63]/70 bg-[linear-gradient(180deg,rgba(14,34,64,0.85),rgba(9,23,46,0.94))] p-4 sm:p-5">
              <p className="flex items-center gap-2 text-[12px] font-semibold text-white">
                <History className="size-4 text-blue-300" /> Completed trips ({state.history.length})
              </p>
              {state.history.length === 0 ? (
                <p className="mt-3 rounded-xl border border-dashed border-white/10 px-3 py-4 text-center text-[11.5px] text-slate-400">
                  No completed trips yet. Accepted and completed emergencies appear here.
                </p>
              ) : (
                <ul className="mt-3 space-y-1.5">
                  {state.history.slice(0, 8).map((h: DriverHistoryItem) => (
                    <li key={h.requestId} className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-[11.5px] font-semibold text-slate-100">{h.emergencyId} · {h.categoryLabel}</p>
                        <span className="shrink-0 text-[9.5px] text-slate-500 tnum">{timeIST(h.completedAt)} IST</span>
                      </div>
                      <p className="mt-0.5 text-[10.5px] text-slate-400">
                        {h.pickupLabel} → {h.hospitalName}
                        {h.durationMin !== null ? ` · ${h.durationMin} min` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4 text-[10.5px] leading-relaxed text-slate-400">
            <p className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-400" />
              <span>
                Trip status transitions are validated on the backend. Every acceptance, arrival, pickup, hospital arrival and completion writes a timestamp and the responsible driver ID to the shared emergency record that the patient page reads.
              </span>
            </p>
          </section>
        </div>
      )}

      {/* ------------------------- OFFER OVERLAY ------------------------- */}
      {offer && !trip && (
        <OfferOverlay
          offer={offer}
          remainingSec={offerRemainingSec}
          remainingMs={offerRemainingMs}
          busy={busy}
          onAccept={() => void respondOffer("accept")}
          onReject={() => void respondOffer("reject")}
        />
      )}

      {/* ----------------------------- SHEETS ---------------------------- */}
      {sheet && state && trip && (
        <BottomSheet title={sheetTitle(sheet)} onClose={() => setSheet(null)}>
          {sheet === "destination" && (
            <div className="space-y-3 text-[12px] text-slate-200">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-400">Hospital name</p>
                <p className="mt-0.5 text-[14px] font-semibold text-white">{trip.destination.name}</p>
                <p className="text-[11px] text-slate-400">{trip.destination.address}</p>
              </div>
              <dl className="grid gap-2 sm:grid-cols-2">
                <Detail label="Patient&rsquo;s requested destination" value={trip.destination.selectedByPatient ? "Chosen by the patient on the public page" : "Nearest ready hospital selected automatically"} />
                <Detail label="Receiving status" value={trip.destination.receivingStatus} />
                <Detail label="Readiness" value={trip.destination.readinessLabel} />
                <Detail label="Hospital category" value={trip.destination.categoryLabel} />
                <Detail
                  label="ICU / beds"
                  value={
                    trip.destination.icuAvailable !== null && trip.destination.icuTotal !== null
                      ? `${trip.destination.icuAvailable} ICU beds reported available of ${trip.destination.icuTotal}`
                      : "Not published in the public snapshot"
                  }
                />
                <Detail label="Hospital contact" value="Not published in the public snapshot — contact the dispatcher" />
                <Detail
                  label="Pre-alert status"
                  value={trip.prealertRecorded ? "Recorded for the demo hospital inbox when hospital navigation started (external delivery not configured)" : "Not sent yet — recorded when hospital navigation starts"}
                />
              </dl>
              <p className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 text-[10.5px] leading-relaxed text-slate-400">
                Emergency facilities and specialist availability beyond the fields above are not published in the public hospital snapshot; the app does not invent them. If the destination cannot receive this patient, report a destination issue to the dispatcher. The destination is never overwritten silently.
              </p>
              <button
                type="button"
                onClick={() => openReport("destination_issue")}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 text-[12.5px] font-semibold text-amber-100"
              >
                <ShieldAlert className="size-4" /> Report a destination issue
              </button>
            </div>
          )}

          {(sheet === "report" || sheet === "dispatcher") && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {(["road_blockage", "incident", "destination_issue", "dispatcher_message"] as ReportKind[]).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => {
                      setReportKind(kind);
                      setReportText("");
                    }}
                    className={cn(
                      "min-h-9 rounded-lg border px-2.5 text-[10.5px] font-semibold",
                      reportKind === kind ? "border-blue-400/60 bg-blue-500/20 text-white" : "border-white/10 bg-white/[0.04] text-slate-300",
                    )}
                  >
                    {REPORT_LABEL[kind]}
                  </button>
                ))}
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Quick options (no typing needed while moving)</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {QUICK_TEXT[reportKind].map((text) => (
                    <button
                      key={text}
                      type="button"
                      onClick={() => setReportText(text)}
                      className={cn(
                        "min-h-10 rounded-xl border px-3 text-[11.5px] font-medium text-left",
                        reportText === text ? "border-blue-400/60 bg-blue-500/20 text-white" : "border-white/10 bg-white/[0.04] text-slate-200",
                      )}
                    >
                      {text}
                    </button>
                  ))}
                </div>
              </div>
              <label className="block">
                <span className="text-[10.5px] text-slate-400">Message for the dispatcher (optional if you chose a quick option)</span>
                <textarea
                  value={reportText}
                  onChange={(e) => setReportText(e.target.value.slice(0, 400))}
                  rows={3}
                  placeholder="Add a short detail…"
                  className="mt-1 w-full rounded-xl border border-white/10 bg-[#081a33] px-3 py-2.5 text-[12px] text-slate-100 placeholder:text-slate-500 focus:border-blue-400/60 focus:outline-none"
                />
              </label>
              <div className="flex gap-2">
                <a href="tel:108" className="flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/10 text-[12px] font-semibold text-rose-100">
                  <PhoneCall className="size-4" /> Call 108
                </a>
                <button
                  type="button"
                  onClick={() => void submitReport()}
                  disabled={busy === "report"}
                  className="flex min-h-12 flex-[2] items-center justify-center gap-2 rounded-xl bg-[linear-gradient(90deg,#2563eb,#1d4ed8)] text-[12.5px] font-bold text-white disabled:opacity-70"
                >
                  {busy === "report" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Send Report
                </button>
              </div>
              <p className="text-[9.5px] leading-snug text-slate-500">
                Reports are saved on the shared emergency record for dispatcher review. External dispatcher notification delivery is not configured in this demo.
              </p>
            </div>
          )}
        </BottomSheet>
      )}
    </div>
  );
}

/* ----------------------------- small components --------------------------- */

function GpsPill({ state, gpsMode, now }: { state: DriverStateResponse; gpsMode: "device" | "test"; now: number }) {
  const gps = state.driver.gps;
  const simulated = gpsMode === "test" || gps?.source === "simulated_test";
  const status = state.driver.gpsStatus;
  const age = gps ? Math.max(0, Math.round((now - gps.at) / 1000)) : null;
  const stale = gps && age !== null && now - gps.at > 15_000;
  const tone = !gps
    ? "border-white/10 bg-white/[0.04] text-slate-300"
    : stale || status === "stale" || status === "lost"
      ? "border-amber-400/40 bg-amber-400/10 text-amber-200"
      : "border-emerald-400/35 bg-emerald-500/10 text-emerald-300";
  const label = !gps
    ? "No GPS fix"
    : stale || status === "stale" || status === "lost"
      ? `GPS stale · ${age ?? "—"}s`
      : gps.source === "simulated_test"
        ? "Simulated test GPS"
        : `GPS live${age !== null ? ` · ${age}s` : ""}`;
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-semibold", tone)}>
      <span className={cn("size-1.5 rounded-full", !gps ? "bg-slate-500" : stale ? "bg-amber-400" : "bg-emerald-400")} />
      {simulated && gps ? "TEST · " : ""}
      {label}
    </span>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2">
      <p className="text-[9.5px] font-semibold uppercase tracking-[0.07em] text-slate-400" dangerouslySetInnerHTML={{ __html: label }} />
      <p className="mt-0.5 text-[11.5px] font-medium text-slate-100">{value}</p>
    </div>
  );
}

function sheetTitle(sheet: Sheet): string {
  switch (sheet) {
    case "destination":
      return "Hospital destination";
    case "report":
      return "Report to dispatcher";
    case "dispatcher":
      return "Contact dispatcher";
    default:
      return "Details";
  }
}

function BottomSheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 cursor-default bg-[#02060f]/75 backdrop-blur-sm" />
      <div role="dialog" aria-modal="true" aria-label={title} className="relative max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-[#1c3a63]/80 bg-[#081729] p-4 text-slate-100 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)] sm:rounded-2xl">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-white">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-lg text-slate-400 hover:bg-white/[0.07] hover:text-white">
            <X className="size-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function OfferOverlay({
  offer,
  remainingSec,
  remainingMs,
  busy,
  onAccept,
  onReject,
}: {
  offer: DriverOfferView;
  remainingSec: number;
  remainingMs: number;
  busy: string | null;
  onAccept: () => void;
  onReject: () => void;
}) {
  const pct = Math.max(0, Math.min(100, (remainingMs / 15_000) * 100));
  const urgencyTone =
    offer.urgency === "critical"
      ? "border-rose-400/60 bg-rose-500/20 text-rose-200"
      : offer.urgency === "high"
        ? "border-amber-400/50 bg-amber-500/15 text-amber-200"
        : "border-blue-400/40 bg-blue-500/15 text-blue-200";
  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-[#02060f]/80 p-3 backdrop-blur-sm sm:items-center">
      <div role="alertdialog" aria-modal="true" aria-label="Incoming emergency request" className="w-full max-w-lg overflow-hidden rounded-3xl border border-rose-400/40 bg-[linear-gradient(180deg,#1a0b18_0%,#081729_45%)] shadow-[0_30px_90px_-20px_rgba(225,29,72,0.55)]">
        {/* Countdown bar */}
        <div className="h-2 w-full bg-white/10">
          <div className={cn("h-full transition-[width] duration-200", remainingSec <= 5 ? "bg-rose-500" : "bg-amber-400")} style={{ width: `${pct}%` }} />
        </div>
        <div className="p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <span className="relative grid size-12 shrink-0 place-items-center rounded-2xl bg-[linear-gradient(160deg,#f43f5e,#be123c)] text-white">
              <Siren className="size-6" />
              <span className="absolute inset-0 animate-ping rounded-2xl border-2 border-rose-400/60" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-rose-300">Incoming emergency request</p>
              <p className="text-[18px] font-semibold leading-tight text-white">{offer.emergencyId}</p>
              <p className="text-[11px] text-slate-300">{offer.categoryLabel} · {offer.pickup.label}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-[9.5px] font-semibold uppercase tracking-[0.08em] text-slate-400">Respond in</p>
              <p className={cn("text-[32px] font-bold leading-none tnum", remainingSec <= 5 ? "text-rose-400" : "text-amber-300")}>{remainingSec}s</p>
            </div>
          </div>

          <div className="mt-4 space-y-2.5">
            <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3">
              <p className="text-[9.5px] font-semibold uppercase tracking-[0.08em] text-slate-400">Patient pickup address · exact patient-selected location</p>
              <p className="mt-0.5 text-[13px] font-semibold text-white">{offer.pickup.label}</p>
              {offer.pickup.address && <p className="text-[11px] text-slate-400">{offer.pickup.address}</p>}
              <p className="mt-1 text-[10px] text-slate-500 tnum">GPS {offer.pickup.lat.toFixed(5)}, {offer.pickup.lon.toFixed(5)}</p>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-2.5">
                <p className="text-[9px] font-semibold uppercase tracking-[0.06em] text-slate-400">Distance</p>
                <p className="mt-0.5 text-[15px] font-semibold text-white tnum">{offer.distanceKm !== null ? `${offer.distanceKm} km` : "—"}</p>
                <p className="text-[9px] text-slate-500">from your last known position</p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-2.5">
                <p className="text-[9px] font-semibold uppercase tracking-[0.06em] text-slate-400">Pickup ETA</p>
                <p className="mt-0.5 text-[15px] font-semibold text-emerald-300 tnum">{offer.etaMinutes !== null ? `${offer.etaMinutes} min` : "—"}</p>
                <p className="text-[9px] text-slate-500">
                  {offer.etaProvider === "tomtom" ? "TomTom traffic-aware" : offer.etaProvider === "osrm_public" ? "OSRM · not traffic-aware" : "Road estimate"}
                </p>
              </div>
              <div className={cn("rounded-xl border p-2.5", urgencyTone)}>
                <p className="text-[9px] font-semibold uppercase tracking-[0.06em] opacity-80">Urgency</p>
                <p className="mt-0.5 text-[15px] font-semibold capitalize tnum">{offer.urgency}</p>
                <p className="text-[9px] opacity-80">intake assessment</p>
              </div>
            </div>

            {offer.preferredHospital && (
              <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-400/25 bg-emerald-500/[0.07] p-3">
                <Building2 className="mt-0.5 size-4 shrink-0 text-emerald-300" />
                <div className="min-w-0">
                  <p className="text-[9.5px] font-semibold uppercase tracking-[0.08em] text-emerald-300/90">Patient&rsquo;s preferred hospital</p>
                  <p className="text-[12px] font-semibold text-white">{offer.preferredHospital.name}</p>
                  <p className="text-[10.5px] text-slate-400">{offer.preferredHospital.area}, Mumbai</p>
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 grid grid-cols-[1fr_2fr] gap-2.5">
            <button
              type="button"
              onClick={onReject}
              disabled={busy !== null}
              className="min-h-16 rounded-2xl border border-white/15 bg-white/[0.05] text-[13px] font-bold uppercase tracking-[0.05em] text-slate-200 transition-colors hover:bg-white/[0.1] disabled:opacity-60"
            >
              {busy === "reject" ? <Loader2 className="mx-auto size-5 animate-spin" /> : "Reject"}
            </button>
            <button
              type="button"
              onClick={onAccept}
              disabled={busy !== null || remainingMs <= 0}
              className="flex min-h-16 items-center justify-center gap-2 rounded-2xl bg-[linear-gradient(90deg,#059669,#047857)] text-[15px] font-bold uppercase tracking-[0.06em] text-white shadow-[0_18px_36px_-14px_rgba(5,150,105,0.95)] transition-all active:scale-[0.99] disabled:opacity-60"
            >
              {busy === "accept" ? <Loader2 className="size-5 animate-spin" /> : <CheckCircle2 className="size-5" />}
              Accept
            </button>
          </div>
          <p className="mt-2.5 text-center text-[9.5px] leading-snug text-slate-500">
            If you reject or do not respond within 15 seconds, the offer expires and moves automatically to the next suitable available ambulance. Full patient details are shown only after you accept.
          </p>
        </div>
      </div>
    </div>
  );
}

function LoginScreen({
  roster,
  error,
  onRetry,
  onSelect,
}: {
  roster: DriverSummary[] | null;
  error: string | null;
  onRetry: () => void;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="min-h-[100dvh] bg-[#050c1a] px-4 py-8 text-slate-100">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(70%_50%_at_75%_0%,rgba(29,78,216,0.18),transparent_60%),radial-gradient(50%_40%_at_0%_100%,rgba(14,116,144,0.12),transparent_60%)]" />
      <div className="relative mx-auto max-w-[860px]">
        <div className="flex items-center gap-3">
          <span className="grid size-12 place-items-center rounded-2xl bg-[linear-gradient(160deg,#3b82f6,#1d4ed8)] shadow-[0_10px_24px_-8px_rgba(59,130,246,0.8)]">
            <Cross className="size-6 text-white" />
          </span>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.09em] text-blue-300">Golden Hour · Mumbai Emergency Network</p>
            <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-white sm:text-[30px]" style={{ fontFamily: "var(--font-sora)" }}>
              Ambulance Driver Portal
            </h1>
          </div>
        </div>
        <p className="mt-3 max-w-[620px] text-[12.5px] leading-relaxed text-slate-300">
          Sign in with a demo ambulance profile to receive live emergency offers from the patient portal, navigate to the patient&rsquo;s exact shared location, relay device GPS and complete the trip to the patient&rsquo;s chosen hospital.
        </p>
        <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 py-2.5 text-[11px] leading-relaxed text-amber-200">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>
            <strong className="font-semibold">Demonstration mode.</strong> These driver profiles are demo accounts. No real ambulance is dispatched. For a real emergency call <a className="underline" href="tel:112">112</a> or <a className="underline" href="tel:108">108</a>.
          </span>
        </p>

        <div className="mt-5 flex items-center justify-between gap-2">
          <h2 className="text-[13px] font-semibold text-white">Choose your ambulance profile</h2>
          <Link href="/patient" className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-[11px] font-medium text-slate-200 hover:bg-white/[0.08]">
            <ArrowLeft className="size-3.5" /> Patient portal
          </Link>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-rose-400/35 bg-rose-500/10 px-3.5 py-3 text-[12px] text-rose-200">
            {error}
            <button type="button" onClick={onRetry} className="ml-2 inline-flex h-8 items-center gap-1 rounded-lg bg-rose-500/20 px-2.5 text-[11px] font-semibold">
              <RefreshCw className="size-3" /> Retry
            </button>
          </div>
        )}

        {!roster && !error && (
          <p className="mt-4 flex items-center gap-2 text-[12px] text-slate-400">
            <Loader2 className="size-4 animate-spin" /> Loading demo driver profiles…
          </p>
        )}

        {roster && (
          <ul className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {roster.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  onClick={() => onSelect(d.id)}
                  className="flex min-h-[76px] w-full items-center gap-3 rounded-2xl border border-[#1c3a63]/70 bg-[linear-gradient(180deg,rgba(14,34,64,0.85),rgba(9,23,46,0.94))] p-3.5 text-left transition-colors hover:border-blue-400/50 hover:bg-[#0b2144]"
                >
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-blue-400/25 bg-blue-500/15 text-blue-300">
                    <Ambulance className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-semibold text-white">{d.code} · {d.name.replace("Demo Driver ", "Driver ")}</span>
                    <span className="block truncate text-[10.5px] text-slate-400">{d.categoryLabel}</span>
                    <span className="block truncate text-[10px] text-slate-500 tnum">Reg. {d.registration} · Base {d.baseArea}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-slate-500" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <footer className="mt-6 text-[10px] text-slate-500">
          Map data © OpenStreetMap contributors, OpenFreeMap · Routing: TomTom when configured, OSRM fallback · Simulated hospital capacity.
        </footer>
      </div>
    </div>
  );
}
