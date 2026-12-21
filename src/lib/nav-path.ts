import { haversineKm } from "@/lib/geo";

/** Pure helpers for animating a vehicle along a [lon, lat] road polyline. */

export type LonLat = [number, number];

/** Cumulative distance in metres along a polyline. */
export function cumulativeMeters(coords: LonLat[]): number[] {
  const out = [0];
  for (let i = 1; i < coords.length; i++) {
    const a = { lat: coords[i - 1][1], lon: coords[i - 1][0] };
    const b = { lat: coords[i][1], lon: coords[i][0] };
    out.push(out[i - 1] + haversineKm(a, b) * 1000);
  }
  return out;
}

/** Position and heading (degrees clockwise from north) at fraction f of a polyline by distance. */
export function pointAlongRoute(
  coords: LonLat[],
  cum: number[],
  fraction: number,
): { lon: number; lat: number; heading: number } {
  if (!coords.length) return { lon: 0, lat: 0, heading: 0 };
  if (coords.length === 1) return { lon: coords[0][0], lat: coords[0][1], heading: 0 };
  const total = cum[cum.length - 1] ?? 0;
  const target = Math.min(1, Math.max(0, fraction)) * total;
  let lo = 0;
  let hi = cum.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= target) lo = mid;
    else hi = mid;
  }
  const seg = cum[hi] - cum[lo] || 1;
  const t = Math.min(1, Math.max(0, (target - cum[lo]) / seg));
  const [x1, y1] = coords[lo];
  const [x2, y2] = coords[hi];
  const heading = (Math.atan2(x2 - x1, y2 - y1) * 180) / Math.PI;
  return {
    lon: x1 + (x2 - x1) * t,
    lat: y1 + (y2 - y1) * t,
    heading: (heading + 360) % 360,
  };
}

/** Polyline slice between two distance fractions (for the travelled trail). */
export function sliceRoute(coords: LonLat[], cum: number[], fromF: number, toF: number): LonLat[] {
  if (coords.length < 2) return coords;
  const total = cum[cum.length - 1] || 1;
  const from = Math.min(1, Math.max(0, fromF)) * total;
  const to = Math.min(1, Math.max(0, toF)) * total;
  if (to <= from) {
    const p = pointAlongRoute(coords, cum, fromF);
    return [[p.lon, p.lat], [p.lon, p.lat]];
  }
  const at = (d: number): LonLat => {
    let lo = 0;
    let hi = cum.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const seg = cum[hi] - cum[lo] || 1;
    const t = Math.min(1, Math.max(0, (d - cum[lo]) / seg));
    return [
      coords[lo][0] + (coords[hi][0] - coords[lo][0]) * t,
      coords[lo][1] + (coords[hi][1] - coords[lo][1]) * t,
    ];
  };
  const out: LonLat[] = [at(from)];
  for (let i = 1; i < coords.length - 1; i++) {
    if (cum[i] > from && cum[i] < to) out.push(coords[i]);
  }
  out.push(at(to));
  return out;
}

/** Compressed animation length: ~0.9 s per ETA minute, clamped to 12–34 s. */
export function animationMs(durationMin: number): number {
  return Math.min(34_000, Math.max(12_000, Math.round(durationMin * 900)));
}

/** Remaining distance, ETA and average speed at fraction f of the journey. */
export function navReadout(
  distanceKm: number,
  durationMin: number,
  fraction: number,
): { remainingKm: number; remainingMin: number; speedKmh: number } {
  const f = Math.min(1, Math.max(0, fraction));
  const remainingKm = Math.max(0, distanceKm * (1 - f));
  const remainingMin = f >= 1 ? 0 : Math.max(1, Math.ceil(durationMin * (1 - f)));
  const speedKmh =
    f >= 1 || remainingKm <= 0
      ? 0
      : Math.min(80, Math.max(1, Math.round((remainingKm / Math.max(remainingMin, 0.5)) * 60)));
  return { remainingKm, remainingMin, speedKmh };
}

export function navProviderLabel(provider: string): string {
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
