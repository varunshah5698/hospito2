import { mutation, query } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { currentUser, isDispatch, isHospitalUserOf, requireStaff } from "./lib/authz";

const ACTIVE_CASE_STATUSES = new Set([
  "NEW",
  "TRIAGED",
  "MATCHING",
  "HOSPITAL_SELECTED",
  "AMBULANCE_ASSIGNED",
  "EN_ROUTE_TO_SCENE",
  "PATIENT_ONBOARD",
  "EN_ROUTE_TO_HOSPITAL",
  "ARRIVED",
  "BLOCKED",
  "REROUTING",
  "REQUIRES_REVIEW",
]);

const iso = (ms: number | undefined | null) =>
  ms === undefined || ms === null ? null : new Date(ms).toISOString();

/**
 * Live incoming patients for one hospital: active cases whose destination is
 * this hospital, with the assigned ambulance's last position, the latest
 * pre-alert and case milestones. Dispatch and the receiving hospital's own
 * team can read it.
 */
export const forHospital = query({
  args: { hospitalId: v.id("hospitals") },
  handler: async (ctx, { hospitalId }) => {
    const user = await currentUser(ctx);
    if (!user) throw new Error("Not authenticated");
    if (!isDispatch(user) && !user.hospitalIds.includes(hospitalId)) {
      throw new Error("Not authorized for this hospital");
    }

    const [cases, preAlerts, ambulances, hospital] = await Promise.all([
      ctx.db
        .query("emergencyCases")
        .withIndex("by_destination", (q) => q.eq("destinationHospitalId", hospitalId))
        .collect(),
      ctx.db
        .query("preAlerts")
        .withIndex("by_hospital", (q) => q.eq("hospitalId", hospitalId))
        .collect(),
      ctx.db.query("ambulances").collect(),
      ctx.db.get(hospitalId),
    ]);

    const ambulanceById = new Map(ambulances.map((a) => [a._id, a]));
    const active = cases.filter((c) => ACTIVE_CASE_STATUSES.has(c.status));

    const rows = active.map((c) => {
      const amb = c.currentAmbulanceId ? ambulanceById.get(c.currentAmbulanceId) : null;
      const pre = preAlerts
        .filter((p) => p.caseId === c._id)
        .sort((a, b) => b.createdAt - a.createdAt)[0];
      return {
        caseId: c._id,
        caseNumber: c.caseNumber,
        category: c.category,
        acuity: c.acuity,
        status: c.status,
        provenance: c.provenance,
        createdAt: new Date(c.createdAt).toISOString(),
        etaAt: iso(c.currentEtaAt ?? pre?.etaAt),
        sceneEtaAt: iso(c.sceneEtaAt),
        etaUpdatedAt: iso(c.etaUpdatedAt),
        scene: {
          lat: c.lat,
          lon: c.lon,
          locality: c.locality ?? null,
          landmark: c.incidentLandmark ?? null,
        },
        ambulance: amb
          ? {
              callSign: amb.callSign,
              status: amb.status,
              category: amb.vehicleCategory,
              lat: amb.lastLat ?? amb.baseLat ?? null,
              lon: amb.lastLon ?? amb.baseLon ?? null,
              lastLocationAt: iso(amb.lastLocationAt),
            }
          : null,
        preAlert: pre
          ? {
              id: pre._id,
              status: pre.status,
              etaAt: iso(pre.etaAt),
              previousEtaAt: iso(pre.previousEtaAt),
              etaUpdatedAt: iso(pre.etaUpdatedAt),
              createdAt: new Date(pre.createdAt).toISOString(),
              acknowledgedAt: iso(pre.acknowledgedAt),
              acceptedAt: iso(pre.acceptedAt),
              preparingAt: iso(pre.preparingAt),
              readyAt: iso(pre.readyAt),
              rejectedAt: iso(pre.rejectedAt),
              rejectionReason: pre.rejectionReason ?? null,
              requiredFacilities: pre.requiredFacilities,
              requiredSpecialists: pre.requiredSpecialists,
              ambulanceCallSign: pre.ambulanceCallSign ?? null,
              clinicalSummary: pre.clinicalSummary ?? null,
            }
          : null,
        milestones: {
          dispatched: iso(c.ambulanceAssignedAt),
          enRouteScene: iso(c.enRouteSceneAt),
          atScene: iso(c.atSceneAt),
          patientOnboard: iso(c.patientOnboardAt),
          enRouteHospital: iso(c.enRouteHospitalAt),
          arrived: iso(c.arrivedHospitalAt),
          handoff: iso(c.handoffCompletedAt),
        },
      };
    });

    rows.sort((a, b) => (a.etaAt ?? "9999").localeCompare(b.etaAt ?? "9999"));
    return {
      hospital: hospital
        ? { id: hospital._id, name: hospital.name, lat: hospital.lat, lon: hospital.lon }
        : null,
      rows,
    };
  },
});

