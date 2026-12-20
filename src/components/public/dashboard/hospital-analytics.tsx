"use client";

import { useMemo } from "react";
import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BedDouble, Clock, Siren, Stethoscope, Timer, TrendingUp } from "lucide-react";
import {
  buildHospitalAcuityBreakdown,
  buildHospitalCategoryBreakdown,
  buildHospitalLoadSeries,
  type PublicHospital,
} from "@/lib/public-dashboard";
import { EmptyNote } from "./primitives";

const TOOLTIP_STYLE = {
  background: "#081a33",
  border: "1px solid rgba(96,165,250,0.28)",
  borderRadius: 12,
  fontSize: 12,
  color: "#e2e8f0",
  boxShadow: "0 16px 40px -16px rgba(0,0,0,0.8)",
} as const;

function minutesText(value: number | null): string {
  if (value === null) return "—";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function pctOf(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

const CARD = "rounded-xl border border-white/[0.07] bg-white/[0.025] p-3.5";
const CARD_TITLE = "text-[12.5px] font-semibold text-slate-100";
const CARD_SUB = "mt-0.5 text-[10.5px] text-slate-400";

function KpiTile({
  icon,
  label,
  value,
  suffix,
  sub,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | number;
  suffix?: string;
  sub: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5">
      <p className="flex items-start gap-1.5 text-[10px] font-semibold uppercase leading-snug tracking-[0.07em] text-slate-500">
        <span className="mt-px shrink-0 text-slate-400 [&_svg]:size-3.5">{icon}</span>
        <span className="min-w-0">{label}</span>
      </p>
      <p className="mt-1.5 flex flex-wrap items-baseline gap-x-1.5 text-[20px] font-semibold leading-none tracking-[-0.02em] text-white tnum">
        {value}
        {suffix && <span className="text-[11.5px] font-medium text-slate-400">{suffix}</span>}
      </p>
      {children}
      <p className="mt-1.5 text-[10.5px] leading-snug text-slate-500">{sub}</p>
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading hospital analytics">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div
            key={i}
            className="h-[78px] animate-pulse rounded-xl border border-white/[0.06] bg-white/[0.03] motion-reduce:animate-none"
          />
        ))}
      </div>
      <div className="h-[250px] animate-pulse rounded-xl border border-white/[0.06] bg-white/[0.03] motion-reduce:animate-none" />
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="h-[250px] animate-pulse rounded-xl border border-white/[0.06] bg-white/[0.03] motion-reduce:animate-none" />
        <div className="h-[250px] animate-pulse rounded-xl border border-white/[0.06] bg-white/[0.03] motion-reduce:animate-none" />
      </div>
    </div>
  );
}

/**
 * Detailed analytics for one hospital, opened when a hospital is tapped on the
 * public dashboard. Reads aggregate-only data from Convex; ICU capacity values
 * come from the snapshot and stay labelled simulated.
 */
