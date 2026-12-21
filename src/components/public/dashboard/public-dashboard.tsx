"use client";

import { useState } from "react";
import {
  Activity,
  Ambulance,
  ArrowRight,
  BarChart3,
  BedSingle,
  Bell,
  Building2,
  ChevronDown,
  Clock,
  Hospital,
  House,
  MapPin,
  Maximize2,
  Plus,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { LiveMapOverlay } from "@/components/public/live-map-overlay";
import { LiveNavMap } from "@/components/public/live-nav-map";
import { cn } from "@/lib/utils";

/**
 * Public network dashboard — single self-contained component (presentation
 * sample data mirroring the approved mock-up; wire to live queries later).
 */

const CARD =
  "relative overflow-hidden rounded-[18px] border border-white/[0.07] bg-[linear-gradient(152deg,rgba(23,40,69,0.9)_0%,rgba(14,27,50,0.94)_52%,rgba(11,22,41,0.97)_100%)] shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.04)]";

const NAV: Array<{ key: string; label: string; icon: LucideIcon; active?: boolean; badge?: string }> = [
  { key: "dashboard", label: "Dashboard", icon: House, active: true },
  { key: "live-map", label: "Live Map", icon: MapPin },
  { key: "hospitals", label: "Hospitals", icon: Building2 },
  { key: "pre-alerts", label: "Pre-Alerts", icon: Bell, badge: "3" },
  { key: "analytics", label: "Analytics", icon: BarChart3 },
  { key: "settings", label: "Settings", icon: Settings },
];

const KPIS = [
  {
    label: "Active Emergencies",
    value: "12",
    delta: { text: "+2", tone: "text-[#fb7185]", down: false },
    spark: "#fb7185",
    sparkId: "pd-spark-rose",
    sparkPath:
      "M2 42 C 18 34 30 50 48 44 S 72 28 92 38 S 116 54 138 40 S 164 22 184 32 S 206 44 218 24",
    glow: "bg-[radial-gradient(120%_150%_at_0%_50%,rgba(244,63,94,0.18),transparent_58%)]",
  },
  {
    label: "Ambulances Active",
    value: "18",
    delta: { text: "+1", tone: "text-[#60a5fa]", down: false },
    spark: "#3b82f6",
    sparkId: "pd-spark-blue",
    sparkPath:
      "M2 52 C 18 48 28 56 46 48 S 72 38 92 44 S 114 40 132 26 S 152 14 170 22 S 194 12 218 6",
    glow: "bg-[radial-gradient(120%_150%_at_0%_50%,rgba(59,130,246,0.2),transparent_58%)]",
  },
  {
    label: "Hospitals Available",
    value: "28",
    suffix: "/ 34",
    pill: "82%",
    spark: "#34d399",
    sparkId: "pd-spark-emerald",
    sparkPath:
      "M2 52 C 22 52 36 50 54 44 S 82 42 104 36 S 130 20 152 26 S 178 38 194 32 S 210 24 218 20",
    glow: "bg-[radial-gradient(120%_150%_at_0%_50%,rgba(45,212,191,0.16),transparent_58%)]",
  },
  {
    label: "Avg Response Time",
    value: "4.8",
    suffix: "min",
    delta: { text: "-12%", tone: "text-[#34d399]", down: true },
    spark: "#60a5fa",
    sparkId: "pd-spark-sky",
    sparkPath:
      "M2 52 C 22 50 36 44 56 46 S 86 40 106 30 S 132 26 150 16 S 176 14 192 24 S 208 36 218 28",
    glow: "bg-[radial-gradient(120%_150%_at_0%_50%,rgba(56,189,248,0.16),transparent_58%)]",
  },
] as const;

const NETWORK = [
  {
    name: "KEM Hospital",
    kind: "Multi-Speciality",
    status: "Ready",
    beds: "24 / 120",
    tile: "bg-[linear-gradient(140deg,#64a8ff,#2f6fe0)] shadow-[0_8px_18px_-8px_rgba(59,130,246,0.9)]",
  },
  {
    name: "Tata Memorial Centre",
    kind: "Specialty",
    status: "Ready",
    beds: "18 / 60",
    tile: "bg-[linear-gradient(140deg,#5a9bff,#2b62d9)] shadow-[0_8px_18px_-8px_rgba(59,130,246,0.9)]",
  },
  {
    name: "Lilavati Hospital",
    kind: "Multi-Speciality",
    status: "Limited",
    beds: "12 / 80",
    tile: "bg-[linear-gradient(140deg,#f3b54e,#d98a25)] shadow-[0_8px_18px_-8px_rgba(245,158,11,0.85)]",
  },
  {
    name: "Sion Hospital",
    kind: "General",
    status: "Ready",
    beds: "40 / 100",
    tile: "bg-[linear-gradient(140deg,#45d68c,#1ca865)] shadow-[0_8px_18px_-8px_rgba(52,211,153,0.85)]",
  },
  {
    name: "Breach Candy Hospital",
    kind: "Multi-Speciality",
    status: "Ready",
    beds: "22 / 90",
    tile: "bg-[linear-gradient(140deg,#64a8ff,#2f6fe0)] shadow-[0_8px_18px_-8px_rgba(59,130,246,0.9)]",
  },
] as const;

const HOSPITAL_TYPES = [
  { label: "Multi-Speciality", pct: 38, color: "#3b82f6" },
  { label: "General", pct: 32, color: "#34d399" },
  { label: "Specialty", pct: 18, color: "#8b7cf6" },
  { label: "Trauma Centre", pct: 12, color: "#f59e0b" },
] as const;

const ACTIVITY = [
  { time: "14:32", color: "#fb7185", title: "New Emergency – Cardiac Arrest", sub: "Near Dadar" },
  { time: "14:28", color: "#3b82f6", title: "Ambulance Dispatched – MH-17" },
  { time: "14:25", color: "#34d399", title: "Hospital Pre-Alert Sent – KEM Hospital" },
  { time: "14:20", color: "#f59e0b", title: "Case Resolved – Patient Admitted" },
] as const;




const INCIDENTS_LINE =
  "M46.0,91.7 C50.9,90.8 65.4,88.0 75.1,86.2 C84.8,84.3 94.5,82.8 104.2,80.7 C114.0,78.5 123.7,75.5 133.4,73.3 C143.1,71.2 152.8,68.1 162.5,67.8 C172.2,67.5 181.9,71.2 191.6,71.5 C201.3,71.8 211.0,72.1 220.8,69.7 C230.5,67.2 240.2,59.3 249.9,56.8 C259.6,54.4 269.3,53.5 279.0,55.0 C288.7,56.5 298.4,63.2 308.1,66.0 C317.8,68.8 327.5,71.5 337.2,71.5 C347.0,71.5 356.7,67.8 366.4,66.0 C376.1,64.2 385.8,59.0 395.5,60.5 C405.2,62.0 414.9,71.5 424.6,75.2 C434.3,78.8 444.0,81.9 453.8,82.5 C463.5,83.1 473.2,79.8 482.9,78.8 C492.6,77.9 507.1,77.3 512.0,77.0";
const RESOLVED_LINE =
  "M46.0,102.7 C50.9,101.8 65.4,97.8 75.1,97.2 C84.8,96.6 94.5,99.6 104.2,99.0 C114.0,98.4 123.7,94.7 133.4,93.5 C143.1,92.3 152.8,92.9 162.5,91.7 C172.2,90.4 181.9,85.9 191.6,86.2 C201.3,86.5 211.0,90.4 220.8,93.5 C230.5,96.6 240.2,103.3 249.9,104.5 C259.6,105.7 269.3,103.3 279.0,100.8 C288.7,98.4 298.4,92.9 308.1,89.8 C317.8,86.8 327.5,84.9 337.2,82.5 C347.0,80.1 356.7,74.9 366.4,75.2 C376.1,75.5 385.8,81.3 395.5,84.3 C405.2,87.4 414.9,90.4 424.6,93.5 C434.3,96.6 444.0,101.4 453.8,102.7 C463.5,103.9 473.2,102.7 482.9,100.8 C492.6,99.0 507.1,93.2 512.0,91.7";
const INCIDENTS_AREA = `${INCIDENTS_LINE} L512,132 L46,132 Z`;
const RESOLVED_AREA = `${RESOLVED_LINE} L512,132 L46,132 Z`;

const DONUT_R = 52;
const DONUT_C = 2 * Math.PI * DONUT_R;
const DONUT_GAP = 6.5;
let donutCursor = 0;
const DONUT_ARCS = HOSPITAL_TYPES.map((t) => {
  const arc = {
    ...t,
    length: ((t.pct - DONUT_GAP) / 100) * DONUT_C,
    offset: -((donutCursor + DONUT_GAP / 2) / 100) * DONUT_C,
  };
  donutCursor += t.pct;
  return arc;
});

function formatIst(iso?: string) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Asia/Kolkata",
  }).formatToParts(d);
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${pick("weekday")}, ${pick("day")} ${pick("month")} ${pick("year")} • ${pick("hour")}:${pick("minute")}`;
}

function Logo() {
  return (
    <svg viewBox="0 0 56 46" className="h-[42px] w-[52px] shrink-0 drop-shadow-[0_0_14px_rgba(59,130,246,0.55)]" aria-hidden="true">
      <defs>
        <linearGradient id="pd-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#6eb6ff" />
          <stop offset="100%" stopColor="#1f5fdc" />
        </linearGradient>
      </defs>
      <rect x="19" y="2" width="18" height="42" rx="4" fill="url(#pd-logo)" />
      <rect x="7" y="14" width="42" height="18" rx="4" fill="url(#pd-logo)" />
      <path d="M5 23h10l4-7 5 14 4-10 3 3h20" fill="none" stroke="#eaf4ff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function WarningIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-[34px] drop-shadow-[0_0_10px_rgba(251,113,133,0.55)]" aria-hidden="true">
      <path d="M10.3 3.8a2 2 0 0 1 3.4 0l8 13.8a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3l8-13.8Z" fill="#fb7185" />
      <path d="M12 9.2v3.6" stroke="#2b1020" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="12" cy="16.4" r="1.25" fill="#2b1020" />
    </svg>
  );
}

function TrendArrow({ down }: { down?: boolean }) {
  return (
    <svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {down ? <path d="M6 2v8M2.5 6.5 6 10l3.5-3.5" /> : <path d="M6 10V2M2.5 5.5 6 2l3.5 3.5" />}
    </svg>
  );
}

function KpiIcon({ index }: { index: number }) {
  if (index === 0) {
    return (
      <span className="grid size-[54px] shrink-0 place-items-center rounded-[16px] bg-[#3b1322]/70">
        <WarningIcon />
      </span>
    );
  }
  if (index === 1) {
    return (
      <span className="grid size-[54px] shrink-0 place-items-center rounded-[16px] bg-[#13305b]/70 text-[#5aa7ff]">
        <Ambulance className="size-[34px] drop-shadow-[0_0_10px_rgba(96,165,250,0.5)]" strokeWidth={1.9} aria-hidden="true" />
      </span>
    );
  }
  if (index === 2) {
    return (
      <span className="grid size-[54px] shrink-0 place-items-center rounded-[16px] bg-[#0f3346]/70 text-[#67c6e3]">
        <Hospital className="size-[32px] drop-shadow-[0_0_10px_rgba(56,189,248,0.45)]" strokeWidth={1.9} aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className="grid size-[54px] shrink-0 place-items-center rounded-full bg-[linear-gradient(140deg,#4d9aff,#2260e0)] text-white shadow-[0_10px_26px_-8px_rgba(59,130,246,0.85)]">
      <Clock className="size-[30px]" strokeWidth={2.2} aria-hidden="true" />
    </span>
  );
}

export function PublicDashboard({ now }: { now?: string }) {
  const clock = formatIst(now);
  const [liveMapOpen, setLiveMapOpen] = useState(false);

  return (
    <div
      className="relative isolate min-h-screen overflow-x-hidden bg-[#040c1b] font-sans text-[#e7eefb] antialiased"
      style={{ colorScheme: "dark" }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(1100px_520px_at_14%_0%,#0f274b_0%,transparent_58%),radial-gradient(1000px_560px_at_78%_6%,#0c2344_0%,transparent_55%),linear-gradient(180deg,#071428_0%,#040d1c_55%,#030a17_100%)]"
      />

      <div className="mx-auto flex min-h-screen w-full max-w-[1720px]">
        {/* Sidebar */}
        <aside className="sticky top-0 hidden h-screen w-[236px] shrink-0 flex-col overflow-hidden border-r border-white/[0.06] bg-[linear-gradient(180deg,#0d2141_0%,#0c1a34_46%,#0b1933_100%)] lg:flex">
          <div className="relative z-10 px-6 pt-6">
            <div className="flex items-center gap-2.5">
              <Logo />
              <span className="text-[25px] font-semibold leading-none tracking-[-0.02em] text-white">Hospito</span>
            </div>
            <p className="mt-1 text-[10.5px] font-medium tracking-[0.02em] text-[#86a1c8]">
              Mumbai <span className="mx-1 text-[#5d7699]">·</span> Emergency Network
            </p>
          </div>

          <nav aria-label="Dashboard sections" className="relative z-10 mt-7 space-y-1.5 px-3">
            {NAV.map((item) =>
              item.active ? (
                <a
                  key={item.key}
                  href="/public"
                  aria-current="page"
                  className="flex h-[44px] items-center gap-3 rounded-[13px] border border-[#6ea8ff]/35 bg-[linear-gradient(100deg,#2f6fce_0%,#2959b5_55%,#1c3f85_100%)] px-4 text-[13.5px] font-semibold text-white shadow-[0_12px_28px_-12px_rgba(59,130,246,0.85),inset_0_1px_0_rgba(255,255,255,0.18)]"
                >
                  <item.icon className="size-[19px] shrink-0" fill="currentColor" strokeWidth={1.2} aria-hidden="true" />
                  {item.label}
                </a>
              ) : item.key === "live-map" ? (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setLiveMapOpen(true)}
                  className="flex h-[44px] w-full items-center gap-3 rounded-[13px] px-4 text-left text-[13.5px] font-medium text-[#8fa5c6] transition-colors hover:bg-white/[0.07] hover:text-white"
                >
                  <item.icon className="size-[19px] shrink-0 text-[#7f97ba]" strokeWidth={1.9} aria-hidden="true" />
                  {item.label}
                  <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-sky-400/30 bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-sky-200">
                    3D Live
                  </span>
                </button>
              ) : (
                <span
                  key={item.key}
                  aria-disabled="true"
                  title="Coming soon"
                  className="flex h-[44px] cursor-default items-center gap-3 rounded-[13px] px-4 text-[13.5px] font-medium text-[#8fa5c6]"
                >
                  <item.icon className="size-[19px] shrink-0 text-[#7f97ba]" strokeWidth={1.9} aria-hidden="true" />
                  {item.label}
                  {item.badge && (
                    <span className="ml-auto grid size-[18px] place-items-center rounded-full bg-[#e84855] text-[10px] font-bold leading-none text-white shadow-[0_0_12px_rgba(232,72,85,0.55)]">
                      {item.badge}
                    </span>
                  )}
                </span>
              ),
            )}
          </nav>

          {/* Gateway of India photo + Mumbai card */}
          <div className="relative mt-auto shrink-0">
            <div className="relative h-[clamp(190px,27vh,250px)] w-full overflow-hidden">
              <img
                src="/public-dashboard-gateway.jpg"
                alt="Gateway of India, Mumbai, tinted blue"
                className="absolute inset-0 h-full w-full object-cover object-center brightness-110"
                loading="lazy"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-[linear-gradient(180deg,#0c1b36_0%,rgba(12,27,54,0.28)_16%,rgba(10,24,49,0.02)_42%,rgba(8,21,44,0.38)_82%,rgba(10,25,51,0.85)_100%)]"
              />
            </div>
            <div className="relative z-10 mx-4 -mt-9 rounded-[14px] border border-white/10 bg-[#0f2447]/70 px-3.5 py-3 shadow-[0_12px_30px_-12px_rgba(0,0,0,0.7)] backdrop-blur-md">
              <p className="text-[15px] font-semibold leading-tight text-white">Mumbai</p>
              <p className="mt-0.5 text-[11px] text-[#a9c0de]">Emergency Network</p>
              <p className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-[#cfe0f4]">
                <span className="size-2 rounded-full bg-[#34d399] shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                Live
              </p>
            </div>
            <div className="relative h-[clamp(70px,13vh,112px)] w-full">
              <svg
                viewBox="0 0 236 120"
                preserveAspectRatio="none"
                className="absolute inset-0 h-full w-full"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="pd-wave" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#1d4a8c" stopOpacity="0.5" />
                    <stop offset="100%" stopColor="#07142b" stopOpacity="0.9" />
                  </linearGradient>
                </defs>
                <path d="M0 42 C 48 12 92 62 140 38 S 208 16 236 36 V120 H0Z" fill="url(#pd-wave)" />
                <path d="M0 70 C 50 42 96 86 148 62 S 210 46 236 62 V120 H0Z" fill="#0b1e3d" opacity="0.85" />
              </svg>
            </div>
          </div>
        </aside>

        {/* Main */}
        <div className="flex min-w-0 flex-1 flex-col px-4 pb-5 pt-4 sm:px-5">
          <header className="mb-4 flex h-11 shrink-0 items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex items-center gap-2 lg:hidden">
                <span className="scale-75 origin-left">
                  <Logo />
                </span>
                <span className="-ml-3 text-[17px] font-semibold text-white">Hospito</span>
              </span>
              <span className="hidden items-center gap-2 text-[12.5px] font-medium text-[#d6e2f4] sm:flex">
                <span className="relative flex size-2">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-[#34d399] opacity-50" />
                  <span className="relative inline-flex size-2 rounded-full bg-[#34d399]" />
                </span>
                All Systems Operational
              </span>
              <span className="hidden h-4 w-px bg-white/10 lg:block" />
              <span className="hidden items-center gap-1.5 text-[12.5px] text-[#93a6c4] lg:flex">
                <Clock className="size-3.5" strokeWidth={2} aria-hidden="true" />
                <time dateTime={now}>{clock}</time>
              </span>
            </div>

            <div className="flex items-center gap-3">
              <span className="relative grid size-9 place-items-center text-[#a7bad6]" role="img" aria-label="3 unread alerts">
                <Bell className="size-[19px]" strokeWidth={1.9} aria-hidden="true" />
                <span className="absolute right-0.5 top-0.5 grid size-[17px] place-items-center rounded-full bg-[#e84855] text-[9.5px] font-bold leading-none text-white ring-2 ring-[#07162c]">
                  3
                </span>
              </span>
              <span className="flex items-center gap-1.5" aria-label="Account">
                <span className="grid size-10 place-items-center rounded-full border border-white/15 bg-[linear-gradient(145deg,#243b60,#13243f)] text-[12.5px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
                  DS
                </span>
                <ChevronDown className="size-3.5 text-[#8fa5c6]" aria-hidden="true" />
              </span>
            </div>
          </header>

          <main className="flex flex-1 flex-col gap-4">
            <h1 className="sr-only">Hospito public dashboard — Mumbai Emergency Network</h1>

            {/* KPI cards */}
            <section aria-label="Network overview" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {KPIS.map((k, i) => (
                <article key={k.label} className={cn(CARD, "flex h-[114px] items-center gap-3.5 px-4")}>
                  <div aria-hidden="true" className={cn("pointer-events-none absolute inset-0", k.glow)} />
                  <KpiIcon index={i} />
                  <div className="relative min-w-0 flex-1">
                    <p className="truncate text-[12.5px] font-medium text-[#9fb3d1]">{k.label}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1">
                      <span className="text-[29px] font-semibold leading-none tracking-[-0.02em] text-white tabular-nums">
                        {k.value}
                      </span>
                      {"suffix" in k && <span className="text-[15px] font-medium leading-none text-[#c6d5ea]">{k.suffix}</span>}
                      {"delta" in k && (
                        <span className={cn("ml-1 flex items-center gap-0.5 text-[11px] font-semibold leading-none", k.delta.tone)}>
                          <TrendArrow down={k.delta.down} />
                          {k.delta.text}
                        </span>
                      )}
                      {"pill" in k && (
                        <span className="ml-2 rounded-full border border-[#1f6b53] bg-[#103a2e] px-2 py-[3px] text-[10px] font-bold leading-none text-[#4ade80]">
                          {k.pill}
                        </span>
                      )}
                    </div>
                  </div>
                  <svg
                    viewBox="0 0 220 64"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-0 right-0 h-[42px] w-[34%] opacity-90"
                  >
                    <defs>
                      <linearGradient id={k.sparkId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={k.spark} stopOpacity="0.35" />
                        <stop offset="100%" stopColor={k.spark} stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    <path d={`${k.sparkPath} L220 64 L0 64 Z`} fill={`url(#${k.sparkId})`} />
                    <path d={k.sparkPath} fill="none" stroke={k.spark} strokeWidth="1.8" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                  </svg>
                </article>
              ))}
            </section>

            {/* Map, hospital network, stats, analytics, activity */}
            <section className="grid flex-1 grid-cols-1 gap-4 xl:grid-cols-12">
              {/* Live map */}
              <article className={cn(CARD, "flex min-h-[390px] flex-col xl:col-span-8")}>
                <header className="flex h-[54px] shrink-0 items-center justify-between gap-3 px-4">
                  <h2 className="flex min-w-0 items-center gap-2 text-[15px] font-semibold tracking-[-0.005em] text-white">
                    <MapPin className="size-[18px] shrink-0 text-[#3b82f6]" fill="#3b82f6" strokeWidth={1.6} aria-hidden="true" />
                    <span className="truncate">Live Ambulance Tracking – Mumbai</span>
                  </h2>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="hidden items-center gap-1.5 rounded-full border border-white/10 bg-[#0a1b34]/70 px-3 py-[5px] text-[11px] font-medium text-[#d3e1f4] sm:flex">
                      <span className="size-1.5 rounded-full bg-[#34d399] shadow-[0_0_6px_rgba(52,211,153,0.9)]" />
                      Real-Time
                      <ChevronDown className="size-3.5 text-[#8fa5c6]" aria-hidden="true" />
                    </span>
                    <button
                      type="button"
                      onClick={() => setLiveMapOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#6ea8ff]/40 bg-[#2f6fce]/30 px-3 py-[5px] text-[11px] font-semibold text-white transition-colors hover:bg-[#2f6fce]/50"
                    >
                      <Maximize2 className="size-3.5" aria-hidden="true" />
                      Full Map
                    </button>
                  </div>
                </header>

                <div className="relative min-h-[360px] flex-1 overflow-hidden">
                  <LiveNavMap className="absolute inset-0" onExpand={() => setLiveMapOpen(true)} />
                </div>
              </article>

              {/* Hospital network */}
              <article className={cn(CARD, "flex flex-col xl:col-span-4")}>
                <header className="flex items-center justify-between gap-2 px-4 pb-1 pt-4">
                  <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.005em] text-white">
                    <span className="grid size-6 place-items-center rounded-lg bg-[#3b82f6]/20 text-[#60a5fa]">
                      <Hospital className="size-4" strokeWidth={2} aria-hidden="true" />
                    </span>
                    Hospital Network
                  </h2>
                  <span className="flex items-center gap-1 text-[11.5px] font-medium text-[#4f95f5]">
                    View All <ArrowRight className="size-3.5" aria-hidden="true" />
                  </span>
                </header>
                <ul className="flex flex-1 flex-col justify-around px-4 pb-2 pt-1">
                  {NETWORK.map((h) => {
                    const limited = h.status === "Limited";
                    return (
                      <li key={h.name} className="flex items-center gap-2.5 py-[9px]">
                        <span className={cn("grid size-[34px] shrink-0 place-items-center rounded-[10px] text-white", h.tile)}>
                          <Plus className="size-[18px]" strokeWidth={3} aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-semibold leading-tight text-white" title={h.name}>
                            {h.name}
                          </p>
                          <p className="mt-0.5 truncate text-[11px] leading-tight text-[#8ea3c2]">{h.kind}</p>
                        </div>
                        <span
                          className={cn(
                            "flex shrink-0 items-center gap-1.5 text-[11.5px] font-medium",
                            limited ? "text-[#fbbf24]" : "text-[#34d399]",
                          )}
                        >
                          <span className={cn("size-2 rounded-full", limited ? "bg-[#fbbf24]" : "bg-[#34d399]")} />
                          {h.status}
                        </span>
                        <span className="flex w-[70px] shrink-0 items-center justify-end gap-1.5 text-[11.5px] font-semibold text-[#dbe7f7] tabular-nums">
                          {h.beds}
                          <BedSingle className="size-3.5 text-[#7ea3d1]" strokeWidth={1.9} aria-hidden="true" />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </article>

              {/* Hospital types */}
              <article className={cn(CARD, "flex flex-col px-4 pb-3 pt-4 2xl:pb-4 xl:col-span-3")}>
                <h2 className="text-[15px] font-semibold tracking-[-0.005em] text-white">Hospital Types</h2>
                <div className="mt-2 flex flex-1 flex-col items-center justify-center gap-2 2xl:mt-3 2xl:flex-row 2xl:gap-4">
                  <div className="relative size-[112px] shrink-0 2xl:size-[132px]">
                    <svg viewBox="0 0 140 140" className="size-full" aria-hidden="true">
                      <circle cx="70" cy="70" r={DONUT_R} fill="none" stroke="#ffffff" strokeOpacity="0.06" strokeWidth="17" />
                      <g transform="rotate(-90 70 70)">
                        {DONUT_ARCS.map((a) => (
                          <circle
                            key={a.label}
                            cx="70"
                            cy="70"
                            r={DONUT_R}
                            fill="none"
                            stroke={a.color}
                            strokeWidth="16"
                            strokeLinecap="round"
                            strokeDasharray={`${a.length} ${DONUT_C}`}
                            strokeDashoffset={a.offset}
                          />
                        ))}
                      </g>
                    </svg>
                    <div className="absolute inset-0 grid place-items-center text-center" aria-hidden="true">
                      <div>
                        <span className="block text-[24px] font-semibold leading-none text-white tabular-nums">34</span>
                        <span className="mt-1 block text-[10.5px] text-[#93a9c9]">Total</span>
                      </div>
                    </div>
                  </div>
                  <ul className="w-full max-w-[200px] space-y-1.5 2xl:max-w-none 2xl:flex-1 2xl:space-y-2.5">
                    {HOSPITAL_TYPES.map((t) => (
                      <li key={t.label} className="flex items-center gap-2 text-[11px]">
                        <span className="size-2.5 shrink-0 rounded-full" style={{ background: t.color }} />
                        <span className="min-w-0 flex-1 truncate text-[#b9cbe5]">{t.label}</span>
                        <span className="shrink-0 font-semibold text-white tabular-nums">{t.pct}%</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </article>

              {/* Emergency analytics */}
              <article className={cn(CARD, "flex flex-col px-4 pb-2 pt-4 xl:col-span-5")}>
                <header className="flex items-center justify-between gap-2">
                  <h2 className="text-[15px] font-semibold tracking-[-0.005em] text-white">Emergency Analytics</h2>
                  <span className="flex items-center gap-1 rounded-full border border-white/10 bg-[#0a1b34]/70 px-2.5 py-1 text-[10.5px] font-medium text-[#d3e1f4]">
                    Last 24 Hours
                    <ChevronDown className="size-3 text-[#8fa5c6]" aria-hidden="true" />
                  </span>
                </header>
                <div className="mt-1.5 flex items-center justify-end gap-4 text-[10.5px] font-medium text-[#b9cbe5]">
                  <span className="flex items-center gap-1.5">
                    <span className="size-2 rounded-full bg-[#3f8cff]" /> Incidents
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="size-2 rounded-full bg-[#2bd07c]" /> Resolved
                  </span>
                </div>
                <svg
                  viewBox="0 0 536 164"
                  role="img"
                  aria-label="Emergency analytics over the last 24 hours: incidents peaked near 6 PM around 20, resolved cases peaked around 15."
                  className="mt-0.5 h-auto w-full"
                >
                  <defs>
                    <linearGradient id="pd-inc-area" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.42" />
                      <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
                    </linearGradient>
                    <linearGradient id="pd-res-area" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#22c55e" stopOpacity="0.3" />
                      <stop offset="100%" stopColor="#22c55e" stopOpacity="0" />
                    </linearGradient>
                  </defs>

                  {[
                    { y: 22, label: "30" },
                    { y: 58.7, label: "20" },
                    { y: 95.3, label: "10" },
                    { y: 132, label: "0" },
                  ].map((g) => (
                    <g key={g.label}>
                      <line x1="46" x2="512" y1={g.y} y2={g.y} stroke="#94a3b8" strokeOpacity="0.13" strokeWidth="1" />
                      <text x="12" y={g.y + 4} fontSize="12.5" fill="#8ea3c2">
                        {g.label}
                      </text>
                    </g>
                  ))}

                  <path d={INCIDENTS_AREA} fill="url(#pd-inc-area)" />
                  <path d={RESOLVED_AREA} fill="url(#pd-res-area)" />
                  <path d={INCIDENTS_LINE} fill="none" stroke="#3f8cff" strokeWidth="2.4" strokeLinecap="round" />
                  <path d={RESOLVED_LINE} fill="none" stroke="#2bd07c" strokeWidth="2.2" strokeLinecap="round" />

                  <line x1="395.5" y1="60.5" x2="395.5" y2="132" stroke="#93c5fd" strokeOpacity="0.25" strokeWidth="1" strokeDasharray="3 4" />
                  <circle cx="395.5" cy="60.5" r="8" fill="#3b82f6" fillOpacity="0.25" />
                  <circle cx="395.5" cy="60.5" r="4.2" fill="#ffffff" stroke="#60a5fa" strokeWidth="2.4" />

                  {[
                    { x: 46, label: "12AM" },
                    { x: 162.5, label: "6AM" },
                    { x: 279, label: "12PM" },
                    { x: 395.5, label: "6PM" },
                    { x: 512, label: "12AM" },
                  ].map((t) => (
                    <text key={t.label + t.x} x={t.x} y={155} fontSize="12.5" fill="#8ea3c2" textAnchor="middle">
                      {t.label}
                    </text>
                  ))}
                </svg>
              </article>

              {/* Recent activity */}
              <article className={cn(CARD, "flex flex-col px-4 pb-4 pt-4 xl:col-span-4")}>
                <header className="flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.005em] text-white">
                    <span className="grid size-6 place-items-center rounded-lg bg-[#3b82f6]/20 text-[#60a5fa]">
                      <Activity className="size-4" strokeWidth={2.2} aria-hidden="true" />
                    </span>
                    Recent Activity
                  </h2>
                  <span className="flex items-center gap-1 text-[11.5px] font-medium text-[#4f95f5]">
                    View All <ArrowRight className="size-3.5" aria-hidden="true" />
                  </span>
                </header>

                <ol className="mt-2 flex flex-1 flex-col justify-between gap-1.5">
                  {ACTIVITY.map((a, i) => (
                    <li key={a.title} className="relative flex items-start gap-3">
                      {i < ACTIVITY.length - 1 && (
                        <span
                          aria-hidden="true"
                          className="absolute left-[5.5px] top-[18px] h-[calc(100%+6px)] w-px bg-white/10"
                        />
                      )}
                      <span
                        aria-hidden="true"
                        className="relative mt-[5px] size-[11px] shrink-0 rounded-full"
                        style={{ background: a.color, boxShadow: `0 0 0 4px ${a.color}26` }}
                      />
                      <span className="w-[36px] shrink-0 text-[11px] leading-[20px] text-[#8ea3c2] tabular-nums">{a.time}</span>
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-medium leading-[20px] text-[#e6eefb]">{a.title}</p>
                        {"sub" in a && <p className="text-[11px] leading-[18px] text-[#8ea3c2]">{a.sub}</p>}
                      </div>
                    </li>
                  ))}
                </ol>
              </article>
            </section>
          </main>
        </div>
      </div>

      {liveMapOpen && <LiveMapOverlay onClose={() => setLiveMapOpen(false)} />}
    </div>
  );
}
