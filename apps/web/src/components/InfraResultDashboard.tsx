"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  TreePine,
  Droplets,
  ChevronDown,
  ChevronUp,
  Award,
  AlertCircle,
  MapPin,
  Clock,
  Ruler,
  Sparkles,
  Activity,
} from "lucide-react";
import {
  RadarChart,
  Radar,
  PolarGrid,
  PolarAngleAxis,
  ResponsiveContainer,
  Tooltip,
  Legend,
} from "recharts";
import type { AnalysisResult, DesignCandidate } from "../lib/infra-api";

interface Props {
  result: AnalysisResult | null;
  onApprove?: (candidate: DesignCandidate) => Promise<void>;
  isApproving?: boolean;
}

const RULE_LABELS: Record<string, string> = {
  min_tree_strip_m: "Min tree strip",
  min_green_cover_pct: "Min green cover",
  max_impervious_pct: "Max impervious",
  max_road_width_m: "Max carriageway",
  required_permeable_pct: "Permeable paving",
  min_carbon_offset_t_per_km: "Min CO₂ offset/km",
  max_flood_risk_increase_pct: "Max flood delta",
};

const RULE_UNITS: Record<string, string> = {
  min_tree_strip_m: "m",
  min_green_cover_pct: "%",
  max_impervious_pct: "%",
  max_road_width_m: "m",
  required_permeable_pct: "%",
  min_carbon_offset_t_per_km: " t",
  max_flood_risk_increase_pct: "%",
};

function MetricBar({
  label,
  displayValue,
  pct,
  barColor,
  textColor,
}: {
  label: string;
  displayValue: string;
  pct: number;
  barColor: string;
  textColor: string;
}) {
  return (
    <div>
      <div className="flex justify-between items-center mb-1">
        <span className="text-xs text-notion-secondary">{label}</span>
        <span className={`text-xs font-semibold font-mono ${textColor}`}>{displayValue}</span>
      </div>
      <div className="w-full bg-notion-hover rounded-full h-1.5 overflow-hidden">
        <div
          className={`h-1.5 rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${Math.min(100, Math.max(4, pct))}%` }}
        />
      </div>
    </div>
  );
}

