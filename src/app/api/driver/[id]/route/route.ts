import { NextResponse } from "next/server";
import { z } from "zod";
import { withDispatchStore } from "@/lib/dispatch/store";
import { postRouteSnapshot } from "@/lib/dispatch/engine";

const schema = z.object({
  requestId: z.string().min(4).max(120),
  leg: z.enum(["to_patient", "to_hospital"]),
  geometry: z.array(z.tuple([z.number(), z.number()])).max(20000),
  distanceM: z.number().min(0).max(500000),
  durationS: z.number().min(0).max(86400),
  provider: z.string().max(40),
  trafficAware: z.boolean(),
});

/** Publishes the driver's active route summary so the patient map shows the same route and ETA. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid route payload" }, { status: 400 });

  const result = await withDispatchStore((store, now) => postRouteSnapshot(store, id, parsed.data.requestId, parsed.data, now));
  if (!result.ok) {
    const status = result.code === "request_not_found" || result.code === "driver_not_found" ? 404 : 409;
    return NextResponse.json({ error: result.error, code: result.code }, { status });
  }
  return NextResponse.json({ ok: true, route: result.value.route }, { headers: { "Cache-Control": "no-store" } });
}
