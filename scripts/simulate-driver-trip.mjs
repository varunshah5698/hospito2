/**
 * Simulated end-to-end driver trip (no real device or ambulance needed).
 *
 * Drives the public HTTP API against a running server (default
 * http://127.0.0.1:3000) and walks through:
 *   driver online -> patient request -> offer -> 15s expiry -> reassignment ->
 *   rejection -> waiting -> next driver online -> accept -> pickup navigation
 *   with GPS + route sync -> arrival -> pickup -> hospital navigation ->
 *   arrival -> completion.
 *
 * Every step reads the patient endpoint to check that the patient page and the
 * driver portal share the same live state. All GPS sent here is explicitly
 * labelled source="simulated_test".
 *
 * Usage: node scripts/simulate-driver-trip.mjs [baseUrl]
 */

const BASE = process.argv[2] || "http://127.0.0.1:3000";
const GPS_INTERVAL_MS = 1200;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers ?? {}) },
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, json };
}

function check(condition, label) {
  if (!condition) {
    console.error(`FAIL  ${label}`);
    process.exitCode = 1;
    throw new Error(label);
  }
  console.log(`PASS  ${label}`);
}

async function patientView(id) {
  const res = await api(`/api/patient/requests/${id}`);
  return res.json.request;
}

async function driverState(id) {
  const res = await api(`/api/driver/${id}/state`);
  return res.json;
}

async function setOnline(id, online) {
  const res = await api(`/api/driver/${id}/availability`, { method: "POST", body: JSON.stringify({ online }) });
  return res;
}

