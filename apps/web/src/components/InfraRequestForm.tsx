"use client";

import React, { useState } from "react";
import { Send, RefreshCw, AlertCircle, History } from "lucide-react";
import { infraApi, type AnalysisResult } from "../lib/infra-api";

interface Props {
  onResult: (result: AnalysisResult) => void;
  recentProjects: AnalysisResult[];
  activeProjectId?: string;
  onSelectProject: (project: AnalysisResult) => void;
  isLoading: boolean;
  setIsLoading: (v: boolean) => void;
}

const QUICK_FILLS = [
  {
    label: "Road Widening",
    text: "Widen the road between Nigdi and Akurdi by 6 metres, budget Rs 25 crore, complete in 12 months with tree plantation",
  },
  {
    label: "Metro Extension",
    text: "Extend metro line from Pimpri to Bhosari, 3 km, budget Rs 500 crore, 24 months",
  },
  {
    label: "Urban Park",
    text: "Create a new biodiversity park in Wakad near the Pavana river, budget Rs 5 crore, within 8 months",
  },
  {
    label: "Storm Drainage",
    text: "Upgrade storm drainage in Hinjawadi IT Park area, 2 km network, budget Rs 8 crore, 6 months",
  },
];

export function InfraRequestForm({
  onResult,
  recentProjects,
  activeProjectId,
  onSelectProject,
  isLoading,
  setIsLoading,
}: Props) {
  const [query, setQuery] = useState("");
  const [officerName, setOfficerName] = useState("PCMC Officer");
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || isLoading) return;
    setIsLoading(true);
    setError(null);
    try {
      const result = await infraApi.analyze({
        raw_request: query.trim(),
        officer_name: officerName.trim() || "PCMC Officer",
      });
      onResult(result);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to analyze project request.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="bg-notion-sidebar border border-notion-border rounded-xl p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-base sm:text-lg font-semibold text-notion-text">
            New Project Analysis
          </h1>
          <p className="text-xs sm:text-sm text-notion-secondary mt-0.5">
            Describe a PCMC infrastructure proposal in plain language to evaluate climate rules and design trade-offs.
          </p>
        </div>

        {recentProjects.length > 0 && (
          <div className="flex items-center gap-2 shrink-0">
            <History className="w-3.5 h-3.5 text-notion-secondary" />
            <select
              value={activeProjectId || ""}
              onChange={(e) => {
                const found = recentProjects.find((p) => p.request_id === e.target.value);
                if (found) onSelectProject(found);
              }}
              aria-label="Load saved project"
              className="bg-notion-bg border border-notion-border rounded-lg px-2.5 py-1.5 text-xs text-notion-text focus:outline-none focus:border-emerald-500 cursor-pointer max-w-[230px]"
            >
              {recentProjects.map((proj) => (
                <option key={proj.request_id} value={proj.request_id}>
                  {proj.parsed_request?.location_description || "Project"} ({proj.parsed_request?.project_type})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Quick fills */}
      <div className="flex flex-wrap gap-2">
        {QUICK_FILLS.map((qf) => (
          <button
            key={qf.label}
            type="button"
            onClick={() => {
              setQuery(qf.text);
              setError(null);
            }}
            className="px-3 py-1 rounded-lg bg-notion-bg border border-notion-border text-xs text-notion-secondary hover:text-notion-text hover:border-emerald-500/50 transition-colors cursor-pointer"
          >
            {qf.label}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        <textarea
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          rows={3}
          className="w-full bg-notion-bg border border-notion-border rounded-lg p-3 text-sm text-notion-text placeholder-notion-secondary focus:outline-none focus:border-emerald-500 resize-none"
          placeholder='e.g., "Widen the road between Nigdi and Akurdi by 6 metres, budget Rs 25 crore, complete in 12 months with tree plantation"'
        />

        {error && (
          <div className="flex items-center gap-2 text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <label htmlFor="officer-name-input" className="text-xs text-notion-secondary whitespace-nowrap">
              Officer
            </label>
            <input
              id="officer-name-input"
              type="text"
              value={officerName}
              onChange={(e) => setOfficerName(e.target.value)}
              className="bg-notion-bg border border-notion-border rounded-lg px-3 py-1.5 text-xs text-notion-text focus:outline-none focus:border-emerald-500 w-44"
              placeholder="Officer name"
            />
          </div>

          <button
            type="submit"
            disabled={isLoading || !query.trim()}
            className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-medium text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            {isLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>{isLoading ? "Analyzing..." : "Analyze Project"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
