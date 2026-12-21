"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuthActions } from "@convex-dev/auth/react";
import { useMutation } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BedDouble,
  Building2,
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleX,
  Clock,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Minus,
  Plus,
  Radio,
  RotateCcw,
  ShieldCheck,
  Siren,
  Stethoscope,
  Wind,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { EmptyNote, Panel, PanelHeader, SimulatedBadge, StatusPill } from "./hospital-ui";
import { categoryMeta, PROVENANCE_META, READINESS_META } from "@/lib/domain";
import { clockTime, cn, initials, relativeTime } from "@/lib/utils";
import type { HospitalProfile } from "@/lib/data/hospitals";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Arithmetic IST clock so server and client render identical strings. */
function topbarClock(d: Date) {
  const ist = new Date(d.getTime() + 5.5 * 3600_000);
  const hh = String(ist.getUTCHours()).padStart(2, "0");
  const mm = String(ist.getUTCMinutes()).padStart(2, "0");
  return `${WEEKDAYS[ist.getUTCDay()]}, ${ist.getUTCDate()} ${MONTHS[ist.getUTCMonth()]} ${ist.getUTCFullYear()} • ${hh}:${mm}`;
}

const READINESS_COLOR: Record<string, string> = {
  ready: "#22c55e",
  limited: "#f59e0b",
  unavailable: "#ef4444",
  stale: "#94a3b8",
  unknown: "#94a3b8",
};

const RECEIVING_OPTIONS = [
  { value: "accepting", label: "Accepting patients", desc: "Normal intake — dispatch may route emergencies here.", color: "#22c55e" },
  { value: "restricted", label: "Restricted intake", desc: "Selective intake — some cases may be declined.", color: "#f59e0b" },
  { value: "diverting", label: "Diverting", desc: "Not accepting new emergency arrivals right now.", color: "#ef4444" },
  { value: "closed", label: "Closed", desc: "Closed to emergency intake.", color: "#94a3b8" },
] as const;

const SPECIALIST_OPTIONS = [
  { value: "available", label: "Available", color: "#22c55e" },
  { value: "on_call", label: "On call", color: "#f59e0b" },
  { value: "unavailable", label: "Unavailable", color: "#ef4444" },
] as const;

const SPECIALIST_STATUS_COLOR: Record<string, string> = {
  available: "#22c55e",
  on_call: "#f59e0b",
  unavailable: "#ef4444",
  unknown: "#94a3b8",
};

const SPECIALIST_LABEL: Record<string, string> = {
  available: "Available",
  on_call: "On call",
  unavailable: "Unavailable",
  unknown: "Not reported",
};

const SPECIALTY_HINT: Record<string, string> = {
  cardiologist: "Heart attacks, arrhythmia",
  neurologist: "Stroke assessment",
  neurosurgeon: "Head injury, neurosurgery",
  trauma_surgeon: "Major trauma & emergency surgery",
  orthopaedic_surgeon: "Fractures, road accidents",
  obstetrician: "Labour, obstetric emergencies",
  paediatrician: "Critically ill children",
  anaesthetist: "Emergency anaesthesia",
  intensivist: "ICU & critical care",
  neuro_interventionist: "Thrombectomy / stroke intervention",
};

const FACILITY_OPTIONS = [
  { value: "available", label: "Available" },
  { value: "limited", label: "Limited" },
  { value: "unavailable", label: "Unavailable" },
  { value: "unknown", label: "Unknown" },
];

const FACILITY_COLOR: Record<string, string> = {
  available: "#22c55e",
  limited: "#f59e0b",
  unavailable: "#ef4444",
  unknown: "#94a3b8",
};

const EQUIPMENT_OPTIONS = [
  { value: "operational", label: "Operational" },
  { value: "limited", label: "Limited" },
  { value: "unavailable", label: "Unavailable" },
  { value: "unknown", label: "Unknown" },
];

const EQUIPMENT_COLOR: Record<string, string> = {
  operational: "#22c55e",
  limited: "#f59e0b",
  unavailable: "#ef4444",
  unknown: "#94a3b8",
};

const RESOURCE_HINT: Record<string, string> = {
  icu_bed: "Adult intensive care",
  hdu_bed: "High dependency",
  general_bed: "Inpatient ward",
  ventilator: "Respiratory support",
  isolation_bed: "Isolation-capable",
};

const CRITICAL_RESOURCES = new Set(["icu_bed", "ventilator"]);

const NAV: Array<{ key: string; label: string; icon: React.ElementType }> = [
  { key: "overview", label: "Overview", icon: LayoutDashboard },
  { key: "beds", label: "Beds & ventilators", icon: BedDouble },
  { key: "specialists", label: "Specialists on duty", icon: Stethoscope },
  { key: "capabilities", label: "Facilities & equipment", icon: Building2 },
  { key: "incoming", label: "Incoming emergencies", icon: Siren },
  { key: "history", label: "Readiness history", icon: History },
];

export type HospitalPortalUser = {
  fullName: string | null;
  email: string | null;
  primaryRole: string | null;
  isDemo: boolean;
};

