"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Cuboid, LocateFixed, Minus, Plus } from "lucide-react";
import { cometSlice, pointAtDistance, prepareRoute } from "@/lib/patient/route-geometry";
import { cn } from "@/lib/utils";

const STYLE_URL = "https://tiles.openfreemap.org/styles/dark";
const ROUTE_SOURCE = "gh-patient-route";
const COMET_SOURCE = "gh-patient-route-comet";
const HEAD_SOURCE = "gh-patient-route-head";
const BUILDINGS_LAYER = "gh-track-buildings-3d";
/** Tilted 3D tracking view, matching the public network dashboard map. */
const INITIAL_PITCH = 50;
const INITIAL_BEARING = -18;
const COMET_LOOP_MS = 5200;
const COMET_TAIL_SHARE = 0.09;
const AMBULANCE_LERP_MS = 950;

// A handful of workers keeps zoomed-in 3D tiles arriving quickly (see network-map).
if (typeof window !== "undefined") {
  maplibregl.setWorkerCount(6);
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
  ["line-color", "boundary_state", "rgba(96,165,250,0.20)"],
  ["line-color", "boundary_country_z0-4", "rgba(96,165,250,0.26)"],
  ["line-color", "boundary_country_z5-", "rgba(96,165,250,0.26)"],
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
const PIN_SVG = `${svgOpen(15, 2.2)}<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></svg>`;
const AMBULANCE_SVG = `${svgOpen(15, 2)}<path d="M10 10H6"/><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.28a1 1 0 0 0-.684-.948l-1.923-.641a1 1 0 0 1-.578-.502l-1.539-3.076A1 1 0 0 0 16.382 8H14"/><path d="M8 8v4"/><path d="M9 18h6"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>`;
const PLUS_SVG = `${svgOpen(14, 3)}<path d="M5 12h14"/><path d="M12 5v14"/></svg>`;

export type TrackingMapProps = {
  patient: { lat: number; lon: number };
  ambulance: { lat: number; lon: number } | null;
  hospital: { lat: number; lon: number } | null;
  route: [number, number][];
  simulated: boolean;
  /** Ask the map to refocus; changing `nonce` re-triggers the focus. */
  focus?: { target: "all" | "hospital" | "patient"; nonce: number };
  className?: string;
};

type Point = { lat: number; lon: number };

const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function lineFeature(points: [number, number][]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features:
      points.length > 1
        ? [
            {
              type: "Feature",
              properties: {},
              geometry: { type: "LineString", coordinates: points },
            },
          ]
        : [],
  };
}

function pointFeature(point: [number, number] | null): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: point
      ? [
          {
            type: "Feature",
            properties: {},
            geometry: { type: "Point", coordinates: point },
          },
        ]
      : [],
  };
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function setLayerVisible(map: MapLibreMap, id: string, visible: boolean) {
  if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
}

