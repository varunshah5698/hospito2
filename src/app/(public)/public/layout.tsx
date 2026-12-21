import { HospitalLoginSwitcher } from "@/components/public/hospital-login-switcher";

/**
 * Public dashboard layout: mounts the floating "Hospital sign-in" switcher so
 * any Mumbai hospital's availability desk can be opened from the public page.
 */
export default function PublicDashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <HospitalLoginSwitcher />
    </>
  );
}
