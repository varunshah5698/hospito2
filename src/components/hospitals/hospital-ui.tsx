"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/** Dark navy primitives for the hospital availability desk (same visual language as the public dashboard). */

export function Panel({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-[#1c3a63]/60 bg-[linear-gradient(180deg,rgba(14,34,64,0.82)_0%,rgba(9,23,46,0.92)_100%)] shadow-[0_18px_40px_-24px_rgba(0,0,0,0.8)] backdrop-blur-sm",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function PanelHeader({
  icon,
  title,
  subtitle,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-3 px-4 pb-3 pt-4 sm:px-5", className)}>
      {icon && (
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-blue-500/15 text-blue-400">
          {icon}
        </span>
      )}
      <div className="min-w-[140px] flex-1">
        <h2 className="text-[14px] font-semibold leading-snug tracking-[-0.01em] text-slate-100">{title}</h2>
        {subtitle && <p className="mt-0.5 text-[11px] leading-snug text-slate-400">{subtitle}</p>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}

export function StatusPill({
  color,
  label,
  className,
}: {
  color: string;
  label: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
        className,
      )}
      style={{ color, background: `${color}1f` }}
    >
      <span className="size-1.5 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}

export function SimulatedBadge({ label = "Simulated", className }: { label?: string; className?: string }) {
  return (
    <span
      title="Capacity, specialist and equipment figures are simulated demonstration data."
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-amber-400/25 bg-amber-400/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-amber-300",
        className,
      )}
    >
      <span className="size-1.5 rounded-full bg-amber-400" />
      {label}
    </span>
  );
}

export function EmptyNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-white/10 px-3 py-4 text-center text-[11.5px] text-slate-400">
      {children}
    </p>
  );
}
