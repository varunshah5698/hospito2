import { NextResponse } from "next/server";
import { z } from "zod";
import { getRequestRecord } from "@/lib/patient/store";
import { withDispatchStore } from "@/lib/dispatch/store";
import { setDestination } from "@/lib/dispatch/engine";
import { loadNetworkSnapshot, toDestination } from "@/lib/dispatch/network";
import { computeLiveRequestView } from "@/lib/dispatch/view";
import { haversineKm } from "@/lib/geo";

const destinationSchema = z.object({
  hospitalId: z.string().max(120).optional(),
  reason: z.string().max(240).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const record = await getRequestRecord(id);
  if (!record) {
    return NextResponse.json({ error: "Emergency request not found or expired" }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const parsed = destinationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid destination request" }, { status: 400 });
  }

  const network = await loadNetworkSnapshot();
  if (!network || !network.hospitals.length) {
    return NextResponse.json({ error: "Hospital network unavailable" }, { status: 503 });
  }

  const patient = { lat: record.location.lat, lon: record.location.lon };

  // Pick the best hospital based on emergency type and availability
  let chosen = network.hospitals.find((h) => h.id === parsed.data.hospitalId);
  if (!chosen) {
    // Filter to ready hospitals, then pick the nearest
    const ready = network.hospitals.filter((h) => h.status === "ready");
    const pool = ready.length ? ready : network.hospitals;
    let best: { h: typeof pool[0]; km: number } | null = null;
    for (const h of pool) {
      const km = haversineKm(patient, { lat: h.lat, lon: h.lon });
      if (!best || km < best.km) best = { h, km };
    }
    chosen = best?.h ?? undefined;
  }

  if (!chosen) {
    return NextResponse.json({ error: "No suitable hospital found" }, { status: 503 });
  }
  const selectedHospital: (typeof network.hospitals)[number] = chosen;

  const destination = toDestination(selectedHospital, false);
  const reason = parsed.data.reason?.trim() || "Hospital matched after medical details review";

  const result = await withDispatchStore((store, now) => {
    const r = setDestination(store, id, destination, "patient", reason, now);
    if (!r.ok) return { ok: false, error: r.error };
    const view = computeLiveRequestView(r.value.request, now);
    return { ok: true, request: view };
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ request: result.request }, { headers: { "Cache-Control": "no-store" } });
}