import "server-only";
import { route } from "@/lib/routing";
import { conditionMultiplier, getEtaConditions } from "@/lib/conditions";
import { getLiveIncidentFeed } from "@/lib/traffic";
import { evaluateRouteHazards, type HazardCircle } from "@/lib/route-hazards";
import {
  selectRouteTargets,
  type DashboardData,
  type PublicRoute,
  type RouteFactor,
} from "@/lib/public-dashboard";

/**
 * Real road routes for the public dashboard map. Endpoints come from the
 * dashboard's (simulated) incident/ambulance positions; the geometry, distance
 * and ETA come from the configured routing providers — TomTom or Mapbox
 * (live traffic) when a free key is set, otherwise OSRM/Valhalla road network
 * plus the stated peak-hour and Open-Meteo rainfall allowance.
 */

const CACHE_TTL_MS = 60_000;
const MAX_CACHED = 120;

type RouteResult = Awaited<ReturnType<typeof route>>;
const routeCache = new Map<string, { at: number; result: RouteResult }>();

function providerLabel(provider: string): string {
  switch (provider) {
    case "tomtom":
      return "TomTom live traffic";
    case "mapbox":
      return "Mapbox live traffic";
    case "osrm_public":
      return "OSRM road network";
    case "valhalla_public":
      return "Valhalla road network";
    default:
      return provider;
  }
}

async function cachedRoute(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
): Promise<RouteResult> {
  const key = `${from.lat.toFixed(4)},${from.lon.toFixed(4)}|${to.lat.toFixed(4)},${to.lon.toFixed(4)}`;
  const hit = routeCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.result;

  const result = await route(from, to, { alternatives: 1, timeoutMs: 4500 });
  routeCache.set(key, { at: Date.now(), result });
  if (routeCache.size > MAX_CACHED) {
    for (const [k, v] of routeCache) {
      if (Date.now() - v.at >= CACHE_TTL_MS) routeCache.delete(k);
    }
  }
  return result;
}

function hazardCirclesFromFeed(
  feed: Awaited<ReturnType<typeof getLiveIncidentFeed>>,
): HazardCircle[] {
  return [
    ...feed.incidents.flatMap((h) =>
      h.lat !== null && h.lon !== null
        ? [{ id: h.id, title: h.title, severity: h.severity, lat: h.lat, lon: h.lon, affected_radius_m: h.radius }]
        : [],
    ),
    ...feed.closures,
  ];
}

export async function buildPublicRoutes(data: DashboardData): Promise<PublicRoute[]> {
  const targets = selectRouteTargets(data.emergencies, data.ambulances, data.hospitals);
  if (!targets.length) return [];

  const [feed, conditions] = await Promise.all([
    getLiveIncidentFeed(),
    getEtaConditions(false),
  ]);
  const hazards = hazardCirclesFromFeed(feed);
  const multiplier = conditionMultiplier(conditions);

  const routes = await Promise.all(
    targets.map(async (target): Promise<PublicRoute | null> => {
      const result = await cachedRoute(target.from, target.to);
      const best = !result.degraded ? result.alternatives[0] : undefined;
      if (!best || best.geometry.length < 2) return null;

      const trafficAware = result.trafficAware;
      const baseMinutes = Math.max(1, Math.round(best.durationS / 60));
      const adjusted = trafficAware
        ? baseMinutes
        : Math.max(1, Math.round(baseMinutes * multiplier));
      const conditionDelay = Math.max(0, adjusted - baseMinutes);
      const peakDelay = trafficAware
        ? 0
        : Math.min(conditionDelay, Math.round(baseMinutes * conditions.peak.factor));
      const weatherDelay = Math.max(0, conditionDelay - peakDelay);

      const { blocked, impacts } = evaluateRouteHazards(best.geometry, hazards);
      const hazardDelay = impacts.reduce((sum, h) => sum + h.delay_minutes, 0);
      const durationMin = adjusted + hazardDelay;

      const factors: RouteFactor[] = [];
      if (trafficAware) {
        factors.push({
          key: "traffic",
          label: "Live traffic",
          detail: `${providerLabel(result.provider)} ETA includes current congestion`,
          tone: "live",
        });
      } else {
        factors.push({
          key: "traffic",
          label: "No live traffic key",
          detail: `${providerLabel(result.provider)} road time only — not traffic-aware`,
          tone: "estimate",
        });
      }

      if (!trafficAware && conditions.peak.factor > 0) {
        factors.push({
          key: "peak",
          label: `${conditions.peak.label} +${Math.round(conditions.peak.factor * 100)}%`,
          detail: `${conditions.peak.window} prototype allowance`,
          tone: "estimate",
          delayMin: peakDelay,
        });
      }

      const weather = conditions.weather;
      if (!trafficAware && weather.factor > 0) {
        factors.push({
          key: "weather",
          label: `${weather.label} +${Math.round(weather.factor * 100)}%`,
          detail:
            weather.rainfallMm !== null
              ? `${weather.rainfallMm} mm/h rainfall (Open-Meteo) prototype allowance`
              : weather.source,
          tone: "estimate",
          delayMin: weatherDelay,
        });
      } else if (weather.rainfallMm !== null && weather.rainfallMm >= 0.5) {
        factors.push({
          key: "weather",
          label: `${weather.label} · ${weather.rainfallMm} mm/h`,
          detail: "Open-Meteo rainfall — live ETA already reflects conditions",
          tone: "info",
        });
      }

      if (impacts.length > 0) {
        factors.push({
          key: "incident",
          label: `${impacts.length} live hazard${impacts.length > 1 ? "s" : ""} on route +${hazardDelay} min`,
          detail: impacts.slice(0, 3).map((i) => i.title).join(" · "),
          tone: "live",
          delayMin: hazardDelay,
        });
      }
      if (blocked) {
        factors.push({
          key: "incident",
          label: "Reported road closure on route",
          detail: "Live TomTom closure geometry intersects this road route",
          tone: "live",
        });
      }

      return {
        id: target.id,
        emergencyId: target.emergencyId,
        kind: target.kind,
        coordinates: best.geometry,
        from: target.from,
        to: target.to,
        label: target.label,
        ambulanceCode: target.ambulanceCode,
        distanceKm: Math.round(best.distanceM / 100) / 10,
        durationMin,
        baseDurationMin: baseMinutes,
        delayMin: durationMin - baseMinutes,
        trafficAware,
        provider: result.provider,
        factors,
      };
    }),
  );

  return routes.filter((r): r is PublicRoute => r !== null);
}
