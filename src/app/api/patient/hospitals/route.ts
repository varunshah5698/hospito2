import { NextResponse } from "next/server";
import { haversineKm } from "@/lib/geo";
import { loadNetworkSnapshot } from "@/lib/dispatch/network";

/** Public hospital choices for the patient's preferred destination. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const lat = Number(url.searchParams.get("lat"));
  const lon = Number(url.searchParams.get("lon"));
  const hasPoint = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const network = await loadNetworkSnapshot();
  if (!network) {
    return NextResponse.json(
      { hospitals: [], unavailable: true },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  const ranked = network.hospitals
    .filter((h) => h.status === "ready" || h.status === "limited")
    .map((h) => ({
      h,
      km: hasPoint ? haversineKm({ lat, lon }, { lat: h.lat, lon: h.lon }) : 0,
    }))
    .sort((a, b) => (a.h.status === b.h.status ? a.km - b.km : a.h.status === "ready" ? -1 : 1))
    .slice(0, 12)
    .map(({ h, km }) => ({
      id: h.id,
      name: h.name,
      area: h.area,
      address: `${h.area}, Mumbai`,
      categoryLabel: h.categoryLabel,
      readinessLabel: h.readiness || h.statusLabel,
      receivingStatus: h.receivingStatus,
      status: h.status,
      icuAvailable: h.icuAvailable,
      icuTotal: h.icuTotal,
      lat: h.lat,
      lon: h.lon,
      distanceKm: hasPoint ? Math.round(km * 10) / 10 : null,
    }));
  return NextResponse.json({ hospitals: ranked }, { headers: { "Cache-Control": "no-store" } });
}
