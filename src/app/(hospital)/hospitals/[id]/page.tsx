import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getSessionUser, canDispatch, canManageHospital, homeForRole } from "@/lib/auth";
import { getHospitalProfile } from "@/lib/data/hospitals";
import { HospitalProfileView, type HospitalPortalUser } from "@/components/hospitals/hospital-profile";

// Authenticated, per-request screen: blocking is correct here.
export const instant = false;

export const metadata = { title: "Hospital availability desk" };

async function Body({ id, user, isDispatch }: { id: string; user: HospitalPortalUser; isDispatch: boolean }) {
  const profile = await getHospitalProfile(id);
  if (!profile) notFound();
  return (
    <HospitalProfileView profile={profile} nowIso={new Date().toISOString()} user={user} isDispatch={isDispatch} />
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
