import { NextResponse } from "next/server";
import { z } from "zod";
import { withDispatchStore } from "@/lib/dispatch/store";
import { pushReport } from "@/lib/dispatch/engine";
import { newId } from "@/lib/dispatch/engine";

const schema = z.object({
  requestId: z.string().min(4).max(120),
  kind: z.enum(["destination_issue", "road_blockage", "incident", "dispatcher_message"]),
  text: z.string().trim().min(2).max(400),
});

/** Driver reports: destination issues, road blockages, incidents and dispatcher messages. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid report" }, { status: 400 });

  const result = await withDispatchStore((store, now) => {
    const driver = store.drivers[id];
    if (!driver) return { ok: false as const, status: 404, error: "Driver profile not found." };
    const req = store.requests[parsed.data.requestId];
    const live = req?.live;
    if (!req || !live) return { ok: false as const, status: 404, error: "Emergency request not found." };
    if (live.assignment?.ambulanceId !== driver.id) {
      return { ok: false as const, status: 403, error: "Only the assigned ambulance can report on this emergency." };
    }
    const report = pushReport(req, { kind: parsed.data.kind, text: parsed.data.text, authorId: driver.id }, now);
    // Driver-facing record of the report on the shared timeline (not patient-facing).
    live.events.push({
      id: newId("evt", now),
      at: now,
      action: "report",
      actorRole: "driver",
      actorId: driver.id,
      detail: `${parsed.data.kind.replace(/_/g, " ")}: ${parsed.data.text.slice(0, 120)}`,
      patientVisible: false,
    });
    req.updatedAt = now;
    return { ok: true as const, report };
  });

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, report: result.report }, { headers: { "Cache-Control": "no-store" } });
}
