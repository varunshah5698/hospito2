import { describe, expect, it } from "vitest";
import {
  animationMs,
  cumulativeMeters,
  navProviderLabel,
  navReadout,
  pointAlongRoute,
  sliceRoute,
  type LonLat,
} from "@/lib/nav-path";

// A small L-shaped road: ~1.1 km north, then ~1.05 km east.
const ROUTE: LonLat[] = [
  [72.85, 19.0],
  [72.85, 19.01],
  [72.86, 19.01],
];

describe("nav path helpers", () => {
  it("accumulates distance along the polyline", () => {
    const cum = cumulativeMeters(ROUTE);
    expect(cum).toHaveLength(3);
    expect(cum[0]).toBe(0);
    expect(cum[1]).toBeGreaterThan(1000);
    expect(cum[1]).toBeLessThan(1200);
    expect(cum[2]).toBeGreaterThan(cum[1]);
  });

  it("interpolates position and heading along the route", () => {
    const cum = cumulativeMeters(ROUTE);
    const start = pointAlongRoute(ROUTE, cum, 0);
    expect(start.lon).toBeCloseTo(72.85, 5);
    expect(start.lat).toBeCloseTo(19.0, 5);
    expect(start.heading).toBeCloseTo(0, 1); // north

    const quarter = pointAlongRoute(ROUTE, cum, 0.25);
    expect(quarter.lon).toBeCloseTo(72.85, 5);
    expect(quarter.lat).toBeGreaterThan(19.0);
    expect(quarter.lat).toBeLessThan(19.01);

    const end = pointAlongRoute(ROUTE, cum, 1);
    expect(end.lon).toBeCloseTo(72.86, 5);
    expect(end.lat).toBeCloseTo(19.01, 5);
    expect(end.heading).toBeCloseTo(90, 0); // east
  });

  it("clamps fractions outside 0..1", () => {
    const cum = cumulativeMeters(ROUTE);
    expect(pointAlongRoute(ROUTE, cum, -1).lat).toBeCloseTo(19.0, 5);
    expect(pointAlongRoute(ROUTE, cum, 2).lon).toBeCloseTo(72.86, 5);
  });

  it("slices the travelled trail between fractions", () => {
    const cum = cumulativeMeters(ROUTE);
    const slice = sliceRoute(ROUTE, cum, 0, 0.5);
    expect(slice.length).toBeGreaterThanOrEqual(2);
    expect(slice[0][0]).toBeCloseTo(72.85, 5);
    expect(slice[slice.length - 1][0]).toBeCloseTo(72.85, 4);
    expect(slice[slice.length - 1][1]).toBeGreaterThan(19.005);
    expect(slice[slice.length - 1][1]).toBeLessThanOrEqual(19.0101);
    const degenerate = sliceRoute(ROUTE, cum, 0.5, 0.5);
    expect(degenerate).toHaveLength(2);
  });

  it("compresses ETA minutes into a bounded animation length", () => {
    expect(animationMs(1)).toBe(12_000);
    expect(animationMs(20)).toBe(18_000);
    expect(animationMs(120)).toBe(34_000);
  });

  it("derives remaining distance, ETA and average speed", () => {
    expect(navReadout(5, 15, 0)).toEqual({ remainingKm: 5, remainingMin: 15, speedKmh: 20 });
    expect(navReadout(5, 15, 1)).toEqual({ remainingKm: 0, remainingMin: 0, speedKmh: 0 });
    const mid = navReadout(5, 15, 0.5);
    expect(mid.remainingKm).toBeCloseTo(2.5, 5);
    expect(mid.remainingMin).toBe(8);
    expect(mid.speedKmh).toBeGreaterThan(0);
  });

  it("labels routing providers for the HUD", () => {
    expect(navProviderLabel("tomtom")).toBe("TomTom live traffic");
    expect(navProviderLabel("osrm_public")).toBe("OSRM road network");
    expect(navProviderLabel("valhalla_public")).toBe("Valhalla road network");
    expect(navProviderLabel("other")).toBe("other");
  });
});