/** Recolour the basemap and add the 3D buildings + animated route layers on first style load. */
function decorateMap(instance: MapLibreMap, threeD: boolean) {
  for (const [prop, layer, value] of RECOLOR) {
    if (!instance.getLayer(layer)) continue;
    try {
      instance.setPaintProperty(layer, prop, value);
    } catch {
      // Basemap style changed upstream; keep the default layer paint.
    }
  }
  try {
    instance.setSky({
      "sky-color": "#07172f",
      "sky-horizon-blend": 0.55,
      "horizon-color": "#163a6b",
      "horizon-fog-blend": 0.6,
      "fog-color": "#0a1c38",
      "fog-ground-blend": 0.9,
      "atmosphere-blend": 0.55,
    });
    instance.setLight({ anchor: "viewport", color: "#e6f2ff", intensity: 0.55, position: [1.5, 210, 32] });
  } catch {
    // Sky / light are cosmetic; older styles keep working without them.
  }

  const firstSymbol = instance.getStyle().layers.find((l) => l.type === "symbol")?.id;

  if (!instance.getLayer(BUILDINGS_LAYER)) {
    instance.addLayer(
      {
        id: BUILDINGS_LAYER,
        type: "fill-extrusion",
        source: "openmaptiles",
        "source-layer": "building",
        minzoom: 12.2,
        layout: { visibility: threeD ? "visible" : "none" },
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
            12.2,
            0,
            13.0,
            ["*", 1.8, ["coalesce", ["get", "render_height"], ["get", "height"], 8]],
          ],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], ["get", "min_height"], 0],
          "fill-extrusion-opacity": 0.9,
          "fill-extrusion-vertical-gradient": true,
        },
      },
      firstSymbol,
    );
  }

  if (!instance.getSource(ROUTE_SOURCE)) {
    instance.addSource(ROUTE_SOURCE, { type: "geojson", data: EMPTY_FC });
  }
  if (!instance.getLayer("gh-route-glow")) {
    instance.addLayer({
      id: "gh-route-glow",
      type: "line",
      source: ROUTE_SOURCE,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#2563eb",
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 6, 15, 14],
        "line-opacity": 0.32,
        "line-blur": 2.5,
      },
    });
  }
  if (!instance.getLayer("gh-route-core")) {
    instance.addLayer({
      id: "gh-route-core",
      type: "line",
      source: ROUTE_SOURCE,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#38bdf8",
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2.4, 15, 4.6],
        "line-opacity": 0.95,
      },
    });
  }

  // Animated comet travelling along the route (direction of travel).
  if (!instance.getSource(COMET_SOURCE)) {
    instance.addSource(COMET_SOURCE, { type: "geojson", data: EMPTY_FC });
  }
  if (!instance.getLayer("gh-route-comet")) {
    instance.addLayer({
      id: "gh-route-comet",
      type: "line",
      source: COMET_SOURCE,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#e0f2fe",
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 3.2, 15, 5.6],
        "line-opacity": 0.95,
        "line-blur": 0.5,
      },
    });
  }
  if (!instance.getSource(HEAD_SOURCE)) {
    instance.addSource(HEAD_SOURCE, { type: "geojson", data: EMPTY_FC });
  }
  if (!instance.getLayer("gh-route-head-glow")) {
    instance.addLayer({
      id: "gh-route-head-glow",
      type: "circle",
      source: HEAD_SOURCE,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 8, 15, 15],
        "circle-color": "#7dd3fc",
        "circle-opacity": 0.35,
        "circle-blur": 1,
      },
    });
  }
  if (!instance.getLayer("gh-route-head")) {
    instance.addLayer({
      id: "gh-route-head",
      type: "circle",
      source: HEAD_SOURCE,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 3, 15, 5],
        "circle-color": "#f0f9ff",
        "circle-stroke-color": "#38bdf8",
        "circle-stroke-width": 1.5,
      },
    });
  }
}

