import { NextResponse } from "next/server";
import { z } from "zod";

const schema = z.object({
  bbox: z.string().optional(), // minLon,minLat,maxLon,maxLat
  lat: z.coerce.number().optional(),
  lon: z.coerce.number().optional(),
  radius: z.coerce.number().optional(),
});

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const parsed = schema.safeParse(Object.fromEntries(searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid params" }, { status: 400 });
  }

  const key = process.env.TOMTOM_API_KEY;
  if (!key) {
    return NextResponse.json(
      { provider: "tomtom", trafficAware: false, incidents: [], error: "TomTom not configured" },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  let bbox = parsed.data.bbox;
  if (!bbox && parsed.data.lat != null && parsed.data.lon != null) {
    const r = (parsed.data.radius ?? 5000) / 111000; // approx degrees
    const minLat = parsed.data.lat - r;
    const maxLat = parsed.data.lat + r;
    const minLon = parsed.data.lon - r / Math.cos((parsed.data.lat * Math.PI) / 180);
    const maxLon = parsed.data.lon + r / Math.cos((parsed.data.lat * Math.PI) / 180);
    bbox = `${minLon},${minLat},${maxLon},${maxLat}`;
  }
  if (!bbox) {
    return NextResponse.json({ error: "bbox or lat/lon required" }, { status: 400 });
  }

  const url = `https://api.tomtom.com/traffic/services/5/incidentDetails?bbox=${bbox}&fields={incidents{type,geometry,properties}}&language=en-GB&key=${key}`;

  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`TomTom ${res.status}`);
    const json = (await res.json()) as { incidents?: unknown[] };
    return NextResponse.json(
      {
        provider: "tomtom",
        trafficAware: true,
        fetchedAt: new Date().toISOString(),
        incidents: json.incidents ?? [],
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      {
        provider: "tomtom",
        trafficAware: false,
        incidents: [],
        error: err instanceof Error ? err.message : "unknown",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}