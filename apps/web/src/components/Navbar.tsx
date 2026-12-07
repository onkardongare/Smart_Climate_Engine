"use client";

import React, { useState } from "react";
import { Building2, Sparkles, Columns3, Sliders, Map, MessageSquare, Sun, Moon, CheckCircle2 } from "lucide-react";
import type { AnalysisResult } from "../lib/infra-api";

interface NavbarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  activeProject: AnalysisResult | null;
}

const TABS = [
  { id: "infra", label: "Analyze", icon: Sparkles },
  { id: "matrix", label: "Compare", icon: Columns3 },
  { id: "simulator", label: "Simulate", icon: Sliders },
  { id: "gis", label: "Map", icon: Map },
  { id: "chat", label: "Assistant", icon: MessageSquare },
];

export function Navbar({ activeTab, setActiveTab, activeProject }: NavbarProps) {
  const [isDark, setIsDark] = useState(true);

  const toggleTheme = () => {
    const html = document.documentElement;
    if (html.classList.contains("dark")) {
      html.classList.remove("dark");
      setIsDark(false);
    } else {
      html.classList.add("dark");
      setIsDark(true);
    }
  };

  const corridor = activeProject?.parsed_request?.location_description;
  const budget = activeProject?.parsed_request?.budget_crores;
  const isApproved = Boolean(activeProject?.approved_candidate_id || activeProject?.status === "approved");

  return (
    <header className="border-b border-notion-border bg-notion-bg/95 backdrop-blur-sm sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Top bar */}
        <div className="h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-500 shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
            <div className="flex items-baseline gap-2 truncate">
              <span className="text-sm sm:text-base font-semibold tracking-tight text-notion-text truncate">
                Smart Climate Engine
              </span>
              <span className="hidden sm:inline text-xs text-notion-secondary">
                PCMC Decision Intelligence
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {corridor && (
              <div className="hidden md:flex items-center gap-2 px-3 py-1 rounded-lg bg-notion-sidebar border border-notion-border text-xs">
                <span className={`w-1.5 h-1.5 rounded-full ${isApproved ? "bg-emerald-500" : "bg-cyan-400"}`} />
                <span className="text-notion-text font-medium max-w-[180px] truncate">{corridor}</span>
                {budget ? <span className="text-notion-secondary font-mono">Rs. {budget} Cr</span> : null}
                {isApproved && (
                  <span className="text-emerald-400 flex items-center gap-1 font-medium">
                    <CheckCircle2 className="w-3 h-3" /> Approved
                  </span>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? "Switch to light mode" : "Switch to dark mode"}
              className="p-2 rounded-lg bg-notion-sidebar hover:bg-notion-hover border border-notion-border text-notion-secondary hover:text-notion-text transition-colors cursor-pointer"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Navigation tabs */}
        <nav className="flex items-center gap-1 overflow-x-auto pb-2 -mx-1 px-1">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  isActive
                    ? "bg-notion-hover text-emerald-400 border border-emerald-500/30"
                    : "text-notion-secondary hover:text-notion-text hover:bg-notion-hover border border-transparent"
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
