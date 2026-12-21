"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { LocateFixed, Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";

const STYLE_URL = "https://tiles.openfreemap.org/styles/dark";
const ROUTE_SOURCE = "gh-driver-route";
const ALT_SOURCE = "gh-driver-alt";
const TRAFFIC_SOURCE = "gh-driver-traffic";
const HAZARD_SOURCE = "gh-driver-hazards";

const RECOLOR: Array<["background-color" | "fill-color" | "line-color" | "text-color", string, string]> = [
  ["background-color", "background", "#071224"],
  ["fill-color", "water", "#0b2545"],
  ["line-color", "waterway", "#0b2545"],
  ["fill-color", "landcover_wood", "#0b2136"],
  ["fill-color", "landuse_park", "#0b2136"],
  ["fill-color", "landuse_residential", "#0a1a2f"],
  ["fill-color", "building", "#0a1a30"],
  ["line-color", "highway_path", "#16304f"],
  ["line-color", "highway_minor", "#16304f"],
  ["line-color", "highway_major_casing", "rgba(37,99,235,0.28)"],
  ["line-color", "highway_major_inner", "#1c3c66"],
  ["line-color", "highway_major_subtle", "#1c3c66"],
  ["line-color", "highway_motorway_casing", "rgba(59,130,246,0.35)"],
  ["line-color", "highway_motorway_inner", "#2b5c96"],
  ["line-color", "highway_motorway_subtle", "#1c3c66"],
  ["line-color", "railway", "#16304f"],
  ["line-color", "railway_minor", "#16304f"],
  ["line-color", "railway_transit", "#16304f"],
  ["text-color", "place_other", "#7f9cc4"],
  ["text-color", "place_suburb", "#7f9cc4"],
  ["text-color", "place_town", "#7f9cc4"],
  ["text-color", "place_city", "#9fb8da"],
  ["text-color", "place_city_large", "#9fb8da"],
  ["text-color", "water_name", "#3f6fa8"],
];

const svgOpen = (size: number, stroke: number) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">`;
const PIN_SVG = `${svgOpen(15, 2.2)}<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></svg>`;
const AMBULANCE_SVG = `${svgOpen(16, 2)}<path d="M10 10H6"/><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.28a1 1 0 0 0-.684-.948l-1.923-.641a1 1 0 0 1-.578-.502l-1.539-3.076A1 1 0 0 0 16.382 8H14"/><path d="M8 8v4"/><path d="M9 18h6"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>`;
const PLUS_SVG = `${svgOpen(15, 3.2)}<path d="M5 12h14"/><path d="M12 5v14"/></svg>`;

type LatLon = { lat: number; lon: number };

export type DriverMapProps = {
  driver: (LatLon & { heading?: number | null; simulated?: boolean }) | null;
  driverFallback: LatLon;
  pickup: LatLon | null;
  hospital: LatLon | null;
  route: [number, number][];
  alternatives?: [number, number][][];
  hazards?: { lat: number; lon: number; title?: string; severity?: string }[];
  /** "all" fits route and markers; "driver" follows the ambulance. */
  follow?: "all" | "driver";
  className?: string;
};

function lineFeature(points: [number, number][]) {
  return {
    type: "Feature" as const,
    properties: {},
    geometry: { type: "LineString" as const, coordinates: points.length > 1 ? points : [] },
  };
}

