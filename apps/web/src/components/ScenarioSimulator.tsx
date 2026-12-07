"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { Sliders, RefreshCw, ArrowRight, TreePine, AlertCircle } from "lucide-react";
import {
  infraApi,
  type AnalysisResult,
  type DesignCandidate,
  type TreeSpecies,
} from "../lib/infra-api";

interface ScenarioSimulatorProps {
  activeProject?: AnalysisResult | null;
  onNavigateToChat?: (query: string) => void;
}

export function ScenarioSimulator({ activeProject, onNavigateToChat }: ScenarioSimulatorProps) {
  const parsed = activeProject?.parsed_request;
  const recommended = activeProject?.recommended;

  const [projectType, setProjectType] = useState<string>(parsed?.project_type || "road");
  const [corridorName, setCorridorName] = useState<string>(
    parsed?.location_description || "PCMC Corridor",
  );
  const [lengthKm, setLengthKm] = useState<number>(activeProject?.location?.estimated_length_km || 1.5);
  const [widthIncreaseM, setWidthIncreaseM] = useState<number>(
    recommended?.road_width_increase_m || parsed?.road_width_target_m || 4.0,
  );
  const [treeStripWidthM, setTreeStripWidthM] = useState<number>(
    recommended?.tree_strip_width_m ?? 2.0,
  );
  const [permeablePavingPct, setPermeablePavingPct] = useState<number>(
    recommended?.permeable_paving_pct ?? 20,
  );
  const [budgetCr, setBudgetCr] = useState<number>(parsed?.budget_crores || 25);

  const [speciesList, setSpeciesList] = useState<TreeSpecies[]>([]);
  const [selectedSpecies, setSelectedSpecies] = useState<string>(
    recommended?.tree_species || "",
  );

  // Objective weights (0-100)
  const [floodWeight, setFloodWeight] = useState<number>(25);
  const [heatWeight, setHeatWeight] = useState<number>(30);
  const [trafficWeight, setTrafficWeight] = useState<number>(25);
  const [costWeight, setCostWeight] = useState<number>(20);

  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [simCandidate, setSimCandidate] = useState<DesignCandidate | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load tree species catalog from PostgreSQL via Express
  useEffect(() => {
    infraApi
      .getTreeSpecies()
      .then((res) => {
        if (res.data && res.data.length > 0) {
          setSpeciesList(res.data);
          setSelectedSpecies((prev) => prev || res.data[0].slug);
        }
      })
      .catch((err) => {
        console.error("Failed to fetch tree species:", err);
      });
  }, []);

  const runSimulation = useCallback(async () => {
    setIsSimulating(true);
    setError(null);
    try {
      const totalW = Math.max(1, floodWeight + heatWeight + trafficWeight + costWeight);
      const res = await infraApi.simulate({
        project_type: projectType,
        length_km: lengthKm,
        budget_crores: budgetCr,
        green_infra_requested: treeStripWidthM > 0,
        road_width_target_m: projectType === "road" ? widthIncreaseM : undefined,
        tree_strip_width_m: treeStripWidthM,
        permeable_paving_pct: permeablePavingPct,
        tree_species: selectedSpecies || undefined,
        weights: {
          priority_flood: floodWeight / totalW,
          priority_heat: heatWeight / totalW,
          priority_traffic: trafficWeight / totalW,
          priority_cost: costWeight / totalW,
        },
      });
      if (res.data?.candidates?.length > 0) {
        setSimCandidate(res.data.candidates[0]);
      } else {
        setSimCandidate(null);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Simulation request failed.");
    } finally {
      setIsSimulating(false);
    }
  }, [
    projectType,
    lengthKm,
    widthIncreaseM,
    treeStripWidthM,
    permeablePavingPct,
    budgetCr,
    selectedSpecies,
    floodWeight,
    heatWeight,
    trafficWeight,
    costWeight,
  ]);

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      void runSimulation();
    }, 250);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [runSimulation]);

  const headroom = simCandidate?.cost_headroom_crores ?? (simCandidate ? budgetCr - simCandidate.estimated_cost_crores : 0);
  const scorePct = simCandidate?.score !== undefined ? Math.round(simCandidate.score * 100) : null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-notion-sidebar border border-notion-border rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-base sm:text-lg font-semibold text-notion-text flex items-center gap-2">
            <Sliders className="w-4 h-4 text-emerald-400" />
            <span>Parametric Scenario Simulator</span>
          </h1>
          <p className="text-xs sm:text-sm text-notion-secondary mt-0.5">
            Adjust engineering parameters, tree species, and priority weights to run live backend simulations.
          </p>
        </div>

        <button
          type="button"
          onClick={runSimulation}
          disabled={isSimulating}
          className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs sm:text-sm font-medium flex items-center gap-2 transition-colors cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isSimulating ? "animate-spin" : ""}`} />
          <span>{isSimulating ? "Simulating..." : "Recalculate"}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Controls Column */}
        <div className="lg:col-span-2 space-y-5">
          {/* Parameters */}
          <div className="bg-notion-sidebar border border-notion-border rounded-xl p-5 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-notion-secondary mb-1.5">
                  Project Type
                </label>
                <select
                  value={projectType}
                  onChange={(e) => setProjectType(e.target.value)}
                  className="w-full bg-notion-bg border border-notion-border rounded-lg px-3 py-2 text-xs sm:text-sm text-notion-text focus:outline-none focus:border-emerald-500 cursor-pointer"
                >
                  <option value="road">Road Widening</option>
                  <option value="metro">Metro Corridor</option>
                  <option value="drainage">Storm Drainage</option>
                  <option value="park">Urban Sponge Park</option>
                  <option value="bridge">Bridge / Crossing</option>
                  <option value="water_line">Water Supply Line</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-notion-secondary mb-1.5">
                  Corridor Label
                </label>
                <input
                  type="text"
                  value={corridorName}
                  onChange={(e) => setCorridorName(e.target.value)}
                  className="w-full bg-notion-bg border border-notion-border rounded-lg px-3 py-2 text-xs sm:text-sm text-notion-text focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-notion-secondary">Corridor Length</span>
                  <span className="font-mono font-semibold text-emerald-400">{lengthKm} km</span>
                </div>
                <input
                  type="range"
                  min="0.5"
                  max="10.0"
                  step="0.1"
                  value={lengthKm}
                  onChange={(e) => setLengthKm(Number(e.target.value))}
                  className="w-full h-1.5 bg-notion-hover rounded-lg appearance-none cursor-pointer accent-emerald-500"
                />
              </div>

              {projectType === "road" && (
                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-notion-secondary">Width Expansion</span>
                    <span className="font-mono font-semibold text-blue-400">+{widthIncreaseM} m</span>
                  </div>
                  <input
                    type="range"
                    min="2"
                    max="10"
                    step="1"
                    value={widthIncreaseM}
                    onChange={(e) => setWidthIncreaseM(Number(e.target.value))}
                    className="w-full h-1.5 bg-notion-hover rounded-lg appearance-none cursor-pointer accent-blue-500"
                  />
                </div>
              )}

              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-notion-secondary">Tree Strip Width</span>
                  <span className="font-mono font-semibold text-emerald-400">{treeStripWidthM} m</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="5"
                  step="0.5"
                  value={treeStripWidthM}
                  onChange={(e) => setTreeStripWidthM(Number(e.target.value))}
                  className="w-full h-1.5 bg-notion-hover rounded-lg appearance-none cursor-pointer accent-emerald-500"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-notion-secondary">Permeable Paving</span>
                  <span className="font-mono font-semibold text-cyan-400">{permeablePavingPct}%</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="60"
                  step="5"
                  value={permeablePavingPct}
                  onChange={(e) => setPermeablePavingPct(Number(e.target.value))}
                  className="w-full h-1.5 bg-notion-hover rounded-lg appearance-none cursor-pointer accent-cyan-500"
                />
              </div>

              <div className="sm:col-span-2">
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-notion-secondary">Sanctioned Budget Ceiling</span>
                  <span className="font-mono font-semibold text-emerald-400">Rs. {budgetCr} Cr</span>
                </div>
                <input
                  type="range"
                  min="5"
                  max="500"
                  step="5"
                  value={budgetCr}
                  onChange={(e) => setBudgetCr(Number(e.target.value))}
                  className="w-full h-1.5 bg-notion-hover rounded-lg appearance-none cursor-pointer accent-emerald-500"
                />
              </div>
            </div>

            {/* Priority Weights */}
            <div className="pt-4 border-t border-notion-border">
              <div className="text-xs font-medium text-notion-text mb-3">Objective Priority Weights</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {[
                  { label: "Flood", val: floodWeight, set: setFloodWeight },
                  { label: "Cooling", val: heatWeight, set: setHeatWeight },
                  { label: "Traffic", val: trafficWeight, set: setTrafficWeight },
                  { label: "Cost", val: costWeight, set: setCostWeight },
                ].map((w) => (
                  <div key={w.label}>
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-notion-secondary">{w.label}</span>
                      <span className="font-mono text-notion-text">{w.val}%</span>
                    </div>
                    <input
                      type="range"
                      min="5"
                      max="80"
                      step="5"
                      value={w.val}
                      onChange={(e) => w.set(Number(e.target.value))}
                      className="w-full h-1.5 bg-notion-hover rounded-lg appearance-none cursor-pointer accent-emerald-500"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Tree Species Catalog from PostgreSQL */}
          <div className="bg-notion-sidebar border border-notion-border rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-notion-text flex items-center gap-2">
                <TreePine className="w-4 h-4 text-emerald-400" />
                <span>Tree Species Mix</span>
              </h2>
              <span className="text-xs text-notion-secondary">{speciesList.length} catalog species</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {speciesList.map((sp) => {
                const isActive =
                  selectedSpecies.toLowerCase() === sp.slug.toLowerCase() ||
                  selectedSpecies.toLowerCase() === sp.name.toLowerCase();
                return (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => setSelectedSpecies(sp.slug)}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      isActive
                        ? "bg-notion-bg border-emerald-500/60"
                        : "bg-notion-bg/50 border-notion-border hover:border-notion-secondary"
                    }`}
                  >
                    <div className="text-xs font-semibold text-notion-text truncate">{sp.name}</div>
                    <div className="text-[11px] text-emerald-400 font-mono mt-1">
                      {sp.canopy_radius_m}m canopy · {sp.co2_kg_yr} kg/yr
                    </div>
                    <div className="text-[10px] text-notion-secondary mt-0.5">
                      {sp.native_to_maharashtra ? "Native" : "Ornamental"} · Rs. {sp.cost_per_sapling}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Live Scorecard Column */}
        <div className="space-y-5">
          <div className="bg-notion-sidebar border border-notion-border rounded-xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[11px] font-semibold text-emerald-400 uppercase tracking-wider">
                  Live ML Scorecard
                </span>
                <h3 className="text-sm font-semibold text-notion-text mt-0.5">{corridorName}</h3>
              </div>
              {isSimulating && <RefreshCw className="w-4 h-4 text-emerald-400 animate-spin shrink-0" />}
            </div>

            {error && (
              <div className="flex items-center gap-2 text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg p-2.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {simCandidate ? (
              <>
                <div className="bg-notion-bg border border-notion-border rounded-lg p-4 text-center">
                  <span className="text-[11px] text-notion-secondary uppercase block">
                    Estimated Capex
                  </span>
                  <div className="text-2xl font-bold text-emerald-400 font-mono my-1">
                    Rs. {simCandidate.estimated_cost_crores.toFixed(2)} Cr
                  </div>
                  <div className="text-xs text-notion-secondary">
                    Headroom:{" "}
                    <span className={`font-mono font-semibold ${headroom >= 0 ? "text-cyan-400" : "text-rose-400"}`}>
                      {headroom >= 0 ? `+Rs. ${headroom.toFixed(2)} Cr` : `-Rs. ${Math.abs(headroom).toFixed(2)} Cr`}
                    </span>
                    {scorePct !== null ? ` · Score ${scorePct}/100` : ""}
                  </div>
                </div>

                <div className="space-y-2.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-notion-secondary">Surface Cooling</span>
                    <span className="font-mono font-semibold text-amber-400">
                      -{simCandidate.heat_reduction_c}°C
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-notion-secondary">Traffic Capacity</span>
                    <span className="font-mono font-semibold text-blue-400">
                      +{simCandidate.traffic_change_pct}%
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-notion-secondary">Flood Risk Change</span>
                    <span className="font-mono font-semibold text-cyan-400">
                      {simCandidate.flood_risk_change_pct}%
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-notion-secondary">Trees Planted</span>
                    <span className="font-mono font-semibold text-emerald-400">
                      {(simCandidate.trees_count ?? 0).toLocaleString()} ({simCandidate.tree_species || "None"})
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-notion-secondary">Carbon Offset</span>
                    <span className="font-mono font-semibold text-emerald-400">
                      {simCandidate.carbon_offset_t_per_yr} t CO₂/yr
                    </span>
                  </div>
                </div>

                {simCandidate.brief && (
                  <div className="pt-3 border-t border-notion-border text-xs text-notion-secondary leading-relaxed whitespace-pre-wrap">
                    {simCandidate.brief}
                  </div>
                )}

                {onNavigateToChat && (
                  <button
                    type="button"
                    onClick={() =>
                      onNavigateToChat(
                        `Evaluate this simulated ${projectType} scenario for ${corridorName}: Rs. ${simCandidate.estimated_cost_crores} Cr cost, -${simCandidate.heat_reduction_c}°C cooling, ${simCandidate.flood_risk_change_pct}% flood risk change, ${simCandidate.trees_count ?? 0} trees.`,
                      )
                    }
                    className="w-full px-3.5 py-2 rounded-lg bg-notion-bg hover:bg-notion-hover text-notion-text border border-notion-border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <span>Discuss in Assistant</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </>
            ) : (
              <div className="text-xs text-notion-secondary py-6 text-center">
                Adjust parameters to run simulation.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