async function nextCaseNumber(ctx: MutationCtx) {
  const counter = await ctx.db
    .query("counters")
    .withIndex("by_name", (q) => q.eq("name", "case_number"))
    .unique();
  const value = (counter?.value ?? 0) + 1;
  if (counter) await ctx.db.patch(counter._id, { value });
  else await ctx.db.insert("counters", { name: "case_number", value });
  const date = new Date(Date.now() + 5.5 * 3600 * 1000);
  const yy = String(date.getUTCFullYear()).slice(2);
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return `GH-${yy}${mm}${dd}-${String(value).padStart(4, "0")}`;
}

const DEMO_SCENARIOS = [
  {
    category: "cardiac",
    acuity: "critical",
    description: "Adult with central chest pain radiating to the left arm, diaphoretic.",
    symptoms: ["Chest pain", "Diaphoresis", "Shortness of breath"],
    facilities: ["ICU bed", "Cardiac catheterisation lab", "Ventilator"],
    specialists: ["Cardiologist", "Intensivist"],
    summary:
      "Suspected STEMI — adult with chest pain for 35 minutes, ECG shows ST elevation. Oxygen started, en route by ambulance.",
  },
  {
    category: "stroke",
    acuity: "serious",
    description: "Sudden right-sided weakness and slurred speech, onset 40 minutes ago.",
    symptoms: ["Facial droop", "Arm weakness", "Slurred speech"],
    facilities: ["CT scanner", "ICU bed", "Thrombolysis capability"],
    specialists: ["Neurologist", "Intensivist"],
    summary:
      "FAST-positive stroke — onset about 40 minutes ago. En route for urgent CT and thrombolysis assessment.",
  },
  {
    category: "trauma",
    acuity: "critical",
    description: "Road traffic collision, severe head injury, GCS 11.",
    symptoms: ["Head injury", "Bleeding", "Confusion"],
    facilities: ["Trauma team", "Operating theatre", "Blood bank", "CT scanner"],
    specialists: ["Trauma surgeon", "Neurosurgeon", "Anaesthetist"],
    summary:
      "Major trauma — road traffic collision with head injury, GCS 11. Cervical collar applied, en route.",
  },
  {
    category: "road_accident",
    acuity: "serious",
    description: "Multi-vehicle collision, suspected femur fracture and abdominal pain.",
    symptoms: ["Fracture", "Abdominal pain", "Bleeding"],
    facilities: ["Trauma team", "Operating theatre", "ICU bed"],
    specialists: ["Orthopaedic surgeon", "Trauma surgeon"],
    summary:
      "Road accident — suspected femur fracture, vitals stable. En route for orthopaedic and surgical review.",
  },
] as const;

/**
 * Demo helper: creates a realistic simulated incoming patient for this hospital
 * (case en route + active pre-alert + assigned ambulance) so the pre-alert and
 * live tracking flow can be demonstrated for any hospital.
 */