function BrandMark() {
  return (
    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[linear-gradient(160deg,#3b82f6,#1d4ed8)] shadow-[0_10px_24px_-8px_rgba(59,130,246,0.8)]">
      <svg viewBox="0 0 24 24" className="size-[22px] text-white" fill="currentColor" aria-hidden="true">
        <rect x="9.4" y="3" width="5.2" height="18" rx="1.8" />
        <rect x="3" y="9.4" width="18" height="5.2" rx="1.8" />
      </svg>
    </span>
  );
}

const KPI_TONE = {
  blue: {
    tile: "border-blue-400/25 bg-blue-500/15 text-blue-300",
    glow: "bg-[radial-gradient(120%_130%_at_0%_0%,rgba(59,130,246,0.18),transparent_58%)]",
  },
  emerald: {
    tile: "border-emerald-400/25 bg-emerald-500/15 text-emerald-300",
    glow: "bg-[radial-gradient(120%_130%_at_0%_0%,rgba(16,185,129,0.16),transparent_58%)]",
  },
  rose: {
    tile: "border-rose-400/25 bg-rose-500/15 text-rose-300",
    glow: "bg-[radial-gradient(120%_130%_at_0%_0%,rgba(244,63,94,0.16),transparent_58%)]",
  },
  sky: {
    tile: "border-sky-400/25 bg-sky-500/15 text-sky-300",
    glow: "bg-[radial-gradient(120%_130%_at_0%_0%,rgba(14,165,233,0.16),transparent_58%)]",
  },
} as const;

function KpiCard({
  icon,
  label,
  value,
  valueColor,
  sub,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  valueColor?: string;
  sub: string;
  tone: keyof typeof KPI_TONE;
}) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-[#1c3a63]/60 bg-[linear-gradient(180deg,rgba(14,34,64,0.85)_0%,rgba(9,23,46,0.94)_100%)] p-4 shadow-[0_18px_40px_-24px_rgba(0,0,0,0.8)]">
      <div className={cn("pointer-events-none absolute inset-0", KPI_TONE[tone].glow)} aria-hidden="true" />
      <div className="relative flex items-start gap-3">
        <span
          className={cn(
            "grid size-11 shrink-0 place-items-center rounded-xl border [&_svg]:size-[21px]",
            KPI_TONE[tone].tile,
          )}
        >
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11.5px] font-medium leading-tight text-slate-400">{label}</p>
          <p
            className="mt-1.5 truncate text-[24px] font-semibold leading-none tracking-[-0.02em] tnum"
            style={{ color: valueColor ?? "#ffffff" }}
          >
            {value}
          </p>
          <p className="mt-1.5 line-clamp-2 text-[10.5px] leading-snug text-slate-500">{sub}</p>
        </div>
      </div>
    </div>
  );
}