async function main() {
  const roster = await api("/api/driver/roster");
  check(Array.isArray(roster.json.drivers) && roster.json.drivers.length >= 3, "driver roster loads");

  // Start clean: all demo drivers offline except the two we control.
  for (const d of roster.json.drivers) await setOnline(d.id, false);
  await setOnline("amb-02", true); // Kurla base — nearest to the pickup
  await setOnline("amb-01", true); // Andheri East base — next candidate

  const hospitalsRes = await api("/api/patient/hospitals?lat=19.0726&lon=72.8845");
  check(hospitalsRes.ok && hospitalsRes.json.hospitals.length > 0, "patient hospital list loads");
  const chosenHospital = hospitalsRes.json.hospitals[0];

  const now = Date.now();
  const created = await api("/api/patient/requests", {
    method: "POST",
    body: JSON.stringify({
      clientId: "pat_sim_e2e_client",
      contactPhone: "+91 9800000000",
      preferredHospitalId: chosenHospital.id,
      summary: {
        category: "cardiac",
        urgentHelp: true,
        urgency: "high",
        urgencyBasis: ["category_reported"],
        description: "Simulated test: severe chest pain",
        symptoms: ["chest pain"],
        conscious: "yes",
        breathingDifficulty: "yes",
        severeBleeding: "no",
        onsetLabel: "Just now",
        redFlags: [],
        disclaimer: "Not a diagnosis",
        generatedAt: now,
      },
      location: {
        label: "Kurla, Mumbai",
        lat: 19.0726,
        lon: 72.8845,
        accuracyM: 8,
        locality: "Kurla",
        address: "Kurla, Mumbai",
        source: "landmark",
        sharedAt: now,
      },
      conversation: { lang: "en", messages: [] },
    }),
  });
  check(created.status === 201 && created.json.request?.id, "patient creates emergency request");
  const requestId = created.json.request.id;
  const emergencyId = created.json.request.emergencyId;

  // 1. Offer is sent to every available online driver at once (amb-02 and amb-01).
  const offerFor2 = (await driverState("amb-02")).offer;
  const offerFor1 = (await driverState("amb-01")).offer;
  check(offerFor2?.requestId === requestId, "nearest driver (MH-02) receives the offer");
  check(offerFor1?.requestId === requestId, "other available driver (MH-01) also receives the offer");
  check(offerFor2?.pickup.lat === 19.0726 && offerFor2?.pickup.lon === 72.8845, "offer carries exact patient-selected pickup coordinates");
  check(offerFor2?.preferredHospital?.name === chosenHospital.name, "offer carries patient's preferred hospital");
  const patientDuringOffer = await patientView(requestId);
  check(patientDuringOffer.status === "ASSIGNING" && patientDuringOffer.ambulance === null, "patient sees searching, not an unconfirmed assignment");

  // 2. amb-02 rejects: amb-01 keeps the offer, patient still not assigned.
  const rejectedEarly = await api("/api/driver/amb-02/offer", { method: "POST", body: JSON.stringify({ requestId, action: "reject" }) });
  check(rejectedEarly.ok, "driver rejects the offer");
  check((await driverState("amb-02")).offer === null, "rejecting driver no longer holds the offer");
  check((await driverState("amb-01")).offer?.requestId === requestId, "other offered driver keeps the offer after a rejection");

  // 3. amb-01 lets the 15-second offer expire -> nobody left -> request waits.
  const waitMs = Math.max(0, offerFor1.expiresAt - Date.now()) + 1200;
  console.log(`...   waiting ${Math.ceil(waitMs / 1000)}s for the 15-second offer to expire`);
  await sleep(waitMs);
  await api("/api/driver/amb-01/state");
  const waitingView = await patientView(requestId);
  check((await driverState("amb-01")).offer === null, "expired driver no longer holds the offer");
  check(waitingView.status === "ASSIGNING" && waitingView.ambulance === null, "patient stays in searching state after expiry and rejection");

  // 4. A new driver comes online and picks up the waiting request (other drivers offline for a deterministic run).
  for (const d of roster.json.drivers) {
    if (d.id !== "amb-03") await setOnline(d.id, false);
  }
  await setOnline("amb-03", true);
  const offerFor3 = (await driverState("amb-03")).offer;
  check(offerFor3?.requestId === requestId, "newly online available driver receives the waiting request");

  // 5. Accept; duplicate/late accept is rejected.
  const accepted = await api("/api/driver/amb-03/offer", { method: "POST", body: JSON.stringify({ requestId, action: "accept" }) });
  check(accepted.ok, "driver accepts offer");
  const duplicate = await api("/api/driver/amb-03/offer", { method: "POST", body: JSON.stringify({ requestId, action: "accept" }) });
  check(!duplicate.ok, "duplicate acceptance is rejected by the backend");
  const tripState = await driverState("amb-03");
  check(tripState.trip?.status === "REQUEST_ACCEPTED", "driver sees accepted trip");
  check(tripState.trip?.patientPhone === "+91 9800000000", "full patient details appear only after acceptance");
  let view = await patientView(requestId);
  check(view.status === "ASSIGNED" && view.ambulance?.code === "MH-03", "patient sees ambulance MH-03 assigned");
  check(view.ambulance?.positionAvailable === false, "no ambulance coordinates are shown before a real GPS fix");

  // 6. Route to pickup + GPS relay (simulated test source, clearly labelled).
  const pickupRoute = await api("/api/route", {
    method: "POST",
    body: JSON.stringify({ from: { lat: 19.0178, lon: 72.8478 }, to: { lat: 19.0726, lon: 72.8845 }, alternatives: 2 }),
  });
  check(pickupRoute.ok && pickupRoute.json.alternatives.length >= 1, "pickup road route calculated");
  const alt = pickupRoute.json.alternatives[0];

  const illegal = await api("/api/driver/amb-03/action", { method: "POST", body: JSON.stringify({ requestId, action: "complete_trip" }) });
  check(!illegal.ok, "illegal status jump is rejected");

  const startNav = await api("/api/driver/amb-03/action", { method: "POST", body: JSON.stringify({ requestId, action: "start_patient_navigation" }) });
  check(startNav.ok, "driver starts patient navigation");
  const postRoute = await api("/api/driver/amb-03/route", {
    method: "POST",
    body: JSON.stringify({ requestId, leg: "to_patient", geometry: alt.geometry, distanceM: alt.distanceM, durationS: alt.durationS, provider: pickupRoute.json.provider, trafficAware: pickupRoute.json.trafficAware }),
  });
  check(postRoute.ok, "pickup route published to shared record");

  const geo = alt.geometry;
  const pointAt = (f) => {
    const i = Math.min(geo.length - 1, Math.max(0, Math.floor(f * (geo.length - 1))));
    return { lat: geo[i][1], lon: geo[i][0] };
  };
  const p1 = pointAt(0.1);
  const gps1 = await api("/api/driver/amb-03/location", {
    method: "POST",
    body: JSON.stringify({ lat: p1.lat, lon: p1.lon, speedKmh: 40, heading: 90, accuracyM: 12, at: Date.now(), requestId, ambulanceId: "amb-03", source: "simulated_test" }),
  });
  check(gps1.ok, "driver GPS update accepted (simulated test source)");
  view = await patientView(requestId);
  check(view.status === "EN_ROUTE_TO_SCENE", "patient sees ambulance en route");
  check(view.ambulance?.lat === p1.lat && view.ambulance?.lon === p1.lon, "patient map receives the same ambulance GPS coordinates");
  check(view.ambulance?.source === "simulated_test", "simulated test GPS is labelled on the patient page");
  check(view.route.leg === "to_scene" && view.route.geometry.length > 1, "patient map receives the shared route geometry");
  check(view.ambulance?.etaMinutes !== null && view.ambulance.etaMinutes > 0, "patient sees route-based ETA");
  check(view.hospital?.id === chosenHospital.id, "destination is the patient's chosen hospital");

  // 7. Arrived at patient -> pickup register.
  check((await api("/api/driver/amb-03/action", { method: "POST", body: JSON.stringify({ requestId, action: "arrived_at_patient" }) })).ok, "driver marks arrived at patient");
  check((await patientView(requestId)).status === "ARRIVING", "patient status updates immediately on arrival");

  const p2 = pointAt(0.7);
  await api("/api/driver/amb-03/location", { method: "POST", body: JSON.stringify({ lat: p2.lat, lon: p2.lon, speedKmh: 0, heading: 0, accuracyM: 10, source: "simulated_test" }) });
  check((await api("/api/driver/amb-03/action", { method: "POST", body: JSON.stringify({ requestId, action: "picked_up" }) })).ok, "driver confirms patient picked up");
  view = await patientView(requestId);
  check(view.status === "PATIENT_PICKED_UP" && view.ambulance?.lat === p2.lat, "patient page switches to picked-up state with live position");

  // 8. Hospital leg.
  const hospRoute = await api("/api/route", {
    method: "POST",
    body: JSON.stringify({ from: { lat: 19.0726, lon: 72.8845 }, to: { lat: chosenHospital.lat, lon: chosenHospital.lon }, alternatives: 1 }),
  });
  check(hospRoute.ok && hospRoute.json.alternatives.length >= 1, "ambulance-to-hospital route calculated");
  const hAlt = hospRoute.json.alternatives[0];
  check((await api("/api/driver/amb-03/action", { method: "POST", body: JSON.stringify({ requestId, action: "start_hospital_navigation" }) })).ok, "driver starts hospital navigation");
  const hPost = await api("/api/driver/amb-03/route", {
    method: "POST",
    body: JSON.stringify({ requestId, leg: "to_hospital", geometry: hAlt.geometry, distanceM: hAlt.distanceM, durationS: hAlt.durationS, provider: hospRoute.json.provider, trafficAware: hospRoute.json.trafficAware }),
  });
  check(hPost.ok, "hospital route published to shared record");
  const hp = hAlt.geometry[Math.floor((hAlt.geometry.length - 1) / 2)];
  await api("/api/driver/amb-03/location", { method: "POST", body: JSON.stringify({ lat: hp[1], lon: hp[0], speedKmh: 45, heading: 180, accuracyM: 10, source: "simulated_test" }) });
  view = await patientView(requestId);
  check(view.status === "EN_ROUTE_TO_HOSPITAL" && view.hospital?.name === chosenHospital.name, "patient sees hospital journey to chosen hospital");
  check(view.route.leg === "to_hospital" && view.ambulance?.lat === hp[1], "patient sees hospital route and live position");
  check(view.hospital?.travelMinutes !== null && view.hospital.travelMinutes > 0, "patient sees hospital ETA");
  const tripNow = (await driverState("amb-03")).trip;
  check(tripNow?.prealertRecorded === true, "hospital pre-alert event recorded on shared trip");

  // 9. Destination/report flows.
  const report = await api("/api/driver/amb-03/report", { method: "POST", body: JSON.stringify({ requestId, kind: "road_blockage", text: "Road fully blocked" }) });
  check(report.ok, "driver road blockage report recorded");
  const destIssue = await api("/api/driver/amb-03/report", { method: "POST", body: JSON.stringify({ requestId, kind: "destination_issue", text: "Hospital not accepting patient" }) });
  check(destIssue.ok, "driver destination issue recorded");
  check((await patientView(requestId)).hospital?.id === chosenHospital.id, "destination is not silently overwritten after an issue report");

  const checklist = await api("/api/driver/amb-03/checklist", { method: "POST", body: JSON.stringify({ itemId: "oxygen", present: true }) });
  check(checklist.ok, "equipment checklist saved");

  // 10. Arrive + complete.
  check((await api("/api/driver/amb-03/action", { method: "POST", body: JSON.stringify({ requestId, action: "arrived_at_hospital" }) })).ok, "driver marks arrived at hospital");
  view = await patientView(requestId);
  check(view.status === "ARRIVED_AT_HOSPITAL" && view.activeStage === "arrived_hospital", "patient sees arrival state");
  check((await api("/api/driver/amb-03/action", { method: "POST", body: JSON.stringify({ requestId, action: "complete_trip" }) })).ok, "driver completes trip");
  view = await patientView(requestId);
  check(view.status === "HANDED_OVER" && view.activeStage === "handed_over", "patient sees completed trip");
  check(view.timeline.length >= 8, "shared timeline recorded every important step");
  const finalDriver = await driverState("amb-03");
  check(finalDriver.trip === null && finalDriver.driver.status === "AVAILABLE" && finalDriver.history.some((h) => h.requestId === requestId), "driver is available again and trip is in history");

  // Cleanup: drivers offline.
  for (const d of roster.json.drivers) await setOnline(d.id, false);

  console.log(`\nOK  Simulated trip ${emergencyId} completed end-to-end.`);
}

// GPS_INTERVAL_MS is kept for scripts that stream GPS; this walkthrough sends discrete points.
void GPS_INTERVAL_MS;

main().catch((err) => {
  console.error("Simulation failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
