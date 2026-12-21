"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation } from "convex/react";
import { api } from "@convex/_generated/api";
import {
  Ambulance,
  ArrowUpRight,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  History,
  Plus,
  Radio,
  Siren,
  Stethoscope,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { TrackingMap } from "@/components/patient/tracking-map";
import { categoryMeta, CASE_STATUS_LABEL, PRE_ALERT_STATUS_META, type CaseStatus } from "@/lib/domain";
import { clockTime, cn, relativeTime } from "@/lib/utils";
import { EmptyNote, Panel, PanelHeader, StatusPill } from "./hospital-ui";

export type IncomingPreAlert = {
  id: string;
  status: string;
  etaAt: string | null;
  previousEtaAt: string | null;
  etaUpdatedAt: string | null;
  createdAt: string;
  acknowledgedAt: string | null;
  acceptedAt: string | null;
  preparingAt: string | null;
  readyAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  requiredFacilities: string[];
  requiredSpecialists: string[];
  ambulanceCallSign: string | null;
  clinicalSummary: string | null;
};

export type IncomingRow = {
  caseId: string;
  caseNumber: string;
  category: string;
  acuity: string;
  status: string;
  provenance: string;
  createdAt: string;
  etaAt: string | null;
  sceneEtaAt: string | null;
  etaUpdatedAt: string | null;
  scene: { lat: number; lon: number; locality: string | null; landmark: string | null };
  ambulance: {
    callSign: string;
    status: string;
    category: string;
    lat: number | null;
    lon: number | null;
    lastLocationAt: string | null;
  } | null;
  preAlert: IncomingPreAlert | null;
  milestones: {
    dispatched: string | null;
    enRouteScene: string | null;
    atScene: string | null;
    patientOnboard: string | null;
    enRouteHospital: string | null;
    arrived: string | null;
    handoff: string | null;
  };
};

export type IncomingTracking = {
  hospital: { id: string; name: string; lat: number; lon: number } | null;
  rows: IncomingRow[];
};

export type PreAlertHistoryRow = {
  id: string;
  caseId: string;
  caseNumber: string;
  category: string;
  acuity: string;
  status: string;
  etaAt: string | null;
  createdAt: string;
  acknowledgedAt: string | null;
  acceptedAt: string | null;
  preparingAt: string | null;
  readyAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  ambulanceCallSign: string | null;
  caseStatus: string;
};

const PRE_COLOR: Record<string, string> = {
  DRAFT: "#94a3b8",
  SENT: "#f59e0b",
  DELIVERED: "#f59e0b",
  ACKNOWLEDGED: "#f59e0b",
  ACCEPTED: "#22c55e",
  PREPARING: "#22c55e",
  READY: "#22c55e",
  REJECTED: "#ef4444",
  EXPIRED: "#94a3b8",
  CANCELLED: "#94a3b8",
};

const SEVERITY_COLOR: Record<string, string> = {
  critical: "#f43f5e",
  serious: "#f59e0b",
  stable: "#22c55e",
  unknown: "#94a3b8",
};

const SEVERITY_LABEL: Record<string, string> = {
  critical: "Critical",
  serious: "Serious",
  stable: "Stable",
  unknown: "Unknown",
};

const JOURNEY: Array<{ key: keyof IncomingRow["milestones"]; label: string }> = [
  { key: "dispatched", label: "Ambulance dispatched" },
  { key: "enRouteScene", label: "En route to scene" },
  { key: "atScene", label: "At scene" },
  { key: "patientOnboard", label: "Patient onboard" },
  { key: "enRouteHospital", label: "En route to hospital" },
  { key: "arrived", label: "Arrived at hospital" },
  { key: "handoff", label: "Handoff completed" },
];

function stepIndexFor(status: string) {
  switch (status) {
    case "AMBULANCE_ASSIGNED":
      return 0;
    case "EN_ROUTE_TO_SCENE":
      return 1;
    case "PATIENT_ONBOARD":
      return 3;
    case "EN_ROUTE_TO_HOSPITAL":
      return 4;
    case "ARRIVED":
      return 5;
    case "HANDOFF_COMPLETED":
    case "CLOSED":
      return 6;
    default:
      return 0;
  }
}

function etaInfo(etaAt: string | null, nowMs: number) {
  if (!etaAt) return { clock: "—", text: "ETA pending", color: "#94a3b8" };
  const target = new Date(etaAt).getTime();
  if (!Number.isFinite(target)) return { clock: "—", text: "ETA pending", color: "#94a3b8" };
  const diff = target - nowMs;
  const clock = clockTime(etaAt);
  if (diff > 0) {
    const mins = Math.max(1, Math.round(diff / 60000));
    if (mins <= 90) {
      return { clock, text: `Arriving in ${mins} min`, color: mins <= 5 ? "#f59e0b" : "#22c55e" };
    }
    return { clock, text: "Scheduled arrival", color: "#94a3b8" };
  }
  const overMin = Math.round(-diff / 60000);
  if (overMin <= 45) return { clock, text: `ETA passed ${overMin} min ago`, color: "#fb7185" };
  return { clock, text: "ETA passed — awaiting arrival update", color: "#fb7185" };
}

function journeyProgress(row: IncomingRow, nowMs: number) {
  const idx = stepIndexFor(row.status);
  const steps = JOURNEY.length - 1;
  let frac = idx / steps;
  if (row.status === "EN_ROUTE_TO_HOSPITAL" && row.milestones.enRouteHospital && row.etaAt) {
    const start = new Date(row.milestones.enRouteHospital).getTime();
    const end = new Date(row.etaAt).getTime();
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      const leg = Math.min(1, Math.max(0, (nowMs - start) / (end - start)));
      frac = (4 + leg) / steps;
    }
  }
  return Math.min(100, Math.max(0, Math.round(frac * 100)));
}

