import { NextResponse } from "next/server";
import { z } from "zod";
import { withDispatchStore } from "@/lib/dispatch/store";

const schema = z.object({
  itemId: z.string().min(1).max(40),
  present: z.boolean(),
});

/** Ambulance equipment checklist. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid checklist item" }, { status: 400 });

  const result = await withDispatchStore((store, now) => {
    const driver = store.drivers[id];
    if (!driver) return { ok: false as const, status: 404, error: "Driver profile not found." };
    if (!driver.equipment.some((e) => e.id === parsed.data.itemId)) {
      return { ok: false as const, status: 400, error: "Unknown equipment item." };
    }
    driver.checklist[parsed.data.itemId] = parsed.data.present;
    driver.updatedAt = now;
    return { ok: true as const };
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
