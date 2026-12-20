import { NextResponse } from "next/server";
import { z } from "zod";
import { haversineKm } from "@/lib/geo";
import { buildDispatchPlan } from "@/lib/patient/simulation";
import { createLiveRequestRecord } from "@/lib/dispatch/engine";
import { withDispatchStore } from "@/lib/dispatch/store";
import { loadNetworkSnapshot, toDestination, type NetworkHospital } from "@/lib/dispatch/network";
import { computeLiveRequestView } from "@/lib/dispatch/view";
import { listRequestRecords } from "@/lib/patient/store";
import { computeRequestView } from "@/lib/patient/simulation";
import type {
  AmbulanceCandidate,
  ConversationLanguage,
  EmergencyRequestRecord,
  HospitalCandidate,
  PatientRequestListItem,
} from "@/lib/patient/types";

const tri = z.enum(["yes", "no", "unknown"]).nullable();

const requestSchema = z.object({
  clientId: z.string().min(6).max(80),
  contactPhone: z.string().max(24).nullable().optional(),
  preferredHospitalId: z.string().max(120).nullable().optional(),
  summary: z.object({
    category: z.enum(["cardiac", "stroke", "accident_trauma", "respiratory", "obstetric", "general"]),
    urgentHelp: z.boolean(),
    urgency: z.enum(["critical", "high", "moderate", "low"]),
    urgencyBasis: z.array(z.string()),
    description: z.string().max(800),
    symptoms: z.array(z.string().max(80)).max(12),
    conscious: tri,
    breathingDifficulty: tri,
    severeBleeding: tri,
    onsetLabel: z.string().max(80).nullable(),
    redFlags: z.array(z.string()).max(12),
    disclaimer: z.string().max(600),
    generatedAt: z.number(),
  }),
  location: z.object({
    label: z.string().min(1).max(160),
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    accuracyM: z.number().nonnegative().max(100000).nullable(),
    locality: z.string().max(120).nullable(),
    address: z.string().max(240).nullable(),
    source: z.enum(["gps", "landmark"]),
    sharedAt: z.number(),
  }),
  conversation: z.object({
    lang: z.enum(["en", "hi", "mr"]),
    messages: z
      .array(
        z.object({
          id: z.string().max(80),
          role: z.enum(["assistant", "patient"]),
          text: z.string().max(2000),
          at: z.number(),
          kind: z.enum(["text", "summary", "location"]).optional(),
        }),
      )
      .max(120),
  }),
});

function pickDestination(
  hospitals: NetworkHospital[],
  patient: { lat: number; lon: number },
  preferredHospitalId: string | null | undefined,
): { hospital: NetworkHospital; selectedByPatient: boolean } | null {
  if (preferredHospitalId) {
    const chosen = hospitals.find((h) => h.id === preferredHospitalId);
    if (chosen) return { hospital: chosen, selectedByPatient: true };
  }
  const pools = [
    hospitals.filter((h) => h.status === "ready"),
    hospitals.filter((h) => h.status === "limited"),
  ];
  for (const pool of pools) {
    let best: { hospital: NetworkHospital; km: number } | null = null;
    for (const h of pool) {
      const km = haversineKm(patient, { lat: h.lat, lon: h.lon });
      if (!best || km < best.km) best = { hospital: h, km };
    }
    if (best) return { hospital: best.hospital, selectedByPatient: false };
  }
  return null;
}

export async function GET(request: Request) {
  const clientId = new URL(request.url).searchParams.get("clientId") ?? "";
  if (!clientId) return NextResponse.json({ requests: [] });
  const records = await listRequestRecords(clientId);
  const now = Date.now();
  const requests: PatientRequestListItem[] = records.map((r) => {
    const view = computeLiveRequestView(r, now) ?? computeRequestView(r, now);
    return {
      id: r.id,
      emergencyId: r.emergencyId,
      createdAt: r.createdAt,
      status: view.status,
      statusLabel: view.statusLabel,
      urgency: view.urgency,
      category: r.summary.category,
      locationLabel: r.location.label,
    };
  });
  return NextResponse.json(
    { requests },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid emergency request", issues: parsed.error.issues.slice(0, 4) }, { status: 400 });
  }
  const input = parsed.data;

  const network = await loadNetworkSnapshot();
  if (!network || !network.hospitals.length) {
    return NextResponse.json(
      { error: "The hospital network snapshot is unavailable right now. Call 108 or 112 for a real emergency." },
      { status: 503 },
    );
  }

  const patient = { lat: input.location.lat, lon: input.location.lon };
  const chosen = pickDestination(network.hospitals, patient, input.preferredHospitalId);
  if (!chosen) {
    return NextResponse.json(
      { error: "No ready hospital was found in the network snapshot. Call 108 or 112 for a real emergency." },
      { status: 503 },
    );
  }

  const hospitals: HospitalCandidate[] = network.hospitals.map((h) => ({
    id: h.id,
    name: h.name,
    area: h.area,
    category: h.category,
    categoryLabel: h.categoryLabel,
    status: h.status,
    statusLabel: h.statusLabel,
    readiness: h.readiness,
    lat: h.lat,
    lon: h.lon,
  }));
  const ambulances: AmbulanceCandidate[] = network.ambulances.map((a) => ({
    id: a.id,
    code: a.code,
    status: a.status,
    lat: a.lat,
    lon: a.lon,
  }));
  // Legacy dispatch shape is kept for record compatibility; the live offer
  // engine decides which real driver portal ambulance receives the request.
  const dispatch = buildDispatchPlan({
    category: input.summary.category,
    location: patient,
    hospitals,
    ambulances,
  });

  const contactPhone = input.contactPhone?.trim() ? input.contactPhone.trim().slice(0, 24) : null;
  const destination = toDestination(chosen.hospital, chosen.selectedByPatient);

  const record = await withDispatchStore((store, now) =>
    createLiveRequestRecord(
      store,
      {
        clientId: input.clientId,
        createdAt: now,
        summary: { ...input.summary, generatedAt: now } as EmergencyRequestRecord["summary"],
        location: input.location as EmergencyRequestRecord["location"],
        conversation: {
          lang: input.conversation.lang as ConversationLanguage,
          messages: input.conversation.messages,
        },
        dispatch,
        destination,
        contactPhone,
      },
      now,
    ),
  );

  const view = computeLiveRequestView(record, Date.now()) ?? computeRequestView(record, Date.now());
  return NextResponse.json({ request: view }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