function CandidateCard({
  candidate,
  index,
  isApproved,
  onApprove,
  isApproving,
}: {
  candidate: DesignCandidate;
  index: number;
  isApproved: boolean;
  onApprove?: (candidate: DesignCandidate) => Promise<void>;
  isApproving?: boolean;
}) {
  const [expanded, setExpanded] = useState(candidate.is_recommended);
  const floodReduction = candidate.flood_risk_change_pct <= 0 ? Math.abs(candidate.flood_risk_change_pct) : 0;

  return (
    <div
      className={`bg-notion-sidebar border rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors ${
        isApproved || candidate.is_recommended
          ? "border-emerald-500/60"
          : "border-notion-border"
      }`}
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-xs font-semibold ${
                candidate.is_recommended
                  ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                  : "bg-notion-bg text-notion-secondary border border-notion-border"
              }`}
            >
              {candidate.is_recommended ? <Award className="w-3.5 h-3.5" /> : index + 1}
            </div>
            <div className="min-w-0">
              <div
                className={`text-[11px] font-semibold uppercase tracking-wider ${
                  candidate.is_recommended ? "text-emerald-400" : "text-notion-secondary"
                }`}
              >
                {candidate.is_recommended ? "Recommended" : `Option ${index + 1}`}
              </div>
              <div className="text-sm font-semibold text-notion-text leading-snug">
                {candidate.design_title || `Option ${index + 1}`}
              </div>
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="text-base font-bold text-emerald-400 font-mono">
              Rs. {candidate.estimated_cost_crores.toFixed(2)} Cr
            </div>
            {candidate.cost_headroom_crores !== undefined && candidate.cost_headroom_crores !== null && (
              <div
                className={`text-[11px] font-mono ${
                  candidate.cost_headroom_crores >= 0 ? "text-notion-secondary" : "text-rose-400"
                }`}
              >
                {candidate.cost_headroom_crores >= 0
                  ? `Saves Rs. ${candidate.cost_headroom_crores.toFixed(1)} Cr`
                  : `+Rs. ${Math.abs(candidate.cost_headroom_crores).toFixed(1)} Cr over`}
              </div>
            )}
          </div>
        </div>

        {(candidate.trees_count ?? 0) > 0 && (
          <div className="flex items-center gap-2 bg-notion-bg border border-notion-border rounded-lg px-3 py-2 text-xs text-notion-text">
            <TreePine className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>
              {candidate.tree_strip_width_m ? `${candidate.tree_strip_width_m}m ` : ""}
              {candidate.tree_species || "Native"} · {candidate.trees_count?.toLocaleString()} trees
            </span>
          </div>
        )}

        <div className="space-y-2.5">
          <MetricBar
            label="Traffic Capacity"
            displayValue={`${candidate.traffic_change_pct >= 0 ? "+" : ""}${candidate.traffic_change_pct}%`}
            pct={(Math.abs(candidate.traffic_change_pct) / 50) * 100}
            barColor="bg-blue-400"
            textColor="text-blue-400"
          />
          <MetricBar
            label="Surface Cooling"
            displayValue={`-${candidate.heat_reduction_c}°C`}
            pct={(candidate.heat_reduction_c / 2.5) * 100}
            barColor="bg-amber-400"
            textColor="text-amber-400"
          />
          <MetricBar
            label="Carbon Offset"
            displayValue={`${candidate.carbon_offset_t_per_yr} t/yr`}
            pct={(candidate.carbon_offset_t_per_yr / 40) * 100}
            barColor="bg-emerald-400"
            textColor="text-emerald-400"
          />
          <MetricBar
            label="Flood Mitigation"
            displayValue={`${candidate.flood_risk_change_pct}%`}
            pct={(floodReduction / 40) * 100}
            barColor="bg-cyan-400"
            textColor="text-cyan-400"
          />
        </div>

        {(candidate.permeable_paving_pct ?? 0) > 0 && (
          <div className="flex items-center gap-1.5 text-xs text-cyan-400">
            <Droplets className="w-3.5 h-3.5" />
            <span>{candidate.permeable_paving_pct}% permeable paving</span>
          </div>
        )}
      </div>

      <div className="pt-3 border-t border-notion-border space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            className="text-xs text-notion-secondary hover:text-notion-text flex items-center gap-1 cursor-pointer transition-colors"
          >
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            <span>{expanded ? "Hide brief" : "View brief"}</span>
          </button>

          {onApprove && (
            <button
              type="button"
              disabled={isApproving || isApproved}
              onClick={() => onApprove(candidate)}
              className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                isApproved
                  ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                  : "bg-notion-bg hover:bg-notion-hover text-notion-text border border-notion-border"
              }`}
            >
              {isApproved ? "Approved" : "Approve"}
            </button>
          )}
        </div>

        {expanded && candidate.brief && (
          <div className="bg-notion-bg border border-notion-border rounded-lg p-3 text-xs text-notion-secondary leading-relaxed whitespace-pre-wrap">
            {candidate.brief}
          </div>
        )}
      </div>
    </div>
  );
}

