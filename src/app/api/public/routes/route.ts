import { NextResponse } from "next/server";
import { api } from "@convex/_generated/api";
import { publicQuery } from "@/lib/convex/server";
import {
  buildPublicDashboard,
  type DashboardSnapshot,
  type PublicNavPayload,
} from "@/lib/public-dashboard";
import { buildPublicRoutes } from "@/lib/public-routes";

/**
 * Real road routes (TomTom/Mapbox live traffic when configured, else
 * OSRM/Valhalla road network + stated peak/weather allowance) for the public
 * 3D navigation map. Endpoints are the dashboard's simulated case/ambulance
 * positions; geometry, distance and ETA are computed per request (routes are
 * cached for 60 s inside buildPublicRoutes).
 */
export async function GET() {
  let snapshot: DashboardSnapshot | null = null;
  try {
    snapshot = (await publicQuery(api.hospitals.publicNetwork, {})) as unknown as DashboardSnapshot;
  } catch {
    snapshot = null;
  }

  const data = buildPublicDashboard(snapshot);
  const routes = await buildPublicRoutes(data);

  const routeEmergencyIds = new Set(routes.map((r) => r.emergencyId));
  const routeAmbulanceCodes = new Set(
    routes.flatMap((r) => (r.ambulanceCode ? [r.ambulanceCode] : [])),
  );
  const shownEmergencies = routes.length
    ? data.emergencies.filter((e) => routeEmergencyIds.has(e.id))
    : data.emergencies.slice(0, 4);

  const hospitalIds = new Set(data.featuredIds);
  for (const e of shownEmergencies) {
    if (e.hospitalId) hospitalIds.add(e.hospitalId);
  }

  const shownAmbulances = routes.length
    ? data.ambulances.filter((a) => routeAmbulanceCodes.has(a.code))
    : data.ambulances.filter((a) => a.caseId && shownEmergencies.some((e) => e.id === a.caseId));

  const payload: PublicNavPayload = {
    generatedAt: data.generatedAt,
    city: data.city,
    routes,
    emergencies: shownEmergencies.map((e) => ({
      id: e.id,
      ref: e.ref,
      lat: e.lat,
      lon: e.lon,
      categoryLabel: e.categoryLabel,
      severity: e.severity,
      statusLabel: e.statusLabel,
      area: e.area,
    })),
    hospitals: data.hospitals
      .filter((h) => hospitalIds.has(h.id))
      .map((h) => ({ id: h.id, name: h.displayName, lat: h.lat, lon: h.lon, status: h.status })),
    ambulances: shownAmbulances.map((a) => ({
      id: a.id,
      code: a.code,
      lat: a.lat,
      lon: a.lon,
      status: a.status,
      statusLabel: a.statusLabel,
    })),
  };

  return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
}
