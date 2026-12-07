"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import { Send, Copy, Check, RefreshCw, MessageSquare, RotateCcw } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { climateApi } from "../lib/api";
import type { ChatMessage } from "../lib/types";
import type { AnalysisResult } from "../lib/infra-api";

interface OfficialChatProps {
  activeProject?: AnalysisResult | null;
  initialPrompt?: string | null;
  onClearInitialPrompt?: () => void;
}

const WELCOME_MESSAGE: ChatMessage = {
  id: "msg-welcome",
  role: "assistant",
  content:
    "Ask about the active project candidates, live PostGIS environmental telemetry, PCMC climate rules, or municipal approval notes.",
  timestamp: "",
  suggestedFollowups: [
    "Compare candidate designs for the active project",
    "Summarize live PostGIS sensor telemetry",
    "Show applicable PCMC climate rules",
  ],
};

export function OfficialChat({
  activeProject,
  initialPrompt,
  onClearInitialPrompt,
}: OfficialChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const activeRegion =
    activeProject?.parsed_request?.location_description || "PCMC Municipal Area, Pune";
  const activeBudget = activeProject?.parsed_request?.budget_crores || 25;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  const sendMessage = useCallback(async (textToSend?: string) => {
    const query = (textToSend || input).trim();
    if (!query || isLoading) return;

    const userMessage: ChatMessage = {
      id: `usr-${Date.now()}`,
      role: "user",
      content: query,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setIsLoading(true);

    try {
      const historyPayload = messages.map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const res = await climateApi.sendChatMessage(
        query,
        historyPayload,
        activeRegion,
        activeBudget,
        ["flood", "heat", "traffic", "cost"],
        activeProject ? (activeProject as unknown as Record<string, unknown>) : undefined,
      );

      setMessages((prev) => [
        ...prev,
        {
          id: `ast-${Date.now()}`,
          role: "assistant",
          content: res.reply,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          suggestedFollowups: res.suggestedFollowups || [],
        },
      ]);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to reach Assistant service.";
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          content: `Error: ${msg}`,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  }, [input, isLoading, messages, activeRegion, activeBudget, activeProject]);

  // Handle prompt forwarded from Compare / Simulate tabs
  useEffect(() => {
    if (initialPrompt && initialPrompt.trim()) {
      const prompt = initialPrompt;
      const timer = setTimeout(() => {
        onClearInitialPrompt?.();
        void sendMessage(prompt);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [initialPrompt, onClearInitialPrompt, sendMessage]);

  const handleCopy = (content: string, id: string) => {
    navigator.clipboard.writeText(content);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="flex flex-col h-[680px] bg-notion-sidebar border border-notion-border rounded-xl overflow-hidden">
      {/* Header */}
      <div className="px-5 py-3.5 bg-notion-bg border-b border-notion-border flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 text-emerald-400 shrink-0" />
          <h1 className="text-sm sm:text-base font-semibold text-notion-text truncate">
            Decision Assistant
          </h1>
          <span className="hidden sm:inline text-xs text-notion-secondary truncate">
            · {activeRegion} (Rs. {activeBudget} Cr)
          </span>
        </div>

        <button
          type="button"
          onClick={() => setMessages([WELCOME_MESSAGE])}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-notion-sidebar hover:bg-notion-hover border border-notion-border text-notion-secondary hover:text-notion-text rounded-lg text-xs transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset</span>
        </button>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {messages.map((m) => {
          const isUser = m.role === "user";
          return (
            <div
              key={m.id}
              className={`flex flex-col ${isUser ? "items-end" : "items-start"} max-w-3xl mx-auto`}
            >
              <div
                className={`p-4 rounded-xl text-sm leading-relaxed max-w-2xl ${
                  isUser
                    ? "bg-emerald-500/15 text-notion-text border border-emerald-500/30"
                    : "bg-notion-bg text-notion-text border border-notion-border"
                }`}
              >
                {isUser ? (
                  <div className="whitespace-pre-wrap">{m.content}</div>
                ) : (
                  <div className="space-y-2">
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        h3: ({ children }) => (
                          <h3 className="text-sm font-semibold text-emerald-400 mb-1.5">{children}</h3>
                        ),
                        p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
                        ul: ({ children }) => <ul className="list-disc pl-5 space-y-1 mb-2">{children}</ul>,
                        ol: ({ children }) => <ol className="list-decimal pl-5 space-y-1 mb-2">{children}</ol>,
                        table: ({ children }) => (
                          <div className="overflow-x-auto my-2 rounded-lg border border-notion-border">
                            <table className="w-full text-left text-xs border-collapse">{children}</table>
                          </div>
                        ),
                        thead: ({ children }) => (
                          <thead className="bg-notion-sidebar border-b border-notion-border">{children}</thead>
                        ),
                        tbody: ({ children }) => <tbody className="divide-y divide-notion-border">{children}</tbody>,
                        th: ({ children }) => <th className="px-3 py-1.5 font-medium">{children}</th>,
                        td: ({ children }) => <td className="px-3 py-1.5">{children}</td>,
                      }}
                    >
                      {m.content}
                    </ReactMarkdown>
                  </div>
                )}

                {!isUser && m.suggestedFollowups && m.suggestedFollowups.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-notion-border flex flex-wrap gap-1.5">
                    {m.suggestedFollowups.map((f, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => sendMessage(f)}
                        className="px-2.5 py-1 rounded-md bg-notion-sidebar hover:bg-notion-hover text-xs text-notion-secondary hover:text-notion-text border border-notion-border transition-colors cursor-pointer"
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                )}

                {!isUser && m.id !== "msg-welcome" && (
                  <div className="mt-2.5 pt-2 border-t border-notion-border flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleCopy(m.content, m.id)}
                      className="flex items-center gap-1 text-[11px] text-notion-secondary hover:text-notion-text cursor-pointer"
                    >
                      {copiedId === m.id ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-400" />
                          <span className="text-emerald-400">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {isLoading && (
          <div className="flex items-center gap-2 text-xs text-notion-secondary max-w-3xl mx-auto">
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-400" />
            <span>Querying decision engine...</span>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="p-4 bg-notion-bg border-t border-notion-border">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="flex items-center gap-2.5 max-w-3xl mx-auto"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={`Ask about ${activeRegion}, telemetry, rules, or approval notes...`}
            disabled={isLoading}
            className="flex-1 bg-notion-sidebar border border-notion-border rounded-lg px-3.5 py-2.5 text-sm text-notion-text placeholder-notion-secondary focus:outline-none focus:border-emerald-500"
          />
          <button
            type="submit"
            disabled={isLoading || !input.trim()}
            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-medium rounded-lg text-sm flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <span>Send</span>
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>
      </div>
    </div>
  );
}