function TradeoffRadar({ candidates }: { candidates: DesignCandidate[] }) {
  const data = [
    { axis: "Traffic" },
    { axis: "Cooling" },
    { axis: "Carbon" },
    { axis: "Cost Fit" },
    { axis: "Flood Safety" },
  ].map((d) => {
    const row: Record<string, string | number> = { axis: d.axis };
    candidates.slice(0, 3).forEach((c, i) => {
      const label = c.is_recommended ? "Recommended" : `Option ${i + 1}`;
      if (d.axis === "Traffic") row[label] = Math.min(100, Math.abs(c.traffic_change_pct) * 2.2);
      if (d.axis === "Cooling") row[label] = Math.min(100, c.heat_reduction_c * 45);
      if (d.axis === "Carbon") row[label] = Math.min(100, c.carbon_offset_t_per_yr * 3.0);
      if (d.axis === "Cost Fit") row[label] = Math.min(100, Math.max(10, (c.cost_headroom_crores ?? 0) * 4 + 55));
      if (d.axis === "Flood Safety") row[label] = Math.min(100, Math.abs(c.flood_risk_change_pct) * 4);
    });
    return row;
  });

  const COLORS = ["#10b981", "#06b6d4", "#f59e0b"];

  return (
    <div className="bg-notion-sidebar border border-notion-border rounded-xl p-5">
      <h3 className="text-sm font-semibold text-notion-text mb-3">Multi-Objective Trade-off Profile</h3>
      <ResponsiveContainer width="100%" height={250}>
        <RadarChart data={data}>
          <PolarGrid stroke="var(--notion-border)" />
          <PolarAngleAxis dataKey="axis" tick={{ fill: "var(--notion-secondary)", fontSize: 11 }} />
          {candidates.slice(0, 3).map((c, i) => {
            const label = c.is_recommended ? "Recommended" : `Option ${i + 1}`;
            return (
              <Radar
                key={label}
                name={label}
                dataKey={label}
                stroke={COLORS[i]}
                fill={COLORS[i]}
                fillOpacity={0.12}
              />
            );
          })}
          <Legend wrapperStyle={{ fontSize: "11px" }} />
          <Tooltip
            contentStyle={{
              backgroundColor: "var(--notion-bg)",
              border: "1px solid var(--notion-border)",
              borderRadius: "8px",
              fontSize: "11px",
              color: "var(--notion-text)",
            }}
          />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function InfraResultDashboard({ result, onApprove, isApproving }: Props) {
  if (!result) {
    return (
      <div className="bg-notion-sidebar border border-notion-border rounded-xl p-10 text-center space-y-2">
        <Sparkles className="w-6 h-6 text-emerald-500 mx-auto" />
        <h3 className="text-sm font-semibold text-notion-text">No active project analysis yet</h3>
        <p className="text-xs text-notion-secondary max-w-md mx-auto">
          Choose a quick template or enter a municipal infrastructure request above to compute Pareto-optimal climate designs.
        </p>
      </div>
    );
  }

  if (!result.success) {
    return (
      <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-4 flex items-center gap-3">
        <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
        <span className="text-sm text-rose-400">{result.error || "Analysis failed. Please try again."}</span>
      </div>
    );
  }

  const parsed = result.parsed_request;
  const candidates = result.candidates || [];
  const sensors = result.location?.nearby_sensors || [];
  const rulesEntries = Object.entries(result.climate_rules_applied || {}).filter(([k]) => k in RULE_LABELS);

  return (
    <div className="space-y-5">
      {/* Parsed request + Summary */}
      <div className="bg-notion-sidebar border border-notion-border rounded-xl p-5 space-y-4">
        {parsed && (
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="px-2.5 py-1 rounded-md bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-semibold uppercase tracking-wide">
              {parsed.project_type.replace("_", " ")}
            </span>
            <span className="flex items-center gap-1 text-notion-text font-medium">
              <MapPin className="w-3.5 h-3.5 text-notion-secondary" />
              {parsed.location_description}
            </span>
            {parsed.budget_crores && (
              <span className="font-mono text-emerald-400 font-semibold">
                Rs. {parsed.budget_crores} Cr
              </span>
            )}
            {parsed.deadline_months && (
              <span className="flex items-center gap-1 text-notion-secondary bg-notion-bg border border-notion-border rounded-md px-2 py-0.5">
                <Clock className="w-3 h-3" /> {parsed.deadline_months} mo
              </span>
            )}
            {result.location?.estimated_length_km && (
              <span className="flex items-center gap-1 text-notion-secondary bg-notion-bg border border-notion-border rounded-md px-2 py-0.5">
                <Ruler className="w-3 h-3" /> {result.location.estimated_length_km} km
              </span>
            )}
            {result.approved_candidate_id && (
              <span className="ml-auto flex items-center gap-1 text-emerald-400 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" /> Official Approval Recorded
              </span>
            )}
          </div>
        )}

        {result.summary && (
          <p className="text-sm text-notion-text leading-relaxed">{result.summary}</p>
        )}

        {rulesEntries.length > 0 && (
          <div className="pt-3 border-t border-notion-border flex flex-wrap items-center gap-2 text-xs">
            <span className="text-notion-secondary font-medium mr-1">Policy rules:</span>
            {rulesEntries.map(([k, v]) => (
              <span
                key={k}
                className="px-2.5 py-1 rounded-md bg-notion-bg border border-notion-border text-notion-secondary"
              >
                {RULE_LABELS[k]}:{" "}
                <strong className="text-notion-text font-mono">
                  {String(v)}
                  {RULE_UNITS[k] || ""}
                </strong>
              </span>
            ))}
          </div>
        )}

        {sensors.length > 0 && (
          <div className="pt-3 border-t border-notion-border flex flex-wrap items-center gap-3 text-xs">
            <span className="text-notion-secondary font-medium flex items-center gap-1">
              <Activity className="w-3.5 h-3.5 text-cyan-400" /> Nearest PostGIS telemetry:
            </span>
            {sensors.slice(0, 3).map((s, idx) => (
              <span key={idx} className="text-notion-secondary">
                {s.source}: <strong className="text-notion-text font-mono">{s.value} {s.unit}</strong>{" "}
                <span className="opacity-70">({s.distance_km} km)</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Candidate cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {candidates.map((c, i) => (
          <CandidateCard
            key={c.id || i}
            candidate={c}
            index={i}
            isApproved={Boolean(result.approved_candidate_id && result.approved_candidate_id === c.id)}
            onApprove={result.request_id ? onApprove : undefined}
            isApproving={isApproving}
          />
        ))}
      </div>

      {candidates.length >= 2 && <TradeoffRadar candidates={candidates} />}
    </div>
  );
}
