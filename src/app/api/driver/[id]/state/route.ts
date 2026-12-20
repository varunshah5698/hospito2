import { NextResponse } from "next/server";
import { route } from "@/lib/routing";
import { withDispatchStore, readDispatchStore } from "@/lib/dispatch/store";
import { buildDriverState } from "@/lib/dispatch/driver-state";
import { driverLastKnown } from "@/lib/dispatch/engine";
import type { OfferEtaCache } from "@/lib/dispatch/types";

const ETA_CACHE_MS = 20_000;
const MOVE_RECALC_DEG = 0.0008;

type OfferProbe =
  | null
  | {
      requestId: string;
      ambulanceId: string;
      from: { lat: number; lon: number };
      pickup: { lat: number; lon: number };
      cached: OfferEtaCache | null;
    };

async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const probe = await readDispatchStore<OfferProbe>((store) => {
    const driver = store.drivers[id];
    if (!driver) return null;
    if (!driver.activeRequestId || driver.status !== "OFFER_RECEIVED") return null;
    const request = store.requests[driver.activeRequestId];
    const live = request?.live;
    if (!request || !live || live.status !== "OFFER_PENDING" || live.offer?.ambulanceId !== driver.id) return null;
    const from = driverLastKnown(driver);
    return {
      requestId: request.id,
      ambulanceId: driver.id,
      from,
      pickup: { lat: request.location.lat, lon: request.location.lon },
      cached: live.offerEta,
    };
  });

  if (!probe) {
    const state = await withDispatchStore((store, now) => {
      const driver = store.drivers[id];
      return driver ? buildDriverState(store, driver, now) : null;
    });
    if (!state) return NextResponse.json({ error: "Driver profile not found." }, { status: 404 });
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  }

  // Traffic-aware pickup ETA for the incoming offer (TomTom when configured, OSRM fallback).
  let freshCache: OfferEtaCache | null = null;
  const stale =
    !probe.cached ||
    probe.cached.ambulanceId !== probe.ambulanceId ||
    Date.now() - probe.cached.at > ETA_CACHE_MS ||
    Math.abs(probe.cached.fromLat - probe.from.lat) > MOVE_RECALC_DEG ||
    Math.abs(probe.cached.fromLon - probe.from.lon) > MOVE_RECALC_DEG;
  if (stale) {
    try {
      const res = await route(probe.from, probe.pickup, { alternatives: 1, timeoutMs: 2500 });
      const best = res.alternatives[0];
      if (!res.degraded && best) {
        freshCache = {
          ambulanceId: probe.ambulanceId,
          fromLat: probe.from.lat,
          fromLon: probe.from.lon,
          distanceM: best.distanceM,
          etaSeconds: best.durationS,
          provider: res.provider,
          trafficAware: res.trafficAware,
          at: Date.now(),
        };
      }
    } catch {
      freshCache = null;
    }
  }

  const state = await withDispatchStore((store, now) => {
    const driver = store.drivers[id];
    if (!driver) return null;
    if (freshCache) {
      const request = store.requests[probe.requestId];
      const live = request?.live;
      if (request && live && live.status === "OFFER_PENDING" && live.offer?.ambulanceId === driver.id) {
        live.offerEta = freshCache;
      }
    }
    return buildDriverState(store, driver, now);
  });
  if (!state) return NextResponse.json({ error: "Driver profile not found." }, { status: 404 });
  return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
}

export { GET };
