import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { routeMock, conditionsMock, feedMock } = vi.hoisted(() => ({
  routeMock: vi.fn(),
  conditionsMock: vi.fn(),
  feedMock: vi.fn(),
}));

vi.mock("@/lib/routing", () => ({ route: routeMock }));
vi.mock("@/lib/conditions", () => ({
  getEtaConditions: conditionsMock,
  conditionMultiplier: (c: {
    applied: boolean;
    peak: { factor: number };
    weather: { factor: number };
  }) => (c.applied ? 1 + Math.min(0.9, c.peak.factor + c.weather.factor) : 1),
}));
vi.mock("@/lib/traffic", () => ({ getLiveIncidentFeed: feedMock }));

import { buildPublicRoutes } from "@/lib/public-routes";
import type { DashboardData } from "@/lib/public-dashboard";

function makeData(lat: number, lon: number): DashboardData {
  return {
    emergencies: [
      {
        id: "e1",
        ref: "#MH-1001",
        category: "cardiac",
        categoryLabel: "Cardiac",
        severity: "critical",
        severityLabel: "Critical",
        area: "Dadar",
        lat: 19.02,
        lon: 72.85,
        status: "EN_ROUTE_TO_HOSPITAL",
        statusLabel: "En route to hospital",
        hospitalName: "Lilavati Hospital and Research Centre",
        hospitalId: "h1",
        ambulanceCode: "AMB-1",
        etaMinutes: 12,
        reportedAt: "2026-12-21T10:00:00.000Z",
      },
    ],
    ambulances: [
      {
        id: "a1",
        code: "AMB-1",
        status: "transporting",
        statusLabel: "Transporting",
        lat,
        lon,
        area: "Dadar",
        assignment: "Case #MH-1001",
        caseId: "e1",
      },
    ],
    hospitals: [
      {
        id: "h1",
        name: "Lilavati Hospital and Research Centre",
        displayName: "Lilavati Hospital",
        area: "Bandra",
        ownership: "private",
        ownershipLabel: "Private hospital",
        category: "multi",
        categoryLabel: "Multi-speciality",
        status: "ready",
        statusLabel: "Ready",
        readiness: "ready",
        receivingStatus: "accepting",
        icuAvailable: 4,
        icuTotal: 10,
        lastUpdated: "2026-12-21T10:00:00.000Z",
        lat: 19.05,
        lon: 72.83,
        featured: true,
      },
    ],
  } as unknown as DashboardData;
}

const GEOMETRY: [number, number][] = [
  [72.86, 19.03],
  [72.855, 19.04],
  [72.83, 19.05],
];

function routeResult(overrides: { provider: string; trafficAware: boolean; durationS?: number; degraded?: boolean }) {
  return {
    provider: overrides.provider,
    profile: "driving",
    trafficAware: overrides.trafficAware,
    degraded: overrides.degraded ?? false,
    fetchedAt: "2026-12-21T10:00:00.000Z",
    alternatives:
      overrides.degraded
        ? []
        : [
            {
              distanceM: 5200,
              durationS: overrides.durationS ?? 900,
              geometry: GEOMETRY,
              summary: "fastest",
              weight: overrides.durationS ?? 900,
            },
          ],
  };
}

beforeEach(() => {
  routeMock.mockReset();
  conditionsMock.mockReset();
  feedMock.mockReset();
  conditionsMock.mockResolvedValue({
    applied: true,
    trafficAware: false,
    peak: { label: "Morning peak", factor: 0.3, window: "08:00–11:00 IST" },
    weather: {
      label: "No significant rain",
      factor: 0,
      source: "Open-Meteo current rainfall",
      rainfallMm: 0,
      monsoonMode: false,
    },
    notes: [],
  });
  feedMock.mockResolvedValue({ incidents: [], closures: [], total: 0, state: "not_configured" });
});

describe("buildPublicRoutes", () => {
  it("returns a live-traffic route without peak/weather allowances", async () => {
    routeMock.mockResolvedValue(routeResult({ provider: "tomtom", trafficAware: true }));
    const routes = await buildPublicRoutes(makeData(19.031, 72.861));

    expect(routes).toHaveLength(1);
    expect(routes[0].kind).toBe("to_hospital");
    expect(routes[0].provider).toBe("tomtom");
    expect(routes[0].trafficAware).toBe(true);
    expect(routes[0].durationMin).toBe(15);
    expect(routes[0].baseDurationMin).toBe(15);
    expect(routes[0].delayMin).toBe(0);
    expect(routes[0].distanceKm).toBe(5.2);
    expect(routes[0].coordinates).toEqual(GEOMETRY);
    expect(routes[0].factors.map((f) => f.key)).toEqual(["traffic"]);
    expect(routes[0].factors[0].tone).toBe("live");
  });

  it("adds peak/weather allowance to keyless road-network routes", async () => {
    routeMock.mockResolvedValue(
      routeResult({ provider: "osrm_public", trafficAware: false, durationS: 600 }),
    );
    const routes = await buildPublicRoutes(makeData(19.032, 72.862));

    expect(routes).toHaveLength(1);
    expect(routes[0].trafficAware).toBe(false);
    expect(routes[0].baseDurationMin).toBe(10);
    expect(routes[0].durationMin).toBe(13);
    expect(routes[0].delayMin).toBe(3);
    const peak = routes[0].factors.find((f) => f.key === "peak");
    expect(peak?.label).toBe("Morning peak +30%");
    expect(peak?.delayMin).toBe(3);
    expect(routes[0].factors.find((f) => f.key === "traffic")?.tone).toBe("estimate");
  });

  it("adds live hazard delay when a hazard intersects the route", async () => {
    routeMock.mockResolvedValue(
      routeResult({ provider: "osrm_public", trafficAware: false, durationS: 600 }),
    );
    feedMock.mockResolvedValue({
      incidents: [
        {
          id: "tomtom-1",
          type: "congestion",
          severity: "high",
          title: "Heavy jam near Dadar",
          description: null,
          lat: 19.04,
          lon: 72.855,
          radius: 200,
          status: "active",
          source: "tomtom",
          reportedBy: "TomTom Traffic",
          reportedAt: "2026-12-21T10:00:00.000Z",
          corridor: null,
          ward: null,
        },
      ],
      closures: [],
      total: 1,
      state: "available",
    });
    const routes = await buildPublicRoutes(makeData(19.033, 72.863));

    expect(routes).toHaveLength(1);
    expect(routes[0].durationMin).toBe(18);
    expect(routes[0].delayMin).toBe(8);
    const incident = routes[0].factors.find((f) => f.key === "incident");
    expect(incident?.delayMin).toBe(5);
    expect(incident?.label).toContain("+5 min");
  });

  it("skips a route when every provider fails", async () => {
    routeMock.mockResolvedValue(
      routeResult({ provider: "osrm_public", trafficAware: false, degraded: true }),
    );
    const routes = await buildPublicRoutes(makeData(19.034, 72.864));
    expect(routes).toEqual([]);
  });
});
