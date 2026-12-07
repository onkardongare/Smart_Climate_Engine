"use client";

import React, { useState } from "react";
import { CheckCircle2, ArrowRight, Printer, Award, Sparkles } from "lucide-react";
import type { AnalysisResult, DesignCandidate } from "../lib/infra-api";

interface DecisionMatrixProps {
  activeProject?: AnalysisResult | null;
  onApprove?: (candidate: DesignCandidate) => Promise<void>;
  isApproving?: boolean;
  onNavigateToTab?: (tab: string) => void;
  onNavigateToChat?: (query: string) => void;
}

export function DecisionMatrix({
  activeProject,
  onApprove,
  isApproving,
  onNavigateToTab,
  onNavigateToChat,
}: DecisionMatrixProps) {
  const candidates = activeProject?.candidates || [];
  const parsed = activeProject?.parsed_request;

  const [selectedRank, setSelectedRank] = useState<number>(activeProject?.recommended?.rank || 1);
  const [sortBy, setSortBy] = useState<"default" | "cost" | "heat" | "traffic">("default");

  if (!activeProject || candidates.length === 0) {
    return (
      <div className="bg-notion-sidebar border border-notion-border rounded-xl p-10 text-center space-y-3">
        <Sparkles className="w-6 h-6 text-emerald-500 mx-auto" />
        <h2 className="text-base font-semibold text-notion-text">No Project Selected for Comparison</h2>
        <p className="text-xs sm:text-sm text-notion-secondary max-w-md mx-auto">
          Analyze a project request first to compare Pareto-optimal engineering alternatives side by side.
        </p>
        {onNavigateToTab && (
          <button
            type="button"
            onClick={() => onNavigateToTab("infra")}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium cursor-pointer"
          >
            Go to Analyze
          </button>
        )}
      </div>
    );
  }

  const sortedCandidates = [...candidates].sort((a, b) => {
    if (sortBy === "cost") return a.estimated_cost_crores - b.estimated_cost_crores;
    if (sortBy === "heat") return b.heat_reduction_c - a.heat_reduction_c;
    if (sortBy === "traffic") return b.traffic_change_pct - a.traffic_change_pct;
    return a.rank - b.rank;
  });

  const selectedCandidate = candidates.find((c) => c.rank === selectedRank) || candidates[0];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-notion-sidebar border border-notion-border rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-base sm:text-lg font-semibold text-notion-text">
              {parsed?.location_description || "Project"} — Design Comparison
            </h1>
            <p className="text-xs sm:text-sm text-notion-secondary mt-0.5">
              Compare {candidates.length} Pareto-optimal alternatives across capital cost, cooling, traffic, and flood mitigation.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {parsed?.budget_crores && (
              <div className="bg-notion-bg border border-notion-border rounded-lg px-3.5 py-2 text-right">
                <span className="text-[10px] text-notion-secondary uppercase block">Sanction</span>
                <span className="text-sm font-bold text-emerald-400 font-mono">
                  Rs. {parsed.budget_crores} Cr
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-2 bg-notion-bg hover:bg-notion-hover text-notion-text rounded-lg border border-notion-border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Memo</span>
            </button>
          </div>
        </div>

        {/* Sort controls */}
        <div className="pt-3 border-t border-notion-border flex flex-wrap items-center gap-2 text-xs">
          <span className="text-notion-secondary mr-1">Sort by:</span>
          {[
            { id: "default", label: "Recommended Rank" },
            { id: "cost", label: "Lowest Cost" },
            { id: "heat", label: "Max Cooling" },
            { id: "traffic", label: "Best Traffic" },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSortBy(opt.id as typeof sortBy)}
              className={`px-3 py-1 rounded-lg transition-colors cursor-pointer ${
                sortBy === opt.id
                  ? "bg-notion-hover text-emerald-400 border border-emerald-500/30 font-medium"
                  : "text-notion-secondary hover:text-notion-text border border-transparent"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Comparison table */}
      <div className="bg-notion-sidebar border border-notion-border rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-notion-bg text-notion-secondary text-xs uppercase border-b border-notion-border">
              <tr>
                <th className="px-5 py-3 font-medium">Option</th>
                <th className="px-4 py-3 font-medium">Capex</th>
                <th className="px-4 py-3 font-medium">Cooling</th>
                <th className="px-4 py-3 font-medium">Traffic</th>
                <th className="px-4 py-3 font-medium">Flood Delta</th>
                <th className="px-4 py-3 font-medium">Trees</th>
                <th className="px-5 py-3 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-notion-border">
              {sortedCandidates.map((c) => {
                const isSelected = selectedRank === c.rank;
                const isApproved = Boolean(
                  activeProject.approved_candidate_id && activeProject.approved_candidate_id === c.id,
                );
                return (
                  <tr
                    key={c.id || c.rank}
                    onClick={() => setSelectedRank(c.rank)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? "bg-notion-hover/70" : "hover:bg-notion-hover/40"
                    }`}
                  >
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-notion-text">{c.design_title || `Option ${c.rank}`}</div>
                      <div className="text-xs text-notion-secondary">
                        {c.is_recommended ? "Top Ranked" : `Rank ${c.rank}`}
                        {c.permeable_paving_pct ? ` · ${c.permeable_paving_pct}% permeable` : ""}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-mono font-semibold text-emerald-400 whitespace-nowrap">
                      Rs. {c.estimated_cost_crores.toFixed(2)} Cr
                    </td>
                    <td className="px-4 py-3.5 font-mono text-amber-400 whitespace-nowrap">
                      -{c.heat_reduction_c}°C
                    </td>
                    <td className="px-4 py-3.5 font-mono text-blue-400 whitespace-nowrap">
                      +{c.traffic_change_pct}%
                    </td>
                    <td className="px-4 py-3.5 font-mono text-cyan-400 whitespace-nowrap">
                      {c.flood_risk_change_pct}%
                    </td>
                    <td className="px-4 py-3.5 font-mono text-notion-text whitespace-nowrap">
                      {(c.trees_count ?? 0).toLocaleString()}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      {isApproved ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approved
                        </span>
                      ) : activeProject.request_id && onApprove ? (
                        <button
                          type="button"
                          disabled={isApproving}
                          onClick={(e) => {
                            e.stopPropagation();
                            onApprove(c);
                          }}
                          className="px-3 py-1 rounded-lg bg-notion-bg hover:bg-notion-hover border border-notion-border text-xs font-medium text-notion-text cursor-pointer"
                        >
                          Approve
                        </button>
                      ) : (
                        <span className="text-xs text-notion-secondary">Inspect</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Selected Option Inspector */}
      {selectedCandidate && (
        <div className="bg-notion-sidebar border border-notion-border rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-notion-border pb-3">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-notion-text">
                {selectedCandidate.design_title || `Option ${selectedCandidate.rank}`}
              </h3>
            </div>
            <span className="text-xs font-mono text-notion-secondary">
              Rank {selectedCandidate.rank} of {candidates.length}
            </span>
          </div>

          <p className="text-xs sm:text-sm text-notion-secondary leading-relaxed whitespace-pre-wrap">
            {selectedCandidate.brief}
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="bg-notion-bg p-3 rounded-lg border border-notion-border">
              <span className="text-notion-secondary block">Carriageway</span>
              <strong className="text-notion-text font-mono">
                {selectedCandidate.road_width_increase_m ? `+${selectedCandidate.road_width_increase_m}m` : "Standard"}
              </strong>
            </div>
            <div className="bg-notion-bg p-3 rounded-lg border border-notion-border">
              <span className="text-notion-secondary block">Green Buffer</span>
              <strong className="text-emerald-400">
                {selectedCandidate.tree_strip_width_m
                  ? `${selectedCandidate.tree_strip_width_m}m ${selectedCandidate.tree_species || ""}`
                  : selectedCandidate.tree_species || "Standard"}
              </strong>
            </div>
            <div className="bg-notion-bg p-3 rounded-lg border border-notion-border">
              <span className="text-notion-secondary block">Permeable Surface</span>
              <strong className="text-cyan-400 font-mono">
                {selectedCandidate.permeable_paving_pct || 0}%
              </strong>
            </div>
            <div className="bg-notion-bg p-3 rounded-lg border border-notion-border">
              <span className="text-notion-secondary block">CO₂ Offset</span>
              <strong className="text-emerald-400 font-mono">
                {selectedCandidate.carbon_offset_t_per_yr || 0} t/yr
              </strong>
            </div>
          </div>

          {onNavigateToChat && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() =>
                  onNavigateToChat(
                    `Compare ${selectedCandidate.design_title || `Option ${selectedCandidate.rank}`} against the other candidates for ${parsed?.location_description || "this corridor"}.`,
                  )
                }
                className="px-4 py-2 rounded-lg bg-notion-bg hover:bg-notion-hover text-notion-text text-xs font-medium border border-notion-border flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <span>Ask Assistant about this option</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
