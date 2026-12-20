import { describe, expect, it } from "vitest";
import {
  buildPublicActivity,
  buildPublicAnalytics,
  buildPublicHospitalAnalytics,
  istDayKey,
  istHourOfDay,
  type PublicCaseLike,
} from "@convex/lib/publicAnalytics";

// 22:00 IST on 20 Dec 2026.
const NOW = Date.parse("2026-12-20T16:30:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function caseRow(overrides: Partial<PublicCaseLike> & { _id: string }): PublicCaseLike {
  return {
    status: "CLOSED",
    category: "cardiac",
    acuity: "critical",
    createdAt: NOW - HOUR,
    ...overrides,
  };
}

describe("public analytics aggregation (Convex helper)", () => {
  it("buckets timestamps in IST, not UTC", () => {
    // 18:30 UTC is already 00:00 IST the next day.
    const ms = Date.parse("2026-12-20T18:30:00.000Z");
    expect(istDayKey(ms)).toBe("2026-12-21");
    expect(istHourOfDay(ms)).toBe(0);
    expect(istHourOfDay(ms - 1)).toBe(23);
  });

  it("builds real daily, hourly, delta and response-time aggregates", () => {
    const cases: PublicCaseLike[] = [
      // today: created 21:00 IST, on scene +14m, handed off 21:33 IST
      caseRow({ _id: "c1", atSceneAt: NOW - HOUR + 14 * MIN, handoffCompletedAt: NOW - HOUR + 33 * MIN }),
      // today: created 20:00 IST, on scene +18m, closed 21:30 IST
      caseRow({ _id: "c2", createdAt: NOW - 2 * HOUR, atSceneAt: NOW - 2 * HOUR + 18 * MIN, closedAt: NOW - 30 * MIN }),
      // 3 days ago: 20 min response, resolved same day
      caseRow({
        _id: "c3",
        createdAt: NOW - 3 * DAY,
        atSceneAt: NOW - 3 * DAY + 20 * MIN,
        closedAt: NOW - 3 * DAY + 40 * MIN,
      }),
      // 8 days ago (previous 7-day window): 10 min response
      caseRow({
        _id: "c4",
        createdAt: NOW - 8 * DAY,
        atSceneAt: NOW - 8 * DAY + 10 * MIN,
        closedAt: NOW - 8 * DAY + 50 * MIN,
      }),
      // previous 24h window only
      caseRow({ _id: "c5", createdAt: NOW - 25 * HOUR }),
      // older than the 30-day window: ignored by daily and response stats
      caseRow({ _id: "c6", createdAt: NOW - 40 * DAY, atSceneAt: NOW - 40 * DAY + 5 * MIN }),
    ];

    const a = buildPublicAnalytics(cases, NOW);

    expect(a.daily).toHaveLength(30);
    expect(a.daily[0].day).toBe("2026-11-21");
    expect(a.daily[29]).toMatchObject({ day: "2026-12-20", incoming: 2, resolved: 2 });
    expect(a.daily.find((d) => d.day === "2026-12-17")).toMatchObject({ incoming: 1, resolved: 1 });
    expect(a.daily.find((d) => d.day === "2026-12-12")).toMatchObject({ incoming: 1, resolved: 1 });
    // 40 days ago is outside the 30-day window.
    expect(a.daily.reduce((s, d) => s + d.incoming, 0)).toBe(5);

    expect(a.hourly).toHaveLength(12);
    expect(a.hourly[0].hour).toBe(0);
    expect(a.hourly[11].hour).toBe(22);
    expect(a.hourly[10]).toEqual({ hour: 20, incoming: 2, resolved: 2 });
    expect(a.hourly[11]).toEqual({ hour: 22, incoming: 0, resolved: 0 });
    expect(a.hourly.reduce((s, h) => s + h.incoming, 0)).toBe(2);

    expect(a.newLast24h).toBe(2);
    expect(a.newPrev24h).toBe(1);

    // Response samples inside 30 days: 14, 18, 20 (last 7 days) and 10 (prior 7 days).
    expect(a.response.medianMin).toBe(16);
    expect(a.response.deltaPct).toBe(80);
    expect(a.response.trend).toHaveLength(12);
    expect(a.response.trend.at(-1)).toEqual({ day: "2026-12-20", medianMin: 16 });
    expect(a.response.trend.find((t) => t.day === "2026-12-17")?.medianMin).toBe(20);
    expect(a.response.trend.find((t) => t.day === "2026-12-12")?.medianMin).toBe(10);
    expect(a.response.trend.find((t) => t.day === "2026-12-19")?.medianMin).toBeNull();
  });

  it("returns nulls instead of invented values when there is nothing to aggregate", () => {
    const a = buildPublicAnalytics([], NOW);
    expect(a.daily.every((d) => d.incoming === 0 && d.resolved === 0)).toBe(true);
    expect(a.response.medianMin).toBeNull();
    expect(a.response.deltaPct).toBeNull();
    expect(a.newLast24h).toBe(0);
  });

  it("builds a newest-first activity feed without exposing case ids", () => {
    const c1 = caseRow({
      _id: "raw-case-id-1",
      createdAt: NOW - 60 * MIN,
      ambulanceAssignedAt: NOW - 55 * MIN,
      arrivedHospitalAt: NOW - 30 * MIN,
      handoffCompletedAt: NOW - 20 * MIN,
      locality: "Bandra West",
      wardCode: "H/W",
      destinationHospitalId: "h1",
      currentAmbulanceId: "a1",
    });
    // Future timestamps are ignored so the feed never shows events that have not happened.
    const c2 = caseRow({
      _id: "raw-case-id-2",
      createdAt: NOW - 10 * MIN,
      ambulanceAssignedAt: NOW + 5 * MIN,
      handoffCompletedAt: NOW + 30 * MIN,
    });
    const hospitalNames = new Map([["h1", "Lilavati"]]);
    const ambulanceCodes = new Map([["a1", "MH-01-AMB-06"]]);

    const events = buildPublicActivity([c1, c2], hospitalNames, ambulanceCodes, NOW);

    // c2's future dispatch/handoff events are skipped; c2's report (NOW-10m) is newest.
    expect(events.map((e) => e.kind)).toEqual([
      "reported",
      "resolved",
      "arrived",
      "dispatched",
      "reported",
    ]);
    expect(events[0].at).toBe(new Date(NOW - 10 * MIN).toISOString());
    expect(events[0].hospitalName).toBeNull();
    expect(events.every((e) => !e.id.includes("raw-case-id"))).toBe(true);
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
    const resolved = events.find((e) => e.kind === "resolved")!;
    expect(resolved).toMatchObject({
      at: new Date(NOW - 20 * MIN).toISOString(),
      locality: "Bandra West",
      wardCode: "H/W",
      hospitalName: "Lilavati",
      ambulanceCode: "MH-01-AMB-06",
      category: "cardiac",
      acuity: "critical",
    });
    expect(buildPublicActivity([c1, c2], hospitalNames, ambulanceCodes, NOW, 2)).toHaveLength(2);
  });
});

