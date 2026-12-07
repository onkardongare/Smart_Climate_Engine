"use client";

import React, { useState, useEffect } from "react";
import { Navbar } from "../components/Navbar";
import { DecisionMatrix } from "../components/DecisionMatrix";
import { ScenarioSimulator } from "../components/ScenarioSimulator";
import { OfficialChat } from "../components/OfficialChat";
import { GeospatialMap } from "../components/GeospatialMap";
import { InfraRequestForm } from "../components/InfraRequestForm";
import { InfraResultDashboard } from "../components/InfraResultDashboard";
import { infraApi, type AnalysisResult, type DesignCandidate } from "../lib/infra-api";

export default function Home() {
  const [activeTab, setActiveTab] = useState<string>("infra");
  const [recentProjects, setRecentProjects] = useState<AnalysisResult[]>([]);
  const [activeProject, setActiveProject] = useState<AnalysisResult | null>(null);
  const [infraLoading, setInfraLoading] = useState<boolean>(false);
  const [isApproving, setIsApproving] = useState<boolean>(false);
  const [chatInitialPrompt, setChatInitialPrompt] = useState<string | null>(null);

  useEffect(() => {
    infraApi
      .listRequests()
      .then((res) => {
        if (res.data && res.data.length > 0) {
          setRecentProjects(res.data);
          setActiveProject(res.data[0]);
        }
      })
      .catch((err) => {
        console.error("Failed to load recent requests:", err);
      });
  }, []);

  const handleProjectResult = (result: AnalysisResult) => {
    if (result && result.success) {
      setActiveProject(result);
      setRecentProjects((prev) => [
        result,
        ...prev.filter((p) => p.request_id !== result.request_id),
      ]);
    }
  };

  const handleApprove = async (candidate: DesignCandidate) => {
    if (!activeProject?.request_id || isApproving) return;
    setIsApproving(true);
    try {
      const res = await infraApi.approveRequest(activeProject.request_id, {
        candidate_id: candidate.id,
        rank: candidate.rank,
        officer_name: activeProject.officer_name || "PCMC Officer",
      });

      const updated: AnalysisResult = {
        ...activeProject,
        status: "approved",
        approved_candidate_id: res.data.candidate_id,
        approved_at: res.data.approved_at,
      };
      setActiveProject(updated);
      setRecentProjects((prev) =>
        prev.map((p) => (p.request_id === updated.request_id ? updated : p)),
      );
    } catch (err) {
      console.error("Approval failed:", err);
    } finally {
      setIsApproving(false);
    }
  };

  const handleNavigateToChat = (query: string) => {
    setChatInitialPrompt(query);
    setActiveTab("chat");
  };

  return (
    <div className="min-h-screen flex flex-col bg-notion-bg text-notion-text font-sans">
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        activeProject={activeProject}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {activeTab === "infra" && (
          <div className="space-y-5">
            <InfraRequestForm
              onResult={handleProjectResult}
              recentProjects={recentProjects}
              activeProjectId={activeProject?.request_id}
              onSelectProject={setActiveProject}
              isLoading={infraLoading}
              setIsLoading={setInfraLoading}
            />
            <InfraResultDashboard
              result={activeProject}
              onApprove={handleApprove}
              isApproving={isApproving}
            />
          </div>
        )}

        {activeTab === "matrix" && (
          <DecisionMatrix
            key={activeProject?.request_id || "matrix-empty"}
            activeProject={activeProject}
            onApprove={handleApprove}
            isApproving={isApproving}
            onNavigateToTab={setActiveTab}
            onNavigateToChat={handleNavigateToChat}
          />
        )}

        {activeTab === "simulator" && (
          <ScenarioSimulator
            key={activeProject?.request_id || "sim-default"}
            activeProject={activeProject}
            onNavigateToChat={handleNavigateToChat}
          />
        )}

        {activeTab === "gis" && <GeospatialMap activeProject={activeProject} />}

        {activeTab === "chat" && (
          <OfficialChat
            activeProject={activeProject}
            initialPrompt={chatInitialPrompt}
            onClearInitialPrompt={() => setChatInitialPrompt(null)}
          />
        )}
      </main>

      <footer className="border-t border-notion-border bg-notion-bg py-4 text-xs text-notion-secondary">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>Smart Climate Engine · Pimpri-Chinchwad Municipal Corporation</span>
          <span>FastAPI · Express · PostGIS 16 · Next.js</span>
        </div>
      </footer>
    </div>
  );
}
