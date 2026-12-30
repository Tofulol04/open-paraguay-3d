import type * as maplibregl from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { getMapLibre } from "./maplibre-setup";
import { llToEnu, type TourCameraPose, type TourManifest, type TourMinimapVectorData, type TourPhotostop } from "./tour-types";

type Props = {
  manifest: TourManifest;
  pose: TourCameraPose;
  photostops: TourPhotostop[];
  selectedStopId: string | null;
  vectorData?: TourMinimapVectorData | null;
  onTeleport: (x: number, z: number) => void;
  onOpenFullMap?: () => void;
};

const OPENFREEMAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";

export function TourMinimap({
  manifest,
  pose,
  photostops,
  selectedStopId,
  onTeleport,
  onOpenFullMap,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const onTeleportRef = useRef(onTeleport);
  onTeleportRef.current = onTeleport;
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState(false);

  const heading = ((pose.azimuthDeg % 360) + 360) % 360;

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let map: maplibregl.Map | null = null;
    try {
      const ml = getMapLibre();
      map = new ml.Map({
        attributionControl: false,
        center: [pose.lon, pose.lat],
        container: el,
        dragPan: false,
        dragRotate: false,
        interactive: false,
        pitch: 0,
        scrollZoom: false,
        style: OPENFREEMAP_STYLE,
        zoom: 14.3,
      });
      let loadedOnce = false;
      map.on("load", () => {
        loadedOnce = true;
        setMapError(false);
        setMapReady(true);
        // Add real photostop points source
        if (!map) return;
        map.addSource("tour-stops", {
          data: {
            features: photostops.map((st) => ({
              geometry: { coordinates: [st.lon, st.lat], type: "Point" as const },
              properties: { id: st.id, kind: st.kind, selected: st.id === selectedStopId },
              type: "Feature" as const,
            })),
            type: "FeatureCollection",
          },
          type: "geojson",
        });
        map.addLayer({
          id: "tour-stops-dots",
          paint: {
            "circle-color": [
              "case",
              ["==", ["get", "kind"], "street"],
              "#38bdf8",
              "#f59e0b",
            ],
            "circle-radius": ["case", ["get", "selected"], 5, 3],
            "circle-stroke-color": "#0f172a",
            "circle-stroke-width": 1,
          },
          source: "tour-stops",
          type: "circle",
        });
      });
      map.on("error", (ev) => {
        if (!loadedOnce) {
          console.warn("[maplibre] minimap error:", ev.error?.message ?? ev);
          setMapError(true);
        }
      });
      mapRef.current = map;
    } catch {
      setMapError(true);
    }

    return () => {
      map?.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, []);

  // Keep minimap centered smoothly on current player GPS coordinates
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.jumpTo({ center: [pose.lon, pose.lat] });
  }, [mapReady, pose.lat, pose.lon]);

  // Keep photostop dots synced
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource("tour-stops") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    src.setData({
      features: photostops.map((st) => ({
        geometry: { coordinates: [st.lon, st.lat], type: "Point" },
        properties: { id: st.id, kind: st.kind, selected: st.id === selectedStopId },
        type: "Feature",
      })),
      type: "FeatureCollection",
    });
  }, [mapReady, photostops, selectedStopId]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const map = mapRef.current;
    if (!map) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const lngLat = map.unproject([e.clientX - rect.left, e.clientY - rect.top]);
    const [x, z] = llToEnu(manifest.origin, lngLat.lng, lngLat.lat);
    onTeleportRef.current(x, z);
  };

  return (
    <aside aria-label="Minimapa OpenStreetMap (MapLibre)" className="tour-glass tour-minimap">
      <div
        className="tour-minimap-frame"
        onClick={handleClick}
        title="Hacé clic en cualquier calle para teletransportarte"
      >
        <div className="tour-minimap-maplibre" ref={hostRef} />
        {mapError && (
          <div className="tour-minimap-fallback">
            <span>OSM offline</span>
          </div>
        )}
        {/* Centered player marker + FOV cone */}
        <svg aria-hidden="true" className="tour-minimap-svg" viewBox="0 0 100 100">
          <g transform={`translate(50 50) rotate(${heading})`}>
            <polygon fill="rgba(56, 189, 248, 0.34)" points="0,0 -13,-24 13,-24" />
            <circle cx={0} cy={0} fill="#0ea5e9" r={4.2} stroke="#fff" strokeWidth={1.6} />
          </g>
          <text fill="rgba(15,23,42,0.88)" fontSize={8} fontWeight={700} textAnchor="end" x={94} y={11}>
            N
          </text>
        </svg>
        {onOpenFullMap && (
          <button
            aria-label="Abrir mapa completo MapLibre OSM"
            className="tour-minimap-expand"
            onClick={(e) => {
              e.stopPropagation();
              onOpenFullMap();
            }}
            title="Abrir mapa completo [M]"
            type="button"
          >
            OSM
          </button>
        )}
      </div>
      <div className="tour-minimap-foot">
        <span>{pose.overlook ? `Aérea · ${Math.round(pose.altitudeM)} m` : `Calle · ${pose.altitudeM.toLocaleString("es-PY", { maximumFractionDigits: 1 })} m`}</span>
        <span>{Math.round(heading)}°</span>
      </div>
    </aside>
  );
}
