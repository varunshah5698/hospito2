import { NextResponse } from "next/server";
import { withDispatchStore } from "@/lib/dispatch/store";
import { cancelRequest } from "@/lib/dispatch/engine";
import { computeLiveRequestView } from "@/lib/dispatch/view";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  try {
    const record = await withDispatchStore(async (store, now) => {
      return cancelRequest(store, id, now);
    });
    const view = computeLiveRequestView(record, Date.now());
    return NextResponse.json({ request: view }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not cancel the request." },
      { status: 400 },
    );
  }
}