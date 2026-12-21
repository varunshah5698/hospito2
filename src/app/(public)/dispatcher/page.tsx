export const metadata = {
  title: "Dispatcher Portal",
  description:
    "Golden Hour dispatcher view: monitor active emergencies, driver offers and hospital matching. Demonstration mode.",
};

export default function DispatcherPage() {
  return (
    <div className="min-h-screen bg-[#050c1a] text-slate-100">
      <div className="mx-auto max-w-[1400px] space-y-4 px-4 py-6">
        <header className="flex items-center justify-between">
          <h1 className="text-[24px] font-semibold text-white">Dispatcher Portal</h1>
          <a
            href="/public/driver"
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--color-plum)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--color-plum-800)]"
          >
            Open Driver Portal
          </a>
        </header>
        <p className="text-[13px] text-slate-400">
          Monitor active emergencies and driver offers. Open this page alongside the patient portal and driver portal to test multi-device dispatch.
        </p>
        <div className="rounded-xl border border-white/10 bg-white/[0.04] p-6 text-center text-slate-400">
          <p className="text-[14px] font-medium">Dispatcher view coming soon.</p>
          <p className="mt-2 text-[12px]">
            Use the patient portal at <a href="/public/patient" className="text-blue-400 underline">/public/patient</a> and
            the driver portal at <a href="/public/driver" className="text-blue-400 underline">/public/driver</a> for multi-device testing.
          </p>
        </div>
      </div>
    </div>
  );
}
