import { NextResponse } from "next/server";
import { z } from "zod";
import { withDispatchStore } from "@/lib/dispatch/store";
import { acceptOffer, rejectOffer } from "@/lib/dispatch/engine";

const schema = z.object({
  requestId: z.string().min(4).max(120),
  action: z.enum(["accept", "reject"]),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid offer response" }, { status: 400 });
  const { requestId, action } = parsed.data;

  const result = await withDispatchStore((store, now) =>
    action === "accept" ? acceptOffer(store, id, requestId, now) : rejectOffer(store, id, requestId, now),
  );
  if (!result.ok) {
    const status = result.code === "request_not_found" || result.code === "driver_not_found" ? 404 : 409;
    return NextResponse.json({ error: result.error, code: result.code }, { status });
  }
  return NextResponse.json({ ok: true, action }, { headers: { "Cache-Control": "no-store" } });
}
