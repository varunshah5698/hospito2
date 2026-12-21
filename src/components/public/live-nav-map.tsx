"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Compass, LocateFixed, Minus, Navigation, Pause, Play, Plus } from "lucide-react";

import type { PublicNavPayload } from "@/lib/public-dashboard";
import {
  animationMs,
  cumulativeMeters,
  navProviderLabel,
  navReadout,
  pointAlongRoute,
  sliceRoute,
  type LonLat,
} from "@/lib/nav-path";
import { cn } from "@/lib/utils";

/**
 * 3D ambulance navigation map for the public dashboard.
 *
 * Routes come from /api/public/routes: real road geometry + factor-aware ETAs
 * (TomTom/Mapbox live traffic when a key is configured, otherwise OSRM/Valhalla
 * road network + peak/weather/hazard allowances). Case and ambulance endpoints
 * are the dashboard's simulated positions. The animation is a time-lapse along
 * the road polyline, with a follow camera, heading-oriented vehicle and an HUD
 * listing every factor in the ETA.
 */

const STYLE_URL = "https://tiles.openfreemap.org/styles/dark";
const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const INITIAL_PITCH = 55;
const INITIAL_BEARING = -20;

if (typeof window !== "undefined") {
  maplibregl.setWorkerCount(4);
}

const RECOLOR: Array<["background-color" | "fill-color" | "line-color" | "text-color", string, string]> = [
  ["background-color", "background", "#061224"],
  ["fill-color", "water", "#0a2342"],
  ["line-color", "waterway", "#0f2f5c"],
  ["fill-color", "landcover_wood", "#0a2233"],
  ["fill-color", "landuse_park", "#0b2433"],
  ["fill-color", "landuse_residential", "#0a1a2f"],
  ["fill-color", "building", "#0c1f3a"],
  ["line-color", "highway_path", "#14304f"],
  ["line-color", "highway_minor", "#17365c"],
  ["line-color", "highway_major_casing", "rgba(37,99,235,0.30)"],
  ["line-color", "highway_major_inner", "#1d4373"],
  ["line-color", "highway_major_subtle", "#1d4373"],
  ["line-color", "highway_motorway_casing", "rgba(56,189,248,0.34)"],
  ["line-color", "highway_motorway_inner", "#2d68ab"],
  ["line-color", "highway_motorway_subtle", "#1d4373"],
  ["line-color", "railway", "#17365c"],
  ["line-color", "railway_minor", "#17365c"],
  ["line-color", "railway_transit", "#17365c"],
  ["text-color", "place_other", "#7f9cc4"],
  ["text-color", "place_suburb", "#88a6cd"],
  ["text-color", "place_town", "#88a6cd"],
  ["text-color", "place_city", "#a9c4e6"],
  ["text-color", "place_city_large", "#bcd3ee"],
  ["text-color", "water_name", "#4b83bf"],
  ["text-color", "highway_name_other", "#6a8cb8"],
  ["text-color", "highway_name_motorway", "#7da2cf"],
];

const svgOpen = (size: number, stroke: number) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">`;
const PLUS_SVG = `${svgOpen(13, 3.2)}<path d="M5 12h14"/><path d="M12 5v14"/></svg>`;
const AMBULANCE_SVG = `${svgOpen(14, 2)}<path d="M10 10H6"/><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.28a1 1 0 0 0-.684-.948l-1.923-.641a1 1 0 0 1-.578-.502l-1.539-3.076A1 1 0 0 0 16.382 8H14"/><path d="M8 8v4"/><path d="M9 18h6"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>`;
const SIREN_SVG = `${svgOpen(14, 2.2)}<path d="M7 18v-6a5 5 0 1 1 10 0v6"/><path d="M5 21a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-1a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2z"/><path d="M21 12h1"/><path d="M18.5 4.5 18 5"/><path d="M2 12h1"/><path d="M12 2v1"/><path d="m4.929 4.929.707.707"/><path d="M12 12v6"/></svg>`;
/** Top-down ambulance that reads correctly when rotated to the road heading. */
const TOP_AMBULANCE_SVG = `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect x="5.5" y="2.5" width="13" height="19" rx="4.2" fill="#f8fafc"/><rect x="7.6" y="4.4" width="8.8" height="4.2" rx="1.6" fill="#0ea5e9"/><rect x="11" y="10.6" width="2" height="6.4" rx="0.6" fill="#ef4444"/><rect x="8.8" y="12.8" width="6.4" height="2" rx="0.6" fill="#ef4444"/><rect x="8" y="17.6" width="3.2" height="2.2" rx="0.8" fill="#fca5a5"/><rect x="12.8" y="17.6" width="3.2" height="2.2" rx="0.8" fill="#93c5fd"/></svg>`;

