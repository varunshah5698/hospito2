"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useAction, useQuery } from "convex/react";
import { useSignInWithUsernamePassword } from "@convex-dev/auth/methods/username-password/react";
import { ArrowRight, Building2, KeyRound, MapPin, Search, X } from "lucide-react";
import { api } from "@convex/_generated/api";
import { cn } from "@/lib/utils";

const DEMO_PASSWORD = process.env.NEXT_PUBLIC_DEMO_PASSWORD || "HospitoDemo2026";

const TYPE_LABEL: Record<string, string> = {
  private: "Private",
  municipal: "Municipal",
  state_government: "State government",
  central_government: "Central government",
  trust: "Trust",
  unknown: "Hospital",
};

/**
 * Floating "Hospital sign-in" control for the public page: lists every active
 * Mumbai hospital with its demo login and password, creates the demo account
 * on first use and signs straight into that hospital's availability desk.
 */
export function HospitalLoginSwitcher() {
  const router = useRouter();
  const hospitals = useQuery(api.demo.hospitalDirectory, {});
  const ensureLogin = useAction(api.demo.ensureHospitalLogin);
  const { signIn } = useSignInWithUsernamePassword(api.auth);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open]);

  const list = useMemo(() => {
    const rows = hospitals ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (h) =>
        h.name.toLowerCase().includes(q) ||
        (h.shortName ?? "").toLowerCase().includes(q) ||
        (h.locality ?? "").toLowerCase().includes(q) ||
        (h.wardCode ?? "").toLowerCase().includes(q) ||
        h.loginEmail.toLowerCase().includes(q),
    );
  }, [hospitals, query]);

  async function signInAs(hospital: { id: string; name: string; loginEmail: string }) {
    setBusyId(hospital.id);
    setError(null);
    try {
      const { email } = await ensureLogin({ hospitalId: hospital.id as never, password: DEMO_PASSWORD });
      const result = await signIn({ username: email, password: DEMO_PASSWORD });
      if (result.status !== "complete") {
        setError(
          result.userError.error === "INVALID_CREDENTIALS"
            ? `That demo password does not match the existing account for ${hospital.name}.`
            : `Could not sign in to ${hospital.name}. Try again.`,
        );
        return;
      }
      setOpen(false);
      router.push(`/hospitals/${hospital.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open this hospital's desk.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2.5 rounded-full border border-blue-400/40 bg-[#0b1f3d] py-2 pl-2.5 pr-4 text-left text-slate-100 shadow-[0_16px_40px_-12px_rgba(37,99,235,0.8)] backdrop-blur transition-colors hover:border-blue-300/60 hover:bg-[#12294f]"
        aria-label="Hospital sign-in — switch to any Mumbai hospital"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[linear-gradient(160deg,#3b82f6,#1d4ed8)] text-white">
          <Building2 className="size-4" />
        </span>
        <span className="leading-tight">
          <span className="block text-[12px] font-semibold">Hospital sign-in</span>
          <span className="block text-[10px] text-slate-400">Switch to any Mumbai hospital</span>
        </span>
      </button>

      {open && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-6">
          <button
            type="button"
            aria-label="Close hospital sign-in"
            onClick={() => setOpen(false)}
            className="absolute inset-0 cursor-default bg-[#02060f]/75 backdrop-blur-sm"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Hospital sign-in — choose any Mumbai hospital"
            className="relative flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#1c3a63]/80 bg-[#081729] text-slate-100 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]"
          >
            <div className="flex items-start gap-3 border-b border-white/[0.07] px-5 py-4">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-blue-500/15 text-blue-300">
                <Building2 className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-[15px] font-semibold text-white">Hospital availability desk — switch hospital</h2>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-400">
                  Pick any hospital in Mumbai to sign in to its desk. Every hospital uses the demo password{" "}
                  <span className="rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-[11px] text-amber-300">
                    {DEMO_PASSWORD}
                  </span>{" "}
                  — the account is created on first sign-in.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="grid size-8 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-white/[0.07] hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="space-y-3 px-5 py-4">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search hospital, area or ward…"
                  aria-label="Search hospitals"
                  className="h-10 w-full rounded-xl border border-white/10 bg-white/[0.04] pl-9 pr-3 text-[12.5px] text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                />
              </div>
              {error && (
                <p role="alert" className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-[11.5px] text-rose-200">
                  {error}
                </p>
              )}
              <p className="text-[10.5px] text-slate-500">
                {hospitals ? `${list.length} of ${hospitals.length} hospitals` : "Loading Mumbai hospitals…"}
              </p>
            </div>

            <div className="gh-switch-scroll min-h-0 flex-1 overflow-y-auto px-5 pb-4">
              {!hospitals ? (
                <p className="py-6 text-center text-[12px] text-slate-400">Loading hospitals…</p>
              ) : list.length === 0 ? (
                <p className="rounded-xl border border-dashed border-white/10 px-3 py-5 text-center text-[11.5px] text-slate-400">
                  No hospital matches “{query}”.
                </p>
              ) : (
                <ul className="space-y-2">
                  {list.map((h) => (
                    <li
                      key={h.id}
                      className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3.5 py-3 sm:flex-nowrap"
                    >
                      <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-blue-400/25 bg-blue-500/15 text-blue-300">
                        <Building2 className="size-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] font-semibold text-slate-100">
                          {h.shortName ?? h.name}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-slate-400">
                          <span>{TYPE_LABEL[h.type] ?? "Hospital"}</span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="size-3" />
                            {h.locality ?? "Mumbai"}
                            {h.wardCode ? ` · ${h.wardCode}` : ""}
                          </span>
                        </p>
                        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px]">
                          <span className="inline-flex min-w-0 items-center gap-1 rounded-md bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                            <span className="text-slate-500">login</span>
                            <span className="truncate">{h.loginEmail}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-400/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                            <KeyRound className="size-3" />
                            {DEMO_PASSWORD}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => signInAs(h)}
                        disabled={busyId !== null}
                        className={cn(
                          "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-[11.5px] font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-50",
                        )}
                      >
                        {busyId === h.id ? "Opening…" : "Sign in"}
                        {busyId !== h.id && <ArrowRight className="size-3.5" />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      <style jsx global>{`
        .gh-switch-scroll::-webkit-scrollbar {
          width: 6px;
        }
        .gh-switch-scroll::-webkit-scrollbar-thumb {
          background: rgba(148, 163, 184, 0.28);
          border-radius: 999px;
        }
        .gh-switch-scroll {
          scrollbar-width: thin;
          scrollbar-color: rgba(148, 163, 184, 0.28) transparent;
        }
      `}</style>
    </>
  );
}
