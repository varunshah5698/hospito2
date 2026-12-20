import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/routing";
import type { RouteResponse } from "@/lib/dispatch/types";

const point = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) });

const schema = z.object({
  from: point,
  to: point,
  alternatives: z.number().int().min(1).max(4).optional(),
});

/**
 * Road route proxy for driver navigation. Uses the existing routing provider
 * abstraction: TomTom Routing API (traffic-aware) when TOMTOM_API_KEY is set,
 * otherwise OSRM with the honest "not traffic-aware" label.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid route request" }, { status: 400 });

  const res = await route(parsed.data.from, parsed.data.to, {
    alternatives: parsed.data.alternatives ?? 2,
    timeoutMs: 5000,
  });
  const payload: RouteResponse = {
    provider: res.provider,
    trafficAware: res.trafficAware,
    degraded: res.degraded,
    error: res.error,
    alternatives: res.alternatives.map((a) => ({
      distanceM: a.distanceM,
      durationS: a.durationS,
      etaMinutes: Math.max(1, Math.ceil(a.durationS / 60)),
      geometry: a.geometry,
      summary: a.summary,
    })),
  };
  return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
}
