"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { Button, Card, CardHeader, Input, Label, Select } from "@/components/ui";
import { toast } from "sonner";

export function MonsoonSimulationPanel() {
  const createHazard = useMutation(api.hazardMutations.createHazard);
  const clearHazard = useMutation(api.hazardMutations.clearHazard);
  const setSetting = useMutation(api.users.updateSetting);
  const config = useQuery(api.config.publicConfig, {});
  const [busy, setBusy] = useState(false);
  const [hazardType, setHazardType] = useState<"waterlogging" | "flooding" | "road_closure" | "accident" | "congestion" | "construction" | "other">("waterlogging");
  const [severity, setSeverity] = useState<"low" | "moderate" | "high" | "impassable">("moderate");
  const [lat, setLat] = useState("19.0760");
  const [lon, setLon] = useState("72.8777");
  const [title, setTitle] = useState("Simulated waterlogging");
  const [radius, setRadius] = useState("500");
  const [isSimulated, setIsSimulated] = useState(true);

  const monsoonOn = config?.monsoonMode ?? false;

  async function toggleMonsoon() {
    setBusy(true);
    try {
      await setSetting({ key: "monsoon_mode", value: !monsoonOn });
      toast.success(`Monsoon mode ${!monsoonOn ? "enabled" : "disabled"}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to toggle monsoon mode");
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    setBusy(true);
    try {
      await createHazard({
        hazardType,
        severity,
        title,
        lat: parseFloat(lat),
        lon: parseFloat(lon),
        affectedRadiusM: parseInt(radius, 10),
        isSimulated,
      });
      toast.success("Hazard created (labelled SIMULATED if enabled).");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create hazard");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader title="Monsoon simulation control centre" subtitle="Create simulated road hazards for testing" />
      <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2 lg:col-span-4 flex items-center justify-between rounded-lg border border-[var(--color-hairline)] px-3 py-2">
          <div>
            <p className="text-[12.5px] font-semibold text-[var(--color-plum)]">Monsoon mode (manual weather allowance)</p>
            <p className="text-[10.5px] text-[var(--color-plum-400)]">
              {monsoonOn ? "On – adds +25% ETA when weather feed is low or unavailable" : "Off – no manual monsoon allowance"}
            </p>
          </div>
          <Button size="sm" onClick={() => void toggleMonsoon()} loading={busy}>
            {monsoonOn ? "Disable" : "Enable"}
          </Button>
        </div>
        <div>
          <Label>Hazard type</Label>
          <Select value={hazardType} onChange={(e) => setHazardType(e.target.value as any)}>
            <option value="waterlogging">Waterlogging</option>
            <option value="flooding">Flooding</option>
            <option value="road_closure">Road closure</option>
            <option value="accident">Accident</option>
            <option value="congestion">Congestion</option>
            <option value="construction">Construction</option>
            <option value="other">Other</option>
          </Select>
        </div>
        <div>
          <Label>Severity</Label>
          <Select value={severity} onChange={(e) => setSeverity(e.target.value as any)}>
            <option value="low">Low</option>
            <option value="moderate">Moderate</option>
            <option value="high">High</option>
            <option value="impassable">Impassable</option>
          </Select>
        </div>
        <div>
          <Label>Latitude</Label>
          <Input value={lat} onChange={(e) => setLat(e.target.value)} />
        </div>
        <div>
          <Label>Longitude</Label>
          <Input value={lon} onChange={(e) => setLon(e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <Label>Title</Label>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <Label>Radius (m)</Label>
          <Input value={radius} onChange={(e) => setRadius(e.target.value)} />
        </div>
        <div className="flex items-end">
          <label className="flex items-center gap-2 text-[12px]">
            <input type="checkbox" checked={isSimulated} onChange={(e) => setIsSimulated(e.target.checked)} />
            Simulated event
          </label>
        </div>
        <div className="sm:col-span-2 lg:col-span-4 flex gap-2">
          <Button size="sm" onClick={() => void create()} loading={busy}>
            Create hazard
          </Button>
        </div>
      </div>
    </Card>
  );
}