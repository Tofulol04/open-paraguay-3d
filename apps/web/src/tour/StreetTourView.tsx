import {
  ArrowLeft,
  Camera,
  Check,
  Compass,
  ExternalLink,
  Layers,
  Link2,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Moon,
  Navigation,
  Sun,
  Sunrise,
  Sunset,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AsuncionTourEngine, type SplatInfo } from "./tour-engine";
import { TourMinimap } from "./TourMinimap";
import { TourOsmMapModal } from "./TourOsmMapModal";
import type { TrustStats } from "./tour-trust";
import type {
  TerrainOverlayMode,
  TourBuilding,
  TourCameraPose,
  TourLandmark,
  TourManifest,
  TourMinimapVectorData,
  TourPhotostop,
  TourQuality,
  TourRenderMode,
  TourTerrain,
  TourTimeOfDay,
} from "./tour-types";

type Props = {
  onBack?: () => void;
  initialLat?: number;
  initialLon?: number;
  initialAzimuth?: number;
  initialPitch?: number;
};

const HEIGHT_SOURCE_LABEL: Record<TourBuilding["src"], string> = {
  estimated: "estimada",
  levels: "por pisos OSM",
  measured: "medida OSM",
};

const TIME_ORDER: TourTimeOfDay[] = ["morning", "noon", "golden", "night"];
const TIME_LABEL: Record<TourTimeOfDay, string> = {
  golden: "Atardecer",
  morning: "Mañana",
  night: "Noche",
  noon: "Mediodía",
};

const COSTANERA_PRESETS: Array<{ id: string; name: string; lat: number; lon: number; azimuth: number; pitch: number }> = [];

const SPLAT_SOURCE_LABEL: Record<SplatInfo["source"], string> = {
  bin52: "StreetShots 52 B binario (.bin)",
  splat32: "Fotogramétrico antimatter15 (.splat → EWA 52 B)",
  synthesized: "Síntesis EWA 52 B desde geometría real (sin .bin fotogramétrico)",
  unsupported: "No soportado (requiere WebGL2)",
};

