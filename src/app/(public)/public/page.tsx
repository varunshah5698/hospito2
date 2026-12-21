import { connection } from "next/server";
import { PublicDashboard } from "@/components/public/dashboard/public-dashboard";

// Request-time clock for the status bar; the dashboard itself is one self-contained component.
export const instant = false;

export const metadata = {
  title: "Mumbai Emergency Network",
  description:
    "Public view of Mumbai's emergency-response network: live ambulance tracking, hospital network status, emergency analytics and recent activity. Demonstration figures are sample data.",
};

export default async function PublicNetworkPage() {
  await connection();
  return <PublicDashboard now={new Date().toISOString()} />;
}
