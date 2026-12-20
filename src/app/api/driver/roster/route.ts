import { NextResponse } from "next/server";
import { rosterSummary } from "@/lib/dispatch/roster";

/** Demo driver profiles available for the driver portal sign-in. */
export async function GET() {
  return NextResponse.json(
    { drivers: rosterSummary() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