export const startDemoIncoming = mutation({
  args: { hospitalId: v.id("hospitals") },
  handler: async (ctx, { hospitalId }) => {
    const user = await requireStaff(ctx);
    if (!isHospitalUserOf(user, hospitalId) && !isDispatch(user)) {
      throw new ConvexError("Not authorized for this hospital");
    }
    const hospital = await ctx.db.get(hospitalId);
    if (!hospital) throw new ConvexError("Hospital not found");

    const now = Date.now();
    const scenario = DEMO_SCENARIOS[Math.floor(Math.random() * DEMO_SCENARIOS.length)];
    const angle = Math.random() * Math.PI * 2;
    const dist = 0.026 + Math.random() * 0.02;
    const lat = Math.max(18.89, Math.min(19.3, hospital.lat + Math.sin(angle) * dist));
    const lon = Math.max(72.77, Math.min(73.05, hospital.lon + Math.cos(angle) * dist));

    const etaMinutes = 9 + Math.floor(Math.random() * 8);
    const etaAt = now + etaMinutes * 60_000;
    const caseNumber = await nextCaseNumber(ctx);

    const available = (await ctx.db.query("ambulances").collect()).filter(
      (a) => a.isActive && a.status === "available",
    );
    const amb = available[Math.floor(Math.random() * Math.max(1, available.length))] ?? null;

    const caseId: Id<"emergencyCases"> = await ctx.db.insert("emergencyCases", {
      caseNumber,
      status: "EN_ROUTE_TO_HOSPITAL",
      category: scenario.category,
      acuity: scenario.acuity,
      lat,
      lon,
      incidentAddress: `En route from ${hospital.locality ?? "Mumbai"}, Mumbai`,
      locality: hospital.locality ?? "Mumbai",
      wardCode: hospital.wardCode,
      locationSource: "simulated",
      locationConfirmed: true,
      patientAgeGroup: "adult",
      patientSex: "unknown",
      description: scenario.description,
      reportedSymptoms: [...scenario.symptoms],
      requirementsConfirmed: true,
      requirementsConfirmedBy: user.userId,
      requirementsConfirmedAt: now - 20 * 60_000,
      destinationHospitalId: hospitalId,
      destinationApprovedBy: user.userId,
      destinationApprovedAt: now - 18 * 60_000,
      currentAmbulanceId: amb?._id,
      currentEtaAt: etaAt,
      sceneEtaAt: now - 14 * 60_000,
      etaUpdatedAt: now,
      isSimulated: true,
      provenance: "simulated",
      createdBy: user.userId,
      createdAt: now - 24 * 60_000,
      updatedAt: now,
      triagedAt: now - 23 * 60_000,
      matchingStartedAt: now - 22 * 60_000,
      hospitalSelectedAt: now - 18 * 60_000,
      ambulanceAssignedAt: now - 20 * 60_000,
      enRouteSceneAt: now - 19 * 60_000,
      atSceneAt: now - 15 * 60_000,
      patientOnboardAt: now - 12 * 60_000,
      enRouteHospitalAt: now - 10 * 60_000,
    });

    if (amb) {
      const frac = 0.4 + Math.random() * 0.25;
      const ambLat = lat + (hospital.lat - lat) * frac + (Math.random() - 0.5) * 0.004;
      const ambLon = lon + (hospital.lon - lon) * frac + (Math.random() - 0.5) * 0.004;
      await ctx.db.patch(amb._id, {
        status: "transporting",
        currentCaseId: caseId,
        lastLat: ambLat,
        lastLon: ambLon,
        lastLocationAt: now,
        lastLocationSource: "simulated",
        gpsStatus: "ok",
        updatedAt: now,
      });
    }

    const preAlertId = await ctx.db.insert("preAlerts", {
      caseId,
      hospitalId,
      status: "SENT",
      version: 1,
      clinicalSummary: scenario.summary,
      requiredFacilities: [...scenario.facilities],
      requiredSpecialists: [...scenario.specialists],
      ambulanceCallSign: amb?.callSign,
      etaAt,
      etaUpdatedAt: now,
      createdBy: user.userId,
      createdAt: now,
      sentAt: now,
      deliveredAt: now,
      updatedAt: now,
    });

    await ctx.db.insert("preAlertEvents", {
      preAlertId,
      toStatus: "SENT",
      actorId: user.userId,
      actorLabel: "Demo dispatcher",
      note: "Simulated pre-alert for demonstration",
      payload: {},
      createdAt: now,
    });

    await ctx.db.insert("hospitalIncomingCases", {
      hospitalId,
      caseId,
      status: "expected",
      etaAt,
      preAlertId,
      createdAt: now,
      updatedAt: now,
    });

    return { ok: true, caseId, preAlertId, caseNumber, etaAt };
  },
});
