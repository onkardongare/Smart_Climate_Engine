"use client";

import React, { useState, useEffect, useMemo } from "react";
import { Layers, MapPin, RefreshCw, AlertCircle } from "lucide-react";
import { infraApi, type AnalysisResult, type HistoricalProject } from "../lib/infra-api";
import { climateApi } from "../lib/api";
import type { EnvironmentalDataPoint } from "../lib/types";

interface GeospatialMapProps {
  activeProject?: AnalysisResult | null;
}

interface InspectorItem {
  title: string;
  subtitle: string;
  domain: string;
  details: Array<{ label: string; value: string }>;
  description: string;
}

const VARIABLE_COLORS: Record<string, string> = {
  rainfall: "#3b82f6",
  water_level: "#06b6d4",
  air_quality: "#f59e0b",
  surface_temperature: "#ef4444",
};

export function GeospatialMap({ activeProject }: GeospatialMapProps) {
  const [sensors, setSensors] = useState<EnvironmentalDataPoint[]>([]);
  const [historical, setHistorical] = useState<HistoricalProject[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [layers, setLayers] = useState({
    corridor: true,
    sensors: true,
    historical: true,
  });

  const [selected, setSelected] = useState<InspectorItem | null>(null);

  const loadSpatialData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [sensorData, histRes] = await Promise.all([
        climateApi.getEnvironmentalData(),
        infraApi.getHistoricalProjects(),
      ]);
      setSensors(sensorData || []);
      setHistorical(histRes.data || []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load PostGIS spatial layers.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    Promise.all([climateApi.getEnvironmentalData(), infraApi.getHistoricalProjects()])
      .then(([sensorData, histRes]) => {
        if (!active) return;
        setSensors(sensorData || []);
        setHistorical(histRes.data || []);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load PostGIS spatial layers.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const defaultInspector: InspectorItem | null = useMemo(() => {
    if (!activeProject?.parsed_request) return null;
    const loc = activeProject.location;
    const rec = activeProject.recommended;
    return {
      title: loc?.corridor || activeProject.parsed_request.location_description,
      subtitle: `${activeProject.parsed_request.project_type.replace("_", " ").toUpperCase()} · ${loc?.estimated_length_km || "—"} km`,
      domain: "Active Project Corridor",
      details: [
        { label: "Sanctioned Budget", value: `Rs. ${activeProject.parsed_request.budget_crores || "—"} Cr` },
        { label: "UHI Baseline", value: loc?.uhi_baseline_severity_c ? `+${loc.uhi_baseline_severity_c}°C` : "—" },
        { label: "Flood Vulnerability", value: loc?.flood_vulnerability || "—" },
        { label: "Recommended Capex", value: rec ? `Rs. ${rec.estimated_cost_crores} Cr` : "—" },
      ],
      description: activeProject.summary || "Active project corridor loaded from PostGIS.",
    };
  }, [activeProject]);

  const activeInspector = selected ?? defaultInspector;

  // Compute WGS84 bounding box from all real coordinates
  const bounds = useMemo(() => {
    const lons: number[] = [];
    const lats: number[] = [];

    sensors.forEach((s) => {
      if (s.location?.coordinates) {
        lons.push(s.location.coordinates[0]);
        lats.push(s.location.coordinates[1]);
      }
    });
    historical.forEach((h) => {
      h.geometry?.coordinates?.forEach(([lon, lat]) => {
        lons.push(lon);
        lats.push(lat);
      });
    });
    if (activeProject?.location?.start_coords) {
      lons.push(activeProject.location.start_coords[0]);
      lats.push(activeProject.location.start_coords[1]);
    }
    if (activeProject?.location?.end_coords) {
      lons.push(activeProject.location.end_coords[0]);
      lats.push(activeProject.location.end_coords[1]);
    }

    const minLon = lons.length ? Math.min(...lons) - 0.02 : 73.71;
    const maxLon = lons.length ? Math.max(...lons) + 0.02 : 73.96;
    const minLat = lats.length ? Math.min(...lats) - 0.02 : 18.48;
    const maxLat = lats.length ? Math.max(...lats) + 0.02 : 18.70;
    return { minLon, maxLon, minLat, maxLat };
  }, [sensors, historical, activeProject]);

  const projectCoord = (lon: number, lat: number): [number, number] => {
    const x = ((lon - bounds.minLon) / Math.max(0.01, bounds.maxLon - bounds.minLon)) * 88 + 6;
    const y = 94 - ((lat - bounds.minLat) / Math.max(0.01, bounds.maxLat - bounds.minLat)) * 88;
    return [x, y];
  };

  const startCoord = activeProject?.location?.start_coords;
  const endCoord = activeProject?.location?.end_coords;
  const activeStartXY = startCoord ? projectCoord(startCoord[0], startCoord[1]) : null;
  const activeEndXY = endCoord ? projectCoord(endCoord[0], endCoord[1]) : null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-notion-sidebar border border-notion-border rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-base sm:text-lg font-semibold text-notion-text flex items-center gap-2">
            <Layers className="w-4 h-4 text-emerald-400" />
            <span>PostGIS Spatial Map</span>
          </h1>
          <p className="text-xs sm:text-sm text-notion-secondary mt-0.5">
            Coordinate-projected overlay of live PostGIS sensor telemetry ({sensors.length} stations), historical PCMC corridors ({historical.length}), and active project alignment.
          </p>
        </div>

        <button
          type="button"
          onClick={loadSpatialData}
          disabled={loading}
          className="px-3.5 py-2 rounded-lg bg-notion-bg hover:bg-notion-hover border border-notion-border text-xs font-medium text-notion-text flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh PostGIS</span>
        </button>
      </div>

      {error && (
        <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-4 flex items-center gap-2 text-xs text-rose-400">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
        {/* Map viewport */}
        <div className="lg:col-span-3 space-y-3">
          {/* Layer toggles */}
          <div className="bg-notion-sidebar border border-notion-border rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-4 text-xs">
            <span className="text-notion-secondary font-medium">Layers:</span>
            <label className="flex items-center gap-1.5 cursor-pointer text-notion-text">
              <input
                type="checkbox"
                checked={layers.corridor}
                onChange={() => setLayers((p) => ({ ...p, corridor: !p.corridor }))}
                className="accent-emerald-500"
              />
              <span>Active Corridor</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer text-notion-text">
              <input
                type="checkbox"
                checked={layers.sensors}
                onChange={() => setLayers((p) => ({ ...p, sensors: !p.sensors }))}
                className="accent-cyan-500"
              />
              <span>PostGIS Sensors ({sensors.length})</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer text-notion-text">
              <input
                type="checkbox"
                checked={layers.historical}
                onChange={() => setLayers((p) => ({ ...p, historical: !p.historical }))}
                className="accent-amber-500"
              />
              <span>Historical Projects ({historical.length})</span>
            </label>
          </div>

          <div className="relative bg-notion-sidebar border border-notion-border rounded-xl h-[460px] overflow-hidden">
            <svg className="w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet">
              <defs>
                <pattern id="gis-grid" width="10" height="10" patternUnits="userSpaceOnUse">
                  <path d="M 10 0 L 0 0 0 10" fill="none" stroke="var(--notion-border)" strokeWidth="0.25" />
                </pattern>
              </defs>
              <rect width="100" height="100" fill="url(#gis-grid)" />

              {/* Historical PCMC GeoJSON LineStrings */}
              {layers.historical &&
                historical.map((proj) => {
                  const coords = proj.geometry?.coordinates;
                  if (!coords || coords.length < 2) return null;
                  const pts = coords
                    .map(([lon, lat]) => projectCoord(lon, lat).join(","))
                    .join(" ");
                  return (
                    <polyline
                      key={proj.id}
                      points={pts}
                      fill="none"
                      stroke="#94a3b8"
                      strokeWidth="0.9"
                      strokeOpacity="0.65"
                      className="cursor-pointer hover:stroke-amber-400 transition-colors"
                      onClick={() =>
                        setSelected({
                          title: proj.project_name,
                          subtitle: `${proj.project_type.replace("_", " ").toUpperCase()} · ${proj.ward_no}`,
                          domain: "Completed Historical Project",
                          details: [
                            { label: "Location", value: proj.location_description },
                            { label: "Actual Cost", value: `Rs. ${proj.actual_cost_crores} Cr` },
                            { label: "Heat Reduction", value: `-${proj.heat_reduction_c}°C` },
                            { label: "Trees Planted", value: String(proj.trees_planted) },
                          ],
                          description: proj.notes || "Completed PCMC infrastructure project.",
                        })
                      }
                    />
                  );
                })}

              {/* Active Project Corridor */}
              {layers.corridor && activeStartXY && activeEndXY && (
                <g
                  className="cursor-pointer"
                  onClick={() =>
                    setSelected({
                      title: activeProject?.location?.corridor || "Active Project",
                      subtitle: `${activeProject?.parsed_request?.project_type?.replace("_", " ").toUpperCase()} · ${activeProject?.location?.estimated_length_km || "—"} km`,
                      domain: "Active Project Corridor",
                      details: [
                        { label: "Budget", value: `Rs. ${activeProject?.parsed_request?.budget_crores || "—"} Cr` },
                        { label: "Recommended Capex", value: `Rs. ${activeProject?.recommended?.estimated_cost_crores || "—"} Cr` },
                        { label: "UHI Baseline", value: `+${activeProject?.location?.uhi_baseline_severity_c || "—"}°C` },
                        { label: "Flood Vulnerability", value: activeProject?.location?.flood_vulnerability || "—" },
                      ],
                      description: activeProject?.summary || "",
                    })
                  }
                >
                  <line
                    x1={activeStartXY[0]}
                    y1={activeStartXY[1]}
                    x2={activeEndXY[0]}
                    y2={activeEndXY[1]}
                    stroke="#10b981"
                    strokeWidth="3.5"
                    strokeOpacity="0.28"
                    strokeLinecap="round"
                  />
                  <line
                    x1={activeStartXY[0]}
                    y1={activeStartXY[1]}
                    x2={activeEndXY[0]}
                    y2={activeEndXY[1]}
                    stroke="#10b981"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                  />
                  <circle cx={activeStartXY[0]} cy={activeStartXY[1]} r="1.6" fill="#10b981" stroke="#fff" strokeWidth="0.4" />
                  <circle cx={activeEndXY[0]} cy={activeEndXY[1]} r="1.6" fill="#06b6d4" stroke="#fff" strokeWidth="0.4" />
                </g>
              )}

              {/* Live PostGIS Environmental Sensors */}
              {layers.sensors &&
                sensors.map((s) => {
                  if (!s.location?.coordinates) return null;
                  const [x, y] = projectCoord(s.location.coordinates[0], s.location.coordinates[1]);
                  const color = VARIABLE_COLORS[s.variable] || "#10b981";
                  return (
                    <g
                      key={s.id}
                      className="cursor-pointer"
                      onClick={() =>
                        setSelected({
                          title: s.source,
                          subtitle: s.variable.replace("_", " ").toUpperCase(),
                          domain: "PostGIS Sensor Telemetry",
                          details: [
                            { label: "Reading", value: `${s.value} ${s.unit}` },
                            {
                              label: "Coordinates",
                              value: `${s.location!.coordinates[1].toFixed(4)}°N, ${s.location!.coordinates[0].toFixed(4)}°E`,
                            },
                            { label: "Recorded", value: new Date(s.recorded_at).toLocaleDateString() },
                          ],
                          description: `Live telemetry record from environmental.data_points (${s.variable}).`,
                        })
                      }
                    >
                      <circle cx={x} cy={y} r="1.7" fill={color} stroke="#ffffff" strokeWidth="0.45" />
                      <text x={x + 2.2} y={y + 0.8} fill="var(--notion-secondary)" fontSize="2.0">
                        {s.source.split(" ").slice(0, 2).join(" ")}
                      </text>
                    </g>
                  );
                })}
            </svg>

            {/* Compact Legend */}
            <div className="absolute bottom-3 left-3 bg-notion-bg/90 border border-notion-border rounded-lg p-2.5 text-[11px] space-y-1 backdrop-blur-sm">
              <div className="flex items-center gap-1.5 text-notion-text">
                <span className="w-3 h-0.5 bg-emerald-500 inline-block" /> Active Corridor
              </div>
              <div className="flex items-center gap-1.5 text-notion-secondary">
                <span className="w-3 h-0.5 bg-slate-400 inline-block" /> Historical Projects
              </div>
              <div className="flex items-center gap-3 pt-0.5 text-[10px] text-notion-secondary">
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-500 inline-block" />Rain</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-cyan-500 inline-block" />River</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500 inline-block" />AQI</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-500 inline-block" />Heat</span>
              </div>
            </div>

            {/* Coordinate bounds badge */}
            <div className="absolute top-3 right-3 bg-notion-bg/90 border border-notion-border rounded-md px-2.5 py-1 text-[10px] font-mono text-notion-secondary">
              EPSG:4326 · {bounds.minLat.toFixed(2)}°–{bounds.maxLat.toFixed(2)}°N, {bounds.minLon.toFixed(2)}°–{bounds.maxLon.toFixed(2)}°E
            </div>
          </div>
        </div>

        {/* Inspector Side Panel */}
        <div className="bg-notion-sidebar border border-notion-border rounded-xl p-5 space-y-4 h-fit">
          {activeInspector ? (
            <>
              <div className="border-b border-notion-border pb-3">
                <span className="text-[10px] font-semibold text-emerald-400 uppercase tracking-wider block">
                  {activeInspector.domain}
                </span>
                <h3 className="text-sm font-semibold text-notion-text mt-0.5">{activeInspector.title}</h3>
                <span className="text-xs font-mono text-notion-secondary">{activeInspector.subtitle}</span>
              </div>

              <p className="text-xs text-notion-secondary leading-relaxed">{activeInspector.description}</p>

              <div className="bg-notion-bg border border-notion-border rounded-lg p-3 space-y-2 text-xs">
                {activeInspector.details.map((d) => (
                  <div key={d.label} className="flex justify-between gap-2">
                    <span className="text-notion-secondary">{d.label}</span>
                    <span className="font-mono text-notion-text text-right">{d.value}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="text-center py-8 space-y-2">
              <MapPin className="w-5 h-5 text-notion-secondary mx-auto" />
              <div className="text-xs font-medium text-notion-text">Spatial Feature Inspector</div>
              <p className="text-xs text-notion-secondary">
                Click any PostGIS sensor marker, historical project line, or active corridor on the map to inspect details.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
