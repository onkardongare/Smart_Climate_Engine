"use client";

import React, { useState } from "react";
import { RefreshCw, AlertCircle } from "lucide-react";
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
    <section className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="max-w-xl">
          <p className="page-kicker">New file</p>
          <h1 className="page-title mt-1">Describe the proposal</h1>
          <p className="text-sm text-notion-secondary mt-2 leading-relaxed">
            Write it the way you would in a note. Location, budget, and timeline are read from the text.
          </p>
        </div>

        {recentProjects.length > 0 && (
          <label className="text-xs text-notion-secondary shrink-0">
            <span className="block mb-1">Saved files</span>
            <select
              value={activeProjectId || ""}
              onChange={(e) => {
                const found = recentProjects.find((p) => p.request_id === e.target.value);
                if (found) onSelectProject(found);
              }}
              aria-label="Load saved project"
              className="field px-2.5 py-1.5 text-xs text-notion-text cursor-pointer max-w-[240px]"
            >
              {recentProjects.map((proj) => (
                <option key={proj.request_id} value={proj.request_id}>
                  {proj.parsed_request?.location_description || "Project"}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <form onSubmit={handleSubmit} className="panel p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {QUICK_FILLS.map((qf) => (
            <button
              key={qf.label}
              type="button"
              onClick={() => {
                setQuery(qf.text);
                setError(null);
              }}
              className="text-xs text-notion-secondary hover:text-notion-text underline-offset-2 hover:underline cursor-pointer"
            >
              {qf.label}
            </button>
          ))}
        </div>

        <textarea
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          rows={4}
          className="field w-full p-3 text-sm placeholder-notion-secondary resize-none leading-relaxed"
          placeholder="Widen the road between Nigdi and Akurdi by 6 metres, budget Rs 25 crore, complete in 12 months with tree plantation"
        />

        {error && (
          <div className="flex items-center gap-2 text-xs text-danger bg-danger-soft border border-danger rounded-md px-3 py-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-2">
            <label htmlFor="officer-name-input" className="text-xs text-notion-secondary whitespace-nowrap">
              Officer
            </label>
            <input
              id="officer-name-input"
              type="text"
              value={officerName}
              onChange={(e) => setOfficerName(e.target.value)}
              className="field px-3 py-1.5 text-xs w-44"
              placeholder="Officer name"
            />
          </div>

          <button
            type="submit"
            disabled={isLoading || !query.trim()}
            className="btn-primary px-4 py-2 text-sm flex items-center justify-center gap-2"
          >
            {isLoading && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
            <span>{isLoading ? "Reading…" : "Run analysis"}</span>
          </button>
        </div>
      </form>
    </section>
  );
}