const FACTOR_TONE: Record<string, string> = {
  live: "border-sky-400/45 bg-sky-500/15 text-sky-100",
  estimate: "border-amber-400/45 bg-amber-500/15 text-amber-100",
  info: "border-white/10 bg-white/[0.05] text-slate-300",
};
const FACTOR_DOT: Record<string, string> = {
  live: "bg-sky-300",
  estimate: "bg-amber-300",
  info: "bg-slate-400",
};

function decorateNavMap(map: MapLibreMap) {
  for (const [prop, layer, value] of RECOLOR) {
    if (!map.getLayer(layer)) continue;
    try {
      map.setPaintProperty(layer, prop, value);
    } catch {
      // Basemap style changed upstream; keep the default paint.
    }
  }
  try {
    map.setSky({
      "sky-color": "#07172f",
      "sky-horizon-blend": 0.55,
      "horizon-color": "#163a6b",
      "horizon-fog-blend": 0.6,
      "fog-color": "#0a1c38",
      "fog-ground-blend": 0.9,
      "atmosphere-blend": 0.55,
    });
    map.setLight({ anchor: "viewport", color: "#e6f2ff", intensity: 0.6, position: [1.5, 210, 32] });
  } catch {
    // Sky / light are cosmetic.
  }

  const firstSymbol = map.getStyle().layers.find((l) => l.type === "symbol")?.id;

  // 3D buildings from OpenMapTiles height attributes.
  map.addLayer(
    {
      id: "gh-buildings-3d",
      type: "fill-extrusion",
      source: "openmaptiles",
      "source-layer": "building",
      minzoom: 12.6,
      paint: {
        "fill-extrusion-color": [
          "interpolate",
          ["linear"],
          ["coalesce", ["get", "render_height"], ["get", "height"], 6],
          0,
          "#1d4076",
          20,
          "#2a5a9c",
          80,
          "#3f7fc9",
          200,
          "#66a8f0",
        ],
        "fill-extrusion-height": [
          "interpolate",
          ["linear"],
          ["zoom"],
          12.6,
          0,
          14,
          ["*", 1.7, ["coalesce", ["get", "render_height"], ["get", "height"], 8]],
        ],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], ["get", "min_height"], 0],
        "fill-extrusion-opacity": 0.92,
        "fill-extrusion-vertical-gradient": true,
      },
    },
    firstSymbol,
  );

  // Other active routes (faint context).
  map.addSource("gh-other-routes", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "gh-other-route-line",
      type: "line",
      source: "gh-other-routes",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#60a5fa",
        "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1.4, 15, 2.6],
        "line-opacity": 0.42,
      },
    },
    firstSymbol,
  );

  // Selected navigation route: cyan = live traffic ETA, amber = road-network estimate.
  map.addSource("gh-nav-route", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "gh-nav-route-glow",
      type: "line",
      source: "gh-nav-route",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["case", ["==", ["get", "tone"], "live"], "#38bdf8", "#f59e0b"],
        "line-width": ["interpolate", ["linear"], ["zoom"], 11, 9, 15, 20],
        "line-opacity": 0.3,
        "line-blur": 6,
      },
    },
    firstSymbol,
  );
  map.addLayer(
    {
      id: "gh-nav-route-line",
      type: "line",
      source: "gh-nav-route",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["case", ["==", ["get", "tone"], "live"], "#7dd3fc", "#fcd34d"],
        "line-width": ["interpolate", ["linear"], ["zoom"], 11, 2.8, 15, 5.2],
        "line-opacity": 0.95,
      },
    },
    firstSymbol,
  );

  // Travelled trail + ground halo at the vehicle.
  map.addSource("gh-nav-trail", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "gh-nav-trail-line",
      type: "line",
      source: "gh-nav-trail",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#ffffff",
        "line-width": ["interpolate", ["linear"], ["zoom"], 11, 3.2, 15, 5.6],
        "line-opacity": 0.92,
        "line-blur": 0.5,
      },
    },
    firstSymbol,
  );
  map.addSource("gh-nav-halo", { type: "geojson", data: EMPTY_FC });
  map.addLayer(
    {
      id: "gh-nav-halo-circle",
      type: "circle",
      source: "gh-nav-halo",
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 12, 15, 30],
        "circle-color": "#38bdf8",
        "circle-opacity": 0.25,
        "circle-blur": 0.8,
      },
    },
    firstSymbol,
  );
}

