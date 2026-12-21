import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { getSessionUser, canDispatch, canManageHospital, homeForRole } from "@/lib/auth";
import { getHospitalProfile } from "@/lib/data/hospitals";
import { getPreAlerts } from "@/lib/data/fleet";
import { serverQuery } from "@/lib/convex/server";
import { route } from "@/lib/routing";
import { HospitalProfileView, type HospitalPortalUser } from "@/components/hospitals/hospital-profile";
import type { IncomingTracking, PreAlertHistoryRow } from "@/components/hospitals/hospital-incoming";

// Authenticated, per-request screen: blocking is correct here.
export const instant = false;

export const metadata = { title: "Hospital availability desk" };

type Point = { lat: number; lon: number };

/** Gentle curved fallback when the road-routing provider is unreachable. */
function arcRoute(from: Point, to: Point): [number, number][] {
  const x0 = from.lon;
  const y0 = from.lat;
  const x1 = to.lon;
  const y1 = to.lat;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const mx = (x0 + x1) / 2 - dy * 0.16;
  const my = (y0 + y1) / 2 + dx * 0.16;
  const pts: [number, number][] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const a = (1 - t) * (1 - t);
    const b = 2 * (1 - t) * t;
    const c = t * t;
    pts.push([a * x0 + b * mx + c * x1, a * y0 + b * my + c * y1]);
  }
  return pts;
}

async function Body({ id, user, isDispatch }: { id: string; user: HospitalPortalUser; isDispatch: boolean }) {
  const [profile, preAlerts] = await Promise.all([
    getHospitalProfile(id),
    getPreAlerts().catch(() => []),
  ]);
  if (!profile) notFound();

  const fallbackHospital =
    profile.hospital.lat !== null && profile.hospital.lon !== null
      ? { id, name: profile.hospital.name, lat: profile.hospital.lat, lon: profile.hospital.lon }
      : null;
  let tracking: IncomingTracking = { hospital: fallbackHospital, rows: [] };
  try {
    const res = await serverQuery(api.incoming.forHospital, { hospitalId: id as Id<"hospitals"> });
    tracking = res as unknown as IncomingTracking;
  } catch {
    tracking = { hospital: fallbackHospital, rows: [] };
  }

  // Road route from the ambulance (or scene) to this hospital for active incoming cases.
  const routes: Record<string, [number, number][]> = {};
  const hospitalPoint: Point | null = tracking.hospital
    ? { lat: tracking.hospital.lat, lon: tracking.hospital.lon }
    : fallbackHospital
      ? { lat: fallbackHospital.lat, lon: fallbackHospital.lon }
      : null;
  if (hospitalPoint && tracking.rows.length > 0) {
    await Promise.all(
      tracking.rows.slice(0, 4).map(async (row) => {
        const from: Point =
          row.ambulance && row.ambulance.lat !== null && row.ambulance.lon !== null
            ? { lat: row.ambulance.lat, lon: row.ambulance.lon }
            : { lat: row.scene.lat, lon: row.scene.lon };
        try {
          const res = await route(from, hospitalPoint, { alternatives: 1, timeoutMs: 3500 });
          const geometry = res.alternatives[0]?.geometry;
          routes[row.caseId] = geometry && geometry.length > 1 ? geometry : arcRoute(from, hospitalPoint);
        } catch {
          routes[row.caseId] = arcRoute(from, hospitalPoint);
        }
      }),
    );
  }

  const history: PreAlertHistoryRow[] = preAlerts.filter((r) => r.hospitalId === id);

  return (
    <HospitalProfileView
      profile={profile}
      nowIso={new Date().toISOString()}
      user={user}
      isDispatch={isDispatch}
      incomingTracking={tracking}
      incomingRoutes={routes}
      preAlertHistory={history}
    />
  );
}

export default async function HospitalPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!canDispatch(user.roles) && !canManageHospital(user.roles)) {
    redirect(homeForRole(user.primaryRole));
  }
  const { id } = await params;
  if (!canDispatch(user.roles) && !user.hospitalIds.includes(id)) {
    redirect("/hospitals");
  }
  const portalUser: HospitalPortalUser = {
    fullName: user.fullName,
    email: user.email,
    primaryRole: user.primaryRole,
    isDemo: user.isDemo,
  };
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#050c1a]" />}>
      <Body id={id} user={portalUser} isDispatch={canDispatch(user.roles)} />
    </Suspense>
  );
}
