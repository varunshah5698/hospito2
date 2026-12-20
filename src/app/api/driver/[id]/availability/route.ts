import { NextResponse } from "next/server";
import { z } from "zod";
import { withDispatchStore } from "@/lib/dispatch/store";
import { setDriverAvailability } from "@/lib/dispatch/engine";

const schema = z.object({ online: z.boolean() });

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  const result = await withDispatchStore((store, now) => setDriverAvailability(store, id, { online: parsed.data.online }, now));
  if (!result.ok) {
    const status = result.code === "driver_not_found" ? 404 : 409;
    return NextResponse.json({ error: result.error, code: result.code }, { status });
  }
  return NextResponse.json(
    {
      ok: true,
      online: result.value.driver.online,
      status: result.value.driver.status,
      offeredRequestId: result.value.offeredRequestId,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
