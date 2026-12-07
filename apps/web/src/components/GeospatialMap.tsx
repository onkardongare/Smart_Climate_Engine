"use client";

import React, { useState, useEffect, useMemo } from "react";
import { RefreshCw, AlertCircle } from "lucide-react";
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
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="max-w-xl">
          <p className="page-kicker">Map</p>
          <h1 className="page-title mt-1">Corridor and readings</h1>
          <p className="text-sm text-notion-secondary mt-2 leading-relaxed">
            {sensors.length} stations and {historical.length} earlier projects, drawn from stored coordinates.
          </p>
        </div>

        <button
          type="button"
          onClick={loadSpatialData}
          disabled={loading}
          className="btn-quiet px-3 py-1.5 text-xs flex items-center gap-1.5 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="bg-danger-soft border border-danger rounded-md p-3 flex items-center gap-2 text-xs text-danger">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
        {/* Map viewport */}
        <div className="lg:col-span-3 space-y-3">
          {/* Layer toggles */}
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-1.5 cursor-pointer text-notion-text">
              <input
                type="checkbox"
                checked={layers.corridor}
                onChange={() => setLayers((p) => ({ ...p, corridor: !p.corridor }))}
              />
              <span>Active Corridor</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer text-notion-text">
              <input
                type="checkbox"
                checked={layers.sensors}
                onChange={() => setLayers((p) => ({ ...p, sensors: !p.sensors }))}
              />
              <span>Sensors ({sensors.length})</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer text-notion-text">
              <input
                type="checkbox"
                checked={layers.historical}
                onChange={() => setLayers((p) => ({ ...p, historical: !p.historical }))}
              />
              <span>Historical Projects ({historical.length})</span>
            </label>
          </div>

          <div className="relative panel h-[460px] overflow-hidden">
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
                    stroke="#1e4636"
                    strokeWidth="3.5"
                    strokeOpacity="0.28"
                    strokeLinecap="round"
                  />
                  <line
                    x1={activeStartXY[0]}
                    y1={activeStartXY[1]}
                    x2={activeEndXY[0]}
                    y2={activeEndXY[1]}
                    stroke="#1e4636"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                  />
                  <circle cx={activeStartXY[0]} cy={activeStartXY[1]} r="1.6" fill="#1e4636" stroke="#fff" strokeWidth="0.4" />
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
            <div className="absolute bottom-3 left-3 bg-notion-sidebar border border-notion-border rounded-md p-2.5 text-[11px] space-y-1">
              <div className="flex items-center gap-1.5 text-notion-text">
                <span className="w-3 h-0.5 bg-accent inline-block" /> Active corridor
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
            <div className="absolute top-3 right-3 bg-notion-sidebar border border-notion-border rounded-md px-2.5 py-1 text-[10px] font-mono text-notion-secondary">
              EPSG:4326 · {bounds.minLat.toFixed(2)}°–{bounds.maxLat.toFixed(2)}°N, {bounds.minLon.toFixed(2)}°–{bounds.maxLon.toFixed(2)}°E
            </div>
          </div>
        </div>

        {/* Inspector Side Panel */}
        <div className="space-y-4 h-fit">
          {activeInspector ? (
            <>
              <div className="border-b border-notion-border pb-3">
                <span className="text-xs text-notion-secondary block">
                  {activeInspector.domain}
                </span>
                <h3 className="font-serif text-xl text-notion-text mt-1">{activeInspector.title}</h3>
                <span className="text-xs text-notion-secondary">{activeInspector.subtitle}</span>
              </div>

              <p className="text-xs text-notion-secondary leading-relaxed">{activeInspector.description}</p>

              <div className="space-y-2 text-xs">
                {activeInspector.details.map((d) => (
                  <div key={d.label} className="flex justify-between gap-2">
                    <span className="text-notion-secondary">{d.label}</span>
                    <span className="font-mono text-notion-text text-right">{d.value}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="py-6 space-y-2">
              <div className="font-serif text-lg text-notion-text">Nothing selected</div>
              <p className="text-xs text-notion-secondary leading-relaxed">
                Click a station, an earlier project, or the active corridor.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
