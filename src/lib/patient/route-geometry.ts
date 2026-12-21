/**
 * Route geometry helpers for the animated tracking map.
 *
 * Coordinates are GeoJSON [lon, lat] pairs. Distances are approximate metres
 * (equirectangular), which is accurate enough for comet/trail framing over a
 * city-scale road route.
 */

export type RouteLine = { pts: [number, number][]; cum: number[]; total: number };

/** Cumulative distance along a polyline; null when unusable (fewer than 2 points, bad numbers, zero length). */
export function prepareRoute(points: [number, number][]): RouteLine | null {
  if (!Array.isArray(points) || points.length < 2) return null;
  const cum: number[] = [0];
  for (let i = 1; i < points.length; i += 1) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
    const dx = (x1 - x0) * Math.cos(((y0 + y1) / 2) * (Math.PI / 180)) * 111_320;
    const dy = (y1 - y0) * 110_540;
    cum.push(cum[i - 1] + Math.hypot(dx, dy));
  }
  const total = cum[cum.length - 1];
  return total > 0 ? { pts: points, cum, total } : null;
}

/** Point at `distance` metres along the polyline, clamped to [0, total]. */
export function pointAtDistance(line: RouteLine, distance: number): [number, number] {
  const d = Math.max(0, Math.min(line.total, distance));
  let lo = 0;
  let hi = line.cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (line.cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const span = line.cum[hi] - line.cum[lo];
  const k = span > 0 ? (d - line.cum[lo]) / span : 0;
  const [x0, y0] = line.pts[lo];
  const [x1, y1] = line.pts[hi];
  return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k];
}

/** The slice of the route from `tail` to `head` (metres), including any vertices in between. */
export function cometSlice(line: RouteLine, tail: number, head: number): [number, number][] {
  const t = Math.max(0, Math.min(line.total, tail));
  const h = Math.max(t, Math.min(line.total, head));
  const out: [number, number][] = [pointAtDistance(line, t)];
  for (let i = 1; i < line.pts.length - 1; i += 1) {
    if (line.cum[i] > t && line.cum[i] < h) out.push(line.pts[i]);
  }
  out.push(pointAtDistance(line, h));
  return out;
}
