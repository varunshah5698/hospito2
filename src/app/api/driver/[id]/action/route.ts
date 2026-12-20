import { NextResponse } from "next/server";
import { z } from "zod";
import { withDispatchStore } from "@/lib/dispatch/store";
import { applyDriverAction } from "@/lib/dispatch/engine";

const schema = z.object({
  requestId: z.string().min(4).max(120),
  action: z.enum([
    "start_patient_navigation",
    "arrived_at_patient",
    "picked_up",
    "start_hospital_navigation",
    "arrived_at_hospital",
    "complete_trip",
  ]),
});

/** Backend-validated trip status transitions. Timestamps and the driver id are recorded. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid trip action" }, { status: 400 });

  const result = await withDispatchStore((store, now) => applyDriverAction(store, id, parsed.data.requestId, parsed.data.action, now));
  if (!result.ok) {
    const status = result.code === "request_not_found" || result.code === "driver_not_found" ? 404 : 409;
    return NextResponse.json({ error: result.error, code: result.code }, { status });
  }
  const live = result.value.request.live;
  return NextResponse.json(
    { ok: true, status: live?.status, timestamps: live?.timestamps },
    { headers: { "Cache-Control": "no-store" } },
  );
}
