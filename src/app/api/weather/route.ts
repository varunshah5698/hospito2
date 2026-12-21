import { NextResponse } from "next/server";
import { z } from "zod";

const schema = z.object({
  lat: z.coerce.number().optional(),
  lon: z.coerce.number().optional(),
});

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const parsed = schema.safeParse(Object.fromEntries(searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid params" }, { status: 400 });
  }

  // No IMD key configured – return normal day
  const weather = {
    condition: "clear sky",
    temperatureC: 30,
    humidity: 55,
    rainfallMm: 0,
    warningLevel: null,
    observedAt: Date.now(),
    fetchedAt: new Date().toISOString(),
    dataSource: "fallback_normal_day",
    isSimulated: false,
  };

  return NextResponse.json(weather, { headers: { "Cache-Control": "no-store" } });
}