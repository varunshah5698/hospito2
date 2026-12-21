"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, Loader2, MapPin, Phone, RotateCcw, Siren } from "lucide-react";
import { PatientShell } from "./patient-shell";
import { TrackingView } from "./tracking-view";
import { MedicalForm } from "./medical-form";
import { Panel } from "@/components/public/dashboard/primitives";
import { getClientId, resolveLocationLabel, setActiveRequestId, getActiveRequestId, MUMBAI_LANDMARKS, type SharedLocation } from "@/lib/patient/client";
import type { PatientRequestView } from "@/lib/patient/types";
import { haversineKm } from "@/lib/geo";
import type { LiveNearbyAmbulance } from "@/lib/dispatch/types";

const COUNTRY_CODES = [
  { code: "+91", label: "India (+91)", digits: 10 },
  { code: "+1", label: "USA/Canada (+1)", digits: 10 },
  { code: "+44", label: "UK (+44)", digits: 10 },
  { code: "+61", label: "Australia (+61)", digits: 9 },
  { code: "+971", label: "UAE (+971)", digits: 9 },
];

function validatePhone(code: string, number: string): string | null {
  const entry = COUNTRY_CODES.find((c) => c.code === code);
  const digits = number.replace(/\D/g, "");
  if (!digits) return "Phone number is required.";
  if (entry && digits.length !== entry.digits) {
    return `Phone number must have ${entry.digits} digits.`;
  }
  if (digits.length < 6) return "Phone number is too short.";
  return null;
}