export function HospitalAnalytics({ hospital }: { hospital: PublicHospital }) {
  const data = useQuery(api.hospitals.publicHospitalAnalytics, {
    hospitalId: hospital.id as Id<"hospitals">,
  });

  const loadSeries = useMemo(() => (data ? buildHospitalLoadSeries(data.daily) : []), [data]);
  const categories = useMemo(
    () => (data ? buildHospitalCategoryBreakdown(data.categories) : []),
    [data],
  );
  const acuity = useMemo(() => (data ? buildHospitalAcuityBreakdown(data.acuity) : []), [data]);

  if (data === undefined) return <LoadingSkeleton />;
  if (data === null) {
    return <EmptyNote>Analytics are unavailable for this hospital right now.</EmptyNote>;
  }

  const t = data.totals;
  const icuKnown = hospital.icuAvailable !== null && hospital.icuTotal !== null;
  const icuPct = icuKnown && hospital.icuTotal ? pctOf(hospital.icuAvailable ?? 0, hospital.icuTotal) : 0;
  const completedPct = pctOf(t.completed30d, t.cases30d);
  const hasLoad = loadSeries.some((p) => p.incoming > 0 || p.resolved > 0);

  const outcomes = [
    { key: "completed", label: "Completed handoff", color: "#22c55e", count: t.completed30d },
    { key: "active", label: "Still active", color: "#3b82f6", count: t.active30d },
    { key: "cancelled", label: "Cancelled", color: "#64748b", count: t.cancelled30d },
  ];

  return (
    <section aria-label={`Analytics for ${hospital.displayName}`} className="space-y-3">
      {/* Headline figures */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <KpiTile
          icon={<BedDouble />}
          label="ICU beds (simulated)"
          value={icuKnown ? `${hospital.icuAvailable} / ${hospital.icuTotal}` : "Not reported"}
          sub={icuKnown ? `${icuPct}% available · simulation` : "No capacity report in snapshot"}
        >
          {icuKnown && (
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${icuPct}%`,
                  background: hospital.icuAvailable && hospital.icuAvailable > 0 ? "#22c55e" : "#ef4444",
                }}
              />
            </div>
          )}
        </KpiTile>
        <KpiTile
          icon={<Siren />}
          label="Active cases now"
          value={t.activeNow}
          sub="currently routed to this hospital"
        />
        <KpiTile
          icon={<TrendingUp />}
          label="Cases · 30 days"
          value={t.cases30d}
          sub={`${t.last24h} in last 24h · ${t.prev24h} prior 24h`}
        />
        <KpiTile
          icon={<Stethoscope />}
          label="Completed · 30 days"
          value={t.completed30d}
          suffix={t.cases30d > 0 ? `${completedPct}%` : undefined}
          sub="handed off or closed"
        />
        <KpiTile
          icon={<Clock />}
          label="Median time to hospital"
          value={minutesText(t.medianCallToArrivalMin)}
          suffix={t.medianCallToArrivalMin !== null ? "min" : undefined}
          sub="call → arrival at this hospital"
        />
        <KpiTile
          icon={<Timer />}
          label="Median dispatch"
          value={minutesText(t.medianDispatchMin)}
          suffix={t.medianDispatchMin !== null ? "min" : undefined}
          sub="call → ambulance assigned"
        />
      </div>

      {/* 30-day emergency load */}
      <div className={CARD}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className={CARD_TITLE}>Emergency load — last 30 days</h3>
            <p className={CARD_SUB}>Cases routed to this hospital · from case records</p>
          </div>
          <div className="flex items-center gap-3 text-[10.5px] text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-[#3b82f6]" /> Incoming
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-[#22c55e]" /> Resolved
            </span>
          </div>
        </div>
        {hasLoad ? (
          <div
            className="mt-2 h-[190px] w-full"
            role="img"
            aria-label={`Daily incoming and resolved cases for ${hospital.displayName} over the last 30 days: ${t.cases30d} incoming, ${t.completed30d} completed.`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={loadSeries} margin={{ top: 6, right: 6, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="ha-incoming" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.32} />
                    <stop offset="100%" stopColor="#3b82f6" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="ha-resolved" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#22c55e" stopOpacity={0.26} />
                    <stop offset="100%" stopColor="#22c55e" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.10)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "#7b93b8", fontSize: 10.5 }}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                  minTickGap={26}
                />
                <YAxis
                  tick={{ fill: "#7b93b8", fontSize: 10.5 }}
                  axisLine={false}
                  tickLine={false}
                  width={34}
                  allowDecimals={false}
                />
                <Tooltip
                  contentStyle={TOOLTIP_STYLE}
                  labelStyle={{ color: "#94a3b8", marginBottom: 2 }}
                  itemStyle={{ color: "#e2e8f0" }}
                  cursor={{ stroke: "rgba(96,165,250,0.35)", strokeWidth: 1 }}
                />
                <Area
                  type="monotone"
                  dataKey="incoming"
                  name="Incoming"
                  isAnimationActive={false}
                  stroke="#3b82f6"
                  strokeWidth={2.2}
                  fill="url(#ha-incoming)"
                  activeDot={{ r: 4, fill: "#60a5fa", stroke: "#081a33", strokeWidth: 2 }}
                />
                <Area
                  type="monotone"
                  dataKey="resolved"
                  name="Resolved"
                  isAnimationActive={false}
                  stroke="#22c55e"
                  strokeWidth={2}
                  fill="url(#ha-resolved)"
                  activeDot={{ r: 4, fill: "#4ade80", stroke: "#081a33", strokeWidth: 2 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="mt-3">
            <EmptyNote>No emergency cases have been routed to this hospital in the last 30 days.</EmptyNote>
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {/* Cases by category */}
        <div className="min-w-0">
          <div className={`${CARD} h-full`}>
            <h3 className={CARD_TITLE}>Cases by category</h3>
            <p className={CARD_SUB}>Last 30 days</p>
            {categories.length > 0 ? (
              <div
                className="mt-2 h-[200px] w-full"
                role="img"
                aria-label={`Cases by category: ${categories.map((c) => `${c.label} ${c.count}`).join(", ")}.`}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={categories}
                    layout="vertical"
                    margin={{ top: 2, right: 16, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.10)" horizontal={false} />
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      tick={{ fill: "#7b93b8", fontSize: 10.5 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="label"
                      width={94}
                      tick={{ fill: "#cbd5e1", fontSize: 10.5 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={TOOLTIP_STYLE}
                      cursor={{ fill: "rgba(148,163,184,0.06)" }}
                      itemStyle={{ color: "#e2e8f0" }}
                      formatter={(value) => [`${value}`, "Cases"]}
                    />
                    <Bar dataKey="count" name="Cases" radius={[0, 4, 4, 0]} barSize={13} isAnimationActive={false}>
                      {categories.map((c) => (
                        <Cell key={c.key} fill={c.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="mt-3">
                <EmptyNote>No cases in the last 30 days.</EmptyNote>
              </div>
            )}
          </div>
        </div>

        {/* Acuity mix */}
        <div className="min-w-0">
          <div className={`${CARD} h-full`}>
            <h3 className={CARD_TITLE}>Patient acuity</h3>
            <p className={CARD_SUB}>Last 30 days · by severity at intake</p>
            {acuity.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-3">
                <div
                  className="relative mx-auto h-[132px] w-[132px] shrink-0"
                  role="img"
                  aria-label={`Acuity mix: ${acuity.map((a) => `${a.label} ${a.count}`).join(", ")}.`}
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={acuity}
                        dataKey="count"
                        nameKey="label"
                        innerRadius={40}
                        outerRadius={60}
                        paddingAngle={2.5}
                        cornerRadius={4}
                        startAngle={90}
                        endAngle={-270}
                        stroke="none"
                        isAnimationActive={false}
                      >
                        {acuity.map((a) => (
                          <Cell key={a.key} fill={a.color} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={TOOLTIP_STYLE} itemStyle={{ color: "#e2e8f0" }} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-[21px] font-semibold leading-none text-white tnum">{t.cases30d}</span>
                    <span className="mt-1 text-[9.5px] text-slate-400">Cases</span>
                  </div>
                </div>
                <ul className="min-w-[130px] flex-1 space-y-2">
                  {acuity.map((a) => (
                    <li key={a.key} className="flex items-center gap-2 text-[11.5px]">
                      <span className="size-2 shrink-0 rounded-full" style={{ background: a.color }} />
                      <span className="min-w-0 flex-1 truncate text-slate-300">{a.label}</span>
                      <span className="font-semibold text-slate-100 tnum">{a.count}</span>
                      <span className="w-9 text-right text-[10.5px] text-slate-500 tnum">
                        {pctOf(a.count, t.cases30d)}%
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="mt-3">
                <EmptyNote>No acuity data in the last 30 days.</EmptyNote>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Outcomes */}
      <div className={CARD}>
        <h3 className={CARD_TITLE}>Outcomes · last 30 days</h3>
        <p className={CARD_SUB}>Current state of the {t.cases30d} cases routed here</p>
        {t.cases30d > 0 ? (
          <>
            <div
              className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-white/[0.06]"
              role="img"
              aria-label={`Outcomes: ${outcomes.map((o) => `${o.label} ${o.count}`).join(", ")}.`}
            >
              {outcomes.map((o) =>
                o.count > 0 ? (
                  <span
                    key={o.key}
                    style={{ width: `${(o.count / t.cases30d) * 100}%`, background: o.color }}
                  />
                ) : null,
              )}
            </div>
            <ul className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-3">
              {outcomes.map((o) => (
                <li
                  key={o.key}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2 text-[11.5px]"
                >
                  <span className="inline-flex items-center gap-2 text-slate-300">
                    <span className="size-2 rounded-full" style={{ background: o.color }} />
                    {o.label}
                  </span>
                  <span className="font-semibold text-slate-100 tnum">
                    {o.count}
                    <span className="ml-1 text-[10.5px] font-normal text-slate-500">
                      {pctOf(o.count, t.cases30d)}%
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <div className="mt-3">
            <EmptyNote>No cases in the last 30 days.</EmptyNote>
          </div>
        )}
      </div>

      <p className="text-[10.5px] leading-relaxed text-slate-500">
        Case analytics are computed from case records routed to this hospital. ICU beds, readiness
        status and update times are simulated demonstration capacity — not a live hospital feed.
      </p>
    </section>
  );
}
