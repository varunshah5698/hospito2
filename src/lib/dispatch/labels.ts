/** Display labels shared by the driver API and driver UI. */

export const CATEGORY_SHORT_LABEL: Record<string, string> = {
  cardiac: "Cardiac emergency",
  stroke: "Stroke / neurological emergency",
  accident_trauma: "Accident / trauma",
  respiratory: "Breathing difficulty",
  obstetric: "Pregnancy / obstetric emergency",
  general: "General emergency",
};

export const URGENCY_DRIVER_LABEL: Record<string, string> = {
  critical: "Critical",
  high: "High",
  moderate: "Moderate",
  low: "Low",
};

export const EVENT_LABEL: Record<string, string> = {
  request_created: "Emergency request received",
  searching: "Searching for an available ambulance",
  offer_sent: "Offer sent to ambulance",
  offer_accepted: "Driver accepted the request",
  offer_rejected: "Driver rejected the offer",
  offer_expired: "Offer expired without response",
  offer_withdrawn: "Offer withdrawn (driver offline)",
  en_route_to_patient: "Started navigation to patient",
  arrived_at_patient: "Arrived at patient",
  picked_up: "Patient picked up",
  en_route_to_hospital: "Started navigation to hospital",
  prealert_recorded: "Hospital pre-alert recorded",
  arrived_at_hospital: "Arrived at hospital",
  completed: "Trip completed",
  route_updated: "Route updated",
  driver_gps_restored: "GPS signal restored",
  driver_gps_lost: "GPS signal lost",
  report: "Driver report",
};