export function TrackingMap({
  patient,
  ambulance,
  hospital,
  route,
  simulated,
  focus,
  className,
}: TrackingMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const patientMarker = useRef<maplibregl.Marker | null>(null);
  const ambMarker = useRef<maplibregl.Marker | null>(null);
  const hospMarker = useRef<maplibregl.Marker | null>(null);
  const ambAnim = useRef<number | null>(null);
  const ambTarget = useRef<{ lat: number; lon: number } | null>(null);
  const is3dRef = useRef(true);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [is3d, setIs3d] = useState(true);

  const latest = useRef({ patient, ambulance, hospital, route });
  useEffect(() => {
    latest.current = { patient, ambulance, hospital, route };
  }, [patient, ambulance, hospital, route]);

  // Init map once (deferred to avoid StrictMode double init).
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;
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
        center: [latest.current.patient.lon, latest.current.patient.lat],
        zoom: 12.4,
        pitch: is3dRef.current ? INITIAL_PITCH : 0,
        bearing: is3dRef.current ? INITIAL_BEARING : 0,
        minZoom: 8.5,
        maxZoom: 17.5,
        maxPitch: 65,
        attributionControl: false,
        dragRotate: true,
        pitchWithRotate: true,
        touchPitch: true,
      });
      map = instance;
      mapRef.current = instance;

      let styleReady = false;
      instance.on("style.load", () => {
        styleReady = true;
        decorateMap(instance, is3dRef.current);
        const source = instance.getSource(ROUTE_SOURCE) as GeoJSONSource | undefined;
        source?.setData(lineFeature(latest.current.route));
        if (!instance.hasImage("wood-pattern")) {
          instance.addImage("wood-pattern", { width: 1, height: 1, data: new Uint8Array(4) });
        }
        setReady(true);
      });
      instance.on("error", () => {
        if (!styleReady) setFailed(true);
      });
      // The dark basemap style references a "wood-pattern" sprite image it does
      // not ship; a transparent 1×1 stand-in silences the missing-image warning.
      instance.on("styleimagemissing", (e) => {
        if (e.id === "wood-pattern" && !instance.hasImage(e.id)) {
          instance.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
        }
      });

      resizeObserver = new ResizeObserver(() => instance.resize());
      resizeObserver.observe(container);
    }, 0);

    return () => {
      window.clearTimeout(timer);
      resizeObserver?.disconnect();
      if (ambAnim.current !== null) cancelAnimationFrame(ambAnim.current);
      ambAnim.current = null;
      for (const ref of [patientMarker, ambMarker, hospMarker]) {
        ref.current?.remove();
        ref.current = null;
      }
      if (map) {
        map.remove();
        if (mapRef.current === map) mapRef.current = null;
      }
      setReady(false);
    };
  }, []);

  const fitAll = (map: MapLibreMap, points: Point[], duration = 700) => {
    if (!points.length) return;
    const lons = points.map((p) => p.lon);
    const lats = points.map((p) => p.lat);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    // Avoid degenerate bounds when every point is the same.
    const padLon = Math.max((maxLon - minLon) * 0.2, 0.008);
    const padLat = Math.max((maxLat - minLat) * 0.2, 0.008);
    const threeD = is3dRef.current;
    map.fitBounds(
      [
        [minLon - padLon, minLat - padLat],
        [maxLon + padLon, maxLat + padLat],
      ],
      {
        padding: 56,
        duration,
        maxZoom: 14.6,
        pitch: threeD ? INITIAL_PITCH : 0,
        bearing: threeD ? INITIAL_BEARING : 0,
      },
    );
  };

  // Route geometry.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const source = map.getSource(ROUTE_SOURCE) as GeoJSONSource | undefined;
    source?.setData(lineFeature(route));
  }, [route, ready]);

  // Animated light pulse travelling along the route in the direction of travel.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const comet = map.getSource(COMET_SOURCE) as GeoJSONSource | undefined;
    const head = map.getSource(HEAD_SOURCE) as GeoJSONSource | undefined;
    if (!comet || !head) return;

    const line = prepareRoute(route);
    if (!line || prefersReducedMotion()) {
      comet.setData(EMPTY_FC);
      head.setData(EMPTY_FC);
      return;
    }

    const tailLen = Math.max(line.total * COMET_TAIL_SHARE, 30);
    const travel = line.total + tailLen;
    let raf = 0;
    let lastPaint = 0;
    const startedAt = performance.now();

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - lastPaint < 32) return;
      lastPaint = now;
      const progress = ((now - startedAt) % COMET_LOOP_MS) / COMET_LOOP_MS;
      const headD = Math.min(line.total, progress * travel);
      const tailD = Math.max(0, headD - tailLen);
      comet.setData(lineFeature(cometSlice(line, tailD, headD)));
      head.setData(pointFeature(progress * travel <= line.total ? pointAtDistance(line, headD) : null));
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [route, ready]);

  // Markers: create once, then move with each update.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    if (!patientMarker.current) {
      const el = document.createElement("div");
      el.className = "gh-pat-marker gh-pat-marker--patient";
      el.setAttribute("role", "img");
      el.setAttribute("aria-label", "Your location");
      el.innerHTML = `<span class="gh-pat-marker__pulse"></span><span class="gh-pat-marker__pin">${PIN_SVG}</span>`;
      patientMarker.current = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat([patient.lon, patient.lat])
        .addTo(map);
    } else {
      patientMarker.current.setLngLat([patient.lon, patient.lat]);
    }

    if (ambulance) {
      if (!ambMarker.current) {
        const el = document.createElement("div");
        el.className = "gh-pat-marker gh-pat-marker--ambulance";
        el.setAttribute("role", "img");
        el.setAttribute("aria-label", "Ambulance (simulated GPS position)");
        el.innerHTML = `<span class="gh-pat-marker__pin">${AMBULANCE_SVG}</span>`;
        ambMarker.current = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([ambulance.lon, ambulance.lat])
          .addTo(map);
        ambTarget.current = { lat: ambulance.lat, lon: ambulance.lon };
      } else {
        const target = ambTarget.current;
        const changed =
          !target ||
          Math.abs(target.lat - ambulance.lat) > 1e-7 ||
          Math.abs(target.lon - ambulance.lon) > 1e-7;
        if (changed) {
          ambTarget.current = { lat: ambulance.lat, lon: ambulance.lon };
          const marker = ambMarker.current;
          if (ambAnim.current !== null) cancelAnimationFrame(ambAnim.current);
          if (prefersReducedMotion()) {
            marker.setLngLat([ambulance.lon, ambulance.lat]);
          } else {
            // Glide between GPS fixes so the ambulance moves smoothly along the route.
            const from = marker.getLngLat();
            const start = performance.now();
            const step = (now: number) => {
              if (ambMarker.current !== marker) return;
              const k = Math.min(1, (now - start) / AMBULANCE_LERP_MS);
              const e = 1 - Math.pow(1 - k, 3);
              marker.setLngLat([
                from.lng + (ambulance.lon - from.lng) * e,
                from.lat + (ambulance.lat - from.lat) * e,
              ]);
              if (k < 1) ambAnim.current = requestAnimationFrame(step);
              else ambAnim.current = null;
            };
            ambAnim.current = requestAnimationFrame(step);
          }
        }
      }
    }

    if (hospital) {
      if (!hospMarker.current) {
        const el = document.createElement("div");
        el.className = "gh-pat-marker gh-pat-marker--hospital";
        el.setAttribute("role", "img");
        el.setAttribute("aria-label", "Receiving hospital");
        el.innerHTML = `<span class="gh-pat-marker__pin">${PLUS_SVG}</span>`;
        hospMarker.current = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([hospital.lon, hospital.lat])
          .addTo(map);
      } else {
        hospMarker.current.setLngLat([hospital.lon, hospital.lat]);
      }
    } else if (hospMarker.current) {
      hospMarker.current.remove();
      hospMarker.current = null;
    }
  }, [patient, ambulance, hospital, ready]);

  // Fit the 3D view when the emergency is first tracked or the pickup/destination changes.
  const hospitalKey = hospital ? `${hospital.lat.toFixed(3)},${hospital.lon.toFixed(3)}` : "";
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const pts: Point[] = [patient];
    if (ambulance) pts.push(ambulance);
    if (hospital) pts.push(hospital);
    fitAll(map, pts);
    // Only refit when the destination or pickup point changes, not every GPS tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, hospitalKey, patient.lat, patient.lon]);

  // Explicit refocus requests ("View hospital on map", etc.).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !focus) return;
    const threeD = is3dRef.current;
    const camera = {
      pitch: threeD ? INITIAL_PITCH : 0,
      bearing: threeD ? INITIAL_BEARING : 0,
      duration: 800,
    };
    if (focus.target === "hospital" && hospital) {
      map.easeTo({ center: [hospital.lon, hospital.lat], zoom: 14.4, ...camera });
    } else if (focus.target === "patient") {
      map.easeTo({ center: [patient.lon, patient.lat], zoom: 14.4, ...camera });
    } else {
      const pts: Point[] = [patient];
      if (ambulance) pts.push(ambulance);
      if (hospital) pts.push(hospital);
      fitAll(map, pts, 800);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce, ready]);

  // 2D / 3D switch.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    setLayerVisible(map, BUILDINGS_LAYER, is3d);
  }, [is3d, ready]);

  const toggle3d = () => {
    const map = mapRef.current;
    if (!map) return;
    const next = !is3dRef.current;
    is3dRef.current = next;
    setIs3d(next);
    map.easeTo({
      pitch: next ? Math.max(INITIAL_PITCH, map.getPitch()) : 0,
      bearing: next ? (map.getBearing() === 0 ? INITIAL_BEARING : map.getBearing()) : 0,
      duration: 700,
    });
  };

  const controlClass =
    "grid size-9 place-items-center rounded-lg border border-white/10 bg-[#0a1c38]/90 text-slate-200 backdrop-blur transition-colors hover:bg-[#143259] hover:text-white";

  return (
    <div className={cn("relative overflow-hidden rounded-xl border border-[#1c3a63]/70 bg-[#061224]", className)}>
      <div ref={containerRef} className="h-full w-full" />

      {!ready && !failed && (
        <div className="absolute inset-0 grid place-items-center bg-[#061224]">
          <p className="text-[12px] font-medium text-slate-400">Loading live tracking map…</p>
        </div>
      )}
      {failed && !ready && (
        <div className="absolute inset-0 grid place-items-center bg-[#061224] px-6 text-center">
          <p className="max-w-xs text-[12px] leading-relaxed text-slate-400">
            Basemap tiles are unavailable right now. Ambulance position, ETA and status still update below.
          </p>
        </div>
      )}

      {/* Legend */}
      <div className="pointer-events-none absolute left-3 top-3 z-10 rounded-xl border border-white/10 bg-[#06142b]/90 px-3 py-2.5 backdrop-blur">
        <ul className="space-y-1.5 text-[10.5px] font-medium text-slate-200">
          <li className="flex items-center gap-2">
            <span className="grid size-4 place-items-center rounded-full bg-[#f43f5e] text-white [&_svg]:size-2.5">
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="6" /></svg>
            </span>
            Your location
          </li>
          <li className="flex items-center gap-2">
            <span className="grid size-4 place-items-center rounded-full bg-[#3b82f6] text-white [&_svg]:size-2.5">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 10H6" /><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" /><path d="M19 18h2a1 1 0 0 0 1-1v-3.28a1 1 0 0 0-.684-.948l-1.923-.641a1 1 0 0 1-.578-.502l-1.539-3.076A1 1 0 0 0 16.382 8H14" /><path d="M9 18h6" /><circle cx="17" cy="18" r="2" /><circle cx="7" cy="18" r="2" />
              </svg>
            </span>
            Ambulance {simulated && <span className="text-slate-500">(sim)</span>}
          </li>
          <li className="flex items-center gap-2">
            <span className="grid size-4 place-items-center rounded-full bg-[#22c55e] text-white [&_svg]:size-2.5">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" aria-hidden="true">
                <path d="M5 12h14" /><path d="M12 5v14" />
              </svg>
            </span>
            Hospital destination
          </li>
          <li className="flex items-center gap-2">
            <span className="h-[3px] w-4 rounded-full bg-[#7dd3fc] shadow-[0_0_6px_rgba(125,211,252,0.9)]" />
            Route
          </li>
        </ul>
      </div>

      {/* 3D toggle + zoom controls */}
      <div className="absolute bottom-3 right-3 z-10 flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={toggle3d}
          aria-pressed={is3d}
          aria-label={is3d ? "Switch to 2D map view" : "Switch to 3D map view"}
          title={is3d ? "3D view on — switch to 2D" : "Switch to 3D view"}
          className={cn(
            "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[10.5px] font-bold tracking-[0.04em] backdrop-blur transition-colors",
            is3d
              ? "border-blue-400/60 bg-blue-600/35 text-blue-100 hover:bg-blue-600/50 hover:text-white"
              : "border-white/10 bg-[#0a1c38]/90 text-slate-300 hover:bg-[#143259] hover:text-white",
          )}
        >
          <Cuboid className="size-4" /> 3D
        </button>
        <button type="button" onClick={() => mapRef.current?.zoomIn()} aria-label="Zoom in" className={controlClass}>
          <Plus className="size-4" />
        </button>
        <button type="button" onClick={() => mapRef.current?.zoomOut()} aria-label="Zoom out" className={controlClass}>
          <Minus className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            const map = mapRef.current;
            if (!map) return;
            const pts: Point[] = [latest.current.patient];
            if (latest.current.ambulance) pts.push(latest.current.ambulance);
            if (latest.current.hospital) pts.push(latest.current.hospital);
            fitAll(map, pts, 800);
          }}
          aria-label="Fit map to emergency route"
          className={controlClass}
        >
          <LocateFixed className="size-4" />
        </button>
      </div>

      <p className="pointer-events-none absolute bottom-2.5 left-3 z-10 text-[9px] leading-none text-slate-400">
        © OpenStreetMap · OpenFreeMap {simulated ? "· Simulated GPS movement" : ""}
      </p>

      <style jsx global>{`
        .gh-pat-marker {
          position: relative;
          display: grid;
          place-items: center;
          width: max-content;
          height: max-content;
        }
        .gh-pat-marker__pin {
          display: grid;
          place-items: center;
          width: 32px;
          height: 32px;
          border-radius: 999px;
          border: 2px solid rgba(255, 255, 255, 0.94);
          color: #fff;
          box-shadow: 0 4px 14px rgba(0, 0, 0, 0.6);
        }
        .gh-pat-marker--patient .gh-pat-marker__pin {
          background: linear-gradient(180deg, #fb7185, #e11d48);
        }
        .gh-pat-marker--ambulance .gh-pat-marker__pin {
          width: 36px;
          height: 36px;
          background: linear-gradient(180deg, #60a5fa, #2563eb);
          box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.28), 0 4px 14px rgba(0, 0, 0, 0.6);
        }
        .gh-pat-marker--hospital .gh-pat-marker__pin {
          background: linear-gradient(180deg, #4ade80, #16a34a);
        }
        .gh-pat-marker__pulse {
          position: absolute;
          inset: -9px;
          border-radius: 999px;
          border: 2px solid rgba(244, 63, 94, 0.75);
          animation: gh-pat-pulse 2s ease-out infinite;
          pointer-events: none;
        }
        @keyframes gh-pat-pulse {
          0% {
            transform: scale(0.6);
            opacity: 0.9;
          }
          100% {
            transform: scale(1.9);
            opacity: 0;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .gh-pat-marker__pulse {
            animation: none;
            opacity: 0.5;
          }
        }
        .maplibregl-canvas:focus {
          outline: none;
        }
      `}</style>
    </div>
  );
}
