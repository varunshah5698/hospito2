import { DriverPortal } from "@/components/driver/driver-portal";

export const metadata = {
  title: "Ambulance Driver Portal",
  description:
    "Golden Hour ambulance driver dashboard: receive real-time emergency offers, navigate to the patient's exact location, relay live GPS and complete the trip. Demonstration mode — call 112 or 108 for a real emergency.",
};

export default function DriverPortalPage() {
  return <DriverPortal />;
}
