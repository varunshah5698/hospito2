import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PublicDashboard } from "../public-dashboard";

describe("PublicDashboard", () => {
  it("renders every dashboard section with sample figures and IST clock", () => {
    const html = renderToStaticMarkup(<PublicDashboard now="2026-12-21T13:30:00.000Z" />);

    for (const text of [
      "Hospito",
      "All Systems Operational",
      "Mon, 21 Dec 2026 • 19:00",
      "Active Emergencies",
      "Ambulances Active",
      "Hospitals Available",
      "Avg Response Time",
      "Live Ambulance Tracking – Mumbai",
      "3D map of Mumbai",
      "Hospital Network",
      "KEM Hospital",
      "Hospital Types",
      "Emergency Analytics",
      "Recent Activity",
    ]) {
      expect(html).toContain(text);
    }
  });
});
