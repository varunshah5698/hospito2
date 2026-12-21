"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { MapPin, X } from "lucide-react";
import { LiveNavMap } from "@/components/public/live-nav-map";

/**
 * Full-screen live 3D map opened from the public dashboard ("Live Map" in the
 * sidebar or "Full Map" on the tracking card).
 */
export function LiveMapOverlay({ onClose }: { onClose: () => void }) {
  // The overlay only mounts after a client click; portal it to <body> so it
  // paints above the dashboard's stacking context (the root uses `isolate`).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[75] flex flex-col bg-[#040c1b] font-sans text-[#e7eefb] antialiased"
      style={{ colorScheme: "dark" }}
      role="dialog"
      aria-modal="true"
      aria-label="Live 3D ambulance map — Mumbai"
    >
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-white/[0.07] bg-[#061226] px-4 lg:px-5">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-blue-500/15 text-[#60a5fa]">
          <MapPin className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13.5px] font-semibold text-white">
            Live Map — 3D Ambulance Navigation · Mumbai
          </p>
          <p className="hidden truncate text-[11px] text-slate-400 sm:block">
            Real road routes, factor-aware ETAs and simulated ambulance movement across the Mumbai network
          </p>
        </div>
        <span className="hidden items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10.5px] font-medium text-slate-300 md:inline-flex">
          <span className="size-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]" />
          Positions simulated · routes real
        </span>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[12px] font-medium text-slate-200 transition-colors hover:bg-white/[0.09] hover:text-white"
        >
          <X className="size-4" /> Close map
        </button>
      </header>
      <div className="relative min-h-0 flex-1">
        <LiveNavMap variant="full" className="h-full w-full" />
      </div>
    </div>,
    document.body,
  );
}
