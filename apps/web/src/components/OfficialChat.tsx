"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import { Copy, Check, RefreshCw } from "lucide-react";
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
    "Ask about the open file, nearby readings, climate rules, or an approval note.",
  timestamp: "",
  suggestedFollowups: [
    "Compare the options on the open file",
    "Summarize nearby sensor readings",
    "Which climate rules apply?",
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
    <div className="flex flex-col h-[680px]">
      <div className="pb-4 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="page-kicker">Assistant</p>
          <h1 className="page-title mt-1">Ask about this file</h1>
          <p className="text-xs text-notion-secondary mt-2 truncate">
            {activeRegion} · Rs {activeBudget} Cr
          </p>
        </div>

        <button
          type="button"
          onClick={() => setMessages([WELCOME_MESSAGE])}
          className="text-xs text-notion-secondary hover:text-notion-text cursor-pointer shrink-0"
        >
          Clear
        </button>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto space-y-5 pr-1">
        {messages.map((m) => {
          const isUser = m.role === "user";
          return (
            <div
              key={m.id}
              className={`flex flex-col ${isUser ? "items-end" : "items-start"} max-w-3xl mx-auto`}
            >
              <div
                className={`text-sm leading-relaxed max-w-2xl ${
                  isUser ? "msg-user px-4 py-2.5" : "text-notion-text"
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
                          <h3 className="font-serif text-lg text-notion-text mb-1.5">{children}</h3>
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
                        className="text-xs text-notion-secondary hover:text-notion-text underline underline-offset-2 cursor-pointer"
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
                          <Check className="w-3 h-3" />
                          <span>Copied</span>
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
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            <span>Looking that up…</span>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendMessage();
        }}
        className="flex items-center gap-2 max-w-3xl w-full mx-auto pt-3 border-t border-notion-border"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about the corridor, readings, or rules"
          disabled={isLoading}
          className="field flex-1 px-3.5 py-2.5 text-sm placeholder-notion-secondary"
        />
        <button
          type="submit"
          disabled={isLoading || !input.trim()}
          className="btn-primary px-4 py-2.5 text-sm shrink-0"
        >
          Send
        </button>
      </form>
    </div>
  );
}
