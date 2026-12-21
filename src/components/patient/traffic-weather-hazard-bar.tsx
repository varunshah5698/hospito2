"use client";

import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { AlertTriangle, Cloud, TrafficCone } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = { lat: number; lon: number };

export function TrafficWeatherHazardBar({ lat, lon }: Props) {
  const [traffic, setTraffic] = useState<{ incidents?: unknown[]; trafficAware?: boolean; error?: string } | null>(null);
  const [weather, setWeather] = useState<{ condition?: string; temperatureC?: number; rainfallMm?: number; dataSource?: string } | null>(null);
  const hazards = useQuery(api.hazardMutations.listActiveHazards, {});

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/traffic/incidents?lat=${lat}&lon=${lon}&radius=5000`)
      .then((r) => r.json())
      .then((d) => { if (!cancelled) setTraffic(d); })
      .catch(() => { if (!cancelled) setTraffic(null); });
    fetch(`/api/weather?lat=${lat}&lon=${lon}`)
      .then((r) => r.json())
      .then((d) => { if (!cancelled) setWeather(d); })
      .catch(() => { if (!cancelled) setWeather(null); });
    return () => { cancelled = true; };
  }, [lat, lon]);

  const incidentCount = traffic?.incidents?.length ?? 0;
  const hazardCount = hazards?.length ?? 0;

  return (
    <div className="flex flex-wrap items-center gap-2 text-[10.5px]">
      <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold", incidentCount > 0 ? "border-amber-400/40 bg-amber-500/10 text-amber-200" : "border-emerald-400/30 bg-emerald-500/10 text-emerald-300")}>
        <TrafficCone className="size-3" /> Live traffic: {traffic?.trafficAware ? `${incidentCount} incident${incidentCount !== 1 ? "s" : ""}` : "not configured"}
      </span>
      <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-400/30 bg-blue-500/10 px-2.5 py-1 font-semibold text-blue-200">
        <Cloud className="size-3" /> Weather: {weather?.condition ?? "—"} · {weather?.temperatureC ?? "—"}°C
      </span>
      <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold", hazardCount > 0 ? "border-rose-400/40 bg-rose-500/10 text-rose-200" : "border-white/10 bg-white/[0.04] text-slate-300")}>
        <AlertTriangle className="size-3" /> Hazards: {hazardCount}
      </span>
    </div>
  );
}