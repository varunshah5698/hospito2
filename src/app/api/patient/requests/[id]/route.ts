import { NextResponse } from "next/server";
import { computeRequestView } from "@/lib/patient/simulation";
import { getRequestRecord } from "@/lib/patient/store";
import { computeLiveRequestView } from "@/lib/dispatch/view";

/** Current patient-facing state of one emergency request (polled for live tracking). */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const record = await getRequestRecord(id);
  if (!record) {
    return NextResponse.json({ error: "Emergency request not found or expired" }, { status: 404 });
  }
  const now = Date.now();
  const view = computeLiveRequestView(record, now) ?? computeRequestView(record, now);
  return NextResponse.json({ request: view }, { headers: { "Cache-Control": "no-store" } });
}
