import "server-only";

import { api } from "@convex/_generated/api";
import { publicQuery } from "@/lib/convex/server";
import { buildPublicDashboard, type DashboardSnapshot } from "@/lib/public-dashboard";
import type { LiveDestination } from "./types";

/** Hospital and fleet data from the existing public network snapshot. */
export type NetworkHospital = {
  id: string;
  name: string;
  area: string;
  category: string;
  categoryLabel: string;
  status: string;
  statusLabel: string;
  readiness: string;
  receivingStatus: string;
  icuAvailable: number | null;
  icuTotal: number | null;
  lat: number;
  lon: number;
};

export type NetworkAmbulance = { id: string; code: string; status: string; lat: number; lon: number };

export type NetworkSnapshot = { hospitals: NetworkHospital[]; ambulances: NetworkAmbulance[] };

export async function loadNetworkSnapshot(): Promise<NetworkSnapshot | null> {
  try {
    const snapshot = (await publicQuery(api.hospitals.publicNetwork, {})) as unknown as DashboardSnapshot;
    const data = buildPublicDashboard(snapshot);
    return {
      hospitals: data.hospitals.map((h) => ({
        id: h.id,
        name: h.displayName || h.name,
        area: h.area,
        category: h.category,
        categoryLabel: h.categoryLabel,
        status: h.status,
        statusLabel: h.statusLabel,
        readiness: h.readiness,
        receivingStatus: h.receivingStatus,
        icuAvailable: h.icuAvailable,
        icuTotal: h.icuTotal,
        lat: h.lat,
        lon: h.lon,
      })),
      ambulances: data.ambulances.map((a) => ({
        id: a.id,
        code: a.code,
        status: a.status,
        lat: a.lat,
        lon: a.lon,
      })),
    };
  } catch {
    return null;
  }
}

export function toDestination(h: NetworkHospital, selectedByPatient: boolean): LiveDestination {
  return {
    id: h.id,
    name: h.name,
    area: h.area,
    address: `${h.area}, Mumbai`,
    lat: h.lat,
    lon: h.lon,
    categoryLabel: h.categoryLabel,
    readinessLabel: h.readiness || h.statusLabel,
    receivingStatus: h.receivingStatus,
    icuAvailable: h.icuAvailable,
    icuTotal: h.icuTotal,
    selectedByPatient,
  };
}