describe("per-hospital public analytics (Convex helper)", () => {
  const routed = (overrides: Partial<PublicCaseLike> & { _id: string }): PublicCaseLike =>
    caseRow({ destinationHospitalId: "h1", ...overrides });

  const cases: PublicCaseLike[] = [
    // today, completed: dispatch 5m, onboard +14m, arrived +31m, handoff +33m
    routed({
      _id: "h1",
      status: "CLOSED",
      category: "cardiac",
      acuity: "critical",
      createdAt: NOW - HOUR,
      ambulanceAssignedAt: NOW - HOUR + 5 * MIN,
      patientOnboardAt: NOW - HOUR + 14 * MIN,
      arrivedHospitalAt: NOW - HOUR + 31 * MIN,
      handoffCompletedAt: NOW - HOUR + 33 * MIN,
      closedAt: NOW - HOUR + 40 * MIN,
    }),
    // today, still en route to this hospital
    routed({
      _id: "h2",
      status: "EN_ROUTE_TO_HOSPITAL",
      category: "stroke",
      acuity: "serious",
      createdAt: NOW - 2 * HOUR,
      ambulanceAssignedAt: NOW - 2 * HOUR + 5 * MIN,
      patientOnboardAt: NOW - 2 * HOUR + 14 * MIN,
    }),
    // 3 days ago, handed off
    routed({
      _id: "h3",
      status: "HANDOFF_COMPLETED",
      category: "cardiac",
      acuity: "critical",
      createdAt: NOW - 3 * DAY,
      ambulanceAssignedAt: NOW - 3 * DAY + 5 * MIN,
      patientOnboardAt: NOW - 3 * DAY + 14 * MIN,
      arrivedHospitalAt: NOW - 3 * DAY + 31 * MIN,
      handoffCompletedAt: NOW - 3 * DAY + 33 * MIN,
    }),
    // 10 days ago, cancelled before transport
    routed({ _id: "h4", status: "CANCELLED", category: "trauma", acuity: "stable", createdAt: NOW - 10 * DAY }),
    // 5 days ago, arrived and still active
    routed({
      _id: "h6",
      status: "ARRIVED",
      category: "cardiac",
      acuity: "critical",
      createdAt: NOW - 5 * DAY,
      ambulanceAssignedAt: NOW - 5 * DAY + 5 * MIN,
      patientOnboardAt: NOW - 5 * DAY + 14 * MIN,
      arrivedHospitalAt: NOW - 5 * DAY + 31 * MIN,
    }),
    // 40 days ago, still active: counts as active now but not in the 30-day cohort
    routed({
      _id: "h5",
      status: "PATIENT_ONBOARD",
      category: "obstetric",
      acuity: "serious",
      createdAt: NOW - 40 * DAY,
      ambulanceAssignedAt: NOW - 40 * DAY + 5 * MIN,
      patientOnboardAt: NOW - 40 * DAY + 14 * MIN,
    }),
  ];

  it("summarises case load, mix, outcomes and median times for one hospital", () => {
    const a = buildPublicHospitalAnalytics(cases, NOW);

    expect(a.daily).toHaveLength(30);
    expect(a.daily[29]).toMatchObject({ day: "2026-12-20", incoming: 2, resolved: 1 });
    expect(a.daily.find((d) => d.day === "2026-12-17")).toMatchObject({ incoming: 1, resolved: 1 });
    expect(a.daily.find((d) => d.day === "2026-12-15")).toMatchObject({ incoming: 1, resolved: 0 });
    expect(a.daily.find((d) => d.day === "2026-12-10")).toMatchObject({ incoming: 1, resolved: 0 });
    expect(a.daily.reduce((s, d) => s + d.incoming, 0)).toBe(5);

    expect(a.categories).toEqual([
      { category: "cardiac", count: 3 },
      { category: "stroke", count: 1 },
      { category: "trauma", count: 1 },
    ]);
    expect(a.acuity).toEqual([
      { acuity: "critical", count: 3 },
      { acuity: "serious", count: 1 },
      { acuity: "stable", count: 1 },
    ]);

    expect(a.totals).toEqual({
      cases30d: 5,
      completed30d: 2,
      active30d: 2,
      cancelled30d: 1,
      activeNow: 3,
      last24h: 2,
      prev24h: 0,
      medianDispatchMin: 5,
      medianSceneToHospitalMin: 17,
      medianCallToArrivalMin: 31,
    });
    // Cohort outcomes always add up to the 30-day case count.
    expect(a.totals.completed30d + a.totals.active30d + a.totals.cancelled30d).toBe(a.totals.cases30d);
  });

  it("returns zeros and null medians for a hospital with no routed cases", () => {
    const a = buildPublicHospitalAnalytics([], NOW);
    expect(a.daily.every((d) => d.incoming === 0 && d.resolved === 0)).toBe(true);
    expect(a.categories).toEqual([]);
    expect(a.acuity).toEqual([]);
    expect(a.totals).toEqual({
      cases30d: 0,
      completed30d: 0,
      active30d: 0,
      cancelled30d: 0,
      activeNow: 0,
      last24h: 0,
      prev24h: 0,
      medianDispatchMin: null,
      medianSceneToHospitalMin: null,
      medianCallToArrivalMin: null,
    });
  });
});