export function LiveNavMap({ className }: { className?: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const vehicleRef = useRef<maplibregl.Marker | null>(null);

  const [ready, setReady] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [payload, setPayload] = useState<PublicNavPayload | null>(null);
  const [routesFailed, setRoutesFailed] = useState(false);
  const [routeId, setRouteId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(true);
  const [follow, setFollow] = useState(true);

  const payloadRef = useRef<PublicNavPayload | null>(null);
  const routeIdRef = useRef<string | null>(null);
  const playingRef = useRef(true);
  const followRef = useRef(true);
  const reducedRef = useRef(false);

  // HUD values are painted imperatively inside the animation loop.
  const etaRef = useRef<HTMLSpanElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);
  const remRef = useRef<HTMLSpanElement>(null);
  const speedRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    payloadRef.current = payload;
  }, [payload]);
  useEffect(() => {
    routeIdRef.current = routeId;
  }, [routeId]);
  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);
  useEffect(() => {
    followRef.current = follow;
  }, [follow]);

  // Respect reduced-motion: no autoplay, static vehicle until the user presses Play.
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => {
      reducedRef.current = mq.matches;
      if (mq.matches) {
        playingRef.current = false;
        setPlaying(false);
      }
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  // Poll real road routes for in-transit cases.
  useEffect(() => {
    const controller = new AbortController();
    let stopped = false;
    const load = async () => {
      try {
        const res = await fetch("/api/public/routes", { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as PublicNavPayload;
        if (stopped) return;
        setPayload(json);
        setRoutesFailed(false);
      } catch (err) {
        if (stopped || (err as Error).name === "AbortError") return;
        setRoutesFailed(true);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 45_000);
    return () => {
      stopped = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, []);

  // Init the MapLibre instance once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;
    const markers = markersRef.current;
    let map: MapLibreMap | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const timer = window.setTimeout(() => {
      if (mapRef.current) return;
      maplibregl.setWorkerUrl(
        new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString(),
      );
      const instance = new maplibregl.Map({
        container,
        style: STYLE_URL,
        center: [72.855, 19.045],
        zoom: 12.3,
        minZoom: 9,
        maxZoom: 17.5,
        maxPitch: 68,
        attributionControl: false,
        maxBounds: [
          [72.45, 18.6],
          [73.45, 19.65],
        ],
        dragRotate: true,
        pitchWithRotate: true,
        touchPitch: true,
        fadeDuration: 200,
      });
      map = instance;
      mapRef.current = instance;

      let styleReady = false;
      instance.on("style.load", () => {
        styleReady = true;
        if (!instance.hasImage("wood-pattern")) {
          instance.addImage("wood-pattern", { width: 1, height: 1, data: new Uint8Array(4) });
        }
        decorateNavMap(instance);
        setReady(true);
      });
      instance.on("error", () => {
        if (!styleReady) setMapFailed(true);
      });
      instance.on("styleimagemissing", (e) => {
        if (e.id === "wood-pattern" && !instance.hasImage(e.id)) {
          instance.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
        }
      });
      // Let the user look around; re-enable follow from the HUD button.
      instance.on("dragstart", () => {
        if (followRef.current) {
          followRef.current = false;
          setFollow(false);
        }
      });

      resizeObserver = new ResizeObserver(() => instance.resize());
      resizeObserver.observe(container);
    }, 0);

    return () => {
      window.clearTimeout(timer);
      resizeObserver?.disconnect();
      if (map) {
        try {
          for (const m of markers.values()) m.remove();
          markers.clear();
          vehicleRef.current?.remove();
          vehicleRef.current = null;
        } catch {
          // Map already torn down.
        }
        map.remove();
        if (mapRef.current === map) mapRef.current = null;
      }
    };
  }, []);

  // If the chosen route disappears on refresh, fall back to the first route.
  const selectedRoute = useMemo(() => {
    const all = payload?.routes ?? [];
    return all.find((r) => r.id === routeId) ?? all[0] ?? null;
  }, [payload, routeId]);
  const routes = payload?.routes ?? [];
  const activeId = selectedRoute?.id ?? null;

  useEffect(() => {
    routeIdRef.current = activeId;
  }, [activeId]);

  // Context markers: hospitals, emergency scenes, other assigned ambulances.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !payload) return;
    const activeCode = payload.routes.find((r) => r.id === routeId)?.ambulanceCode ?? null;
    const specs: Array<{ key: string; lat: number; lon: number; cls: string; html: string; label: string }> = [];

    for (const h of payload.hospitals) {
      specs.push({
        key: `h-${h.id}`,
        lat: h.lat,
        lon: h.lon,
        cls: "gh-live-hosp",
        html: `<span class="gh-live-pin gh-live-pin--hosp">${PLUS_SVG}</span>`,
        label: `Hospital: ${h.name}`,
      });
    }
    for (const e of payload.emergencies) {
      specs.push({
        key: `e-${e.id}`,
        lat: e.lat,
        lon: e.lon,
        cls: "gh-live-emerg",
        html: `${e.severity === "critical" ? '<span class="gh-live-pulse"></span>' : ""}<span class="gh-live-pin gh-live-pin--emerg">${SIREN_SVG}</span>`,
        label: `Emergency ${e.ref}: ${e.categoryLabel} — ${e.area}`,
      });
    }
    for (const a of payload.ambulances) {
      if (activeCode && a.code === activeCode) continue;
      specs.push({
        key: `a-${a.id}`,
        lat: a.lat,
        lon: a.lon,
        cls: "gh-live-amb",
        html: `<span class="gh-live-pin gh-live-pin--amb">${AMBULANCE_SVG}</span>`,
        label: `Ambulance ${a.code} — ${a.statusLabel}`,
      });
    }

    const seen = new Set<string>();
    for (const s of specs) {
      seen.add(s.key);
      let marker = markersRef.current.get(s.key);
      if (!marker) {
        const el = document.createElement("div");
        el.className = `gh-live-marker ${s.cls}`;
        el.setAttribute("role", "img");
        el.setAttribute("aria-label", s.label);
        el.title = s.label;
        el.innerHTML = s.html;
        marker = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([s.lon, s.lat])
          .addTo(map);
        markersRef.current.set(s.key, marker);
      } else {
        marker.setLngLat([s.lon, s.lat]);
      }
    }
    for (const [key, marker] of markersRef.current) {
      if (!seen.has(key)) {
        marker.remove();
        markersRef.current.delete(key);
      }
    }
  }, [payload, routeId, ready]);

  // Route layers: faint other routes + highlighted selected route.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const all = payload?.routes ?? [];
    const active = all.find((r) => r.id === routeId) ?? null;
    const other = map.getSource("gh-other-routes") as GeoJSONSource | undefined;
    other?.setData({
      type: "FeatureCollection",
      features: all
        .filter((r) => r.id !== active?.id)
        .map((r) => ({
          type: "Feature" as const,
          properties: {},
          geometry: { type: "LineString" as const, coordinates: r.coordinates },
        })),
    });
    const nav = map.getSource("gh-nav-route") as GeoJSONSource | undefined;
    nav?.setData({
      type: "FeatureCollection",
      features: active
        ? [
            {
              type: "Feature" as const,
              properties: { tone: active.trafficAware ? "live" : "estimate" },
              geometry: { type: "LineString" as const, coordinates: active.coordinates },
            },
          ]
        : [],
    });
  }, [payload, routeId, ready]);

  // When there is no in-transit case, frame the context markers.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !payload || payload.routes.length > 0) return;
    const pts: [number, number][] = [
      ...payload.hospitals.map((h) => [h.lon, h.lat] as [number, number]),
      ...payload.emergencies.map((e) => [e.lon, e.lat] as [number, number]),
    ];
    if (pts.length < 2) return;
    const lons = pts.map((p) => p[0]);
    const lats = pts.map((p) => p[1]);
    map.fitBounds(
      [
        [Math.min(...lons) - 0.01, Math.min(...lats) - 0.01],
        [Math.max(...lons) + 0.01, Math.max(...lats) + 0.01],
      ],
      { padding: 60, pitch: 45, bearing: -15, duration: 0 },
    );
  }, [payload, ready]);

  // 3D navigation animation along the selected route.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !activeId) return;
    const route = payloadRef.current?.routes.find((r) => r.id === activeId);
    if (!route || route.coordinates.length < 2) return;

    const coords = route.coordinates as LonLat[];
    const cum = cumulativeMeters(coords);
    const totalMs = animationMs(route.durationMin);
    const reduced = reducedRef.current;

    // Moving 3D vehicle marker (heading-aligned, lies flat on the map plane).
    const el = document.createElement("div");
    el.className = "gh-nav-vehicle";
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", `Ambulance ${route.label} navigating`);
    el.innerHTML = `<span class="gh-nav-vehicle__ring"></span><span class="gh-nav-vehicle__beam"></span><span class="gh-nav-vehicle__body">${TOP_AMBULANCE_SVG}</span><span class="gh-nav-vehicle__siren"></span>`;
    const start = pointAlongRoute(coords, cum, 0);
    const marker = new maplibregl.Marker({
      element: el,
      anchor: "center",
      rotationAlignment: "map",
      pitchAlignment: "map",
    })
      .setLngLat([start.lon, start.lat])
      .setRotation(start.heading)
      .addTo(map);
    vehicleRef.current = marker;

    // Open on the route in 3D (jump for reduced motion).
    const mid = pointAlongRoute(coords, cum, 0.45);
    map.flyTo({
      center: [mid.lon, mid.lat],
      zoom: 14.2,
      pitch: INITIAL_PITCH,
      bearing: mid.heading,
      offset: [0, -70],
      speed: 0.9,
      curve: 1.35,
      duration: reduced ? 0 : 1800,
      essential: true,
    });

    const trailSrc = map.getSource("gh-nav-trail") as GeoJSONSource | undefined;
    const haloSrc = map.getSource("gh-nav-halo") as GeoJSONSource | undefined;
    const setTrail = (f: number) => {
      const slice = sliceRoute(coords, cum, Math.max(0, f - 0.22), f);
      trailSrc?.setData({
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates: slice },
      });
      const p = pointAlongRoute(coords, cum, f);
      haloSrc?.setData({
        type: "Feature",
        properties: {},
        geometry: { type: "Point", coordinates: [p.lon, p.lat] },
      });
    };
    setTrail(0);

    const paintHud = (f: number) => {
      const r = navReadout(route.distanceKm, route.durationMin, f);
      if (etaRef.current) etaRef.current.textContent = f >= 1 ? "Arrived" : `${r.remainingMin} min`;
      if (remRef.current) remRef.current.textContent = `${r.remainingKm.toFixed(1)} km left`;
      if (speedRef.current) speedRef.current.textContent = `${r.speedKmh} km/h`;
      if (barRef.current) barRef.current.style.width = `${Math.round(f * 100)}%`;
    };
    paintHud(0);

    let raf = 0;
    let lastTs = 0;
    let elapsed = 0;
    let holdUntil = 0;
    let arrivedShown = false;
    let lastTrail = -1;
    let lastHud = 0;
    let lastCamera = 0;
    let lastStatus = "";

    const frame = (ts: number) => {
      raf = requestAnimationFrame(frame);
      if (!lastTs) lastTs = ts;
      const dt = Math.min(80, ts - lastTs);
      lastTs = ts;
      const playingNow = playingRef.current;

      if (holdUntil > 0) {
        if (ts >= holdUntil) {
          holdUntil = 0;
          elapsed = 0;
          arrivedShown = false;
          // Glide back to the start for the next loop instead of snapping.
          if (followRef.current && !reduced) {
            lastCamera = ts + 1500;
            map.easeTo({
              center: [start.lon, start.lat],
              zoom: 14.2,
              pitch: INITIAL_PITCH,
              bearing: start.heading,
              offset: [0, -70],
              duration: 1400,
              essential: true,
            });
          }
        }
      } else if (playingNow) {
        elapsed += dt;
      }

      const f = Math.min(1, elapsed / totalMs);
      const p = pointAlongRoute(coords, cum, f);
      marker.setLngLat([p.lon, p.lat]);
      marker.setRotation(p.heading);

      if (Math.abs(f - lastTrail) > 0.0012 || (f === 1 && lastTrail !== 1)) {
        lastTrail = f;
        setTrail(f);
      }

      const statusNow = f >= 1 ? "Arrived" : playingNow ? "En route" : "Paused";
      if (statusNow !== lastStatus) {
        lastStatus = statusNow;
        if (statusRef.current) statusRef.current.textContent = statusNow;
      }
      if (ts - lastHud > 110 || f === 1) {
        lastHud = ts;
        paintHud(f);
      }

      if (f >= 1 && !arrivedShown) {
        arrivedShown = true;
        holdUntil = ts + 2600;
      }

      if (followRef.current && playingNow && !reduced && f < 1 && ts - lastCamera > 420) {
        lastCamera = ts;
        map.easeTo({
          center: [p.lon, p.lat],
          zoom: Math.max(map.getZoom(), 14.6),
          pitch: 58,
          bearing: p.heading,
          // Keep the vehicle above the bottom HUD panel.
          offset: [0, -65],
          duration: 520,
          essential: true,
        });
      }
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      try {
        marker.remove();
      } catch {
        // Map already torn down.
      }
      if (vehicleRef.current === marker) vehicleRef.current = null;
      if (mapRef.current === map) {
        try {
          trailSrc?.setData(EMPTY_FC);
          haloSrc?.setData(EMPTY_FC);
        } catch {
          // Map already torn down.
        }
      }
    };
  }, [activeId, ready]);

  const selectRoute = (id: string) => {
    const autoPlay = !reducedRef.current;
    setRouteId(id);
    setPlaying(autoPlay);
    playingRef.current = autoPlay;
    setFollow(true);
    followRef.current = true;
  };

  const togglePlay = () => {
    const next = !playingRef.current;
    playingRef.current = next;
    setPlaying(next);
  };

  const toggleFollow = () => {
    const next = !followRef.current;
    followRef.current = next;
    setFollow(next);
    if (next) {
      const map = mapRef.current;
      const pos = vehicleRef.current?.getLngLat();
      if (map && pos) {
        map.easeTo({
          center: [pos.lng, pos.lat],
          zoom: Math.max(map.getZoom(), 14.6),
          pitch: 58,
          bearing: vehicleRef.current?.getRotation() ?? 0,
          offset: [0, -65],
          duration: 600,
          essential: true,
        });
      }
    }
  };

  const resetCamera = () => {
    const map = mapRef.current;
    if (!map) return;
    const route = payloadRef.current?.routes.find((r) => r.id === routeIdRef.current);
    if (route && route.coordinates.length > 1) {
      const coords = route.coordinates as LonLat[];
      const cum = cumulativeMeters(coords);
      const mid = pointAlongRoute(coords, cum, 0.45);
      followRef.current = true;
      setFollow(true);
      map.flyTo({
        center: [mid.lon, mid.lat],
        zoom: 14.2,
        pitch: INITIAL_PITCH,
        bearing: mid.heading,
        offset: [0, -70],
        duration: 1200,
        essential: true,
      });
    } else {
      map.easeTo({ pitch: 45, bearing: INITIAL_BEARING, duration: 600 });
    }
  };

  const controlClass =
    "grid size-8 place-items-center rounded-[9px] border border-white/10 bg-[#0b1c36]/85 text-[#dbe7f7] backdrop-blur-sm transition-colors hover:bg-[#143259] hover:text-white";

  return (
    <div className={cn("relative h-full min-h-[300px] w-full overflow-hidden bg-[#061224]", className)}>
      {/* MapLibre adds .maplibregl-map (position:relative), so size the map itself with h-full inside an absolute wrapper. */}
      <div className="absolute inset-0">
        <div
          ref={containerRef}
          className="h-full w-full"
          role="region"
          aria-label="3D map of Mumbai showing real road routes, hospitals, emergency scenes and the navigating ambulance"
        />
      </div>

      {!ready && !mapFailed && (
        <div className="absolute inset-0 grid place-items-center bg-[#061224]">
          <p className="text-[12px] font-medium text-slate-400">Loading 3D Mumbai map…</p>
        </div>
      )}
      {mapFailed && !ready && (
        <div className="absolute inset-0 grid place-items-center bg-[#061224] px-6 text-center">
          <p className="max-w-xs text-[12px] leading-relaxed text-slate-400">
            Basemap tiles are unavailable right now. Live route data is still loading below.
          </p>
        </div>
      )}

      {/* Route switcher */}
      {routes.length > 0 && (
        <div className="absolute left-3 top-3 z-20 flex max-w-[calc(100%-24px)] flex-wrap gap-1.5 pr-24 sm:pr-32">
          {routes.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => selectRoute(r.id)}
              aria-pressed={r.id === routeId}
              className={cn(
                "inline-flex max-w-[230px] items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px] font-medium backdrop-blur transition-colors",
                r.id === routeId
                  ? "border-sky-400/60 bg-sky-500/25 text-white"
                  : "border-white/10 bg-[#081a30]/85 text-slate-300 hover:bg-[#0d2244] hover:text-white",
              )}
            >
              <span
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  r.trafficAware ? "bg-sky-300" : "bg-amber-300",
                )}
              />
              <span className="truncate">{r.label}</span>
            </button>
          ))}
        </div>
      )}

      {!payload && !routesFailed && (
        <div className="absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-full border border-white/10 bg-[#081a30]/90 px-3 py-1 text-[10.5px] font-medium text-slate-300 backdrop-blur">
          Loading live routes…
        </div>
      )}
      {routesFailed && !payload && (
        <div className="absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-full border border-amber-400/30 bg-amber-500/15 px-3 py-1 text-[10.5px] font-medium text-amber-100 backdrop-blur">
          Live routes are unavailable right now.
        </div>
      )}

      {/* Legend */}
      <div className="pointer-events-none absolute right-3 top-3 z-10 hidden rounded-xl border border-white/10 bg-[#081a30]/85 px-2.5 py-2 text-[10px] font-medium text-slate-200 backdrop-blur sm:block">
        <ul className="space-y-1">
          <li className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-[#f4526a]" /> Hospital
          </li>
          <li className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-[#3b82f6]" /> Ambulance
          </li>
          <li className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-[#fb7185] ring-2 ring-rose-400/30" /> Emergency
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-[3px] w-4 rounded-full bg-[#7dd3fc]" /> Live-traffic route
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-[3px] w-4 rounded-full bg-[#fcd34d]" /> Road-network estimate
          </li>
        </ul>
        <p className="mt-1.5 text-[8.5px] leading-none text-white/40">© OpenStreetMap · OpenFreeMap</p>
      </div>

      {/* Empty-transit note */}
      {payload && routes.length === 0 && (
        <div className="absolute bottom-3 left-3 z-20 max-w-[330px] rounded-xl border border-white/10 bg-[#06142b]/92 px-3 py-2.5 text-[11px] leading-relaxed text-slate-300 backdrop-blur">
          No ambulance is in transit right now. Showing the latest network snapshot — the 3D
          navigation animation starts automatically when a case is en route.
        </div>
      )}

      {/* 3D navigation HUD */}
      {selectedRoute && (
        <div className="absolute bottom-3 left-3 z-20 w-[min(440px,calc(100%-24px))] rounded-2xl border border-white/10 bg-[#06142b]/92 p-3 shadow-[0_22px_50px_-18px_rgba(0,0,0,0.95)] backdrop-blur-md">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-[9.5px] font-bold uppercase tracking-[0.16em] text-sky-300">
              <Navigation className="size-3" aria-hidden="true" /> 3D Navigation · Time-lapse
            </p>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[9.5px] font-medium text-slate-300">
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  selectedRoute.trafficAware ? "bg-sky-300" : "bg-amber-300",
                )}
              />
              {navProviderLabel(selectedRoute.provider)}
            </span>
          </div>

          <div className="mt-2 flex items-end justify-between gap-3">
            <div className="flex items-baseline gap-2">
              <span
                ref={etaRef}
                className="text-[26px] font-semibold leading-none tracking-[-0.02em] text-white tabular-nums"
              />
              <span ref={statusRef} className="text-[11px] font-semibold text-sky-300" />
            </div>
            <div className="text-right text-[10.5px] leading-tight text-slate-300">
              <div>
                <span ref={remRef} className="tabular-nums" /> ·{" "}
                <span ref={speedRef} className="tabular-nums" />
              </div>
              <div className="text-[9.5px] text-slate-500">
                ETA {selectedRoute.durationMin} min · base {selectedRoute.baseDurationMin} min
                {selectedRoute.delayMin > 0 ? ` · +${selectedRoute.delayMin} min factors` : ""}
              </div>
            </div>
          </div>

          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
            <div
              ref={barRef}
              className={cn(
                "h-full w-0 rounded-full",
                selectedRoute.trafficAware
                  ? "bg-gradient-to-r from-sky-400 to-cyan-200"
                  : "bg-gradient-to-r from-amber-400 to-yellow-200",
              )}
            />
          </div>

          <div className="mt-2 flex flex-wrap gap-1.5">
            {selectedRoute.factors.map((f) => (
              <span
                key={`${f.key}-${f.label}`}
                title={f.detail}
                className={cn(
                  "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-[9.5px] font-medium",
                  FACTOR_TONE[f.tone] ?? FACTOR_TONE.info,
                )}
              >
                <span
                  className={cn("size-1.5 shrink-0 rounded-full", FACTOR_DOT[f.tone] ?? FACTOR_DOT.info)}
                />
                <span className="truncate">{f.label}</span>
              </span>
            ))}
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? "Pause 3D navigation" : "Play 3D navigation"}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 text-[10.5px] font-semibold text-slate-100 transition-colors hover:bg-white/10"
              >
                {playing ? <Pause className="size-3" /> : <Play className="size-3" />}
                {playing ? "Pause" : "Play"}
              </button>
              <button
                type="button"
                onClick={toggleFollow}
                aria-pressed={follow}
                aria-label={follow ? "Stop camera follow" : "Follow ambulance in 3D"}
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[10.5px] font-semibold transition-colors",
                  follow
                    ? "border-sky-400/60 bg-sky-500/25 text-sky-100"
                    : "border-white/10 bg-white/[0.05] text-slate-200 hover:bg-white/10",
                )}
              >
                <Compass className="size-3" /> {follow ? "Following" : "Follow"}
              </button>
            </div>
            <p className="text-[9px] leading-tight text-slate-500">
              Positions simulated · real road geometry
              {selectedRoute.trafficAware ? " · live traffic ETA" : " · not traffic-aware"}
            </p>
          </div>
        </div>
      )}

      {/* Map controls */}
      <div className="absolute bottom-3 right-3 z-20 flex flex-col gap-1.5">
        <button
          type="button"
          onClick={() => mapRef.current?.zoomIn()}
          aria-label="Zoom in"
          className={controlClass}
        >
          <Plus className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomOut()}
          aria-label="Zoom out"
          className={controlClass}
        >
          <Minus className="size-4" />
        </button>
        <button
          type="button"
          onClick={resetCamera}
          aria-label="Reset 3D camera to route"
          title="Reset 3D camera"
          className={controlClass}
        >
          <LocateFixed className="size-4" />
        </button>
      </div>

      <style jsx global>{`
        .gh-live-marker {
          /* .maplibregl-marker supplies position:absolute; top:0; left:0 — do not override it. */
          display: grid;
          place-items: center;
          pointer-events: auto;
        }
        .gh-live-pin {
          display: grid;
          place-items: center;
          border-radius: 999px;
          border: 2px solid rgba(255, 255, 255, 0.92);
          color: #fff;
          box-shadow: 0 4px 14px rgba(0, 0, 0, 0.6);
        }
        .gh-live-pin--hosp {
          width: 24px;
          height: 24px;
          background: linear-gradient(180deg, #fb7185, #e11d48);
        }
        .gh-live-pin--emerg {
          width: 28px;
          height: 28px;
          background: linear-gradient(180deg, #f4526a, #dc2626);
          box-shadow: 0 0 16px rgba(244, 63, 94, 0.65), 0 4px 14px rgba(0, 0, 0, 0.6);
        }
        .gh-live-pin--amb {
          width: 24px;
          height: 24px;
          background: linear-gradient(180deg, #60a5fa, #2563eb);
        }
        .gh-live-pulse {
          position: absolute;
          inset: -10px;
          border-radius: 999px;
          border: 2px solid rgba(244, 63, 94, 0.7);
          animation: gh-live-pulse 2.2s ease-out infinite;
          pointer-events: none;
        }
        @keyframes gh-live-pulse {
          0% {
            transform: scale(0.6);
            opacity: 0.85;
          }
          100% {
            transform: scale(1.9);
            opacity: 0;
          }
        }
        .gh-nav-vehicle {
          /* .maplibregl-marker supplies position:absolute; top:0; left:0 — do not override it. */
          width: 46px;
          height: 46px;
          display: grid;
          place-items: center;
          pointer-events: none;
        }
        .gh-nav-vehicle__ring {
          position: absolute;
          inset: -8px;
          border-radius: 999px;
          border: 2px solid rgba(56, 189, 248, 0.7);
          animation: gh-nav-ring 1.8s ease-out infinite;
        }
        @keyframes gh-nav-ring {
          0% {
            transform: scale(0.55);
            opacity: 0.9;
          }
          100% {
            transform: scale(1.6);
            opacity: 0;
          }
        }
        .gh-nav-vehicle__beam {
          position: absolute;
          left: 50%;
          bottom: 58%;
          width: 56px;
          height: 68px;
          transform: translateX(-50%);
          background: linear-gradient(to top, rgba(125, 211, 252, 0.55), rgba(125, 211, 252, 0));
          clip-path: polygon(50% 0%, 100% 100%, 0% 100%);
          filter: blur(1px);
          pointer-events: none;
        }
        .gh-nav-vehicle__body {
          position: relative;
          display: grid;
          place-items: center;
          width: 44px;
          height: 44px;
          border-radius: 14px;
          background: linear-gradient(160deg, #38bdf8, #1d4ed8 60%, #172554);
          border: 2px solid rgba(255, 255, 255, 0.95);
          color: #fff;
          box-shadow: 0 0 22px rgba(56, 189, 248, 0.9), 0 10px 18px rgba(0, 0, 0, 0.65);
        }
        .gh-nav-vehicle__body svg {
          width: 26px;
          height: 26px;
        }
        .gh-nav-vehicle__siren {
          position: absolute;
          top: 2px;
          left: 50%;
          width: 8px;
          height: 8px;
          border-radius: 999px;
          transform: translateX(-50%);
          animation: gh-nav-siren 0.55s steps(1) infinite;
        }
        @keyframes gh-nav-siren {
          0%,
          49% {
            background: #ef4444;
            box-shadow: 0 0 12px 3px rgba(239, 68, 68, 0.95);
          }
          50%,
          100% {
            background: #3b82f6;
            box-shadow: 0 0 12px 3px rgba(59, 130, 246, 0.95);
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .gh-live-pulse,
          .gh-nav-vehicle__ring,
          .gh-nav-vehicle__siren {
            animation: none;
          }
        }
        .maplibregl-canvas:focus {
          outline: none;
        }
      `}</style>
    </div>
  );
}
