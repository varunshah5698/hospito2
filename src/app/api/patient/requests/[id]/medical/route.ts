import { NextResponse } from "next/server";
import { z } from "zod";
import { getRequestRecord } from "@/lib/patient/store";
import { withDispatchStore } from "@/lib/dispatch/store";
import { savePatientMedical } from "@/lib/dispatch/engine";
import { computeLiveRequestView } from "@/lib/dispatch/view";

const medicalSchema = z.object({
  fullName: z.string().max(120).nullable().optional(),
  age: z.string().max(10).nullable().optional(),
  gender: z.string().max(20).nullable().optional(),
  phone: z.string().max(30).nullable().optional(),
  emergencyContact: z.string().max(30).nullable().optional(),
  emergencyType: z.enum([
    "cardiac",
    "stroke",
    "accident_trauma",
    "breathing",
    "pregnancy",
    "bleeding",
    "unconscious",
    "other",
  ]),
  symptoms: z.string().max(500).nullable().optional(),
  conditions: z.string().max(500).nullable().optional(),
  allergies: z.string().max(300).nullable().optional(),
  medications: z.string().max(500).nullable().optional(),
  bloodGroup: z.string().max(10).nullable().optional(),
  history: z.string().max(500).nullable().optional(),
  desiredDoctor: z.string().max(120).nullable().optional(),
  desiredSpecialty: z.string().max(120).nullable().optional(),
  hospitalRequirements: z.string().max(500).nullable().optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const record = await getRequestRecord(id);
  if (!record) {
    return NextResponse.json({ error: "Emergency request not found or expired" }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = medicalSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid medical details", issues: parsed.error.issues.slice(0, 4) }, { status: 400 });
  }

  const input = parsed.data;
  const medical = {
    fullName: input.fullName ?? null,
    age: input.age ?? null,
    gender: input.gender ?? null,
    phone: input.phone ?? null,
    emergencyContact: input.emergencyContact ?? null,
    emergencyType: input.emergencyType,
    symptoms: input.symptoms ?? null,
    conditions: input.conditions ?? null,
    allergies: input.allergies ?? null,
    medications: input.medications ?? null,
    bloodGroup: input.bloodGroup ?? null,
    history: input.history ?? null,
    desiredDoctor: input.desiredDoctor ?? null,
    desiredSpecialty: input.desiredSpecialty ?? null,
    hospitalRequirements: input.hospitalRequirements ?? null,
  };

  const result = await withDispatchStore((store, now) => {
    const r = savePatientMedical(store, id, medical, now);
    if (!r.ok) return { ok: false, error: r.error };
    const view = computeLiveRequestView(r.value.request, now);
    return { ok: true, request: view };
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ request: result.request }, { headers: { "Cache-Control": "no-store" } });
}