export function StreetTourView({
  onBack,
  initialLat,
  initialLon,
  initialAzimuth,
  initialPitch,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<AsuncionTourEngine | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const [manifest, setManifest] = useState<TourManifest | null>(null);
  const [photostops, setPhotostops] = useState<TourPhotostop[]>([]);
  const [vectorData, setVectorData] = useState<TourMinimapVectorData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tileProgress, setTileProgress] = useState({ loaded: 0, total: 0 });
  const [started, setStarted] = useState(Boolean(initialLat && initialLon));
  const [overlayMode, setOverlayMode] = useState<TerrainOverlayMode>("procedural");
  const [renderMode, setRenderMode] = useState<TourRenderMode>("mesh");
  const [timeOfDay, setTimeOfDay] = useState<TourTimeOfDay>("morning");
  const [quality, setQuality] = useState<TourQuality>("high");
  const [sdfStatus, setSdfStatus] = useState<{ ready: boolean; enabled: boolean }>({
    enabled: true,
    ready: false,
  });
  const [splatInfo, setSplatInfo] = useState<SplatInfo | null>(null);
  const [trustStats, setTrustStats] = useState<TrustStats | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [lotsVisible, setLotsVisible] = useState(false);
  const [stopsVisible, setStopsVisible] = useState(true);
  const [selectedStop, setSelectedStop] = useState<TourPhotostop | null>(null);
  const [stopListOpen, setStopListOpen] = useState(false);
  const [selectedBuilding, setSelectedBuilding] = useState<TourBuilding | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{ b: TourBuilding; x: number; y: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [osmMapOpen, setOsmMapOpen] = useState(false);
  const [hintHidden, setHintHidden] = useState(false);
  const [speedScale, setSpeedScale] = useState<number | null>(null);
  const speedTimerRef = useRef<number | undefined>(undefined);
  const hintStateRef = useRef({ looked: false, walked: false, timer: 0 });
  const urlTimerRef = useRef<number | undefined>(undefined);
  const [pose, setPose] = useState<TourCameraPose>({
    altitudeM: 1.64,
    azimuthDeg: initialAzimuth ?? 15,
    lat: initialLat ?? -25.28208,
    lon: initialLon ?? -57.63497,
    overlook: false,
    pitchDeg: initialPitch ?? -2,
    x: 184.2,
    y: 40,
    z: 31.0,
  });

  const baseUrl = `${import.meta.env.BASE_URL.replace(/\/+$/, "")}/data/asuncion`;

  // Sync native <dialog> modal open/close state cleanly
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (stopListOpen) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [stopListOpen]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let alive = true;
    let engine: AsuncionTourEngine | null = null;

    (async () => {
      try {
        const mRes = await fetch(`${baseUrl}/tour/manifest.json`);
        if (!mRes.ok) {
          throw new Error("Todavía no se generó el paquete de Centro / Catedral + Costanera.");
        }
        const mf = (await mRes.json()) as TourManifest;
        const [demRes, psRes] = await Promise.all([
          fetch(`${baseUrl}/${mf.terrain.file}`),
          fetch(`${baseUrl}/${mf.photostopsFile}`),
        ]);
        if (!demRes.ok) throw new Error("No se pudo cargar el relieve DEM real.");
        const dem = (await demRes.json()) as TourTerrain;
        const psJson = psRes.ok ? ((await psRes.json()) as { stops?: TourPhotostop[] }) : { stops: [] };
        const stops = psJson.stops ?? [];

        if (!alive || !containerRef.current) return;
        setManifest(mf);
        setPhotostops(stops);
        setTileProgress({ loaded: 0, total: mf.tiles.length });

        engine = new AsuncionTourEngine(containerRef.current, mf, dem, {
          onBuildingHover: (b, x, y) => setHoverInfo(b ? { b, x, y } : null),
          onBuildingSelect: (b) => {
            setSelectedBuilding(b);
            if (b) setSelectedStop(null);
          },
          onContextLost: (lost) => setContextLost(lost),
          onInteraction: (kind) => {
            const st = hintStateRef.current;
            if (kind === "walk") st.walked = true;
            if (kind === "look") st.looked = true;
            if (st.walked && st.looked && !st.timer) {
              st.timer = window.setTimeout(() => setHintHidden(true), 2200);
            }
          },
          onSpeedScaleChange: (scale) => {
            setSpeedScale(scale);
            window.clearTimeout(speedTimerRef.current);
            speedTimerRef.current = window.setTimeout(() => setSpeedScale(null), 1400);
          },
          onMinimapVectorData: (data) => setVectorData(data),
          onPhotostopSelect: (st) => {
            setSelectedStop(st);
            setSelectedBuilding(null);
          },
          onPoseChange: (nextPose) => {
            setPose(nextPose);
            window.clearTimeout(urlTimerRef.current);
            urlTimerRef.current = window.setTimeout(() => {
              try {
                const url = new URL(window.location.href);
                url.searchParams.set("location", `${nextPose.lat.toFixed(6)},${nextPose.lon.toFixed(6)}`);
                url.searchParams.set("azimuth", nextPose.azimuthDeg.toFixed(1));
                url.searchParams.set("pitch", nextPose.pitchDeg.toFixed(1));
                window.history.replaceState(null, "", url.toString());
              } catch {
                // Ignore throttled replaceState inside embedded browsers
              }
            }, 750);
          },
          onSdfStatus: (status) => setSdfStatus(status),
          onSplatInfo: (info) => setSplatInfo(info),
          onTileProgress: (loaded, total) => setTileProgress({ loaded, total }),
          onTrustStats: (stats) => setTrustStats(stats),
        });
        engineRef.current = engine;

        const sp = new URLSearchParams(window.location.search);
        const locRaw = sp.get("location");
        let spawnLat = initialLat ?? mf.landmarks[0]?.lat ?? mf.origin.lat;
        let spawnLon = initialLon ?? mf.landmarks[0]?.lon ?? mf.origin.lon;
        let spawnAz = initialAzimuth ?? mf.landmarks[0]?.azimuth ?? 15;
        let spawnPitch = initialPitch ?? mf.landmarks[0]?.pitch ?? -2;
        if (locRaw) {
          const [lt, ln] = locRaw.split(",").map(Number);
          if (Number.isFinite(lt) && Number.isFinite(ln)) {
            spawnLat = lt;
            spawnLon = ln;
            setStarted(true);
            engine.setStarted(true);
          }
        }
        const azP = Number(sp.get("azimuth"));
        if (Number.isFinite(azP) && sp.has("azimuth")) spawnAz = azP;
        const ptP = Number(sp.get("pitch"));
        if (Number.isFinite(ptP) && sp.has("pitch")) spawnPitch = ptP;

        if (initialLat && initialLon) engine.setStarted(true);
        engine.teleportToLatLon(spawnLat, spawnLon, spawnAz, spawnPitch, false);

        void engine.loadAllTiles(baseUrl, stops);
      } catch (err) {
        if (alive) setLoadError(err instanceof Error ? err.message : "Error cargando el recorrido 3D.");
      }
    })();

    return () => {
      alive = false;
      window.clearTimeout(urlTimerRef.current);
      window.clearTimeout(hintStateRef.current.timer);
      hintStateRef.current.timer = 0;
      engine?.dispose();
      engineRef.current = null;
    };
  }, [baseUrl, initialAzimuth, initialLat, initialLon, initialPitch]);

  const selectOverlay = useCallback((next: TerrainOverlayMode) => {
    setOverlayMode(next);
    void engineRef.current?.setTerrainOverlay(next);
  }, []);

  const selectRenderMode = useCallback((next: TourRenderMode) => {
    setRenderMode(next);
    engineRef.current?.setRenderMode(next);
  }, []);

  const selectTimeOfDay = useCallback((next: TourTimeOfDay) => {
    setTimeOfDay(next);
    engineRef.current?.setTimeOfDay(next);
  }, []);

  const selectQuality = useCallback((next: TourQuality) => {
    setQuality(next);
    engineRef.current?.setQuality(next);
  }, []);

  const cycleTimeOfDay = useCallback(() => {
    setTimeOfDay((prev) => {
      const idx = TIME_ORDER.indexOf(prev);
      const next = TIME_ORDER[(idx + 1) % TIME_ORDER.length];
      engineRef.current?.setTimeOfDay(next);
      return next;
    });
  }, []);

  const toggleSdfAo = useCallback(() => {
    setSdfStatus((prev) => {
      const nextEnabled = !prev.enabled;
      engineRef.current?.setSdfAoEnabled(nextEnabled);
      return { ...prev, enabled: nextEnabled };
    });
  }, []);

  const toggleLots = useCallback(() => {
    setLotsVisible((prev) => {
      engineRef.current?.setLotsVisible(!prev);
      return !prev;
    });
  }, []);

  const toggleStops = useCallback(() => {
    setStopsVisible((prev) => {
      engineRef.current?.setPhotostopsVisible(!prev);
      return !prev;
    });
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      const k = e.key.toLowerCase();
      if (k === "v") {
        engineRef.current?.toggleOverlook();
      } else if (k === "l") {
        setOverlayMode((prev) => {
          const next: TerrainOverlayMode =
            prev === "procedural" ? "satellite" : prev === "satellite" ? "map" : "procedural";
          void engineRef.current?.setTerrainOverlay(next);
          return next;
        });
      } else if (k === "g") {
        toggleLots();
      } else if (k === "k") {
        setRenderMode((prev) => {
          const next: TourRenderMode = prev === "mesh" ? "hybrid" : prev === "hybrid" ? "splats" : "mesh";
          engineRef.current?.setRenderMode(next);
          return next;
        });
      } else if (k === "t") {
        cycleTimeOfDay();
      } else if (k === "o") {
        toggleSdfAo();
      } else if (k === "p") {
        setStopListOpen((prev) => !prev);
      } else if (k === "h") {
        setHintHidden((prev) => !prev);
      } else if (k === "m") {
        setOsmMapOpen((prev) => !prev);
      } else if (k === "escape") {
        setSelectedStop(null);
        setSelectedBuilding(null);
        setStopListOpen(false);
        setOsmMapOpen(false);
        popoverRef.current?.hidePopover?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cycleTimeOfDay, toggleLots, toggleSdfAo]);

  const handleStart = useCallback((lm?: TourLandmark) => {
    setStarted(true);
    engineRef.current?.setStarted(true);
    if (lm) {
      engineRef.current?.teleportToLatLon(lm.lat, lm.lon, lm.azimuth, lm.pitch, false);
    }
  }, []);

  // Track fullscreen state cleanly
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Fullscreen unavailable in embedded sandbox
    }
  }, []);

  const handleCopyLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  }, []);

  const TimeIcon =
    timeOfDay === "morning"
      ? Sunrise
      : timeOfDay === "noon"
        ? Sun
        : timeOfDay === "golden"
          ? Sunset
          : Moon;

  return (
    <div className="tour-root">
      <div className="tour-canvas-host" ref={containerRef} />

      {(loadError || contextLost) && (
        <div className="tour-glass tour-error-card" role="alert">
          <strong>
            {contextLost ? "Contexto WebGL perdido" : "No se pudo iniciar el recorrido 3D"}
          </strong>
          <p>
            {contextLost
              ? "El navegador liberó temporalmente la GPU. Esperá un segundo o recargá la pestaña."
              : loadError}
          </p>
        </div>
      )}

      {/* Top HUD bar */}
      <header className="tour-hud">
        <div className="tour-hud-group">
          {onBack && (
            <button className="tour-glass tour-btn" onClick={onBack} type="button">
              <ArrowLeft size={14} /> Volvé al gemelo
            </button>
          )}
          <div className="tour-glass tour-brand">
            <Compass color="#38bdf8" size={14} />
            <strong>Asunción 3D · Centro & Costanera</strong>
            {tileProgress.total > 0 && tileProgress.loaded < tileProgress.total && (
              <span className="tour-progress">
                {tileProgress.loaded}/{tileProgress.total} tiles
              </span>
            )}
          </div>
        </div>

        <nav aria-label="Controles del recorrido" className="tour-hud-group">
          <button
            aria-label="Alternar vista aérea"
            className="tour-glass tour-btn"
            data-active={pose.overlook ? "sky" : undefined}
            onClick={() => engineRef.current?.toggleOverlook()}
            type="button"
          >
            <Navigation size={13} /> {pose.overlook ? "Calle [V]" : "Aérea [V]"}
          </button>
          <button
            aria-label="Cambiar hora del día"
            className="tour-glass tour-btn"
            data-active={timeOfDay === "golden" ? "orange" : timeOfDay === "night" ? "violet" : undefined}
            onClick={cycleTimeOfDay}
            type="button"
          >
            <TimeIcon size={13} /> {TIME_LABEL[timeOfDay]} [T]
          </button>
          <button
            className="tour-glass tour-btn"
            data-active={stopListOpen ? "amber" : undefined}
            onClick={() => {
              if (!stopsVisible) toggleStops();
              setStopListOpen((o) => !o);
            }}
            type="button"
          >
            <Camera size={13} /> Fotos ({photostops.length})
          </button>
          <button
            aria-label="Abrir mapa interactivo OpenStreetMap"
            className="tour-glass tour-btn"
            data-active={osmMapOpen ? "sky" : undefined}
            onClick={() => setOsmMapOpen((o) => !o)}
            type="button"
          >
            <MapIcon size={13} /> Mapa [M]
          </button>
          <button
            aria-label="Abrir capas y ajustes"
            className="tour-glass tour-btn"
            popoverTarget="tour-layers-popover"
            type="button"
          >
            <Layers size={13} /> Capas
          </button>
          <button
            aria-label="Copiá enlace"
            className="tour-glass tour-btn"
            onClick={handleCopyLink}
            type="button"
          >
            {copied ? <Check color="#22c55e" size={13} /> : <Link2 size={13} />}
            {copied ? "Copiado" : "Enlace"}
          </button>
          <button
            aria-label={isFullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
            className="tour-glass tour-btn"
            onClick={toggleFullscreen}
            title={isFullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
            type="button"
          >
            {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </nav>
      </header>

      {/* Native Popover API Layers Panel */}
      <div
        aria-label="Capas y configuración 3D"
        className="tour-layers-popover"
        id="tour-layers-popover"
        popover="auto"
        ref={popoverRef}
      >
        <div className="tour-popover-head">
          <strong>Capas y renderizado</strong>
          <button
            aria-label="Cerrar panel de capas"
            className="tour-icon-btn"
            popoverTarget="tour-layers-popover"
            popoverTargetAction="hide"
            type="button"
          >
            <X size={15} />
          </button>
        </div>

        <section className="tour-popover-section">
          <span className="tour-popover-label">Suelo [L]</span>
          <div className="tour-seg-row">
            {(["procedural", "satellite", "map"] as const).map((m) => (
              <button
                aria-pressed={overlayMode === m}
                className="tour-popover-opt"
                key={m}
                onClick={() => selectOverlay(m)}
                type="button"
              >
                {m === "procedural" ? "Suelo 3D" : m === "satellite" ? "Satélite" : "Mapa"}
              </button>
            ))}
          </div>
        </section>

        <section className="tour-popover-section">
          <span className="tour-popover-label">Modo 3D [K]</span>
          <div className="tour-seg-row">
            {(["mesh", "hybrid", "splats"] as const).map((m) => (
              <button
                aria-pressed={renderMode === m}
                className="tour-popover-opt"
                key={m}
                onClick={() => selectRenderMode(m)}
                type="button"
              >
                {m === "mesh" ? "Malla" : m === "hybrid" ? "Híbrido" : "Splats"}
              </button>
            ))}
          </div>
        </section>

        <section className="tour-popover-section">
          <span className="tour-popover-label">Hora del día [T]</span>
          <div className="tour-seg-row" data-cols="2">
            {TIME_ORDER.map((t) => (
              <button
                aria-pressed={timeOfDay === t}
                className="tour-popover-opt"
                key={t}
                onClick={() => selectTimeOfDay(t)}
                type="button"
              >
                {TIME_LABEL[t]}
              </button>
            ))}
          </div>
        </section>

        <section className="tour-popover-section">
          <span className="tour-popover-label">Calidad</span>
          <div className="tour-seg-row">
            {(["eco", "high"] as const).map((q) => (
              <button
                aria-pressed={quality === q}
                className="tour-popover-opt"
                key={q}
                onClick={() => selectQuality(q)}
                type="button"
              >
                {q === "eco" ? "Eco" : "Alta"}
              </button>
            ))}
          </div>
        </section>

        <section className="tour-popover-section tour-toggle-row">
          <button
            className="tour-toggle-item"
            disabled={!sdfStatus.ready}
            onClick={toggleSdfAo}
            type="button"
          >
            <span>SDF AO / Bounce [O]</span>
            <span className="tour-toggle-badge" data-on={String(sdfStatus.ready && sdfStatus.enabled)}>
              {!sdfStatus.ready ? "Cargando" : sdfStatus.enabled ? "Activo" : "Off"}
            </span>
          </button>
          <button className="tour-toggle-item" onClick={toggleLots} type="button">
            <span>Lotes 2026 [G]</span>
            <span className="tour-toggle-badge" data-on={String(lotsVisible)}>
              {lotsVisible ? "Activo" : "Off"}
            </span>
          </button>
          <button className="tour-toggle-item" onClick={toggleStops} type="button">
            <span>Pines de fotos</span>
            <span className="tour-toggle-badge" data-on={String(stopsVisible)}>
              {stopsVisible ? "Activo" : "Off"}
            </span>
          </button>
        </section>

        <section className="tour-honesty-box">
          <strong>Honestidad de datos & límite verificado</strong>
          <ul>
            <li><code>lidarPublico: false</code> (sin LiDAR aéreo público de Asunción).</li>
            {trustStats && (
              <li>
                Zona verificada (borde cian): <strong>{trustStats.totalInZone.toLocaleString("es-PY")}</strong> edificios ({trustStats.realPct}% con altura real/pisos OSM). Recortados <strong>{trustStats.excludedBuildings.toLocaleString("es-PY")}</strong> edificios de baja confianza ({trustStats.excludedChacarita} ladera NE/Chacarita, {trustStats.excludedOther} borde SO/extremos vacíos).
              </li>
            )}
            <li>Splats: {splatInfo ? SPLAT_SOURCE_LABEL[splatInfo.source] : "preparando…"}</li>
            <li>OSM <code>ODbL</code> · MapLibre GL + OpenFreeMap · Municipalidad de Asunción 2026 · AWS Terrarium DEM.</li>
            <li>Naturaleza: árboles OSM mapeados + relleno de dosel procedural dentro de polígonos reales de parques/jardines (<code>on_roads == 0</code>, <code>in_buildings == 0</code>).</li>
            <li>Fotos: Panoramax <code>CC-BY-SA-4.0</code> y Wikimedia Commons.</li>
            <li>Pipeline build-time <code>wrong.systems</code>: Sculta (GPL-3.0 CLI), Hullyeah (MIT/Apache), Fast-SDF-AO (MIT).</li>
          </ul>
        </section>
      </div>

      {/* Landmark quick chips */}
      {started && manifest && (
        <div className="tour-landmarks">
          {manifest.landmarks.map((lm) => (
            <button
              className="tour-glass tour-chip"
              key={lm.id}
              onClick={() => handleStart(lm)}
              type="button"
            >
              {lm.name}
            </button>
          ))}
          {COSTANERA_PRESETS.map((pr) => (
            <button
              className="tour-glass tour-chip"
              key={pr.id}
              onClick={() => {
                setStarted(true);
                engineRef.current?.setStarted(true);
                engineRef.current?.teleportToLatLon(pr.lat, pr.lon, pr.azimuth, pr.pitch, false);
              }}
              type="button"
            >
              {pr.name}
            </button>
          ))}
        </div>
      )}

      {/* Hover tooltip */}
      {started && hoverInfo && !selectedBuilding && !stopListOpen && !selectedStop && (
        <div
          className="tour-glass tour-tooltip"
          style={{ left: hoverInfo.x + 14, top: hoverInfo.y + 14 }}
        >
          <strong>{hoverInfo.b.name || "Edificación"}</strong>
          <span>
            Altura: {hoverInfo.b.h.toFixed(1)} m ({HEIGHT_SOURCE_LABEL[hoverInfo.b.src]})
          </span>
        </div>
      )}

      {/* Selected building card */}
      {selectedBuilding && (
        <aside aria-label="Detalle del edificio" className="tour-glass tour-building-card">
          <div className="tour-card-head">
            <strong>{selectedBuilding.name || "Edificación sin nombre"}</strong>
            <button
              aria-label="Cerrar detalle del edificio"
              className="tour-icon-btn"
              onClick={() => setSelectedBuilding(null)}
              type="button"
            >
              <X size={15} />
            </button>
          </div>
          <div className="tour-building-meta">
            <div>
              Altura: <strong>{selectedBuilding.h.toFixed(1)} m</strong> ({HEIGHT_SOURCE_LABEL[selectedBuilding.src]})
            </div>
            <div>
              Estilo: {selectedBuilding.style.replace("landmark_", "")} · Techo: {selectedBuilding.roof}
            </div>
            <div>Cota base DEM: {selectedBuilding.y.toFixed(1)} m (relativo al río)</div>
          </div>
        </aside>
      )}

      {/* Native <dialog> photostops drawer */}
      <dialog
        aria-label="Fotostopps reales"
        className="tour-dialog"
        onCancel={(e) => {
          e.preventDefault();
          setStopListOpen(false);
        }}
        onClick={(e) => {
          if (e.target === dialogRef.current) setStopListOpen(false);
        }}
        ref={dialogRef}
      >
        <div className="tour-dialog-inner">
          <div className="tour-dialog-head">
            <strong>Fotostopps reales ({photostops.length})</strong>
            <div className="tour-dialog-head-actions">
              <button className="tour-text-btn" onClick={toggleStops} type="button">
                {stopsVisible ? "Ocultar pines" : "Mostrar pines"}
              </button>
              <button
                aria-label="Cerrar lista de fotos"
                autoFocus
                className="tour-icon-btn"
                onClick={() => setStopListOpen(false)}
                type="button"
              >
                <X size={15} />
              </button>
            </div>
          </div>
          <div className="tour-stop-list">
            {photostops.map((st) => (
              <button
                className="tour-stop-item"
                data-selected={String(selectedStop?.id === st.id)}
                key={st.id}
                onClick={() => {
                  setSelectedStop(st);
                  setStopListOpen(false);
                  setStarted(true);
                  engineRef.current?.setStarted(true);
                  engineRef.current?.teleportToLatLon(st.lat, st.lon, st.azimuth ?? undefined, 0, false);
                }}
                type="button"
              >
                <img
                  alt={st.title}
                  className="tour-stop-thumb"
                  decoding="async"
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  src={st.thumb}
                />
                <div style={{ minWidth: 0 }}>
                  <div className="tour-stop-item-title">{st.title}</div>
                  <div className="tour-stop-item-src" data-kind={st.kind}>
                    {st.source}
                    {st.date ? ` · ${st.date}` : ""}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </dialog>

      {/* Active Photostop detail card */}
      {selectedStop && !stopListOpen && (
        <aside aria-label="Fotografía seleccionada" className="tour-glass tour-stop-card">
          <img
            alt={selectedStop.title}
            className="tour-stop-hero"
            decoding="async"
            referrerPolicy="no-referrer"
            src={selectedStop.thumb}
          />
          <div className="tour-stop-body">
            <div className="tour-card-head">
              <strong>{selectedStop.title}</strong>
              <button
                aria-label="Cerrar foto"
                className="tour-icon-btn"
                onClick={() => setSelectedStop(null)}
                type="button"
              >
                <X size={15} />
              </button>
            </div>
            <div className="tour-stop-meta">
              {selectedStop.source} · {selectedStop.license}
              {selectedStop.date ? ` · ${selectedStop.date}` : ""}
            </div>
            <div className="tour-stop-actions">
              <button
                className="tour-primary-btn"
                onClick={() => {
                  setStarted(true);
                  engineRef.current?.setStarted(true);
                  engineRef.current?.teleportToLatLon(
                    selectedStop.lat,
                    selectedStop.lon,
                    selectedStop.azimuth ?? undefined,
                    0,
                    false
                  );
                }}
                type="button"
              >
                Andá a este punto
              </button>
              <a
                className="tour-link-btn"
                href={selectedStop.pageUrl || selectedStop.url}
                rel="noreferrer"
                target="_blank"
              >
                Original <ExternalLink size={12} />
              </a>
            </div>
          </div>
        </aside>
      )}

      {/* Welcome overlay */}
      {!started && manifest && !loadError && (
        <section aria-label="Bienvenida al recorrido 3D" className="tour-glass tour-welcome">
          <div className="tour-welcome-kicker">Datos reales en línea · Asunción</div>
          <h2>Centro / Catedral + Costanera</h2>
          <p>
            Explorá Asunción en 3D caminable: monumentos construidos con Sculta + Hullyeah,
            iluminación macro Fast-SDF-AO, catastro municipal 2026, OpenStreetMap v0.6 y relieve AWS Terrarium DEM.
          </p>
          <div className="tour-stats-grid">
            <div className="tour-stat">
              <strong>{(trustStats?.totalInZone ?? manifest.stats.buildings).toLocaleString("es-PY")}</strong>
              <span>edificios</span>
            </div>
            <div className="tour-stat">
              <strong>
                {trustStats?.realPct ??
                  Math.round(
                    ((manifest.stats.heightMeasured + manifest.stats.heightLevels) /
                      Math.max(1, manifest.stats.buildings)) *
                      100
                  )}
                %
              </strong>
              <span>alturas reales</span>
            </div>
            <div className="tour-stat">
              <strong>{manifest.stats.lots.toLocaleString("es-PY")}</strong>
              <span>lotes 2026</span>
            </div>
            <div className="tour-stat">
              <strong>{manifest.stats.trees.toLocaleString("es-PY")}</strong>
              <span>árboles</span>
            </div>
          </div>
          <button
            className="tour-welcome-cta"
            onClick={() => handleStart(manifest.landmarks[0])}
            type="button"
          >
            Iniciá recorrido en Panteón Nacional
          </button>
          <div className="tour-welcome-links">
            {manifest.landmarks.slice(1).map((lm) => (
              <button
                className="tour-glass tour-chip"
                key={lm.id}
                onClick={() => handleStart(lm)}
                type="button"
              >
                {lm.name}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Real Vector Minimap (MapLibre GL + OpenFreeMap OSM) */}
      {started && manifest && (
        <TourMinimap
          manifest={manifest}
          onOpenFullMap={() => setOsmMapOpen(true)}
          onTeleport={(x, z) => engineRef.current?.teleportToEnu(x, z)}
          photostops={photostops}
          pose={pose}
          selectedStopId={selectedStop?.id ?? null}
          vectorData={vectorData}
        />
      )}

      {/* Full-view MapLibre GL + OpenFreeMap 3D OSM Map modal */}
      {manifest && (
        <TourOsmMapModal
          manifest={manifest}
          onClose={() => setOsmMapOpen(false)}
          onJumpLatLon={(lat, lon, az, pitch) => {
            setStarted(true);
            engineRef.current?.setStarted(true);
            engineRef.current?.teleportToLatLon(lat, lon, az, pitch, false);
          }}
          open={osmMapOpen}
          photostops={photostops}
          pose={pose}
        />
      )}

      {/* Sunfall-inspired architectural line-draw loading indicator while tiles stream */}
      {tileProgress.total > 0 && tileProgress.loaded < tileProgress.total && !loadError && (
        <div aria-live="polite" className="tour-loader-overlay">
          <svg aria-hidden="true" className="tour-loader-plan" viewBox="0 0 240 130">
            <path
              className="tour-loader-shore"
              d="M8,36 Q65,18 118,30 T232,22"
              pathLength="100"
              style={{ strokeDashoffset: Math.max(0, 100 - (tileProgress.loaded / tileProgress.total) * 100) }}
            />
            <path
              className="tour-loader-grid"
              d="M22,52 L218,52 M22,74 L218,74 M22,96 L218,96 M56,42 L56,112 M96,38 L96,112 M136,38 L136,112 M176,40 L176,112"
              pathLength="100"
              style={{ strokeDashoffset: Math.max(0, 100 - (tileProgress.loaded / tileProgress.total) * 115) }}
            />
            <rect
              className="tour-loader-landmark"
              height="18"
              pathLength="100"
              rx="2"
              style={{ strokeDashoffset: Math.max(0, 100 - (tileProgress.loaded / tileProgress.total) * 130) }}
              width="24"
              x="104"
              y="62"
            />
          </svg>
          <span className="tour-loader-text">
            Abriendo Asunción Centro <strong>{Math.round((tileProgress.loaded / tileProgress.total) * 100)}%</strong>
          </span>
        </div>
      )}

      {/* Controls hint pill (Sunfall-inspired: fades out gracefully after first steps) */}
      {started && (
        <div className="tour-glass tour-hint" data-hidden={String(hintHidden)}>
          <span><strong>WASD</strong> caminar</span>
          <span><strong>Botón derecho o ← →</strong> girar</span>
          <span><strong>Rueda</strong> avanzar</span>
          <span><strong>Shift</strong> rápido</span>
          <span><strong>Espacio</strong> lento</span>
          <span><strong>Q·E</strong> subir y bajar</span>
          <span><strong>Clic</strong> ir ahí</span>
          <span><strong>V</strong> aérea</span>
          <span><strong>H</strong> ayuda</span>
        </div>
      )}
      {started && speedScale !== null && (
        <div className="tour-glass tour-speed" role="status">
          Velocidad <strong>{speedScale.toFixed(1)}×</strong>
        </div>
      )}
    </div>
  );
}
