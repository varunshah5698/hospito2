import { NextResponse } from "next/server";
import { z } from "zod";
import { withDispatchStore } from "@/lib/dispatch/store";
import { updateDriverLocation } from "@/lib/dispatch/engine";

const schema = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  speedKmh: z.number().min(0).max(400).nullable().optional(),
  heading: z.number().min(0).max(360).nullable().optional(),
  accuracyM: z.number().min(0).max(100000).nullable().optional(),
  at: z.number().optional(),
  requestId: z.string().max(120).nullable().optional(),
  ambulanceId: z.string().max(40).optional(),
  source: z.enum(["device", "simulated_test"]).optional(),
});

/** Real device GPS relay: stored on the driver and on the shared emergency record. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid GPS payload" }, { status: 400 });

  const result = await withDispatchStore((store, now) => updateDriverLocation(store, id, parsed.data, now));
  if (!result.ok) {
    const status = result.code === "driver_not_found" ? 404 : 409;
    return NextResponse.json({ error: result.error, code: result.code }, { status });
  }
  return NextResponse.json({ ok: true, gps: result.value.gps }, { headers: { "Cache-Control": "no-store" } });
}
