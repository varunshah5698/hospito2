/**
 * Demo ambulance driver roster.
 *
 * These are clearly labelled demonstration driver profiles, not real people.
 * Each profile maps to one of the fleet callsigns shown on the public network
 * dashboard (MH-01 … MH-18). Positions are Mumbai base locations; live GPS
 * positions only come from the driver's device.
 */

import type { DriverRecord, EquipmentItem } from "./types";

type Base = { area: string; lat: number; lon: number };

const BASES: Base[] = [
  { area: "Andheri East", lat: 19.1136, lon: 72.8697 },
  { area: "Kurla", lat: 19.0726, lon: 72.8845 },
  { area: "Dadar", lat: 19.0178, lon: 72.8478 },
  { area: "Bandra West", lat: 19.0596, lon: 72.8295 },
  { area: "Colaba", lat: 18.9067, lon: 72.8147 },
  { area: "Borivali", lat: 19.2307, lon: 72.8567 },
  { area: "Chembur", lat: 19.0522, lon: 72.9005 },
  { area: "Ghatkopar", lat: 19.0864, lon: 72.9082 },
  { area: "Thane", lat: 19.2183, lon: 72.9781 },
  { area: "Vashi, Navi Mumbai", lat: 19.0771, lon: 72.9986 },
  { area: "Sion", lat: 19.043, lon: 72.8628 },
  { area: "Malad West", lat: 19.1874, lon: 72.8482 },
  { area: "Goregaon", lat: 19.1663, lon: 72.8526 },
  { area: "Mulund", lat: 19.1726, lon: 72.9568 },
  { area: "Worli", lat: 19.0176, lon: 72.815 },
  { area: "Tardeo", lat: 18.965, lon: 72.812 },
  { area: "Powai", lat: 19.1197, lon: 72.9051 },
  { area: "Panvel", lat: 18.9894, lon: 73.1175 },
];

const NAMES = [
  "Demo Driver 01 · A. Kulkarni",
  "Demo Driver 02 · S. Shaikh",
  "Demo Driver 03 · R. Patil",
  "Demo Driver 04 · M. Fernandes",
  "Demo Driver 05 · V. Jadhav",
  "Demo Driver 06 · P. Desai",
  "Demo Driver 07 · N. Kamble",
  "Demo Driver 08 · T. Naik",
  "Demo Driver 09 · D. More",
  "Demo Driver 10 · K. Pawar",
  "Demo Driver 11 · J. Gaikwad",
  "Demo Driver 12 · L. Dsouza",
  "Demo Driver 13 · H. Sawant",
  "Demo Driver 14 · B. Kadam",
  "Demo Driver 15 · C. Salvi",
  "Demo Driver 16 · G. Shinde",
  "Demo Driver 17 · Y. Chavan",
  "Demo Driver 18 · F. Mistry",
];

const CATEGORIES = [
  {
    category: "cardiac_als",
    label: "Cardiac Advanced Life Support (ALS)",
    capabilities: [
      "Adult cardiac life support",
      "Defibrillation and 12-lead ECG",
      "IV therapy and drug administration",
      "Oxygen therapy and airway support",
      "Trauma stabilisation",
    ],
  },
  {
    category: "als",
    label: "Advanced Life Support (ALS)",
    capabilities: [
      "Advanced life support",
      "IV therapy and oxygen therapy",
      "Airway management",
      "Trauma stabilisation",
      "Patient monitoring",
    ],
  },
  {
    category: "bls",
    label: "Basic Life Support (BLS)",
    capabilities: ["Basic life support", "CPR and AED use", "Oxygen therapy", "Patient transport"],
  },
] as const;

function equipmentFor(category: string): EquipmentItem[] {
  const advanced = category !== "bls";
  return [
    { id: "defib", label: "Defibrillator / AED", required: true, defaultPresent: true },
    { id: "oxygen", label: "Portable oxygen cylinder", required: true, defaultPresent: true },
    { id: "suction", label: "Suction unit", required: true, defaultPresent: true },
    { id: "bvm", label: "Bag-valve mask", required: true, defaultPresent: true },
    { id: "stretcher", label: "Stretcher with restraints", required: true, defaultPresent: true },
    { id: "trauma", label: "Trauma and bleeding control kit", required: true, defaultPresent: true },
    { id: "monitor", label: "Cardiac monitor", required: advanced, defaultPresent: advanced },
    { id: "iv", label: "IV fluids and infusion kit", required: advanced, defaultPresent: advanced },
    { id: "spinal", label: "Spinal board / immobiliser", required: false, defaultPresent: true },
    { id: "nebulizer", label: "Nebulizer", required: false, defaultPresent: false },
  ];
}

export const DRIVER_ROSTER: DriverRecord[] = BASES.map((base, index) => {
  const n = index + 1;
  const code = `MH-${String(n).padStart(2, "0")}`;
  const cat = CATEGORIES[index % CATEGORIES.length];
  const registration = `MH-${String(n).padStart(2, "0")}-GH-${4000 + n * 37}`;
  return {
    id: `amb-${String(n).padStart(2, "0")}`,
    code,
    name: NAMES[index],
    phone: null,
    registration,
    vehicleCategory: cat.category,
    categoryLabel: cat.label,
    capabilities: [...cat.capabilities],
    equipment: equipmentFor(cat.category),
    baseArea: base.area,
    baseLat: base.lat,
    baseLon: base.lon,
    online: false,
    gps: null,
    activeRequestId: null,
    status: "OFFLINE" as const,
    completedTrips: [],
    notifications: [],
    checklist: {},
    updatedAt: 0,
  };
});

export function rosterSummary() {
  return DRIVER_ROSTER.map((d) => ({
    id: d.id,
    code: d.code,
    name: d.name,
    registration: d.registration,
    categoryLabel: d.categoryLabel,
    capabilities: d.capabilities,
    baseArea: d.baseArea,
  }));
}

/** True when this ambulance category can clinically support the emergency category. */
export function isSuitableFor(emergencyCategory: string, vehicleCategory: string): boolean {
  if (emergencyCategory === "general") return true;
  if (vehicleCategory === "als" || vehicleCategory === "cardiac_als") return true;
  return false;
}