function ResourceCard({
  resource,
  canEdit,
  nowMs,
  onSave,
}: {
  resource: HospitalProfile["resources"][number];
  canEdit: boolean;
  nowMs: number;
  onSave: (available: number, total: number) => Promise<boolean>;
}) {
  const [availDraft, setAvailDraft] = useState<string | null>(null);
  const [totalDraft, setTotalDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const critical = CRITICAL_RESOURCES.has(resource.key);
  const availStr = availDraft ?? String(resource.available ?? 0);
  const totalStr = totalDraft ?? String(resource.total ?? 0);
  const availNum = Number(availStr);
  const totalNum = Number(totalStr);
  const dirty = availDraft !== null || totalDraft !== null;
  const valid =
    Number.isFinite(availNum) &&
    Number.isFinite(totalNum) &&
    availNum >= 0 &&
    totalNum >= 0 &&
    availNum <= totalNum;
  const pct = totalNum > 0 ? Math.round((availNum / totalNum) * 100) : 0;
  const barColor = pct > 40 ? "#22c55e" : pct > 15 ? "#f59e0b" : "#ef4444";
  const prov = PROVENANCE_META[resource.provenance];

  const step = (delta: number) => {
    const base = Number.isFinite(availNum) ? availNum : 0;
    const max = Number.isFinite(totalNum) && totalNum > 0 ? totalNum : base + delta;
    setAvailDraft(String(Math.max(0, Math.min(max, base + delta))));
  };

  async function save() {
    if (!valid) {
      toast.error("Available cannot exceed total, and counts must be zero or more.");
      return;
    }
    setSaving(true);
    const ok = await onSave(Math.round(availNum), Math.round(totalNum));
    setSaving(false);
    if (ok) {
      setAvailDraft(null);
      setTotalDraft(null);
    }
  }

  return (
    <div
      className={cn(
        "flex flex-col rounded-2xl border p-4 transition-colors",
        critical ? "border-blue-400/30 bg-[#0b1f3d]/80" : "border-white/[0.08] bg-white/[0.025]",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-100">
            {resource.key === "ventilator" ? (
              <Wind className="size-3.5 shrink-0 text-sky-300" />
            ) : (
              <BedDouble className="size-3.5 shrink-0 text-blue-300" />
            )}
            {resource.label}
          </p>
          <p className="mt-0.5 text-[10.5px] text-slate-400">{RESOURCE_HINT[resource.key] ?? "Reported count"}</p>
        </div>
        {critical && (
          <span className="rounded-full border border-blue-400/30 bg-blue-500/15 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.07em] text-blue-200">
            Critical
          </span>
        )}
      </div>

      <div className="mt-3 flex items-baseline gap-1.5">
        <span className="text-[30px] font-semibold leading-none tracking-[-0.02em] text-white tnum">
          {Number.isFinite(availNum) ? availNum : "—"}
        </span>
        <span className="text-[13px] text-slate-500">/</span>
        {canEdit ? (
          <label className="inline-flex items-baseline gap-1 text-[13px] text-slate-400">
            <span className="sr-only">Total {resource.label}</span>
            <input
              type="number"
              min={0}
              value={totalStr}
              onChange={(e) => setTotalDraft(e.target.value)}
              className="w-[52px] rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-center text-[12.5px] font-medium text-slate-200 outline-none focus:border-blue-400/60"
            />
          </label>
        ) : (
          <span className="text-[13px] text-slate-400 tnum">{totalStr}</span>
        )}
        <span className="text-[10.5px] text-slate-500">available</span>
      </div>

      <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
        <div
          className="h-full rounded-full transition-all"
          style={{ width: `${Math.min(100, Math.max(0, pct))}%`, background: barColor }}
        />
      </div>

      {canEdit ? (
        <div className="mt-3 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => step(-1)}
            aria-label={`Decrease ${resource.label} available`}
            className="grid size-8 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-slate-200 transition-colors hover:bg-white/[0.09] hover:text-white"
          >
            <Minus className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => step(1)}
            aria-label={`Increase ${resource.label} available`}
            className="grid size-8 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-slate-200 transition-colors hover:bg-white/[0.09] hover:text-white"
          >
            <Plus className="size-3.5" />
          </button>
          {dirty ? (
            <>
              <button
                type="button"
                onClick={save}
                disabled={saving || !valid}
                className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-[11.5px] font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
              >
                <Check className="size-3.5" /> {saving ? "Saving…" : "Save"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAvailDraft(null);
                  setTotalDraft(null);
                }}
                aria-label={`Reset ${resource.label} changes`}
                className="grid size-8 place-items-center rounded-lg border border-white/10 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-white"
              >
                <RotateCcw className="size-3.5" />
              </button>
            </>
          ) : (
            <span
              className="ml-auto rounded-full px-2 py-0.5 text-[10px] font-semibold"
              style={{ color: prov?.fg ?? "#94a3b8", background: `${prov?.fg ?? "#94a3b8"}1f` }}
            >
              {prov?.label ?? resource.provenance}
            </span>
          )}
        </div>
      ) : (
        <div className="mt-3">
          <span
            className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
            style={{ color: prov?.fg ?? "#94a3b8", background: `${prov?.fg ?? "#94a3b8"}1f` }}
          >
            {prov?.label ?? resource.provenance}
          </span>
        </div>
      )}

      <p className="mt-2.5 text-[10px] text-slate-500">Reported {relativeTime(resource.reportedAt, nowMs)}</p>
    </div>
  );
}

function SpecialistCard({
  specialist,
  canEdit,
  nowMs,
  onStatus,
}: {
  specialist: HospitalProfile["specialists"][number];
  canEdit: boolean;
  nowMs: number;
  onStatus: (status: string) => Promise<boolean>;
}) {
  const [saving, setSaving] = useState<string | null>(null);
  const current = specialist.status;
  const color = SPECIALIST_STATUS_COLOR[current] ?? "#94a3b8";

  async function pick(status: string) {
    if (status === current || saving) return;
    setSaving(status);
    await onStatus(status);
    setSaving(null);
  }

  return (
    <div
      className="flex flex-col rounded-2xl border p-3.5 transition-colors"
      style={{
        borderColor: `${color}33`,
        background: current === "unknown" ? "rgba(255,255,255,0.02)" : `${color}0f`,
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[12.5px] font-semibold text-slate-100">{specialist.label}</p>
          <p className="mt-0.5 text-[10.5px] leading-snug text-slate-400">
            {SPECIALTY_HINT[specialist.key] ?? "Emergency specialist"}
          </p>
        </div>
        <span
          className="mt-1 size-2 shrink-0 rounded-full"
          style={{ background: color, boxShadow: current === "unknown" ? undefined : `0 0 8px ${color}` }}
        />
      </div>

      {canEdit ? (
        <div
          role="group"
          aria-label={`${specialist.label} availability for emergencies`}
          className="mt-3 grid grid-cols-3 gap-1 rounded-lg border border-white/10 bg-[#06142b]/70 p-0.5"
        >
          {SPECIALIST_OPTIONS.map((o) => {
            const active = current === o.value;
            return (
              <button
                key={o.value}
                type="button"
                disabled={saving !== null}
                onClick={() => pick(o.value)}
                aria-pressed={active}
                className={cn(
                  "whitespace-nowrap rounded-md px-0.5 py-1.5 text-[10px] font-semibold tracking-[-0.01em] transition-colors disabled:opacity-60",
                  active ? "text-white" : "text-slate-400 hover:text-slate-100",
                )}
                style={active ? { background: `${o.color}2e`, color: o.color } : undefined}
              >
                {saving === o.value ? "…" : o.label}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="mt-3">
          <StatusPill color={color} label={SPECIALIST_LABEL[current] ?? current} />
        </div>
      )}

      <p className="mt-2 text-[10px] leading-snug text-slate-500">
        {current === "unknown"
          ? "Not reported — dispatch treats this specialist as unavailable."
          : `Reported ${relativeTime(specialist.reportedAt, nowMs)}`}
      </p>
    </div>
  );
}

function StatusSelect({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="relative shrink-0">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        aria-label={label}
        className="appearance-none rounded-lg border border-white/10 bg-[#0a1c38] py-1.5 pl-2.5 pr-7 text-[11.5px] font-medium text-slate-200 outline-none transition-colors hover:border-blue-400/40 focus:border-blue-400/60 disabled:opacity-60"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} className="bg-[#0a1c38] text-slate-100">
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
    </div>
  );
}

export function HospitalProfileView({
  profile,
  nowIso,
  user,
  isDispatch = false,
}: {
  profile: HospitalProfile;
  nowIso: string;
  user: HospitalPortalUser;
  isDispatch?: boolean;
}) {
  const router = useRouter();
  const { signOut } = useAuthActions();
  const updateResource = useMutation(api.hospitalOps.updateResource);
  const updateStatus = useMutation(api.hospitalOps.updateStatus);
  const updateReceivingStatus = useMutation(api.hospitalOps.updateReceivingStatus);
  const [, startTransition] = useTransition();
  const [menuOpen, setMenuOpen] = useState(false);
  const [section, setSection] = useState("overview");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [now, setNow] = useState(() => new Date(nowIso));

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const id = window.setInterval(tick, 15_000);
    return () => window.clearInterval(id);
  }, []);

  const nowMs = new Date(nowIso).getTime();
  const h = profile.hospital;
  const canEdit = profile.canEdit;
  const readinessLevel = profile.readiness?.level ?? "unknown";
  const meta = READINESS_META[readinessLevel] ?? READINESS_META.unknown;
  const readinessColor = READINESS_COLOR[readinessLevel] ?? "#94a3b8";

  const icu = profile.resources.find((r) => r.key === "icu_bed");
  const ventilator = profile.resources.find((r) => r.key === "ventilator");
  const availableSpecs = profile.specialists.filter((s) => s.status === "available");
  const onCallSpecs = profile.specialists.filter((s) => s.status === "on_call");
  const unavailableSpecs = profile.specialists.filter((s) => s.status === "unavailable");
  const itemCount =
    profile.resources.length + profile.specialists.length + profile.capabilities.length + profile.equipment.length;

  const goTo = (key: string) => {
    setSection(key);
    setMenuOpen(false);
    document.getElementById(key)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  async function handleSignOut() {
    await signOut();
    router.replace("/login");
  }

  async function saveResource(
    resource: HospitalProfile["resources"][number],
    available: number,
    total: number,
  ): Promise<boolean> {
    setBusy(`res:${resource.key}`);
    try {
      await updateResource({
        hospitalId: h.id as Id<"hospitals">,
        resourceKey: resource.key,
        availableCount: available,
        totalCount: total,
      });
      toast.success(`${resource.label} updated`, {
        description: `${available} available of ${total} — recorded with your name and the previous value.`,
      });
      startTransition(() => router.refresh());
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update the count.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function saveStatus(
    kind: "capability" | "specialist" | "equipment",
    key: string,
    label: string,
    status: string,
  ): Promise<boolean> {
    setBusy(`${kind}:${key}`);
    try {
      await updateStatus({
        hospitalId: h.id as Id<"hospitals">,
        kind,
        key,
        status,
      });
      toast.success(`${label} updated`, { description: "Dispatch sees this change immediately." });
      startTransition(() => router.refresh());
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update the status.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function setReceiving(status: string) {
    setBusy("receiving");
    try {
      await updateReceivingStatus({
        hospitalId: h.id as Id<"hospitals">,
        status,
        note: note.trim() || undefined,
      });
      toast.success(`Receiving status set to ${status}`, {
        description: "Dispatch sees this immediately. The change is logged with your name.",
      });
      setNote("");
      startTransition(() => router.refresh());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update receiving status.");
    } finally {
      setBusy(null);
    }
  }

  const roleLabel = (user.primaryRole ?? "hospital team").replace(/_/g, " ");
  const currentReceiving = RECEIVING_OPTIONS.find((o) => o.value === h.receivingStatus);
  const receivingColor = currentReceiving?.color ?? "#94a3b8";

  return (
    <div className="min-h-screen bg-[#050c1a] text-slate-100 selection:bg-blue-600 selection:text-white">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(70%_50%_at_75%_0%,rgba(29,78,216,0.16),transparent_60%),radial-gradient(50%_40%_at_0%_100%,rgba(14,116,144,0.10),transparent_60%)]"
      />

      {/* Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-[248px] flex-col border-r border-white/[0.06] bg-[linear-gradient(180deg,#07152d_0%,#081a36_48%,#0a2246_100%)] transition-transform duration-200 lg:translate-x-0",
          menuOpen ? "translate-x-0" : "-translate-x-full",
        )}
        aria-label="Hospital desk navigation"
      >
        <div className="flex items-center gap-3 px-5 pb-4 pt-6">
          <BrandMark />
          <span className="min-w-0">
            <span
              className="block truncate text-[19px] font-semibold leading-tight tracking-[-0.02em] text-white"
              style={{ fontFamily: "var(--font-sora)" }}
            >
              Golden Hour
            </span>
            <span className="block truncate text-[10.5px] font-medium text-slate-400">Mumbai Emergency Network</span>
          </span>
          <button
            type="button"
            onClick={() => setMenuOpen(false)}
            className="ml-auto rounded-lg p-1.5 text-slate-400 hover:bg-white/5 hover:text-white lg:hidden"
            aria-label="Close menu"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Hospital identity */}
        <div className="mx-3.5 mb-3 rounded-2xl border border-white/[0.08] bg-white/[0.035] px-3.5 py-3">
          <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-blue-300/80">
            <Building2 className="size-3" /> Hospital desk
          </p>
          <p className="mt-1.5 line-clamp-2 text-[12.5px] font-semibold leading-snug text-white">
            {h.shortName ?? h.name}
          </p>
          <p className="mt-0.5 truncate text-[10.5px] text-slate-400">
            {h.locality ?? "Mumbai"}
            {h.wardCode ? ` · Ward ${h.wardCode}` : ""}
          </p>
          <div className="mt-2 flex items-center gap-2">
            <StatusPill color={readinessColor} label={meta.label} />
            <span className="inline-flex items-center gap-1.5 text-[10px] text-slate-400">
              <span className="size-1.5 rounded-full" style={{ background: receivingColor }} />
              {currentReceiving?.label ?? h.receivingStatus}
            </span>
          </div>
        </div>

        <nav className="gh-scroll flex-1 overflow-y-auto px-3.5 pb-3">
          <p className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-500">
            Update readiness
          </p>
          <ul className="space-y-1">
            {NAV.map((item) => {
              const active = section === item.key;
              const Icon = item.icon;
              return (
                <li key={item.key}>
                  <button
                    type="button"
                    onClick={() => goTo(item.key)}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-[12.5px] font-medium transition-colors",
                      active
                        ? "bg-[linear-gradient(90deg,#2563eb,#1d4ed8)] text-white shadow-[0_10px_24px_-8px_rgba(37,99,235,0.75)]"
                        : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-100",
                    )}
                  >
                    <Icon className="size-[17px] shrink-0" strokeWidth={1.9} />
                    <span className="flex-1">{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>

          <p className="mb-1.5 mt-4 px-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-500">
            Network
          </p>
          <ul className="space-y-0.5">
            {isDispatch && (
              <li>
                <Link
                  href="/hospitals"
                  className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-[12px] font-medium text-slate-400 transition-colors hover:bg-white/[0.05] hover:text-slate-100"
                >
                  <Building2 className="size-4 shrink-0" strokeWidth={1.9} />
                  <span className="flex-1">Hospital network</span>
                </Link>
              </li>
            )}
            <li>
              <Link
                href="/pre-alerts"
                className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-[12px] font-medium text-slate-400 transition-colors hover:bg-white/[0.05] hover:text-slate-100"
              >
                <Siren className="size-4 shrink-0" strokeWidth={1.9} />
                <span className="flex-1">Pre-alerts</span>
              </Link>
            </li>
            <li>
              <Link
                href="/case-tracking"
                className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-[12px] font-medium text-slate-400 transition-colors hover:bg-white/[0.05] hover:text-slate-100"
              >
                <Activity className="size-4 shrink-0" strokeWidth={1.9} />
                <span className="flex-1">Case tracking</span>
              </Link>
            </li>
            <li>
              <Link
                href="/public"
                className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-[12px] font-medium text-slate-400 transition-colors hover:bg-white/[0.05] hover:text-slate-100"
              >
                <ArrowUpRight className="size-4 shrink-0" strokeWidth={1.9} />
                <span className="flex-1">Public dashboard</span>
              </Link>
            </li>
          </ul>
        </nav>

        <div className="border-t border-white/[0.06] p-3.5">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#1e3a8a] text-[11px] font-bold text-white">
              {initials(user.fullName ?? user.email ?? "H")}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12px] font-semibold text-slate-100">
                {user.fullName ?? "Hospital team"}
              </span>
              <span className="block truncate text-[10.5px] capitalize text-slate-400">{roleLabel}</span>
            </span>
          </div>
          {user.isDemo && (
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-amber-400/25 bg-amber-400/10 px-2.5 py-1 text-[10px] font-medium text-amber-300">
              <span className="size-1.5 rounded-full bg-amber-400" /> Demo account
            </p>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            className="mt-2.5 flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] text-[12px] font-medium text-slate-200 transition-colors hover:bg-white/[0.09] hover:text-white"
          >
            <LogOut className="size-3.5" /> Sign out
          </button>
        </div>
      </aside>

      {menuOpen && (
        <button
          type="button"
          aria-label="Close menu"
          onClick={() => setMenuOpen(false)}
          className="fixed inset-0 z-40 bg-[#02060f]/70 backdrop-blur-sm lg:hidden"
        />
      )}

      <div className="relative lg:pl-[248px]">
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-white/[0.05] bg-[#050c1a]/85 px-4 backdrop-blur-md lg:px-6">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            className="rounded-lg p-2 text-slate-300 hover:bg-white/5 hover:text-white lg:hidden"
            aria-label="Open menu"
          >
            <Menu className="size-5" />
          </button>
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex items-center gap-2 whitespace-nowrap text-[12.5px] font-medium text-slate-200">
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-50" />
                <span className="relative inline-flex size-2 rounded-full bg-emerald-400" />
              </span>
              <span className="hidden sm:inline">Hospital availability desk</span>
              <span className="sm:hidden">Hospital desk</span>
            </span>
            <span className="hidden h-4 w-px bg-white/10 md:block" />
            <span className="hidden items-center gap-1.5 whitespace-nowrap text-[12px] text-slate-400 md:inline-flex">
              <Clock className="size-3.5" />
              {topbarClock(now)}
            </span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {!canEdit && (
              <span className="hidden items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10.5px] font-medium text-slate-300 sm:inline-flex">
                Read-only view
              </span>
            )}
            <SimulatedBadge className="hidden xl:inline-flex" label="Demo data" />
            <Link
              href="/public"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 text-[12px] font-medium text-slate-200 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              <ArrowUpRight className="size-3.5 text-slate-400" />
              <span className="hidden sm:inline">Public dashboard</span>
              <span className="sm:hidden">Public</span>
            </Link>
          </div>
        </header>

        <main className="mx-auto max-w-[1560px] space-y-4 px-4 py-5 lg:px-6">
          {/* Header / purpose */}
          <section id="overview" className="scroll-mt-24">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-blue-300/80">
                  Hospital availability desk
                </p>
                <h1
                  className="mt-1.5 text-[clamp(24px,3vw,34px)] font-semibold leading-tight tracking-[-0.03em] text-white"
                  style={{ fontFamily: "var(--font-sora)" }}
                >
                  {h.name}
                </h1>
                <p className="mt-2 max-w-3xl text-[13px] leading-relaxed text-slate-400">
                  Keep your emergency readiness current for dispatch. Update ICU beds, ventilators, specialists on
                  duty for emergencies and every facility the network checks — each change is timestamped, attributed
                  to you and visible to dispatchers immediately.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-slate-300">
                    <Building2 className="size-3" /> {h.type.replace("_", " ")}
                  </span>
                  <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-slate-300">
                    {h.locality ?? "Mumbai"}
                    {h.wardCode ? ` · Ward ${h.wardCode}` : ""}
                  </span>
                  <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-slate-300">
                    {itemCount} readiness items
                  </span>
                  <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 capitalize text-slate-300">
                    {h.verification}
                  </span>
                </div>
              </div>
              <div className="flex flex-col items-start gap-1.5 sm:items-end">
                <StatusPill color={readinessColor} label={`Readiness: ${meta.label}`} className="px-2.5 py-1 text-[11.5px]" />
                <p className="text-[10.5px] text-slate-500">
                  {profile.readiness?.lastReportedAt
                    ? `Last report ${relativeTime(profile.readiness.lastReportedAt, nowMs)}`
                    : "No readiness report yet"}
                  {" · "}
                  freshness threshold {h.freshnessMinutes} min
                </p>
              </div>
            </div>
          </section>

          {!canEdit && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-400/25 bg-amber-400/[0.08] px-4 py-3 text-[12px] leading-relaxed text-amber-200/90">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <p>
                Read-only view. Sign in with the hospital team account for this hospital to update beds, specialists
                and receiving status.
              </p>
            </div>
          )}

          {/* KPIs */}
          <section aria-label="Hospital readiness summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              icon={<ShieldCheck />}
              label="Readiness against emergency template"
              value={meta.label}
              valueColor={readinessColor}
              sub={meta.description}
              tone="blue"
            />
            <KpiCard
              icon={<BedDouble />}
              label="ICU beds available"
              value={icu ? `${icu.available ?? 0} / ${icu.total ?? "?"}` : "Not reported"}
              sub={
                ventilator
                  ? `Ventilators ${ventilator.available ?? 0} / ${ventilator.total ?? "?"} available`
                  : "Ventilator count not reported"
              }
              tone="sky"
            />
            <KpiCard
              icon={<Stethoscope />}
              label="Specialists available now"
              value={String(availableSpecs.length)}
              sub={`${onCallSpecs.length} on call · ${unavailableSpecs.length} unavailable · ${profile.specialists.length} specialties`}
              tone="emerald"
            />
            <KpiCard
              icon={<Siren />}
              label="Incoming emergencies"
              value={String(profile.incoming.length)}
              sub={profile.incoming.length ? "Expected or arrived at your hospital" : "No incoming patients right now"}
              tone="rose"
            />
          </section>

          {/* Receiving status + readiness checklist */}
          <section className="grid gap-4 xl:grid-cols-12">
            <Panel className="xl:col-span-7">
              <PanelHeader
                icon={<Radio className="size-4" />}
                title="Receiving status"
                subtitle="What dispatch sees before choosing your hospital — update whenever intake changes"
                action={
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold"
                    style={{ color: receivingColor, background: `${receivingColor}1f` }}
                  >
                    <span className="size-1.5 rounded-full" style={{ background: receivingColor }} />
                    {currentReceiving?.label ?? h.receivingStatus}
                  </span>
                }
              />
              <div className="space-y-3 px-4 pb-4 sm:px-5">
                {canEdit && (
                  <div>
                    <label htmlFor="receiving-note" className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.07em] text-slate-500">
                      Note for dispatch (optional)
                    </label>
                    <input
                      id="receiving-note"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="e.g. ICU full, diverting trauma for 2 hours"
                      className="h-10 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 text-[12.5px] text-slate-100 placeholder:text-slate-500 focus:border-blue-400/60 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                )}
                <div className="grid gap-2 sm:grid-cols-2">
                  {RECEIVING_OPTIONS.map((o) => {
                    const active = h.receivingStatus === o.value;
                    return (
                      <button
                        key={o.value}
                        type="button"
                        disabled={!canEdit || busy === "receiving"}
                        onClick={() => setReceiving(o.value)}
                        aria-pressed={active}
                        className={cn(
                          "flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors disabled:cursor-default",
                          active
                            ? "bg-white/[0.06]"
                            : canEdit
                              ? "border-white/[0.08] bg-white/[0.02] hover:border-white/20 hover:bg-white/[0.05]"
                              : "border-white/[0.06] bg-white/[0.02]",
                        )}
                        style={active ? { borderColor: `${o.color}80` } : undefined}
                      >
                        <span
                          className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border"
                          style={{ borderColor: active ? o.color : "rgba(255,255,255,0.25)" }}
                        >
                          {active && <span className="size-2 rounded-full" style={{ background: o.color }} />}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[12.5px] font-semibold text-slate-100">{o.label}</span>
                          <span className="mt-0.5 block text-[10.5px] leading-snug text-slate-400">{o.desc}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="flex items-start gap-2 text-[10.5px] leading-relaxed text-slate-500">
                  <Clock className="mt-0.5 size-3.5 shrink-0" />
                  Last updated {relativeTime(h.receivingUpdatedAt, nowMs)}
                  {h.receivingNote ? ` · “${h.receivingNote}”` : ""} · every change is logged with your name and the
                  previous value.
                </p>
              </div>
            </Panel>

            <Panel className="xl:col-span-5">
              <PanelHeader
                icon={<ShieldCheck className="size-4" />}
                title="Dispatch readiness checklist"
                subtitle="General emergency requirements checked when matching a case"
              />
              <div className="px-4 pb-4 sm:px-5">
                {!profile.readiness || profile.readiness.items.length === 0 ? (
                  <EmptyNote>No capability data reported yet — dispatch treats unknown items as unavailable.</EmptyNote>
                ) : (
                  <ul className="space-y-1.5">
                    {profile.readiness.items.map((it) => {
                      const ok = it.verdict === "met";
                      const bad = it.verdict === "not_met";
                      const Icon = ok ? CircleCheck : bad ? CircleX : CircleAlert;
                      const color = ok ? "#22c55e" : bad ? "#ef4444" : "#94a3b8";
                      const label =
                        profile.resources.find((r) => r.key === it.key)?.label ??
                        profile.specialists.find((s) => s.key === it.key)?.label ??
                        profile.capabilities.find((c) => c.key === it.key)?.label ??
                        profile.equipment.find((e) => e.key === it.key)?.label ??
                        it.key.replace(/_/g, " ");
                      return (
                        <li
                          key={it.key}
                          className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2"
                        >
                          <span className="inline-flex min-w-0 items-center gap-2 text-[12px] font-medium text-slate-200">
                            <Icon className="size-4 shrink-0" style={{ color }} />
                            <span className="truncate">{label}</span>
                          </span>
                          <span
                            className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize"
                            style={{ color, background: `${color}1f` }}
                          >
                            {it.verdict.replace("_", " ")}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <p className="mt-3 text-[10.5px] leading-relaxed text-slate-500">
                  Unknown or stale items are never treated as available. Update the matching bed, specialist or
                  facility below to refresh this checklist.
                </p>
              </div>
            </Panel>
          </section>

          {/* Beds & ventilators */}
          <section id="beds" className="scroll-mt-24">
            <Panel>
              <PanelHeader
                icon={<BedDouble className="size-4" />}
                title="Beds & ventilators"
                subtitle="Report what is free right now — dispatch treats unreported or stale counts as unknown"
                action={
                  <span className="hidden items-center gap-1.5 text-[10.5px] text-slate-500 sm:inline-flex">
                    <Clock className="size-3.5" /> Updated counts reset the readiness clock
                  </span>
                }
              />
              <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2 sm:px-5 xl:grid-cols-5">
                {profile.resources.map((r) => (
                  <ResourceCard
                    key={`${r.key}:${r.reportedAt ?? ""}`}
                    resource={r}
                    canEdit={canEdit}
                    nowMs={nowMs}
                    onSave={(a, t) => saveResource(r, a, t)}
                  />
                ))}
                {profile.resources.length === 0 && (
                  <div className="sm:col-span-2 xl:col-span-5">
                    <EmptyNote>No bed counts are configured for this hospital.</EmptyNote>
                  </div>
                )}
              </div>
            </Panel>
          </section>

          {/* Specialists on duty */}
          <section id="specialists" className="scroll-mt-24">
            <Panel>
              <PanelHeader
                icon={<Stethoscope className="size-4" />}
                title="Specialists on duty for emergencies"
                subtitle="Tell dispatch which emergency specialists can see a patient right now"
                action={
                  <span className="hidden items-center gap-2 text-[10.5px] text-slate-400 md:inline-flex">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="size-1.5 rounded-full bg-emerald-400" /> {availableSpecs.length} available
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="size-1.5 rounded-full bg-amber-400" /> {onCallSpecs.length} on call
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="size-1.5 rounded-full bg-rose-400" /> {unavailableSpecs.length} unavailable
                    </span>
                  </span>
                }
              />
              <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2 sm:px-5 xl:grid-cols-4 2xl:grid-cols-5">
                {profile.specialists.map((s) => (
                  <SpecialistCard
                    key={`${s.key}:${s.reportedAt ?? ""}`}
                    specialist={s}
                    canEdit={canEdit}
                    nowMs={nowMs}
                    onStatus={(status) => saveStatus("specialist", s.key, s.label, status)}
                  />
                ))}
                {profile.specialists.length === 0 && (
                  <div className="sm:col-span-2 xl:col-span-5">
                    <EmptyNote>No specialist roles are configured for this hospital.</EmptyNote>
                  </div>
                )}
              </div>
            </Panel>
          </section>

          {/* Facilities & equipment */}
          <section id="capabilities" className="grid scroll-mt-24 gap-4 xl:grid-cols-12">
            <Panel className="xl:col-span-8">
              <PanelHeader
                icon={<Building2 className="size-4" />}
                title="Emergency facilities & capabilities"
                subtitle="What your hospital can actually accept and treat right now"
              />
              <ul className="grid gap-2 px-4 pb-4 sm:grid-cols-2 sm:px-5">
                {profile.capabilities.map((c) => {
                  const color = FACILITY_COLOR[c.status] ?? "#94a3b8";
                  return (
                    <li
                      key={c.key}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5"
                    >
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <span className="size-1.5 shrink-0 rounded-full" style={{ background: color }} />
                        <span className="truncate text-[12px] font-medium text-slate-200">{c.label}</span>
                      </span>
                      {canEdit ? (
                        <StatusSelect
                          value={c.status}
                          options={FACILITY_OPTIONS}
                          label={`${c.label} status`}
                          disabled={busy === `capability:${c.key}`}
                          onChange={(status) => saveStatus("capability", c.key, c.label, status)}
                        />
                      ) : (
                        <StatusPill color={color} label={c.status} />
                      )}
                    </li>
                  );
                })}
                {profile.capabilities.length === 0 && (
                  <li className="sm:col-span-2">
                    <EmptyNote>No facilities are configured for this hospital.</EmptyNote>
                  </li>
                )}
              </ul>
            </Panel>

            <Panel className="xl:col-span-4">
              <PanelHeader
                icon={<Wrench className="size-4" />}
                title="Emergency equipment"
                subtitle="Operational status of critical devices"
              />
              <ul className="space-y-2 px-4 pb-4 sm:px-5">
                {profile.equipment.map((e) => {
                  const color = EQUIPMENT_COLOR[e.status] ?? "#94a3b8";
                  return (
                    <li
                      key={e.key}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5"
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-2 text-[12px] font-medium text-slate-200">
                          <span className="size-1.5 shrink-0 rounded-full" style={{ background: color }} />
                          <span className="truncate">{e.label}</span>
                        </span>
                        <span className="mt-0.5 block pl-3.5 text-[10.5px] text-slate-500">
                          {e.available ?? "?"} available · reported {relativeTime(e.reportedAt, nowMs)}
                        </span>
                      </span>
                      {canEdit ? (
                        <StatusSelect
                          value={e.status}
                          options={EQUIPMENT_OPTIONS}
                          label={`${e.label} status`}
                          disabled={busy === `equipment:${e.key}`}
                          onChange={(status) => saveStatus("equipment", e.key, e.label, status)}
                        />
                      ) : (
                        <StatusPill color={color} label={e.status} />
                      )}
                    </li>
                  );
                })}
                {profile.equipment.length === 0 && (
                  <li>
                    <EmptyNote>No equipment is configured for this hospital.</EmptyNote>
                  </li>
                )}
              </ul>
            </Panel>
          </section>

          {/* Incoming emergencies */}
          <section id="incoming" className="scroll-mt-24">
            <Panel>
              <PanelHeader
                icon={<Siren className="size-4" />}
                title="Incoming emergencies"
                subtitle="Cases routed to your hospital by dispatch — keep beds and specialists current for these"
                action={
                  <Link
                    href="/pre-alerts"
                    className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-blue-400 transition-colors hover:text-blue-300"
                  >
                    Pre-alerts desk <ArrowUpRight className="size-3.5" />
                  </Link>
                }
              />
              <div className="px-4 pb-4 sm:px-5">
                {profile.incoming.length === 0 ? (
                  <EmptyNote>
                    No incoming patients right now. New cases appear here as soon as dispatch routes them to your
                    hospital.
                  </EmptyNote>
                ) : (
                  <ul className="space-y-2">
                    {profile.incoming.map((i) => (
                      <li
                        key={i.caseId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3.5 py-3"
                      >
                        <div className="min-w-0">
                          <Link
                            href={`/emergencies/${i.caseId}`}
                            className="font-mono text-[12px] font-semibold text-slate-100 hover:text-blue-300 hover:underline"
                          >
                            {i.caseNumber}
                          </Link>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            {categoryMeta(i.category).label} · {i.status.replace(/_/g, " ")} · ETA {clockTime(i.etaAt)}
                          </p>
                        </div>
                        <span className="rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[10.5px] font-medium capitalize text-slate-200">
                          Pre-alert {i.preAlertStatus ?? "not sent"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Panel>
          </section>

          {/* History */}
          <section id="history" className="grid scroll-mt-24 gap-4 xl:grid-cols-12">
            <Panel className="xl:col-span-7">
              <PanelHeader
                icon={<History className="size-4" />}
                title="Change log"
                subtitle="Who changed what, when, and from what value — last 25 updates"
              />
              <div className="px-4 pb-4 sm:px-5">
                {profile.history.length === 0 ? (
                  <EmptyNote>No changes recorded yet. Updates to beds, specialists and facilities appear here.</EmptyNote>
                ) : (
                  <ul className="gh-scroll max-h-[320px] space-y-2 overflow-y-auto pr-1">
                    {profile.history.map((e) => (
                      <li key={e.id} className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5">
                        <p className="text-[12px] font-medium text-slate-100">
                          {e.itemKey.replace(/_/g, " ")}{" "}
                          <span className="font-normal text-slate-500">· {e.table.replace("hospital_", "")}</span>
                        </p>
                        <p className="mt-0.5 text-[10.5px] text-slate-400">
                          {clockTime(e.changedAt)} · {e.changedBy ?? "system"} · {e.reason ?? "update"}
                        </p>
                        <p className="mt-1 font-mono text-[10px] leading-relaxed text-slate-500">
                          {JSON.stringify(e.oldValue)} → {JSON.stringify(e.newValue)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Panel>

            <Panel className="xl:col-span-5">
              <PanelHeader
                icon={<Activity className="size-4" />}
                title="Readiness snapshots"
                subtitle="Scheduled captures (about every 30 minutes)"
              />
              <div className="px-4 pb-4 sm:px-5">
                {profile.snapshots.length === 0 ? (
                  <EmptyNote>No snapshots yet — they are captured by the scheduled job.</EmptyNote>
                ) : (
                  <ul className="gh-scroll max-h-[320px] space-y-1.5 overflow-y-auto pr-1">
                    {profile.snapshots.map((s) => {
                      const sm = READINESS_META[s.level] ?? READINESS_META.unknown;
                      return (
                        <li
                          key={s.capturedAt}
                          className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2"
                        >
                          <span className="text-[11.5px] tabular-nums text-slate-400">{clockTime(s.capturedAt)}</span>
                          <span className="text-[11.5px] text-slate-200">
                            ICU {s.icuAvailable ?? "?"} · {s.specialists ?? "?"} specialists
                          </span>
                          <StatusPill color={READINESS_COLOR[s.level] ?? "#94a3b8"} label={sm.label} />
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </Panel>
          </section>

          {/* Provenance footer */}
          <footer className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.07] bg-white/[0.025] px-4 py-3 text-[10.5px] leading-relaxed text-slate-500">
            <p className="max-w-3xl">
              Hospital names and coordinates are real OpenStreetMap data. Capacity, specialist and equipment values
              are simulated for this demonstration until your team updates them. Every change is logged with your name
              and the previous value.
            </p>
            <p className="flex items-center gap-2 whitespace-nowrap">
              <span>Feed: {h.feedType.replace("_", " ")}</span>
              <span>·</span>
              <span>Source: {h.sourceName ?? "—"}</span>
            </p>
          </footer>
        </main>
      </div>

      <style jsx global>{`
        .gh-scroll::-webkit-scrollbar {
          width: 6px;
          height: 6px;
        }
        .gh-scroll::-webkit-scrollbar-thumb {
          background: rgba(148, 163, 184, 0.28);
          border-radius: 999px;
        }
        .gh-scroll::-webkit-scrollbar-track {
          background: transparent;
        }
        .gh-scroll {
          scrollbar-width: thin;
          scrollbar-color: rgba(148, 163, 184, 0.28) transparent;
        }
      `}</style>
    </div>
  );
}