export function HospitalIncoming({
  tracking,
  routes,
  history,
  canRespond,
  nowIso,
}: {
  tracking: IncomingTracking;
  routes: Record<string, [number, number][]>;
  history: PreAlertHistoryRow[];
  canRespond: boolean;
  nowIso: string;
}) {
  const router = useRouter();
  const ackPreAlert = useMutation(api.lifecycle.ackPreAlert);
  const startDemoIncoming = useMutation(api.incoming.startDemoIncoming);
  const [, startTransition] = useTransition();
  const [tab, setTab] = useState<"live" | "history">("live");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [now, setNow] = useState(() => new Date(nowIso));

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const id = window.setInterval(tick, 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Live tracking: refresh server data every 20 seconds while the tab is visible.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 20_000);
    return () => window.clearInterval(id);
  }, [router]);

  const nowMs = now.getTime();
  const rows = tracking.rows;
  const selected = rows.find((r) => r.caseId === selectedId) ?? rows[0] ?? null;
  const pendingCount = rows.filter(
    (r) => r.preAlert && ["SENT", "DELIVERED", "ACKNOWLEDGED"].includes(r.preAlert.status),
  ).length;
  const hospital = tracking.hospital;

  const pre = selected?.preAlert ?? null;
  const preStatus = pre?.status ?? "";
  const canAccept = ["SENT", "DELIVERED", "ACKNOWLEDGED"].includes(preStatus);
  const canPrepare = ["SENT", "DELIVERED", "ACKNOWLEDGED", "ACCEPTED"].includes(preStatus);
  const canReady = ["SENT", "DELIVERED", "ACKNOWLEDGED", "ACCEPTED", "PREPARING"].includes(preStatus);
  const canClarify = ["SENT", "DELIVERED", "ACKNOWLEDGED"].includes(preStatus);

  async function respond(response: string) {
    if (!pre) return;
    if (response === "rejected" && note.trim().length < 4) {
      toast.error("Give a short reason for declining.");
      return;
    }
    setBusy(response);
    try {
      await ackPreAlert({
        preAlertId: pre.id as never,
        response,
        note: note.trim() || undefined,
        missing: [],
      });
      toast.success(
        response === "rejected"
          ? "Pre-alert declined — dispatch notified"
          : response === "clarification_requested"
            ? "Clarification requested from dispatch"
            : `Pre-alert ${response}`,
      );
      setNote("");
      startTransition(() => router.refresh());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update the pre-alert.");
    } finally {
      setBusy(null);
    }
  }

  async function startDemo() {
    if (!hospital) return;
    setStarting(true);
    try {
      const res = await startDemoIncoming({ hospitalId: hospital.id as never });
      toast.success(`Incoming patient ${res.caseNumber} created`, {
        description: "Pre-alert sent and ambulance en route — acknowledge it below.",
      });
      setTab("live");
      setSelectedId(res.caseId);
      startTransition(() => router.refresh());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create the demo incoming patient.");
    } finally {
      setStarting(false);
    }
  }

  const eta = selected ? etaInfo(selected.etaAt, nowMs) : null;
  const progress = selected ? journeyProgress(selected, nowMs) : 0;
  const currentIdx = selected ? stepIndexFor(selected.status) : 0;

  const historySorted = useMemo(
    () => [...history].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [history],
  );

  return (
    <section id="incoming" className="scroll-mt-24">
      <Panel>
        <PanelHeader
          icon={<Siren className="size-4" />}
          title="Pre-alerts & incoming patient tracking"
          subtitle="Live tracking of every patient en route — acknowledge the pre-alert, prepare your team and follow the ambulance."
          action={
            <>
              {pendingCount > 0 && (
                <StatusPill color="#f59e0b" label={`${pendingCount} awaiting acknowledgement`} className="px-2.5 py-1 text-[11px]" />
              )}
              {canRespond && (
                <button
                  type="button"
                  onClick={startDemo}
                  disabled={starting}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-400/40 bg-blue-600/80 px-3 text-[11.5px] font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-60"
                >
                  <Plus className="size-3.5" /> {starting ? "Creating…" : "Simulate incoming patient"}
                </button>
              )}
            </>
          }
        />

        <div className="px-4 pb-4 sm:px-5">
          {/* Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTab("live")}
              aria-pressed={tab === "live"}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11.5px] font-semibold transition-colors",
                tab === "live"
                  ? "border-blue-400/50 bg-blue-500/20 text-white"
                  : "border-white/10 bg-white/[0.03] text-slate-400 hover:text-slate-200",
              )}
            >
              <Radio className="size-3.5" /> Live incoming ({rows.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("history")}
              aria-pressed={tab === "history"}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11.5px] font-semibold transition-colors",
                tab === "history"
                  ? "border-blue-400/50 bg-blue-500/20 text-white"
                  : "border-white/10 bg-white/[0.03] text-slate-400 hover:text-slate-200",
              )}
            >
              <History className="size-3.5" /> Pre-alert history ({historySorted.length})
            </button>
            <span className="ml-auto hidden items-center gap-1.5 text-[10.5px] text-slate-500 sm:inline-flex">
              <Clock className="size-3.5" /> Tracking refreshes every 20 seconds
            </span>
          </div>

          {tab === "live" ? (
            rows.length === 0 ? (
              <div className="mt-4 space-y-3">
                <EmptyNote>
                  No patient is currently en route to your hospital. When dispatch routes a case here, its pre-alert
                  and live ambulance tracking appear in this panel immediately.
                </EmptyNote>
                {canRespond && (
                  <p className="text-center text-[11px] text-slate-500">
                    Want to see the flow?{" "}
                    <button
                      type="button"
                      onClick={startDemo}
                      disabled={starting}
                      className="font-semibold text-blue-400 underline-offset-2 hover:text-blue-300 hover:underline disabled:opacity-60"
                    >
                      {starting ? "Creating an incoming patient…" : "Simulate an incoming patient"}
                    </button>{" "}
                    to test the pre-alert and live tracking.
                  </p>
                )}
              </div>
            ) : (
              <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,330px)_minmax(0,1fr)]">
                {/* Incoming list */}
                <ul className="gh-scroll max-h-[720px] space-y-2 overflow-y-auto pr-1">
                  {rows.map((r) => {
                    const cat = categoryMeta(r.category);
                    const sev = SEVERITY_COLOR[r.acuity] ?? "#94a3b8";
                    const etaRow = etaInfo(r.etaAt, nowMs);
                    const active = selected?.caseId === r.caseId;
                    const preLabel = r.preAlert
                      ? (PRE_ALERT_STATUS_META[r.preAlert.status]?.label ?? r.preAlert.status)
                      : "No pre-alert";
                    const preColor = r.preAlert ? (PRE_COLOR[r.preAlert.status] ?? "#94a3b8") : "#94a3b8";
                    return (
                      <li key={r.caseId}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(r.caseId)}
                          aria-pressed={active}
                          className={cn(
                            "w-full rounded-xl border px-3.5 py-3 text-left transition-colors",
                            active
                              ? "border-blue-400/50 bg-blue-500/[0.12]"
                              : "border-white/[0.07] bg-white/[0.025] hover:border-white/20 hover:bg-white/[0.05]",
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="flex items-center gap-1.5 font-mono text-[12px] font-semibold text-slate-100">
                                <span className="size-2 shrink-0 rounded-full" style={{ background: cat.color }} />
                                {r.caseNumber}
                              </p>
                              <p className="mt-0.5 truncate text-[11px] text-slate-400">
                                {cat.label} · {r.scene.locality ?? "Mumbai"}
                              </p>
                            </div>
                            <StatusPill color={sev} label={SEVERITY_LABEL[r.acuity] ?? r.acuity} />
                          </div>
                          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-slate-400">
                            <span className="font-medium text-slate-200">
                              {CASE_STATUS_LABEL[r.status as CaseStatus] ?? r.status.replace(/_/g, " ")}
                            </span>
                            <span className="inline-flex items-center gap-1" style={{ color: etaRow.color }}>
                              <Clock className="size-3" /> {etaRow.clock} · {etaRow.text}
                            </span>
                          </p>
                          <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span
                              className="rounded-full px-2 py-0.5 font-semibold"
                              style={{ color: preColor, background: `${preColor}1f` }}
                            >
                              Pre-alert: {preLabel}
                            </span>
                            {r.ambulance && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-slate-300">
                                <Ambulance className="size-3" /> {r.ambulance.callSign}
                              </span>
                            )}
                          </p>
                        </button>
                      </li>
                    );
                  })}
                </ul>

                {/* Selected case tracking */}
                {selected && eta && (
                  <div className="min-w-0 space-y-4">
                    {/* Tracking summary */}
                    <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-white">
                            <span
                              className="size-2 rounded-full"
                              style={{ background: categoryMeta(selected.category).color }}
                            />
                            {categoryMeta(selected.category).label} ·{" "}
                            <span className="font-mono">{selected.caseNumber}</span>
                            <StatusPill
                              color={SEVERITY_COLOR[selected.acuity] ?? "#94a3b8"}
                              label={SEVERITY_LABEL[selected.acuity] ?? selected.acuity}
                            />
                          </p>
                          <p className="mt-1 text-[11.5px] text-slate-400">
                            {CASE_STATUS_LABEL[selected.status as CaseStatus] ?? selected.status.replace(/_/g, " ")}
                            {selected.ambulance
                              ? ` · ${selected.ambulance.callSign} (${selected.ambulance.category.toUpperCase()})`
                              : " · Ambulance not assigned"}
                            {selected.scene.locality ? ` · from ${selected.scene.locality}` : ""}
                          </p>
                          <Link
                            href={`/emergencies/${selected.caseId}`}
                            className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-blue-400 hover:text-blue-300"
                          >
                            Open full case record <ArrowUpRight className="size-3.5" />
                          </Link>
                        </div>
                        <div className="text-right">
                          <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                            Estimated arrival
                          </p>
                          <p
                            className="mt-0.5 text-[26px] font-semibold leading-none tracking-[-0.02em] tnum"
                            style={{ color: eta.color }}
                          >
                            {eta.clock}
                          </p>
                          <p className="mt-1 text-[11px] font-medium" style={{ color: eta.color }}>
                            {eta.text}
                          </p>
                        </div>
                      </div>

                      <div className="mt-3.5 h-2 overflow-hidden rounded-full bg-white/[0.07]">
                        <div
                          className="h-full rounded-full bg-[linear-gradient(90deg,#2563eb,#22d3ee)] transition-all"
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-500">
                        <span>Dispatched</span>
                        <span>En route to hospital</span>
                        <span>Handoff</span>
                      </div>

                      {selected.ambulance && (
                        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-500">
                          <span className="inline-flex items-center gap-1.5">
                            <Ambulance className="size-3.5 text-blue-300" />
                            Ambulance position reported{" "}
                            {relativeTime(selected.ambulance.lastLocationAt, nowMs)}
                            {selected.provenance === "simulated" ? " · simulated GPS" : ""}
                          </span>
                          {selected.preAlert?.previousEtaAt && (
                            <span className="inline-flex items-center gap-1 text-amber-300">
                              <TriangleAlert className="size-3" /> ETA changed from{" "}
                              {clockTime(selected.preAlert.previousEtaAt)}
                            </span>
                          )}
                        </p>
                      )}
                    </div>

                    {/* Live tracking map */}
                    <TrackingMap
                      patient={{ lat: selected.scene.lat, lon: selected.scene.lon }}
                      ambulance={
                        selected.ambulance &&
                        selected.ambulance.lat !== null &&
                        selected.ambulance.lon !== null
                          ? { lat: selected.ambulance.lat, lon: selected.ambulance.lon }
                          : null
                      }
                      hospital={hospital ? { lat: hospital.lat, lon: hospital.lon } : null}
                      route={routes[selected.caseId] ?? []}
                      simulated={selected.provenance === "simulated"}
                      patientLabel="Incident scene"
                      className="h-[300px] w-full sm:h-[340px]"
                    />

                    {/* Journey timeline */}
                    <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4">
                      <p className="text-[12px] font-semibold text-slate-100">Journey timeline</p>
                      <ol className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                        {JOURNEY.map((step, i) => {
                          const at = selected.milestones[step.key];
                          const done = Boolean(at) || i < currentIdx;
                          const current = !done && i === currentIdx;
                          return (
                            <li
                              key={step.key}
                              className={cn(
                                "rounded-xl border px-3 py-2",
                                done
                                  ? "border-emerald-400/25 bg-emerald-500/[0.07]"
                                  : current
                                    ? "border-blue-400/45 bg-blue-500/[0.12]"
                                    : "border-white/[0.06] bg-white/[0.02]",
                              )}
                            >
                              <p className="flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-200">
                                {done ? (
                                  <CheckCircle2 className="size-3.5 shrink-0 text-emerald-400" />
                                ) : current ? (
                                  <Radio className="size-3.5 shrink-0 text-blue-300" />
                                ) : (
                                  <span className="size-3.5 shrink-0 rounded-full border border-white/20" />
                                )}
                                {step.label}
                              </p>
                              <p className="mt-1 pl-5 text-[10px] tabular-nums text-slate-500">
                                {at ? clockTime(at) : current ? "In progress" : "Pending"}
                              </p>
                            </li>
                          );
                        })}
                      </ol>
                    </div>

                    {/* Pre-alert response */}
                    {pre ? (
                      <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-slate-100">
                            <Bell className="size-4 text-amber-300" /> Pre-alert
                            <StatusPill
                              color={PRE_COLOR[pre.status] ?? "#94a3b8"}
                              label={PRE_ALERT_STATUS_META[pre.status]?.label ?? pre.status}
                            />
                          </p>
                          <p className="text-[10.5px] text-slate-500">
                            Sent {relativeTime(pre.createdAt, nowMs)} · ETA {clockTime(pre.etaAt)}
                          </p>
                        </div>

                        {pre.clinicalSummary && (
                          <div className="mt-3 rounded-xl border border-white/[0.06] bg-[#06142b]/70 p-3">
                            <p className="text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-500">
                              Clinical summary (as reported)
                            </p>
                            <p className="mt-1 text-[12px] leading-relaxed text-slate-200">{pre.clinicalSummary}</p>
                          </div>
                        )}

                        <div className="mt-3 grid gap-2 sm:grid-cols-2">
                          <div className="rounded-xl border border-white/[0.06] bg-[#06142b]/70 p-3">
                            <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-500">
                              <Stethoscope className="size-3.5" /> Specialists needed
                            </p>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {pre.requiredSpecialists.length === 0 ? (
                                <span className="text-[11px] text-slate-500">None listed</span>
                              ) : (
                                pre.requiredSpecialists.map((s) => (
                                  <span
                                    key={s}
                                    className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10.5px] text-slate-200"
                                  >
                                    {s}
                                  </span>
                                ))
                              )}
                            </div>
                          </div>
                          <div className="rounded-xl border border-white/[0.06] bg-[#06142b]/70 p-3">
                            <p className="text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-500">
                              Facilities needed
                            </p>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {pre.requiredFacilities.length === 0 ? (
                                <span className="text-[11px] text-slate-500">None listed</span>
                              ) : (
                                pre.requiredFacilities.map((f) => (
                                  <span
                                    key={f}
                                    className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10.5px] text-slate-200"
                                  >
                                    {f}
                                  </span>
                                ))
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                          {[
                            ["Sent", pre.createdAt],
                            ["Acknowledged", pre.acknowledgedAt],
                            ["Accepted", pre.acceptedAt],
                            ["Preparing", pre.preparingAt],
                            ["Ready", pre.readyAt],
                          ].map(([label, at]) => (
                            <div key={label as string} className="rounded-lg border border-white/[0.06] bg-white/[0.025] px-2.5 py-1.5">
                              <p className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-slate-500">
                                {label}
                              </p>
                              <p className="mt-0.5 text-[11.5px] tabular-nums text-slate-200">
                                {at ? clockTime(at as string) : "—"}
                              </p>
                            </div>
                          ))}
                        </div>

                        {pre.rejectionReason && (
                          <p className="mt-3 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-200">
                            Declined: {pre.rejectionReason}
                          </p>
                        )}

                        {canRespond && canReady ? (
                          <div className="mt-4 space-y-2.5 border-t border-white/[0.07] pt-3.5">
                            <textarea
                              value={note}
                              onChange={(e) => setNote(e.target.value)}
                              placeholder="Note for dispatch (required to decline)"
                              aria-label="Note for dispatch"
                              className="min-h-[56px] w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[12px] text-slate-100 placeholder:text-slate-500 focus:border-blue-400/60 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                            />
                            <div className="flex flex-wrap gap-2">
                              {canAccept && (
                                <button
                                  type="button"
                                  onClick={() => respond("accepted")}
                                  disabled={busy !== null}
                                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 text-[12px] font-semibold text-[#052e16] transition-colors hover:bg-emerald-400 disabled:opacity-60"
                                >
                                  <CheckCircle2 className="size-4" /> {busy === "accepted" ? "Saving…" : "Accept patient"}
                                </button>
                              )}
                              {canPrepare && (
                                <button
                                  type="button"
                                  onClick={() => respond("preparing")}
                                  disabled={busy !== null}
                                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-3.5 text-[12px] font-medium text-slate-100 transition-colors hover:bg-white/[0.1] disabled:opacity-60"
                                >
                                  {busy === "preparing" ? "Saving…" : "Preparing"}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => respond("ready")}
                                disabled={busy !== null}
                                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-[12px] font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-60"
                              >
                                <Check className="size-4" /> {busy === "ready" ? "Saving…" : "Team ready"}
                              </button>
                              {canClarify && (
                                <button
                                  type="button"
                                  onClick={() => respond("clarification_requested")}
                                  disabled={busy !== null}
                                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-3.5 text-[12px] font-medium text-slate-100 transition-colors hover:bg-white/[0.1] disabled:opacity-60"
                                >
                                  {busy === "clarification_requested" ? "Saving…" : "Request clarification"}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => respond("rejected")}
                                disabled={busy !== null}
                                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3.5 text-[12px] font-semibold text-rose-200 transition-colors hover:bg-rose-500/25 disabled:opacity-60"
                              >
                                <XCircle className="size-4" /> {busy === "rejected" ? "Saving…" : "Decline"}
                              </button>
                            </div>
                            <p className="flex items-center gap-1.5 text-[10.5px] text-slate-500">
                              <TriangleAlert className="size-3" /> Declining reroutes the case and notifies dispatch
                              immediately. Every response is logged with your name.
                            </p>
                          </div>
                        ) : !canRespond ? (
                          <p className="mt-3 flex items-start gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] text-slate-400">
                            <Bell className="mt-0.5 size-3.5 shrink-0" />
                            Read-only view — only the receiving hospital team can acknowledge or respond to the
                            pre-alert.
                          </p>
                        ) : (
                          <p className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] text-slate-400">
                            This pre-alert is closed ({PRE_ALERT_STATUS_META[pre.status]?.label ?? pre.status}). Live
                            tracking continues until the patient arrives.
                          </p>
                        )}
                      </div>
                    ) : (
                      <EmptyNote>No pre-alert was recorded for this case.</EmptyNote>
                    )}
                  </div>
                )}
              </div>
            )
          ) : historySorted.length === 0 ? (
            <div className="mt-4">
              <EmptyNote>No pre-alerts have been sent to your hospital yet.</EmptyNote>
            </div>
          ) : (
            <ul className="gh-scroll mt-4 max-h-[520px] space-y-2 overflow-y-auto pr-1">
              {historySorted.map((h) => {
                const cat = categoryMeta(h.category);
                const color = PRE_COLOR[h.status] ?? "#94a3b8";
                return (
                  <li
                    key={h.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3.5 py-3"
                  >
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 font-mono text-[12px] font-semibold text-slate-100">
                        <span className="size-2 rounded-full" style={{ background: cat.color }} />
                        {h.caseNumber}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {cat.label} · {h.acuity} · sent {relativeTime(h.createdAt, nowMs)} · ETA {clockTime(h.etaAt)}
                        {h.ambulanceCallSign ? ` · ${h.ambulanceCallSign}` : ""}
                      </p>
                      {h.rejectionReason && (
                        <p className="mt-0.5 text-[10.5px] text-rose-300">Declined: {h.rejectionReason}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusPill color={color} label={PRE_ALERT_STATUS_META[h.status]?.label ?? h.status} />
                      {h.acknowledgedAt && (
                        <span className="hidden text-[10px] text-slate-500 sm:inline">
                          ack {clockTime(h.acknowledgedAt)}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Panel>
    </section>
  );
}
