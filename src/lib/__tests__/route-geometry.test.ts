import { describe, expect, it } from "vitest";
import {
  cometSlice,
  pointAtDistance,
  prepareRoute,
} from "@/lib/patient/route-geometry";

// Simple east-west line around Dadar, ~1.9 km long.
const LINE: [number, number][] = [
  [72.8400, 19.0180],
  [72.8500, 19.0180],
  [72.8600, 19.0180],
];

describe("tracking route geometry", () => {
  it("rejects unusable routes", () => {
    expect(prepareRoute([])).toBeNull();
    expect(prepareRoute([[72.84, 19.01]])).toBeNull();
    expect(prepareRoute([[72.84, 19.01], [72.84, 19.01]])).toBeNull();
    expect(prepareRoute([[72.84, 19.01], [NaN, 19.02]])).toBeNull();
  });

  it("measures cumulative distance and interpolates points along the route", () => {
    const line = prepareRoute(LINE)!;
    expect(line.total).toBeGreaterThan(2000);
    expect(line.total).toBeLessThan(2200);

    expect(pointAtDistance(line, 0)).toEqual(LINE[0]);
    expect(pointAtDistance(line, -50)).toEqual(LINE[0]);
    expect(pointAtDistance(line, line.total + 50)).toEqual(LINE[2]);

    const mid = pointAtDistance(line, line.total / 2);
    expect(mid[0]).toBeCloseTo(72.85, 2);
    expect(mid[1]).toBeCloseTo(19.018, 5);

    // Clamped so callers can never get NaN coordinates.
    expect(pointAtDistance(line, Number.POSITIVE_INFINITY)).toEqual(LINE[2]);
  });

  it("builds a comet slice from tail to head, including vertices in between", () => {
    const line = prepareRoute(LINE)!;
    const tail = line.cum[1] - 40;
    const head = line.cum[1] + 40;
    const slice = cometSlice(line, tail, head);
    expect(slice).toHaveLength(3);
    expect(slice[1]).toEqual(LINE[1]);
    expect(slice[0][0]).toBeLessThan(LINE[1][0]);
    expect(slice[2][0]).toBeGreaterThan(LINE[1][0]);

    // Degenerate window collapses to a single point (never an empty line).
    const collapsed = cometSlice(line, 100, 50);
    expect(collapsed).toHaveLength(2);
    expect(collapsed[0]).toEqual(collapsed[1]);

    // Fully clamped outside the route.
    const past = cometSlice(line, line.total * 3, line.total * 4);
    expect(past[0]).toEqual(LINE[2]);
    expect(past[past.length - 1]).toEqual(LINE[2]);
  });
});
