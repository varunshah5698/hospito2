"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Stethoscope } from "lucide-react";
import { Panel } from "@/components/public/dashboard/primitives";
import type { PatientMedical } from "@/lib/dispatch/types";

const EMERGENCY_TYPES: Array<{ value: PatientMedical["emergencyType"]; label: string }> = [
  { value: "cardiac", label: "Heart attack / suspected cardiac emergency" },
  { value: "stroke", label: "Stroke" },
  { value: "accident_trauma", label: "Accident / trauma" },
  { value: "breathing", label: "Breathing difficulty" },
  { value: "pregnancy", label: "Pregnancy emergency" },
  { value: "bleeding", label: "Severe bleeding" },
  { value: "unconscious", label: "Unconsciousness" },
  { value: "other", label: "Other medical emergency" },
];

const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-", "Unknown"];

export function MedicalForm({
  requestId,
  onSaved,
}: {
  requestId: string;
  onSaved: () => void;
}) {
  const [fullName, setFullName] = useState("");
  const [age, setAge] = useState("");
  const [gender, setGender] = useState("");
  const [phone, setPhone] = useState("");
  const [emergencyContact, setEmergencyContact] = useState("");
  const [emergencyType, setEmergencyType] = useState<PatientMedical["emergencyType"]>("other");
  const [symptoms, setSymptoms] = useState("");
  const [conditions, setConditions] = useState("");
  const [allergies, setAllergies] = useState("");
  const [medications, setMedications] = useState("");
  const [bloodGroup, setBloodGroup] = useState("");
  const [history, setHistory] = useState("");
  const [desiredDoctor, setDesiredDoctor] = useState("");
  const [desiredSpecialty, setDesiredSpecialty] = useState("");
  const [hospitalRequirements, setHospitalRequirements] = useState("");
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/patient/requests/${requestId}/medical`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: fullName.trim() || null,
          age: age.trim() || null,
          gender: gender.trim() || null,
          phone: phone.trim() || null,
          emergencyContact: emergencyContact.trim() || null,
          emergencyType,
          symptoms: symptoms.trim() || null,
          conditions: conditions.trim() || null,
          allergies: allergies.trim() || null,
          medications: medications.trim() || null,
          bloodGroup: bloodGroup.trim() || null,
          history: history.trim() || null,
          desiredDoctor: desiredDoctor.trim() || null,
          desiredSpecialty: desiredSpecialty.trim() || null,
          hospitalRequirements: hospitalRequirements.trim() || null,
        }),
      });
      const json = (await res.json()) as { request?: unknown; error?: string };
      if (!res.ok) {
        throw new Error(json.error ?? "Could not save medical details.");
      }
      toast.success("Medical details saved. Matching suitable hospitals…");
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save medical details.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel className="space-y-4 p-4">
      <div className="flex items-center gap-2">
        <Stethoscope className="size-4 text-blue-400" />
        <p className="text-[13px] font-semibold text-white">Medical Information</p>
        <span className="text-[10px] text-slate-400">(optional — skip unknown fields)</span>
      </div>

      <p className="text-[10.5px] text-slate-400">
        The ambulance continues to your location while you fill this. Your details help match a suitable hospital.
      </p>

      {/* Patient details */}
      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-300">Patient details</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Full name"
            className="h-9 rounded-lg border border-white/10 bg-[#081a33] px-3 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
          />
          <input
            type="text"
            value={age}
            onChange={(e) => setAge(e.target.value)}
            placeholder="Age"
            className="h-9 rounded-lg border border-white/10 bg-[#081a33] px-3 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
          />
          <select
            value={gender}
            onChange={(e) => setGender(e.target.value)}
            className="h-9 rounded-lg border border-white/10 bg-[#081a33] px-3 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
          >
            <option value="">Gender (optional)</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
            <option value="other">Other</option>
          </select>
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Phone number"
            className="h-9 rounded-lg border border-white/10 bg-[#081a33] px-3 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
          />
          <input
            type="tel"
            value={emergencyContact}
            onChange={(e) => setEmergencyContact(e.target.value)}
            placeholder="Emergency contact number"
            className="h-9 rounded-lg border border-white/10 bg-[#081a33] px-3 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60 sm:col-span-2"
          />
        </div>
      </div>

      {/* Emergency details */}
      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-300">Emergency details</p>
        <select
          value={emergencyType}
          onChange={(e) => setEmergencyType(e.target.value as PatientMedical["emergencyType"])}
          className="h-9 w-full rounded-lg border border-white/10 bg-[#081a33] px-3 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
        >
          {EMERGENCY_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </div>

      {/* Additional information */}
      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-300">Additional information</p>
        <textarea
          value={symptoms}
          onChange={(e) => setSymptoms(e.target.value)}
          placeholder="Current symptoms"
          rows={2}
          className="w-full rounded-lg border border-white/10 bg-[#081a33] px-3 py-2 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
        />
        <textarea
          value={conditions}
          onChange={(e) => setConditions(e.target.value)}
          placeholder="Existing medical conditions"
          rows={2}
          className="w-full rounded-lg border border-white/10 bg-[#081a33] px-3 py-2 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
        />
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            type="text"
            value={allergies}
            onChange={(e) => setAllergies(e.target.value)}
            placeholder="Allergies"
            className="h-9 rounded-lg border border-white/10 bg-[#081a33] px-3 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
          />
          <input
            type="text"
            value={medications}
            onChange={(e) => setMedications(e.target.value)}
            placeholder="Current medications"
            className="h-9 rounded-lg border border-white/10 bg-[#081a33] px-3 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
          />
          <select
            value={bloodGroup}
            onChange={(e) => setBloodGroup(e.target.value)}
            className="h-9 rounded-lg border border-white/10 bg-[#081a33] px-3 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
          >
            <option value="">Blood group (if known)</option>
            {BLOOD_GROUPS.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={history}
            onChange={(e) => setHistory(e.target.value)}
            placeholder="Relevant medical history"
            className="h-9 rounded-lg border border-white/10 bg-[#081a33] px-3 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
          />
        </div>
      </div>

      {/* Doctor requirements */}
      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-300">Doctor requirements</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            type="text"
            value={desiredDoctor}
            onChange={(e) => setDesiredDoctor(e.target.value)}
            placeholder="Desired doctor (if any)"
            className="h-9 rounded-lg border border-white/10 bg-[#081a33] px-3 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
          />
          <input
            type="text"
            value={desiredSpecialty}
            onChange={(e) => setDesiredSpecialty(e.target.value)}
            placeholder="Desired medical specialty"
            className="h-9 rounded-lg border border-white/10 bg-[#081a33] px-3 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60"
          />
          <textarea
            value={hospitalRequirements}
            onChange={(e) => setHospitalRequirements(e.target.value)}
            placeholder="Additional hospital requirements"
            rows={2}
            className="w-full rounded-lg border border-white/10 bg-[#081a33] px-3 py-2 text-[11.5px] text-slate-200 outline-none focus:border-blue-400/60 sm:col-span-2"
          />
        </div>
      </div>

      <button
        type="button"
        onClick={() => void handleSave()}
        disabled={saving}
        className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[linear-gradient(90deg,#2563eb,#1d4ed8)] text-[13px] font-bold uppercase tracking-[0.05em] text-white shadow-[0_14px_30px_-14px_rgba(37,99,235,0.95)] transition-all hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
      >
        {saving ? <Loader2 className="size-4 animate-spin" /> : null}
        Save and Find Suitable Hospital
      </button>
    </Panel>
  );
}