export function AmbulanceRequestPage({
  networkAvailable,
  hospitalCount,
}: {
  networkAvailable: boolean;
  hospitalCount: number;
}) {
  const [location, setLocation] = useState<SharedLocation | null>(null);
  const [locationBusy, setLocationBusy] = useState(false);
  const [locationMessage, setLocationMessage] = useState<string | null>(null);
  const [countryCode, setCountryCode] = useState("+91");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [pickupInstructions, setPickupInstructions] = useState("");
  const [requestPhase, setRequestPhase] = useState<"idle" | "submitting" | "searching" | "done" | "error">("idle");
  const [requestError, setRequestError] = useState<string | null>(null);
  const [view, setView] = useState<PatientRequestView | null>(null);

  const clientRef = useRef<string>("");
  const viewIdRef = useRef<string | null>(null);
  const lastNotificationRef = useRef<string | null>(null);

  // Hydrate client id
  useEffect(() => {
    let cid = getClientId();
    if (!cid) {
      cid = `pat_local_${Math.random().toString(36).slice(2, 12)}`;
    }
    clientRef.current = cid;
    const activeId = getActiveRequestId();
    if (activeId) {
      void fetch(`/api/patient/requests/${activeId}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (json?.request) {
            setView(json.request);
            setRequestPhase("done");
          }
        });
    }
  }, []);

  // Poll active request
  const viewId = view?.id ?? null;
  const isTerminal = view?.status === "HANDED_OVER" || view?.status === "AMBULANCE_UNAVAILABLE";
  useEffect(() => {
    if (!viewId || isTerminal) return;
    let stopped = false;
    const tick = async () => {
      try {
        const res = await fetch(`/api/patient/requests/${viewId}`, { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as { request?: PatientRequestView };
        if (!stopped && json.request) setView(json.request);
      } catch {
        // retry
      }
    };
    const timer = window.setInterval(() => void tick(), 1500);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [viewId]);

  const useMyLocation = useCallback(() => {
    setLocationBusy(true);
    setLocationMessage(null);
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setLocationBusy(false);
      setLocationMessage("This browser does not support location sharing. Choose a Mumbai area instead.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        const named = await resolveLocationLabel(lat, lon, "Current location, Mumbai");
        setLocation({
          label: named.label,
          lat,
          lon,
          accuracyM: Math.round(pos.coords.accuracy),
          locality: named.locality,
          address: named.address,
          source: "gps",
          sharedAt: Date.now(),
        });
        setLocationBusy(false);
        setLocationMessage(null);
        toast.success("Location shared for this emergency request");
      },
      (err) => {
        setLocationBusy(false);
        setLocationMessage(
          err.code === 1
            ? "Location permission was denied. Allow location access, or choose a Mumbai area instead."
            : "Could not get your current location. Choose a Mumbai area instead.",
        );
      },
      { enableHighAccuracy: true, timeout: 9000, maximumAge: 30_000 },
    );
  }, []);

  const changeLocation = useCallback(async (loc: SharedLocation) => {
    setLocation(loc);
    setLocationMessage(null);
    const named = await resolveLocationLabel(loc.lat, loc.lon, loc.label);
    setLocation((prev) =>
      prev && prev.lat === loc.lat && prev.lon === loc.lon
        ? {
            ...prev,
            locality: named.locality ?? prev.locality,
            address: named.address ?? prev.address,
            label: named.locality ? `${named.locality}, Mumbai` : prev.label,
          }
        : prev,
    );
  }, []);

  const pickLandmark = (label: string) => {
    const l = MUMBAI_LANDMARKS.find((m) => m.label === label);
    if (!l) return;
    changeLocation({
      label: `${l.label}, Mumbai`,
      lat: l.lat,
      lon: l.lon,
      accuracyM: null,
      locality: l.label,
      address: null,
      source: "landmark",
      sharedAt: Date.now(),
    });
  };

  const submitRequest = useCallback(async () => {
    if (view || requestPhase === "submitting") return;
    const phoneErr = validatePhone(countryCode, phoneNumber);
    if (phoneErr) {
      setPhoneError(phoneErr);
      return;
    }
    if (!location) {
      setRequestError("Share your location first — tap 'Use my location', or choose a Mumbai area.");
      return;
    }
    setPhoneError(null);
    setRequestError(null);
    setRequestPhase("submitting");
    try {
      const fullPhone = `${countryCode} ${phoneNumber.trim()}`;
      // Build a default summary since we bypass the chatbot
      const summary = {
        category: "general" as const,
        urgentHelp: true,
        urgency: "high" as const,
        urgencyBasis: ["category_reported"],
        description: pickupInstructions.trim() || "Emergency ambulance requested via Find Ambulance.",
        symptoms: [],
        conscious: null,
        breathingDifficulty: null,
        severeBleeding: null,
        onsetLabel: null,
        redFlags: [],
        disclaimer: "This assistant does not diagnose conditions, give treatment advice or recommend medicine.",
        generatedAt: Date.now(),
      };
      const res = await fetch("/api/patient/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: clientRef.current,
          contactPhone: fullPhone,
          preferredHospitalId: null,
          summary,
          location: {
            label: location.label,
            lat: location.lat,
            lon: location.lon,
            accuracyM: location.accuracyM,
            locality: location.locality,
            address: location.address,
            source: location.source,
            sharedAt: location.sharedAt,
          },
          conversation: {
            lang: "en",
            messages: [],
          },
        }),
      });
      const json = (await res.json()) as { request?: PatientRequestView; error?: string };
      if (!res.ok || !json.request) {
        throw new Error(json.error ?? "Could not create the emergency request.");
      }
      const created = json.request;
      viewIdRef.current = created.id;
      setActiveRequestId(created.id);
      setRequestPhase("done");
      setView(created);
      toast.success(`Request recorded · ${created.emergencyId}`, {
        description: "Dispatch started. Live updates appear below.",
      });
    } catch (err) {
      setRequestPhase("error");
      setRequestError(
        err instanceof Error
          ? `${err.message} Try again, or call 108 / 112 now.`
          : "Could not submit the request. Try again, or call 108 / 112 now.",
      );
    }
  }, [location, requestPhase, countryCode, phoneNumber, pickupInstructions, view]);

  const startNew = useCallback(() => {
    setView(null);
    setActiveRequestId(null);
    viewIdRef.current = null;
    setRequestPhase("idle");
    setRequestError(null);
    setPhoneNumber("");
    setPickupInstructions("");
    setLocation(null);
    setLocationMessage(null);
  }, []);

  const onEmergencyHome = useCallback(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  if (view) {
    return (
      <PatientShell onEmergencyHome={onEmergencyHome}>
        <main className="mx-auto max-w-[1560px] space-y-4 px-4 py-5 lg:px-6">
          <div className="flex flex-wrap items-end justify-between gap-3 px-1">
            <div>
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-rose-300">
                                {isTerminal ?
                  view.status === "HANDED_OVER"
                    ? "Emergency completed"
                    : "Ambulance unavailable"
                  : "Emergency in progress"}
              </p>
              <h1 className="mt-1 text-[24px] font-semibold leading-none tracking-[-0.02em] text-white sm:text-[28px]">
                Emergency {view.emergencyId}
              </h1>
              <p className="mt-1.5 text-[11.5px] text-slate-400">
                {view.statusLabel} · requested {new Date(view.createdAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false })} IST
              </p>
            </div>
            {isTerminal && (
              <button
                type="button"
                onClick={startNew}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-600 px-4 text-[12px] font-semibold text-white transition-colors hover:bg-blue-500"
              >
                <RotateCcw className="size-4" /> New request
              </button>
            )}
          </div>

          {isTerminal && (
            <Panel className="flex flex-wrap items-center justify-between gap-3 border-emerald-400/25 p-4">
              <div>
                <p className="text-[12.5px] font-semibold text-white">
                  {view.status === "HANDED_OVER"
                    ? "This simulated emergency journey is complete."
                    : "No simulated ambulance is available."}
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  {view.status === "HANDED_OVER"
                    ? "You can start a new request at any time."
                    : "Call 108 for an ambulance or 112 for emergency help."}
                </p>
              </div>
            </Panel>
          )}

          <TrackingView view={view} />

          {view.medical.required && !view.medical.submitted && (
            <MedicalForm
              requestId={view.id}
              onSaved={() => {
                // Update hospital destination based on medical details, then refresh view
                void fetch(`/api/patient/requests/${view.id}/destination`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ reason: "Hospital matched after medical details review" }),
                })
                  .then(() =>
                    fetch(`/api/patient/requests/${view.id}`, { cache: "no-store" }),
                  )
                  .then((r) => (r.ok ? r.json() : null))
                  .then((json) => {
                    if (json?.request) setView(json.request);
                  });
              }}
            />
          )}
        </main>
      </PatientShell>
    );
  }

  return (
    <PatientShell onEmergencyHome={onEmergencyHome}>
      <main className="mx-auto max-w-[900px] space-y-4 px-4 py-5 lg:px-6">
        <div className="mb-2">
          <h1 className="text-[22px] font-semibold text-white sm:text-[26px]">
            Find an Ambulance
          </h1>
          <p className="mt-1 text-[12px] text-slate-400">
            Share your location and phone number. We will find the nearest available ambulance.
          </p>
        </div>

        {/* Location sharing */}
        <Panel>
          <div className="space-y-3 p-4">
            <div className="flex items-center gap-2">
              <MapPin className="size-4 text-rose-400" />
              <p className="text-[12.5px] font-semibold text-white">Your location</p>
              {location && (
                <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  Shared
                </span>
              )}
            </div>
            {location ? (
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
                <p className="text-[12.5px] font-medium text-white">{location.label}</p>
                {location.address && (
                  <p className="mt-0.5 text-[10.5px] leading-snug text-slate-400">{location.address}</p>
                )}
                <p className="mt-1 text-[9.5px] text-slate-500">
                  {location.lat.toFixed(5)}, {location.lon.toFixed(5)} · {location.source === "gps" ? "device GPS" : "chosen area"}
                </p>
              </div>
            ) : (
              <p className="text-[11.5px] text-slate-400">
                Tap "Use my location" to share your GPS position, or choose a Mumbai area below.
              </p>
            )}
            <button
              type="button"
              onClick={useMyLocation}
              disabled={locationBusy}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 text-[11.5px] font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-60"
            >
              {locationBusy ? <Loader2 className="size-3.5 animate-spin" /> : <MapPin className="size-3.5" />}
              {location ? "Refresh my location" : "Use my current location"}
            </button>
            <div>
              <label htmlFor="landmark" className="text-[10px] font-medium text-slate-400">
                Or choose a Mumbai area (demo fallback)
              </label>
              <select
                id="landmark"
                value={location?.source === "landmark" ? (location.locality ?? "") : ""}
                onChange={(e) => pickLandmark(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-white/10 bg-[#081a33] px-2.5 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
              >
                <option value="">Select an area…</option>
                {MUMBAI_LANDMARKS.map((l) => (
                  <option key={l.label} value={l.label}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
            {locationMessage && (
              <p role="status" className="rounded-lg border border-amber-400/25 bg-amber-400/10 px-2.5 py-2 text-[10.5px] leading-snug text-amber-200">
                {locationMessage}
              </p>
            )}
          </div>
        </Panel>

        {/* Phone number */}
        <Panel>
          <div className="space-y-3 p-4">
            <div className="flex items-center gap-2">
              <Phone className="size-4 text-blue-400" />
              <p className="text-[12.5px] font-semibold text-white">Phone number</p>
              <span className="text-[10px] text-rose-400">*required</span>
            </div>
            <div className="flex gap-2">
              <select
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
                className="h-10 rounded-lg border border-white/10 bg-[#081a33] px-2 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
              >
                {COUNTRY_CODES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code}
                  </option>
                ))}
              </select>
              <input
                type="tel"
                value={phoneNumber}
                onChange={(e) => {
                  setPhoneNumber(e.target.value);
                  setPhoneError(null);
                }}
                placeholder="Enter phone number"
                className="h-10 flex-1 rounded-lg border border-white/10 bg-[#081a33] px-3 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
              />
            </div>
            {phoneError && (
              <p className="text-[10.5px] text-rose-400">{phoneError}</p>
            )}
            <p className="text-[9.5px] text-slate-500">
              Your phone number will be shared with the assigned ambulance driver only after they accept your request.
            </p>
          </div>
        </Panel>

        {/* Pickup instructions */}
        <Panel>
          <div className="space-y-3 p-4">
            <p className="text-[12.5px] font-semibold text-white">Pickup instructions (optional)</p>
            <textarea
              value={pickupInstructions}
              onChange={(e) => setPickupInstructions(e.target.value)}
              placeholder="Landmark, floor, gate number, or any helpful details…"
              rows={2}
              className="w-full rounded-lg border border-white/10 bg-[#081a33] px-3 py-2 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
            />
          </div>
        </Panel>

        {requestError && (
          <p role="alert" className="rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
            {requestError}
          </p>
        )}

        {/* FIND AMBULANCE button */}
        <button
          type="button"
          onClick={() => void submitRequest()}
          disabled={requestPhase === "submitting" || !location}
          className="inline-flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-[linear-gradient(90deg,#e11d48,#be123c)] text-[14px] font-bold uppercase tracking-[0.05em] text-white shadow-[0_18px_40px_-14px_rgba(225,29,72,0.95)] transition-all hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
        >
          {requestPhase === "submitting" ? (
            <Loader2 className="size-5 animate-spin" />
          ) : (
            <Siren className="size-5" />
          )}
          Find Ambulance
        </button>

        <p className="text-center text-[10px] text-slate-500">
          {networkAvailable
            ? `Connected to the Golden Hour network (${hospitalCount} hospitals). Demonstration mode — no real ambulance is sent. Call 108 or 112 for a real emergency.`
            : "Network snapshot unavailable. The request will still be recorded."}
        </p>
      </main>
    </PatientShell>
  );
}