export function DriverMap({
  driver,
  driverFallback,
  pickup,
  hospital,
  route,
  alternatives = [],
  hazards,
  follow = "all",
  className,
}: DriverMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const driverMarker = useRef<maplibregl.Marker | null>(null);
  const pickupMarker = useRef<maplibregl.Marker | null>(null);
  const hospitalMarker = useRef<maplibregl.Marker | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  const latest = useRef({ driver, driverFallback, pickup, hospital, route, alternatives });
  useEffect(() => {
    latest.current = { driver, driverFallback, pickup, hospital, route, alternatives };
  }, [driver, driverFallback, pickup, hospital, route, alternatives]);

  const fitAll = (map: MapLibreMap, points: LatLon[]) => {
    if (!points.length) return;
    const lons = points.map((p) => p.lon);
    const lats = points.map((p) => p.lat);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const padLon = Math.max((maxLon - minLon) * 0.3, 0.012);
    const padLat = Math.max((maxLat - minLat) * 0.3, 0.012);
    map.fitBounds(
      [
        [minLon - padLon, minLat - padLat],
        [maxLon + padLon, maxLat + padLat],
      ],
      { padding: { top: 70, bottom: 90, left: 40, right: 40 }, duration: 700, maxZoom: 14.5 },
    );
  };

  // Init map once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;
    let map: MapLibreMap | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const timer = window.setTimeout(() => {
      if (mapRef.current) return;
      maplibregl.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString());
      const start = latest.current.driver ?? latest.current.driverFallback;
      const instance = new maplibregl.Map({
        container,
        style: STYLE_URL,
        center: [start.lon, start.lat],
        zoom: 12.2,
        minZoom: 8.5,
        maxZoom: 18,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
      });
      map = instance;
      mapRef.current = instance;
      instance.touchZoomRotate?.disableRotation?.();
      instance.keyboard?.disableRotation?.();

      let styleReady = false;
      instance.on("style.load", () => {
        styleReady = true;
        for (const [prop, layer, value] of RECOLOR) {
          if (instance.getLayer(layer)) {
            try {
              instance.setPaintProperty(layer, prop, value);
            } catch {
              // Basemap style changed upstream; keep default paint.
            }
          }
        }
        // Traffic flow overlay (TomTom flow tiles proxied server-side; transparent when no key is set).
        if (!instance.getSource(TRAFFIC_SOURCE)) {
          instance.addSource(TRAFFIC_SOURCE, {
            type: "raster",
            tiles: [`${window.location.origin}/api/traffic/flow/{z}/{x}/{y}`],
            tileSize: 256,
            attribution: "",
          });
          instance.addLayer({
            id: "gh-driver-traffic",
            type: "raster",
            source: TRAFFIC_SOURCE,
            paint: { "raster-opacity": 0.55 },
          });
        }
        if (!instance.getSource(HAZARD_SOURCE)) {
          instance.addSource(HAZARD_SOURCE, {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] },
          });
          instance.addLayer({
            id: "gh-driver-hazards",
            type: "circle",
            source: HAZARD_SOURCE,
            paint: {
              "circle-radius": 6,
              "circle-color": "#f43f5e",
              "circle-opacity": 0.8,
              "circle-stroke-width": 2,
              "circle-stroke-color": "#fff",
            },
          });
        }
        if (!instance.getSource(ALT_SOURCE)) {
          instance.addSource(ALT_SOURCE, { type: "geojson", data: lineFeature([]) });
          instance.addLayer({
            id: "gh-driver-alt",
            type: "line",
            source: ALT_SOURCE,
            layout: { "line-cap": "round", "line-join": "round" },
            paint: { "line-color": "#94a3b8", "line-width": 3, "line-opacity": 0.5, "line-dasharray": [1.5, 1.5] },
          });
        }
        if (!instance.getSource(ROUTE_SOURCE)) {
          instance.addSource(ROUTE_SOURCE, { type: "geojson", data: lineFeature([]) });
          instance.addLayer({
            id: "gh-driver-route-glow",
            type: "line",
            source: ROUTE_SOURCE,
            layout: { "line-cap": "round", "line-join": "round" },
            paint: { "line-color": "#2563eb", "line-width": 10, "line-opacity": 0.3, "line-blur": 1.2 },
          });
          instance.addLayer({
            id: "gh-driver-route-core",
            type: "line",
            source: ROUTE_SOURCE,
            layout: { "line-cap": "round", "line-join": "round" },
            paint: { "line-color": "#60a5fa", "line-width": 4.2, "line-opacity": 0.96 },
          });
        }
        setReady(true);
      });
      instance.on("error", () => {
        if (!styleReady) setFailed(true);
      });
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
      for (const ref of [driverMarker, pickupMarker, hospitalMarker]) {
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

  // Route geometry.
  const altKey = alternatives.map((a) => a.length).join(",");
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource(ROUTE_SOURCE) as GeoJSONSource | undefined)?.setData(lineFeature(route));
    (map.getSource(ALT_SOURCE) as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: alternatives.filter((a) => a.length > 1).map((a) => lineFeature(a)),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, altKey, ready]);

  // Hazard markers.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const source = map.getSource(HAZARD_SOURCE) as GeoJSONSource | undefined;
    if (!source) return;
    const features = (hazards ?? []).map((h) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [h.lon, h.lat] },
      properties: { title: h.title, severity: h.severity },
    }));
    source.setData({ type: "FeatureCollection", features });
  }, [hazards, ready]);

  // Markers.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    const dPos = driver ?? driverFallback;
    if (!driverMarker.current) {
      const el = document.createElement("div");
      el.className = "gh-drv-marker gh-drv-marker--ambulance";
      el.setAttribute("role", "img");
      el.setAttribute("aria-label", driver ? "Ambulance position" : "Ambulance base location");
      el.innerHTML = `<span class="gh-drv-marker__pin">${AMBULANCE_SVG}</span>`;
      driverMarker.current = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([dPos.lon, dPos.lat]).addTo(map);
    } else {
      driverMarker.current.setLngLat([dPos.lon, dPos.lat]);
    }

    if (pickup) {
      if (!pickupMarker.current) {
        const el = document.createElement("div");
        el.className = "gh-drv-marker gh-drv-marker--pickup";
        el.setAttribute("role", "img");
        el.setAttribute("aria-label", "Patient pickup location");
        el.innerHTML = `<span class="gh-drv-marker__pulse"></span><span class="gh-drv-marker__pin">${PIN_SVG}</span>`;
        pickupMarker.current = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([pickup.lon, pickup.lat]).addTo(map);
      } else {
        pickupMarker.current.setLngLat([pickup.lon, pickup.lat]);
      }
    } else if (pickupMarker.current) {
      pickupMarker.current.remove();
      pickupMarker.current = null;
    }

    if (hospital) {
      if (!hospitalMarker.current) {
        const el = document.createElement("div");
        el.className = "gh-drv-marker gh-drv-marker--hospital";
        el.setAttribute("role", "img");
        el.setAttribute("aria-label", "Hospital destination");
        el.innerHTML = `<span class="gh-drv-marker__pin">${PLUS_SVG}</span>`;
        hospitalMarker.current = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([hospital.lon, hospital.lat]).addTo(map);
      } else {
        hospitalMarker.current.setLngLat([hospital.lon, hospital.lat]);
      }
    } else if (hospitalMarker.current) {
      hospitalMarker.current.remove();
      hospitalMarker.current = null;
    }
  }, [driver, driverFallback, pickup, hospital, ready]);

  // Fit when the pickup or destination changes.
  const pickupKey = pickup ? `${pickup.lat.toFixed(3)},${pickup.lon.toFixed(3)}` : "";
  const hospitalKey = hospital ? `${hospital.lat.toFixed(3)},${hospital.lon.toFixed(3)}` : "";
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const pts: LatLon[] = [driver ?? driverFallback];
    if (pickup) pts.push(pickup);
    if (hospital) pts.push(hospital);
    fitAll(map, pts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, pickupKey, hospitalKey]);

  // Follow the ambulance when asked.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || follow !== "driver") return;
    const pos = driver ?? driverFallback;
    map.easeTo({ center: [pos.lon, pos.lat], zoom: Math.max(map.getZoom(), 14.2), duration: 800 });
  }, [follow, driver, driverFallback, ready]);

  return (
    <div className={cn("relative overflow-hidden bg-[#071224]", className)}>
      <div ref={containerRef} className="h-full w-full" />

      {!ready && !failed && (
        <div className="absolute inset-0 grid place-items-center bg-[#071224]">
          <p className="text-[12px] font-medium text-slate-400">Loading navigation map…</p>
        </div>
      )}
      {failed && !ready && (
        <div className="absolute inset-0 grid place-items-center bg-[#071224] px-6 text-center">
          <p className="max-w-xs text-[12px] leading-relaxed text-slate-400">
            Basemap tiles are unavailable right now. Route details, ETA and trip actions still work below.
          </p>
        </div>
      )}

      {/* Legend */}
      <div className="pointer-events-none absolute left-3 top-3 z-10 rounded-xl border border-white/10 bg-[#06142b]/90 px-3 py-2 backdrop-blur">
        <ul className="space-y-1 text-[10px] font-medium text-slate-200">
          <li className="flex items-center gap-2">
            <span className="size-2.5 rounded-full bg-[#3b82f6]" /> Ambulance
          </li>
          {pickup && (
            <li className="flex items-center gap-2">
              <span className="size-2.5 rounded-full bg-[#f43f5e]" /> Patient pickup
            </li>
          )}
          {hospital && (
            <li className="flex items-center gap-2">
              <span className="size-2.5 rounded-full bg-[#22c55e]" /> Hospital
            </li>
          )}
        </ul>
      </div>

      {/* Controls */}
      <div className="absolute bottom-4 right-3 z-10 flex flex-col gap-1.5">
        <button
          type="button"
          onClick={() => mapRef.current?.zoomIn()}
          aria-label="Zoom in"
          className="grid size-11 place-items-center rounded-xl border border-white/10 bg-[#0a1c38]/90 text-slate-200 backdrop-blur transition-colors hover:bg-[#143259] hover:text-white"
        >
          <Plus className="size-5" />
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomOut()}
          aria-label="Zoom out"
          className="grid size-11 place-items-center rounded-xl border border-white/10 bg-[#0a1c38]/90 text-slate-200 backdrop-blur transition-colors hover:bg-[#143259] hover:text-white"
        >
          <Minus className="size-5" />
        </button>
        <button
          type="button"
          onClick={() => {
            const map = mapRef.current;
            if (!map) return;
            const pts: LatLon[] = [latest.current.driver ?? latest.current.driverFallback];
            if (latest.current.pickup) pts.push(latest.current.pickup);
            if (latest.current.hospital) pts.push(latest.current.hospital);
            fitAll(map, pts);
          }}
          aria-label="Fit map to trip"
          className="grid size-11 place-items-center rounded-xl border border-white/10 bg-[#0a1c38]/90 text-slate-200 backdrop-blur transition-colors hover:bg-[#143259] hover:text-white"
        >
          <LocateFixed className="size-5" />
        </button>
      </div>

      <p className="pointer-events-none absolute bottom-1.5 left-3 z-10 text-[9px] leading-none text-slate-400">
        © OpenStreetMap · OpenFreeMap · Traffic overlay: TomTom when configured
      </p>

      <style jsx global>{`
        .gh-drv-marker {
          position: relative;
          display: grid;
          place-items: center;
        }
        .gh-drv-marker__pin {
          display: grid;
          place-items: center;
          width: 34px;
          height: 34px;
          border-radius: 999px;
          border: 2px solid rgba(255, 255, 255, 0.94);
          color: #fff;
          box-shadow: 0 4px 14px rgba(0, 0, 0, 0.6);
        }
        .gh-drv-marker--ambulance .gh-drv-marker__pin {
          width: 42px;
          height: 42px;
          background: linear-gradient(180deg, #60a5fa, #2563eb);
          box-shadow: 0 0 0 5px rgba(59, 130, 246, 0.3), 0 4px 14px rgba(0, 0, 0, 0.6);
        }
        .gh-drv-marker--pickup .gh-drv-marker__pin {
          background: linear-gradient(180deg, #fb7185, #e11d48);
        }
        .gh-drv-marker--hospital .gh-drv-marker__pin {
          background: linear-gradient(180deg, #4ade80, #16a34a);
        }
        .gh-drv-marker__pulse {
          position: absolute;
          inset: -9px;
          border-radius: 999px;
          border: 2px solid rgba(244, 63, 94, 0.75);
          animation: gh-drv-pulse 2s ease-out infinite;
          pointer-events: none;
        }
        @keyframes gh-drv-pulse {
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
          .gh-drv-marker__pulse {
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
