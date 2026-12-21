import { connection } from "next/server";
import { api } from "@convex/_generated/api";
import { publicQuery } from "@/lib/convex/server";
import { buildPublicDashboard, type DashboardSnapshot } from "@/lib/public-dashboard";
import { PatientPortal } from "@/components/patient/patient-portal";

// Live network snapshot is read per request; a static copy would go stale.
export const instant = false;

export const metadata = {
  title: "Find Ambulance · Emergency Dispatch",
  description:
    "Request an ambulance directly: share your location, phone number and landmark, then find and track the nearest available ambulance. Demonstration mode — dispatch is simulated; call 112 or 108 for a real emergency.",
};

export default async function EmergencyPage() {
  await connection();
  let snapshot: DashboardSnapshot | null = null;
  try {
    snapshot = (await publicQuery(api.hospitals.publicNetwork, {})) as unknown as DashboardSnapshot;
  } catch {
    snapshot = null;
  }
  const data = buildPublicDashboard(snapshot);
  return (
    <PatientPortal
      networkAvailable={data.available}
      hospitalCount={data.hospitals.length}
    />
  );
}
